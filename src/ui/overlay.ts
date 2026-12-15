/**
 * The DOM overlay: title, invite, join, and the in-game player list.
 *
 * Built in code rather than written into index.html so that the markup and
 * the behaviour that depends on it stay in one place. Everything is plain
 * DOM - no framework, and nothing here knows about the network beyond the
 * callbacks it is handed.
 */

import { BTN_DASH, BTN_DOWN, BTN_JUMP, BTN_LEFT, BTN_RIGHT, BTN_UP } from '../engine/input.ts';
import { cssColour } from '../engine/palette.ts';
import { ghostColour } from '../ghosts/render.ts';
import { MAX_CHAT_LENGTH, MAX_NAME_LENGTH, sanitiseName } from '../net/protocol.ts';
import type { ChatEvent, PeerView } from '../net/session.ts';
import { CODE_LENGTH, normaliseRoomCode } from '../net/transport.ts';
import { button, el } from './dom.ts';
import {
  IDLE_CLIMBER_SPRITE,
  KEY_SPRITE,
  SUMMIT_FLAG_SPRITE,
  arrowKey,
  climberGroupIcon,
  letterKey,
  pixelText,
  spriteIcon,
  uiIcon,
} from './icons.ts';
import { formatAltitude } from './runs.ts';
import type { Preferences } from './settings.ts';
import { SettingsControls } from './settings-menu.ts';
import type { SettingsPreviewBank } from './settings-preview.ts';

const GITHUB_URL = 'https://github.com/rugudev/celeste-classic-online';
/** Placeholder until the write-up is published; swap in the blog post URL here. */
const HOW_IT_WORKS_URL = 'https://github.com/rugudev/celeste-classic-online#readme';
/** Red (you), green and pink: the climbers shown on the multiplayer buttons. */
/** You in red, then the first two colours a room hands out. */
const TOGETHER_COLOURS = [8, 10, 13] as const;

export type ScreenName = 'title' | 'invite' | 'connecting' | 'solo' | 'playing' | 'error';

/**
 * A share link that has been opened: the room, and who sent it.
 *
 * The name is what turns a five-character code into an invitation. It costs
 * nothing - no server knows it, it rides along in the link the host copied -
 * and without it an arriving friend is shown a code and a form.
 */
export interface Invite {
  code: string;
  /** The host's name, or '' if the link did not carry one. */
  from: string;
}

/** The screens where the game itself is running and taking input. */
function isInGame(screen: ScreenName): boolean {
  return screen === 'solo' || screen === 'playing';
}
export type TransportMode = 'trystero' | 'broadcast';

export interface OverlayCallbacks {
  onSolo(): void;
  onHost(name: string): void;
  onJoin(code: string, name: string): void;
  onLeave(): void;
  onNameChange(name: string): void;
  onToggleMute(): void;
  onOpenSettings(): void;
  onPreferencesChange(patch: Partial<Preferences>): void;
  onLayoutChange?(): void;
  onSendChat(text: string): boolean;
  onChatFocus?(): void;
}

/** Your own Madeline keeps red hair across the game, mountain gauge and roster. */
const SELF_COLOUR = cssColour(8);
/** Cap DOM chat history so long climbing sessions stay lightweight. */
const MAX_CHAT_HISTORY = 100;
/** How long an incoming chat toast stays visible when chat is closed. */
const CHAT_TOAST_MS = 4000;

/**
 * Why a session ended, and what can be done about it.
 *
 * The heading is part of the message: an attempt that never got as far as a
 * room was not a "disconnection", and calling it one sends the player looking
 * for a network problem they do not have.
 */
export interface ErrorDetail {
  /** Heading, e.g. 'can't join' or 'disconnected'. */
  title: string;
  message: string;
  /**
   * A room worth another attempt, if there is one (e.g. a join timeout or
   * transient transport error). Never set for a host's own room or after a
   * host has left: retrying those would reach nobody.
   */
  retryCode?: string | undefined;
}

export class Overlay {
  private readonly panel = el('div', 'overlay');
  private readonly titleView = el('div', 'screen');
  private readonly titleChoose = el('div', 'title-body');
  private readonly titleTogether = el('div', 'title-body hidden');
  private readonly landingSettingsView = el('div', 'screen settings hidden');
  private readonly landingSettings: SettingsControls;
  private landingSettingsOpen = false;
  private settingsReturnFocus: HTMLElement | null = null;
  private readonly titleTools = el('div', 'card-tools');
  private readonly backButton = button('tool-btn tool-back hidden', undefined, () =>
    this.setTitleStep('choose'),
  );
  private readonly cardMuteButton = button('tool-btn', undefined, () => this.pressSound());
  private readonly inviteView = el('div', 'screen');
  private readonly connectingView = el('div', 'screen');
  private readonly errorView = el('div', 'screen');
  private readonly views: Readonly<Partial<Record<ScreenName, HTMLElement>>> = {
    title: this.titleView,
    invite: this.inviteView,
    connecting: this.connectingView,
    error: this.errorView,
  };

  private readonly nameInput = el('input', 'field');
  private readonly codeInput = el('input', 'field code');
  private readonly joinHint = el('p', 'hint');

  /**
   * Who you are, as one widget rather than a field that appears for
   * multiplayer and vanishes for solo. There is only ever one of it: it is
   * moved into whichever screen is showing.
   */
  private readonly identityRow = el('label', 'row');
  private readonly titleIdentity = el('div', 'slot');
  private readonly inviteIdentity = el('div', 'slot');

  private readonly inviteHeading = el('h1', 'invited');
  private readonly inviteRoom = el('p', 'hint');
  private readonly connectingText = el('p', 'big');
  private readonly errorHeading = el('h2', 'modal-heading');
  private readonly errorText = el('p', 'big');
  private readonly errorActions = el('div', 'row actions');
  private readonly retryButton = button('primary modal-cta', 'TRY AGAIN', () => this.retry());

  // -- desktop left console (Option A: Unified Tabbed Console) ---------------
  private readonly gameConsole = el('aside', 'game-console hidden');
  private readonly consoleRoomHead = el('div', 'console-head');
  private readonly consoleRoomCode = el('span', 'console-code');
  private readonly consoleLocalTag = el('span', 'tag hidden', 'local');
  private readonly consoleCopyBtn = button('console-btn', 'COPY LINK', () =>
    this.copyShareLink(this.consoleCopyBtn, 'COPY LINK'),
  );
  private readonly consoleSoloHead = el('div', 'console-head hidden');
  private readonly soloBestValue = el('span', 'console-code', '100 M');
  private readonly soloCollapseBtn = button('topbar-icon', undefined, () =>
    this.setSoloCollapsed(!this.soloCollapsed),
  );
  private readonly consoleTabs = el('div', 'console-tabs');
  private readonly roomTabBtn = button('console-tab active', 'ROOM', () =>
    this.setConsoleTab('room'),
  );
  private readonly settingsTabBtn = button('console-tab', 'SETTINGS', () =>
    this.setConsoleTab('settings'),
  );
  private readonly consoleRoomPane = el('div', 'console-pane');
  private readonly consoleRoster = el('div', 'console-roster');
  private readonly consoleHostAlone = el('div', 'console-empty');
  private readonly hostAloneCode = el('span', 'console-empty-code');
  private readonly hostAloneCopyBtn = button('primary console-cta', 'COPY INVITE LINK', () =>
    this.copyShareLink(this.hostAloneCopyBtn, 'COPY INVITE LINK'),
  );
  // Shared chat widget: lives inside consoleRoomPane on wide desktops and
  // moves into chatSheetBody on narrow/touch viewports.
  private readonly chatBox = el('div', 'chat-box hidden');
  private readonly chatFeed = el('div', 'chat-feed');
  private readonly chatForm = el('form', 'chat-form');
  private readonly chatInput = el('input', 'field chat-input');
  private readonly chatSendBtn = el('button', 'console-btn chat-send', 'SEND');
  private readonly chatOverlay = el('div', 'overlay chat-overlay hidden');
  private readonly chatSheet = el('div', 'screen chat-sheet');
  private readonly chatSheetBody = el('div', 'chat-sheet-body');
  private readonly chatToast = el('div', 'chat-toast hidden');
  private readonly roomTabLabel = el('span', '', 'ROOM');
  private readonly roomTabBadge = el('span', 'unread-badge hidden');
  private readonly chatToggleButton = button('topbar-icon chat-toggle', undefined, () =>
    this.setChatSheetOpen(!this.chatSheetOpen),
  );
  private readonly chatToggleBadge = el('span', 'unread-dot hidden');
  private readonly consoleSettingsPane = el('div', 'console-pane console-settings hidden');
  private readonly consoleSettings: SettingsControls;
  private readonly consoleNotice = el('div', 'notice console-notice hidden');

  private readonly roster = el('div', 'roster');
  private readonly roomLine = el('div', 'roomline');
  /**
   * The way out, which is navigation rather than status: it belongs at the top
   * of the page with the other framing, not buried at the end of the footer
   * behind the room code and the player list.
   */
  private readonly leaveButton = button('topbar-btn', undefined, () => this.callbacks.onLeave());
  /** Right-aligned topbar actions. */
  private readonly topbarToggles = el('div', 'topbar-toggles');
  private readonly muteButton = button('topbar-icon', undefined, () => this.pressSound());
  /** Gear button in topbar (used on invite, narrow viewports, and touch mode). */
  private readonly settingsButton = button('topbar-icon', undefined, () =>
    this.callbacks.onOpenSettings(),
  );
  /** The project's name, kept in the top bar across landing and gameplay. */
  private readonly wordmark = el('span', 'wordmark');
  private readonly noticeLine = el('div', 'notice');
  private readonly controlsLine = el('div', 'controls');
  /** Keycaps by the button they stand for, for the held-key highlight. */
  private readonly capsByButton = new Map<number, SVGSVGElement[]>();
  private soundBlocked = false;
  private soundGroup: HTMLElement | null = null;
  private soundLabel: HTMLElement | null = null;
  private chatGroup: HTMLElement | null = null;

  private screen: ScreenName = 'title';
  /** Which half of the title card is on show: mode choice or multiplayer lobby. */
  private titleStep: 'choose' | 'together' = 'choose';
  /** Active tab inside the desktop multiplayer console. */
  private consoleTab: 'room' | 'settings' = 'room';
  /** Whether the user collapsed the solo side panel for pure centered focus. */
  private soloCollapsed = false;
  /** Whether the viewport is wide enough (and non-touch) for the 2-column layout. */
  private wideGame = false;
  /** Whether the narrow/touch chat overlay is open. */
  private chatSheetOpen = false;
  private peerCount = 1;
  private chatCount = 0;
  private unreadCount = 0;
  private toastTimer: ReturnType<typeof setTimeout> | null = null;
  /** Current room share parameters for copy-link buttons. */
  private activeRoom: { code: string; mode: TransportMode } | null = null;
  private readonly copyTimers = new WeakMap<HTMLButtonElement, ReturnType<typeof setTimeout>>();
  /** The room the error screen's "try again" would rejoin, if any. */
  private retryCode: string | null = null;
  private muted = false;
  private touchMode = false;
  /** Last button bitmask drawn; -1 so the first call always paints. */
  private heldBits = -1;

  constructor(
    private readonly host: HTMLElement,
    private readonly workspace: HTMLElement,
    private readonly canvasCol: HTMLElement,
    private readonly topbar: HTMLElement,
    private readonly footer: HTMLElement,
    private readonly callbacks: OverlayCallbacks,
    private readonly sprites: Uint8Array,
    previews?: SettingsPreviewBank,
  ) {
    this.consoleSettings = new SettingsControls(
      (patch) => this.callbacks.onPreferencesChange(patch),
      { blurOnPointer: true, ...(previews ? { previews } : {}) },
    );
    this.landingSettings = new SettingsControls(
      (patch) => this.callbacks.onPreferencesChange(patch),
      { ...(previews ? { previews } : {}) },
    );

    this.buildTitle();
    this.buildLandingSettings();
    this.buildInvite();
    this.buildConnecting();
    this.buildError();
    this.buildControls();
    this.buildTopbarControls();
    this.buildChat();
    this.buildConsole();
    this.refreshControls();

    this.panel.append(
      this.titleView,
      this.inviteView,
      this.landingSettingsView,
      this.connectingView,
      this.errorView,
    );
    this.host.append(this.panel, this.chatOverlay, this.chatToast);
    this.workspace.prepend(this.gameConsole);
    // The controls hint comes first, so the keys are always directly under the
    // canvas instead of after however much room and roster happens to be there.
    this.footer.replaceChildren(this.controlsLine, this.roomLine, this.roster, this.noticeLine);
    const goHome = (): void => {
      this.closeLandingSettings(false);
      if (this.screen === 'title') this.setTitleStep('choose');
      else this.callbacks.onLeave();
    };
    this.wordmark.setAttribute('role', 'button');
    this.wordmark.tabIndex = 0;
    this.wordmark.setAttribute('aria-label', 'Celeste Classic Online');
    this.wordmark.title = 'Go to main menu';
    this.wordmark.append(pixelText('celeste classic online', 2));
    this.wordmark.addEventListener('click', (e) => {
      goHome();
      if (e.detail > 0) this.wordmark.blur();
    });
    this.wordmark.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        goHome();
      }
    });

    this.show('title');
  }

  // -- construction --------------------------------------------------------

  /**
   * Two-step title card: pick solo or multiplayer up front, then host or join
   * a room on the second view without leaving the card. Source, write-up and
   * settings sit as pixel-icon buttons at the foot of the card, with the back
   * arrow opposite them on the bottom left (Back B) when in Climb Together.
   */
  private buildTitle(): void {
    const heading = el('h1', 'headline');
    heading.append(el('span', 'sr-only', 'race to the summit'), pixelText('race to the summit', 3));
    const sub = el(
      'p',
      'lede',
      'Climb Celeste Classic with friends, live, in your browser. No account, no install.',
    );

    const modeButton = (
      icon: SVGSVGElement,
      label: string,
      onClick: () => void,
    ): HTMLButtonElement => {
      const btn = button('mode-choice', undefined, onClick);
      const slot = el('span', 'mode-slot');
      slot.append(icon);
      btn.append(slot, el('span', '', label));
      return btn;
    };

    const soloChoice = modeButton(
      spriteIcon(this.sprites, IDLE_CLIMBER_SPRITE, 3),
      'CLIMB SOLO',
      () => this.callbacks.onSolo(),
    );
    const togetherChoice = modeButton(
      climberGroupIcon(this.sprites, TOGETHER_COLOURS, 3),
      'CLIMB TOGETHER',
      () => this.setTitleStep('together'),
    );
    this.titleChoose.append(sub, soloChoice, togetherChoice);

    this.buildIdentity();

    const togetherHead = el('div', 'together-head');
    const togetherBadge = el('span', 'together-badge');
    togetherBadge.append(climberGroupIcon(this.sprites, TOGETHER_COLOURS, 3));
    togetherHead.append(togetherBadge, el('span', 'together-title', 'CLIMB TOGETHER'));

    const hostButton = button('primary icon-btn', undefined, () =>
      this.callbacks.onHost(this.name),
    );
    hostButton.append(
      spriteIcon(this.sprites, SUMMIT_FLAG_SPRITE, 3),
      el('span', '', 'HOST A ROOM'),
    );

    this.codeInput.type = 'text';
    this.codeInput.maxLength = CODE_LENGTH;
    this.codeInput.placeholder = 'ROOM CODE';
    this.codeInput.setAttribute('aria-label', 'Room code');
    this.codeInput.autocomplete = 'off';
    this.codeInput.addEventListener('input', () => {
      this.codeInput.value = this.codeInput.value.toUpperCase();
      this.joinHint.textContent = '';
    });
    this.codeInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') this.tryJoin();
    });
    const joinButton = button('icon-btn', undefined, () => this.tryJoin());
    joinButton.append(spriteIcon(this.sprites, KEY_SPRITE, 3), el('span', '', 'JOIN'));

    const joinRow = el('div', 'row join');
    joinRow.append(this.codeInput, joinButton);

    this.titleTogether.append(togetherHead, this.titleIdentity, hostButton, joinRow, this.joinHint);

    this.backButton.setAttribute('aria-label', 'Back');
    this.backButton.title = 'Back';
    this.backButton.append(uiIcon('back'));

    const toolLink = (href: string, label: string, icon: SVGSVGElement): HTMLAnchorElement => {
      const link = el('a', 'tool-btn');
      link.href = href;
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      link.setAttribute('aria-label', label);
      link.title = label;
      link.append(icon);
      return link;
    };

    const cardSettings = button('tool-btn', undefined, () => this.callbacks.onOpenSettings());
    cardSettings.setAttribute('aria-label', 'Settings');
    cardSettings.title = 'Settings (Esc)';
    cardSettings.append(uiIcon('gear'));

    this.titleTools.append(
      this.backButton,
      toolLink(GITHUB_URL, 'Source code on GitHub', uiIcon('branch')),
      toolLink(HOW_IT_WORKS_URL, 'How it works', uiIcon('question')),
      this.cardMuteButton,
      cardSettings,
    );

    this.titleView.classList.add('lobby');
    this.titleView.append(heading, this.titleChoose, this.titleTogether, this.titleTools);
  }

  private setTitleStep(step: 'choose' | 'together'): void {
    this.titleStep = step;
    const together = step === 'together';
    this.titleChoose.classList.toggle('hidden', together);
    this.titleTogether.classList.toggle('hidden', !together);
    this.backButton.classList.toggle('hidden', !together);
    this.titleTools.classList.toggle('compact', together);
    if (!together) this.joinHint.textContent = '';
  }

  private buildLandingSettings(): void {
    const heading = el('h2', 'headline');
    heading.append(el('span', 'sr-only', 'settings'), pixelText('settings', 3));
    const back = button('tool-btn tool-back', undefined, () => this.closeLandingSettings());
    back.setAttribute('aria-label', 'Back');
    back.title = 'Back (Esc)';
    back.append(uiIcon('back'));
    const tools = el('div', 'card-tools compact');
    tools.append(back);
    this.landingSettingsView.setAttribute('aria-label', 'Settings');
    this.landingSettingsView.append(heading, this.landingSettings.root, tools);
  }

  /** Replace the landing card's contents, preserving the screen and any form input. */
  openLandingSettings(prefs: Readonly<Preferences>): void {
    if (!this.landing || this.landingSettingsOpen) return;
    const active = document.activeElement;
    this.settingsReturnFocus = active instanceof HTMLElement ? active : null;
    this.landingSettings.sync(prefs);
    this.landingSettingsOpen = true;
    this.views[this.screen]?.classList.add('hidden');
    this.landingSettingsView.classList.remove('hidden');
    this.callbacks.onLayoutChange?.();
    this.landingSettings.focusFirst();
  }

  closeLandingSettings(restoreFocus = true): void {
    if (!this.landingSettingsOpen) return;
    this.landingSettings.hidePreview();
    this.landingSettingsOpen = false;
    this.landingSettingsView.classList.add('hidden');
    this.views[this.screen]?.classList.remove('hidden');
    const back = this.settingsReturnFocus;
    this.settingsReturnFocus = null;
    this.callbacks.onLayoutChange?.();
    if (restoreFocus && back?.isConnected) back.focus();
  }

  get isLandingSettingsOpen(): boolean {
    return this.landingSettingsOpen;
  }

  /** The nickname field, shared between the title and invite screens. */
  private buildIdentity(): void {
    this.nameInput.type = 'text';
    this.nameInput.maxLength = MAX_NAME_LENGTH;
    this.nameInput.placeholder = 'your name';
    this.nameInput.setAttribute('aria-label', 'your name');
    this.nameInput.addEventListener('input', () => this.callbacks.onNameChange(this.name));
    this.nameInput.addEventListener('keydown', (e) => {
      if (e.key !== 'Enter') return;
      // On an invitation there is only one thing Enter can mean. On the title
      // a typed code says which of the two the player is after.
      if (this.screen === 'invite' || this.codeInput.value.trim()) this.tryJoin();
      else this.callbacks.onHost(this.name);
    });
    this.identityRow.append(el('span', 'label', 'name'), this.nameInput);
  }

  /**
   * Arriving by link is its own screen, because it is its own intention.
   *
   * Someone who followed an invitation wants one thing, and showing them the
   * whole menu - with "play solo" as its loudest element and the join button
   * below a divider - puts everything except that one thing in their way.
   */
  private buildInvite(): void {
    // Someone followed a link to a particular room: joining it is the primary
    // action, with a secondary exit to the landing page if they'd rather climb
    // solo or host their own room.
    const joinBtn = button('primary icon-btn', undefined, () => this.tryJoin());
    joinBtn.append(spriteIcon(this.sprites, KEY_SPRITE, 3), el('span', '', 'JOIN THE ROOM'));
    const homeBtn = button('modal-action', 'MAIN MENU', () => this.callbacks.onLeave());
    this.inviteView.classList.add('lobby');
    this.inviteView.append(
      this.inviteHeading,
      this.inviteRoom,
      this.inviteIdentity,
      joinBtn,
      homeBtn,
    );
  }

  /**
   * Opens a share link as an invitation rather than as a prefilled form. Only
   * from the title or another invite: a link arriving mid-climb (a pasted hash,
   * a back button) must not throw anyone out of the room they are in.
   */
  setInvite(invite: Invite): void {
    const code = normaliseRoomCode(invite.code);
    if (!code) return;

    const from = sanitiseName(invite.from);
    this.codeInput.value = code;
    this.inviteHeading.textContent = from
      ? `${from} invited you to climb`
      : 'you have been invited to climb';
    this.inviteRoom.textContent = `ROOM ${code}`;

    if (this.screen === 'title' || this.screen === 'invite') this.show('invite');
  }

  private buildConnecting(): void {
    const heading = el('h2', 'modal-heading');
    heading.append(el('span', 'sr-only', 'connecting'), pixelText('connecting', 3));
    this.connectingView.append(
      heading,
      this.connectingText,
      button('modal-action', 'CANCEL', () => this.callbacks.onLeave()),
    );
  }

  /**
   * Every exit from here is a way forward. The old screen offered only "back",
   * which dropped the code and left retyping it as the sole way to try again.
   */
  private buildError(): void {
    this.setErrorHeading('disconnected');
    this.errorActions.append(
      button('modal-action', 'PLAY SOLO', () => this.callbacks.onSolo()),
      button('modal-action', 'BACK', () => this.callbacks.onLeave()),
    );
    this.errorView.append(this.errorHeading, this.errorText, this.retryButton, this.errorActions);
  }

  private setErrorHeading(title: string): void {
    this.errorHeading.replaceChildren(el('span', 'sr-only', title), pixelText(title, 3));
  }

  private buildTopbarControls(): void {
    this.leaveButton.append(uiIcon('back', 1), el('span', '', 'LEAVE'));
    this.leaveButton.setAttribute('aria-label', 'Leave game');
    this.leaveButton.title = 'Leave to title';

    this.settingsButton.append(uiIcon('gear'));
    this.settingsButton.setAttribute('aria-label', 'Settings');
    this.settingsButton.title = 'Settings (Esc)';

    this.chatToggleButton.append(uiIcon('chat'), this.chatToggleBadge);
    this.chatToggleButton.setAttribute('aria-label', 'Room chat');
    this.chatToggleButton.title = 'Room chat (T)';

    // Mouse clicks on topbar actions should not trap keyboard input during play.
    for (const btn of [this.muteButton, this.chatToggleButton]) {
      btn.addEventListener('click', (e) => {
        if (e.detail > 0) btn.blur();
      });
    }
  }

  /**
   * Builds the live room chat feed, input form, narrow/touch overlay sheet,
   * and incoming-message toast. One `.chat-box` instance moves between the
   * desktop console and the narrow sheet so history never duplicates.
   */
  private buildChat(): void {
    this.chatFeed.setAttribute('role', 'log');
    this.chatFeed.setAttribute('aria-live', 'polite');
    this.chatFeed.setAttribute('aria-label', 'Room chat');

    this.chatInput.type = 'text';
    this.chatInput.maxLength = MAX_CHAT_LENGTH;
    this.chatInput.placeholder = '[T] Message room · [Esc] climb';
    this.chatInput.setAttribute('aria-label', 'Room chat message');
    this.chatInput.autocomplete = 'off';
    this.chatInput.addEventListener('focus', () => this.callbacks.onChatFocus?.());
    this.chatInput.addEventListener('keydown', (e) => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      e.stopPropagation();
      this.chatInput.blur();
      if (this.chatSheetOpen) this.setChatSheetOpen(false);
    });

    this.chatSendBtn.type = 'submit';
    this.chatForm.append(this.chatInput, this.chatSendBtn);
    this.chatForm.addEventListener('submit', (e) => {
      e.preventDefault();
      const raw = this.chatInput.value;
      if (raw.trim().length > 0 && !this.callbacks.onSendChat(raw)) return;
      this.chatInput.value = '';
      // The caret stays where it is. A conversation is several messages, and
      // handing the keyboard straight back to Madeline meant clicking into the
      // field again for every one of them. Escape gives her the keyboard back,
      // and the placeholder says so the moment the field empties.
    });

    this.chatBox.append(this.chatFeed, this.chatForm);

    const sheetHead = el('div', 'console-head');
    const sheetTitle = el('span', 'console-code', 'ROOM CHAT');
    const closeBtn = button('console-btn', 'CLOSE', () => this.setChatSheetOpen(false));
    sheetHead.append(sheetTitle, closeBtn);
    this.chatSheet.setAttribute('role', 'dialog');
    this.chatSheet.setAttribute('aria-label', 'Room chat');
    this.chatSheet.append(sheetHead, this.chatSheetBody);
    this.chatOverlay.append(this.chatSheet);
    this.chatOverlay.addEventListener('click', (e) => {
      if (e.target === this.chatOverlay) this.setChatSheetOpen(false);
    });

    this.chatToast.setAttribute('aria-live', 'polite');
  }

  /**
   * The desktop left console (Option A): one landing-framed black card beside
   * the game canvas. In multiplayer it holds the room header, tabs (Room /
   * Settings), climber roster, host-alone invite prompt, and live room chat;
   * in solo it shows Best Altitude + live Settings with a collapse toggle.
   */
  private buildConsole(): void {
    const roomInfo = el('div', 'console-head-info');
    const roomMeta = el('div', 'console-meta-row');
    roomMeta.append(el('span', 'micro-label', 'ROOM'), this.consoleLocalTag);
    roomInfo.append(roomMeta, this.consoleRoomCode);
    this.consoleRoomHead.append(roomInfo, this.consoleCopyBtn);

    const soloInfo = el('div', 'console-head-info');
    soloInfo.append(el('span', 'micro-label', 'SOLO CLIMB · BEST'), this.soloBestValue);
    // Its icon and label follow the state; `syncConsoleView` sets them.
    this.consoleSoloHead.append(soloInfo, this.soloCollapseBtn);

    this.consoleTabs.setAttribute('role', 'tablist');
    this.roomTabBtn.replaceChildren(this.roomTabLabel, this.roomTabBadge);
    this.roomTabBtn.setAttribute('role', 'tab');
    this.roomTabBtn.setAttribute('aria-selected', 'true');
    this.settingsTabBtn.setAttribute('role', 'tab');
    this.settingsTabBtn.setAttribute('aria-selected', 'false');
    for (const btn of [
      this.roomTabBtn,
      this.settingsTabBtn,
      this.consoleCopyBtn,
      this.hostAloneCopyBtn,
      this.soloCollapseBtn,
    ]) {
      btn.addEventListener('click', (e) => {
        if (e.detail > 0) btn.blur();
      });
    }
    this.consoleTabs.append(this.roomTabBtn, this.settingsTabBtn);

    const aloneTitle = el('span', 'micro-label', 'WAITING FOR CLIMBERS');
    const aloneCopy = el(
      'p',
      'console-empty-copy',
      'Share this link with friends. Their ghosts and chat will appear live here.',
    );
    this.consoleHostAlone.append(aloneTitle, this.hostAloneCode, aloneCopy, this.hostAloneCopyBtn);

    this.consoleRoomPane.append(this.consoleRoster, this.consoleHostAlone, this.chatBox);

    this.consoleSettingsPane.append(this.consoleSettings.root);

    this.gameConsole.setAttribute('aria-label', 'Session panel');
    this.gameConsole.append(
      this.consoleRoomHead,
      this.consoleSoloHead,
      this.consoleTabs,
      this.consoleRoomPane,
      this.consoleSettingsPane,
      this.consoleNotice,
    );
  }

  private setConsoleTab(tab: 'room' | 'settings'): void {
    this.consoleTab = tab;
    const isSettings = tab === 'settings';
    this.roomTabBtn.classList.toggle('active', !isSettings);
    this.roomTabBtn.setAttribute('aria-selected', String(!isSettings));
    this.settingsTabBtn.classList.toggle('active', isSettings);
    this.settingsTabBtn.setAttribute('aria-selected', String(isSettings));
    if (!isSettings) this.clearUnread();
    this.syncConsoleView();
  }

  private setSoloCollapsed(collapsed: boolean): void {
    if (collapsed === this.soloCollapsed) return;
    this.soloCollapsed = collapsed;
    this.syncConsoleView();
    this.syncTopbar();
    this.callbacks.onLayoutChange?.();
  }

  private retry(): void {
    const code = this.retryCode;
    if (!code) return;
    this.callbacks.onJoin(code, this.name);
  }

  /** Ends the session with a reason, a heading that fits it, and a way on. */
  showError(detail: ErrorDetail): void {
    const code = detail.retryCode ? normaliseRoomCode(detail.retryCode) : null;
    this.retryCode = code;
    this.setErrorHeading(detail.title);
    this.errorText.textContent = detail.message;
    this.retryButton.textContent = code ? `TRY ${code} AGAIN` : 'TRY AGAIN';
    this.retryButton.classList.toggle('hidden', code === null);
    // Keep the code to hand, so leaving this screen lands on a filled-in join.
    if (code) this.codeInput.value = code;
    this.show('error');
  }

  private tryJoin(): void {
    const code = normaliseRoomCode(this.codeInput.value);
    if (!code) {
      // Say what is wrong rather than silently doing nothing. The alphabet
      // omits I, O, 0 and 1 precisely so they cannot be misread.
      this.joinHint.textContent = `Room codes are ${CODE_LENGTH} letters or digits, with no I, O, 0 or 1.`;
      return;
    }
    this.joinHint.textContent = '';
    this.callbacks.onJoin(code, this.name);
  }

  // -- state ---------------------------------------------------------------

  get name(): string {
    return this.nameInput.value.trim();
  }

  setName(name: string): void {
    this.nameInput.value = name;
  }

  /**
   * The controls hint, drawn as keys rather than written as a sentence. The
   * movement, jump and dash caps light up while those keys are actually held,
   * which says what they do more plainly than the words did, and a toggle's
   * group is dimmed while the thing it switches is off.
   */
  private buildControls(): void {
    const group = (
      label: string,
      aria: string,
      keys: readonly { cap: SVGSVGElement; button?: number }[],
      onClick?: () => void,
    ): { root: HTMLElement; text: HTMLElement } => {
      const root = el('span', onClick ? 'kgroup clickable' : 'kgroup');
      root.setAttribute('aria-label', aria);
      if (onClick) {
        root.setAttribute('role', 'button');
        root.addEventListener('click', onClick);
      }
      for (const { cap, button: btn } of keys) {
        root.append(cap);
        if (btn === undefined) continue;
        const caps = this.capsByButton.get(btn) ?? [];
        caps.push(cap);
        this.capsByButton.set(btn, caps);
      }
      const text = el('span', 'klabel', label);
      root.append(text);
      return { root, text };
    };

    const sound = group('sound', 'M to mute or unmute', [{ cap: letterKey('m') }], () =>
      this.pressSound(),
    );
    this.soundGroup = sound.root;
    this.soundLabel = sound.text;

    const chat = group('chat', 'T to open room chat', [{ cap: letterKey('t') }], () =>
      this.openChatInput(),
    );
    this.chatGroup = chat.root;
    chat.root.classList.add('hidden');

    this.controlsLine.replaceChildren(
      group('move', 'arrow keys to move', [
        { cap: arrowKey('left'), button: BTN_LEFT },
        { cap: arrowKey('up'), button: BTN_UP },
        { cap: arrowKey('down'), button: BTN_DOWN },
        { cap: arrowKey('right'), button: BTN_RIGHT },
      ]).root,
      group('jump', 'Z or C to jump', [
        { cap: letterKey('z'), button: BTN_JUMP },
        { cap: letterKey('c'), button: BTN_JUMP },
      ]).root,
      group('dash', 'X or V to dash', [
        { cap: letterKey('x'), button: BTN_DASH },
        { cap: letterKey('v'), button: BTN_DASH },
      ]).root,
      sound.root,
      chat.root,
    );
  }

  /** Lights the caps of the buttons that are held down right now. */
  setHeldButtons(bits: number): void {
    if (bits === this.heldBits) return;
    this.heldBits = bits;
    for (const [button, caps] of this.capsByButton) {
      const held = (bits & (1 << button)) !== 0;
      for (const cap of caps) cap.classList.toggle('held', held);
    }
  }

  /** Reflects the mute state in the footer's controls hint and touch topbar. */
  setMuted(muted: boolean): void {
    this.muted = muted;
    this.refreshControls();
  }

  /** Whether sound is wanted but the browser has not let it start. */
  setSoundBlocked(blocked: boolean): void {
    if (blocked === this.soundBlocked) return;
    this.soundBlocked = blocked;
    this.refreshControls();
  }

  /**
   * The sound control, pressed.
   *
   * While the browser is holding audio back, the press only has to be a
   * gesture - that is what unblocks the context - so muting would be exactly
   * the wrong thing to do with it. The button says "enable sound" in that
   * state, and this is what makes it tell the truth.
   */
  private pressSound(): void {
    if (this.soundBlocked && !this.muted) return;
    this.callbacks.onToggleMute();
  }

  /** Switches the HUD between keyboard hints and touch-friendly topbar controls. */
  setTouchMode(enabled: boolean): void {
    if (enabled === this.touchMode) return;
    this.touchMode = enabled;
    document.body.classList.toggle('touch-mode', enabled);
    if (enabled) this.setWideGame(false);
    this.syncTopbar();
    this.refreshFooter();
  }

  /** Whether touch controls have been enabled on this device. */
  get isTouchMode(): boolean {
    return this.touchMode;
  }

  /**
   * Syncs the footer's sound hint, card toggle and topbar button.
   *
   * Three states, not two: on, muted by the player, and wanted but held back
   * by the browser. The last used to wear the "on" face while nothing played,
   * which left the one control that could fix it looking like the problem.
   */
  private refreshControls(): void {
    const held = this.soundBlocked && !this.muted;
    const silent = this.muted || held;

    const soundText = this.muted ? 'muted' : held ? 'press for sound' : 'sound';
    this.soundGroup?.classList.toggle('off', silent);
    if (this.soundLabel) this.soundLabel.textContent = soundText;

    const label = this.muted ? 'Unmute sound' : held ? 'Enable sound' : 'Mute sound';
    const title = held ? 'Press anywhere to enable sound' : `${label} (M)`;
    const iconName = silent ? 'soundOff' : 'soundOn';
    for (const btn of [this.cardMuteButton, this.muteButton]) {
      btn.setAttribute('aria-label', label);
      btn.setAttribute('aria-pressed', String(this.muted));
      btn.title = title;
      btn.classList.toggle('off', silent);
      btn.replaceChildren(uiIcon(iconName));
    }
  }

  /** Collapses the footer when nothing inside it is shown (e.g. landing, wide desktop or solo on phone). */
  private refreshFooter(): void {
    const inWide = this.wideGame;
    const controlsVisible =
      !inWide && !this.touchMode && !this.controlsLine.classList.contains('hidden');
    const hasRoom = !inWide && this.roomLine.childElementCount > 0;
    const hasRoster = !inWide && this.roster.childElementCount > 0;
    const hasNotice = !inWide && !this.noticeLine.classList.contains('hidden');
    this.footer.classList.toggle(
      'hidden',
      !controlsVisible && !hasRoom && !hasRoster && !hasNotice,
    );
  }

  /** Syncs the top bar across landing, invite, solo and multiplayer screens. */
  private syncTopbar(): void {
    const inGame = this.inGame;
    if (inGame) {
      const toggles: HTMLElement[] = [];
      // On wide desktops settings & chat live inline inside the console; on
      // narrow or touch screens topbar buttons open them as overlay sheets.
      if (!this.wideGame) {
        if (this.screen === 'playing') toggles.push(this.chatToggleButton);
        toggles.push(this.settingsButton);
      }
      toggles.push(this.muteButton);
      this.topbarToggles.replaceChildren(...toggles);
      // The wordmark stays the bar's first child so entering a game cannot shift it.
      // Leave follows it, and takes the corner when the wordmark drops on narrow phones.
      this.topbar.replaceChildren(this.wordmark, this.leaveButton, this.topbarToggles);
    } else if (this.screen === 'invite') {
      this.topbarToggles.replaceChildren(this.settingsButton, this.muteButton);
      this.topbar.replaceChildren(this.wordmark, this.topbarToggles);
    } else {
      this.topbar.replaceChildren(this.wordmark);
    }
    this.topbar.classList.toggle('shell', !inGame);
  }

  /** Syncs which sections of the desktop left console are shown right now. */
  private syncConsoleView(): void {
    const solo = this.screen === 'solo';
    const visible = this.consoleVisible;
    this.gameConsole.classList.toggle('hidden', !visible);
    if (!visible) {
      this.consoleSettings.hidePreview();
      return;
    }

    // Collapsed, the panel folds up into its own head: the best-altitude figure
    // and this toggle stay exactly where they were, and the game beside it and
    // the name above it have nothing to react to.
    const collapsed = solo && this.soloCollapsed;
    this.gameConsole.classList.toggle('collapsed', collapsed);
    this.soloCollapseBtn.replaceChildren(uiIcon(collapsed ? 'panelOpen' : 'panelClose'));
    const toggleLabel = collapsed ? 'Show side panel' : 'Hide side panel';
    this.soloCollapseBtn.setAttribute('aria-label', toggleLabel);
    this.soloCollapseBtn.setAttribute('aria-expanded', String(!collapsed));
    this.soloCollapseBtn.title = toggleLabel;

    this.consoleRoomHead.classList.toggle('hidden', solo);
    this.consoleSoloHead.classList.toggle('hidden', !solo);
    this.consoleTabs.classList.toggle('hidden', solo || collapsed);

    const showSettings = solo || this.consoleTab === 'settings';
    this.consoleRoomPane.classList.toggle('hidden', showSettings || collapsed);
    this.consoleSettingsPane.classList.toggle('hidden', !showSettings || collapsed);
    if (!showSettings || collapsed) this.consoleSettings.hidePreview();
    this.consoleSettings.setSoloHint(solo);
  }

  /** Switches between the wide 2-column desktop gameplay layout and the narrow/touch stack. */
  setWideGame(wide: boolean): void {
    const next = wide && !this.touchMode;
    if (next === this.wideGame) return;
    this.wideGame = next;

    // On wide desktop, keycaps sit directly beneath the framed game canvas and
    // chat lives in the console; on narrow screens chat moves into the overlay sheet.
    this.syncControls();
    if (this.wideGame) this.setChatSheetOpen(false);
    this.mountChat();
    this.syncConsoleView();
    this.syncTopbar();
    this.refreshFooter();
  }

  /**
   * Puts the keycap hint where the layout wants it and decides whether it is
   * drawn. On the wide row it sits beneath the screen and keeps its box even on
   * the landing page, so the canvas is centred the same either side of a climb -
   * but the hint itself belongs to a climb, so outside one it is only reserving
   * room, not on show. Called from both `show` and `setWideGame`: either can run
   * first, and the result has to be the same.
   */
  private syncControls(): void {
    const wide = this.wideGame;
    const parent = wide ? this.canvasCol : this.footer;
    if (this.controlsLine.parentElement !== parent) {
      if (wide) parent.append(this.controlsLine);
      else parent.prepend(this.controlsLine);
    }
    this.controlsLine.classList.toggle('hidden', !this.inGame && !wide);
    this.controlsLine.classList.toggle('controls-reserved', !this.inGame && wide);
  }

  private mountChat(): void {
    const showAlone = this.wideGame && this.peerCount <= 1 && this.chatCount === 0;
    this.consoleHostAlone.classList.toggle('hidden', !showAlone);
    if (this.wideGame) {
      if (this.chatBox.parentElement !== this.consoleRoomPane) {
        this.consoleRoomPane.append(this.chatBox);
      }
      this.chatBox.classList.toggle('hidden', showAlone);
    } else {
      if (this.chatBox.parentElement !== this.chatSheetBody) {
        this.chatSheetBody.append(this.chatBox);
      }
      this.chatBox.classList.remove('hidden');
    }
  }

  private setChatSheetOpen(open: boolean): void {
    const next = open && this.screen === 'playing' && !this.wideGame;
    if (next === this.chatSheetOpen) return;
    this.chatSheetOpen = next;
    this.chatOverlay.classList.toggle('hidden', !next);
    if (next) {
      this.mountChat();
      this.clearUnread();
      this.scrollChatToBottom();
    } else if (document.activeElement === this.chatInput) {
      this.chatInput.blur();
    }
  }

  /** Closes the narrow/touch chat sheet, if it is open. */
  closeChatSheet(): void {
    this.setChatSheetOpen(false);
  }

  get isChatSheetOpen(): boolean {
    return this.chatSheetOpen;
  }

  /** Brings chat into view (switching tabs or opening the narrow sheet) and focuses it. */
  openChatInput(): void {
    if (this.screen !== 'playing') return;
    if (this.wideGame) {
      this.setConsoleTab('room');
      this.consoleHostAlone.classList.add('hidden');
      this.chatBox.classList.remove('hidden');
    } else {
      this.setChatSheetOpen(true);
    }
    this.clearUnread();
    this.chatInput.focus();
  }

  private isChatVisible(): boolean {
    if (this.screen !== 'playing') return false;
    if (this.wideGame) {
      return (
        this.consoleVisible &&
        this.consoleTab === 'room' &&
        !this.chatBox.classList.contains('hidden')
      );
    }
    return this.chatSheetOpen;
  }

  private syncUnreadBadges(): void {
    const hasUnread = this.unreadCount > 0;
    this.roomTabBadge.textContent = this.unreadCount > 9 ? '9+' : String(this.unreadCount);
    this.roomTabBadge.classList.toggle('hidden', !hasUnread);
    this.chatToggleBadge.classList.toggle('hidden', !hasUnread);
  }

  private clearUnread(): void {
    if (this.unreadCount > 0) {
      this.unreadCount = 0;
      this.syncUnreadBadges();
    }
    this.hideToast();
  }

  private hideToast(): void {
    if (this.toastTimer !== null) {
      clearTimeout(this.toastTimer);
      this.toastTimer = null;
    }
    this.chatToast.classList.add('hidden');
  }

  private showToast(event: ChatEvent): void {
    const who = el('span', 'chat-who', event.name || 'unnamed');
    who.style.color = event.isSelf ? SELF_COLOUR : cssColour(ghostColour(event.colour));
    this.chatToast.replaceChildren(who, el('span', 'chat-text', event.text));
    this.chatToast.classList.remove('hidden');
    if (this.toastTimer !== null) clearTimeout(this.toastTimer);
    this.toastTimer = setTimeout(() => {
      this.toastTimer = null;
      this.chatToast.classList.add('hidden');
    }, CHAT_TOAST_MS);
  }

  private scrollChatToBottom(): void {
    this.chatFeed.scrollTop = this.chatFeed.scrollHeight;
  }

  /** Appends a chat or system line to the room feed and updates unread / toast state. */
  addChat(event: ChatEvent): void {
    if (this.screen !== 'playing') return;
    const nearBottom =
      this.chatFeed.scrollHeight - this.chatFeed.scrollTop - this.chatFeed.clientHeight < 36;

    const row = el('div', event.kind === 'system' ? 'chat-msg sys' : 'chat-msg');
    if (event.kind === 'system') {
      row.textContent = `· ${event.text}`;
    } else {
      const who = el('span', 'chat-who', event.name || 'unnamed');
      who.style.color = event.isSelf ? SELF_COLOUR : cssColour(ghostColour(event.colour));
      row.append(who, el('span', 'chat-text', event.text));
    }
    this.chatFeed.append(row);
    this.chatCount++;
    while (this.chatFeed.childElementCount > MAX_CHAT_HISTORY) {
      this.chatFeed.firstElementChild?.remove();
    }

    this.mountChat();
    if (event.isSelf || nearBottom) this.scrollChatToBottom();

    if (event.kind === 'chat' && !event.isSelf && !this.isChatVisible()) {
      this.unreadCount++;
      this.syncUnreadBadges();
      this.showToast(event);
    }
  }

  /** Keeps the inline desktop settings synced with the player's preferences. */
  syncPreferences(prefs: Readonly<Preferences>): void {
    this.consoleSettings.sync(prefs);
    this.landingSettings.sync(prefs);
  }

  /** Updates the solo panel's best-altitude readout. */
  setBestAltitude(level: number): void {
    this.soloBestValue.textContent = formatAltitude(level).toUpperCase();
  }

  /** Flips between Room and Settings tabs inside the desktop multiplayer console. */
  toggleConsoleSettingsTab(): void {
    if (!this.consoleVisible || this.screen !== 'playing') return;
    this.setConsoleTab(this.consoleTab === 'settings' ? 'room' : 'settings');
  }

  /** Shows or clears a non-fatal notice while playing. */
  setNotice(text: string): void {
    this.noticeLine.textContent = text;
    this.noticeLine.classList.toggle('hidden', text.length === 0);
    this.consoleNotice.textContent = text;
    this.consoleNotice.classList.toggle('hidden', text.length === 0);
    this.refreshFooter();
  }

  show(screen: ScreenName, detail = ''): void {
    this.closeLandingSettings(false);
    const prev = this.screen;
    this.screen = screen;
    const inGame = isInGame(screen);

    this.panel.classList.toggle('hidden', inGame);
    // The landing screens let the room behind them show through.
    this.panel.classList.toggle('landing', screen === 'title' || screen === 'invite');
    for (const [name, view] of Object.entries(this.views)) {
      view.classList.toggle('hidden', name !== screen);
    }
    this.chatGroup?.classList.toggle('hidden', screen !== 'playing');
    this.syncControls();
    // One nickname field, moved to whichever screen is asking for it.
    if (screen === 'title') {
      this.titleIdentity.append(this.identityRow);
      this.joinHint.textContent = '';
      // Cancelling or backing out of an error lands back on the multiplayer
      // form so a prefilled room code is still right there; everything else
      // starts at the mode choice.
      this.setTitleStep(
        (prev === 'connecting' || prev === 'error') && this.titleStep === 'together'
          ? 'together'
          : 'choose',
      );
    } else if (screen === 'invite') {
      this.inviteIdentity.append(this.identityRow);
    }

    if (screen === 'playing') this.setConsoleTab('room');
    if (screen === 'connecting') this.connectingText.textContent = detail || 'connecting...';
    if (!inGame) {
      this.activeRoom = null;
      this.roomLine.replaceChildren();
      this.roster.replaceChildren();
      this.consoleRoster.replaceChildren();
      this.chatFeed.replaceChildren();
      this.chatInput.value = '';
      this.peerCount = 1;
      this.chatCount = 0;
      this.setChatSheetOpen(false);
      this.clearUnread();
      this.setNotice('');
    }
    this.mountChat();
    this.syncConsoleView();
    this.syncTopbar();
    this.refreshFooter();
  }

  /** Whether the game is running and should be taking input. */
  get inGame(): boolean {
    return isInGame(this.screen);
  }

  /**
   * Whether the desktop left console stands beside the game. Collapsing folds it
   * up into its own head rather than taking it away, so this stays true: the
   * column, and everything lined up with it, does not depend on the panel's state.
   */
  get consoleVisible(): boolean {
    return this.inGame && this.wideGame;
  }

  /** The screen showing right now. */
  get current(): ScreenName {
    return this.screen;
  }

  /** Whether a landing screen (title or invite) is up. */
  get landing(): boolean {
    return this.screen === 'title' || this.screen === 'invite';
  }

  /** The card on show, to lay the page out around, or null in a game. */
  get card(): HTMLElement | null {
    if (this.landingSettingsOpen) return this.landingSettingsView;
    return this.views[this.screen] ?? null;
  }

  /** The left console while it is beside the game, for the same purpose. */
  get consoleBox(): HTMLElement | null {
    return this.consoleVisible ? this.gameConsole : null;
  }

  private copyShareLink(btn: HTMLButtonElement, defaultLabel: string): void {
    const room = this.activeRoom;
    if (!room) return;
    const query = room.mode === 'broadcast' ? '?transport=local' : '';
    // Built when the button is pressed, not when the room opens, so that a
    // host who renames themselves mid-session shares the name they now have.
    const from = this.name ? `&from=${encodeURIComponent(this.name)}` : '';
    const link = `${location.origin}${location.pathname}${query}#room=${room.code}${from}`;

    if (!navigator.clipboard?.writeText) {
      btn.textContent = link;
      return;
    }
    void navigator.clipboard
      .writeText(link)
      .then(() => {
        btn.textContent = 'COPIED!';
        const prev = this.copyTimers.get(btn);
        if (prev !== undefined) clearTimeout(prev);
        this.copyTimers.set(
          btn,
          setTimeout(() => {
            btn.textContent = defaultLabel;
            this.copyTimers.delete(btn);
          }, 1500),
        );
      })
      .catch(() => {
        btn.textContent = link;
      });
  }

  /** The room code line, with a share link people can copy. */
  setRoom(code: string, mode: TransportMode): void {
    this.activeRoom = { code, mode };
    this.consoleRoomCode.textContent = code;
    this.hostAloneCode.textContent = code;
    this.consoleLocalTag.classList.toggle('hidden', mode !== 'broadcast');
    this.consoleCopyBtn.textContent = 'COPY LINK';
    this.hostAloneCopyBtn.textContent = 'COPY INVITE LINK';

    const copy = button('tiny', 'COPY LINK', () => this.copyShareLink(copy, 'COPY LINK'));
    // No transport tag in the normal case: how the room is carried is our
    // problem, not the player's. The local-tabs transport is still called out,
    // because during development it is the one thing worth knowing.
    const parts: (HTMLElement | string)[] = [el('span', '', 'ROOM '), el('b', '', code)];
    if (mode === 'broadcast') parts.push(el('span', 'tag', 'local'));
    parts.push(copy);
    this.roomLine.replaceChildren(...parts);
    this.refreshFooter();
  }

  setRoster(players: readonly PeerView[]): void {
    const makeChip = (player: PeerView): HTMLElement => {
      const row = el('div', 'player');
      const swatch = el('span', 'player-swatch');
      swatch.style.background = player.isSelf ? SELF_COLOUR : cssColour(ghostColour(player.colour));
      const name = el('span', 'pname', player.name || 'unnamed');
      const tags: string[] = [];
      if (player.isSelf) tags.push('you');
      if (player.isHost) tags.push('host');
      const tag = el('span', 'tag', tags.join(' · '));
      const ping = el(
        'span',
        'ping',
        player.isSelf ? '' : player.ping === null ? '...' : `${Math.round(player.ping)}ms`,
      );
      row.append(swatch, name, tag, ping);
      return row;
    };

    this.roster.replaceChildren(...players.map(makeChip));
    this.consoleRoster.replaceChildren(...players.map(makeChip));
    this.peerCount = players.length;
    this.roomTabLabel.textContent = players.length > 0 ? `ROOM (${players.length})` : 'ROOM';
    this.mountChat();
    this.refreshFooter();
  }
}

/** Reads one parameter from a `#key=value&...` URL hash. */
function hashParam(hash: string, key: string): string | null {
  const match = new RegExp(`[#&]${key}=([^&]+)`, 'i').exec(hash);
  if (!match) return null;
  try {
    return decodeURIComponent(match[1]);
  } catch {
    return null;
  }
}

/** Reads a whole `#room=CODE&from=NAME` share link, if there is one. */
export function inviteFromHash(hash: string = location.hash): Invite | null {
  const code = roomCodeFromHash(hash);
  if (!code) return null;
  // Untrusted: it comes from a URL anyone can edit, so it is cleaned up the
  // same way a name off the wire is before being shown.
  const from = hashParam(hash, 'from');
  return { code, from: from ? sanitiseName(from) : '' };
}

/** Reads a `#room=CODE` share link, if there is one. */
export function roomCodeFromHash(hash: string = location.hash): string | null {
  const raw = hashParam(hash, 'room');
  return raw ? normaliseRoomCode(raw) : null;
}

/**
 * Reads `?transport=local` / `?transport=broadcast` from the query string.
 *
 * The BroadcastChannel transport only exists so that several tabs on one
 * machine can see each other while developing; there is no reason to play that
 * way. So it is not offered in the UI, and `allowLocal` keeps it out of
 * production builds entirely.
 */
export function transportModeFromSearch(
  search: string = location.search,
  allowLocal: boolean = import.meta.env.DEV,
): TransportMode {
  if (!allowLocal) return 'trystero';
  const params = new URLSearchParams(search);
  const raw = params.get('transport')?.toLowerCase();
  if (raw === 'local' || raw === 'broadcast' || params.has('local')) return 'broadcast';
  return 'trystero';
}
