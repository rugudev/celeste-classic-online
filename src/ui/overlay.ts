/**
 * The DOM overlay: title, invite, join, and the in-game player list.
 *
 * Built in code rather than written into index.html so that the markup and
 * the behaviour that depends on it stay in one place. Everything is plain
 * DOM - no framework, and nothing here knows about the network beyond the
 * callbacks it is handed.
 */

import { BTN_DASH, BTN_DOWN, BTN_JUMP, BTN_LEFT, BTN_RIGHT, BTN_UP } from '../engine/input.ts';
import { MAX_NAME_LENGTH, sanitiseName } from '../net/protocol.ts';
import type { PeerView } from '../net/session.ts';
import { CODE_LENGTH, normaliseRoomCode } from '../net/transport.ts';
import {
  IDLE_CLIMBER_SPRITE,
  KEY_SPRITE,
  SUMMIT_FLAG_SPRITE,
  arrowKey,
  backIcon,
  branchIcon,
  climberGroupIcon,
  gearIcon,
  letterKey,
  pixelText,
  questionIcon,
  soundOffIcon,
  soundOnIcon,
  spriteIcon,
} from './icons.ts';

const GITHUB_URL = 'https://github.com/rugudev/celeste-online';
/** Placeholder until the write-up is published; swap in the blog post URL here. */
const HOW_IT_WORKS_URL = 'https://github.com/rugudev/celeste-online#readme';
/** Red (you), green and pink: the climbers shown on the multiplayer buttons. */
const TOGETHER_COLOURS = [8, 11, 14] as const;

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
}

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

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className?: string,
  text?: string,
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function button(className: string, text: string, onClick: () => void): HTMLButtonElement {
  const node = el('button', className, text);
  node.type = 'button';
  node.addEventListener('click', onClick);
  return node;
}

export class Overlay {
  private readonly panel = el('div', 'overlay');
  private readonly titleView = el('div', 'screen');
  private readonly titleChoose = el('div', 'title-body title-choose');
  private readonly titleTogether = el('div', 'title-body title-together hidden');
  private readonly titleTools = el('div', 'card-tools');
  private readonly backButton = el('button', 'tool-btn tool-back hidden');
  private readonly cardMuteButton = el('button', 'tool-btn');
  private readonly inviteView = el('div', 'screen');
  private readonly connectingView = el('div', 'screen');
  private readonly errorView = el('div', 'screen');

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
  private readonly errorTitle = el('h2', 'logo', 'disconnected');
  private readonly errorText = el('p', 'big');
  private readonly errorActions = el('div', 'row actions');
  private readonly retryButton = button('primary', 'try again', () => this.retry());

  private readonly roster = el('div', 'roster');
  private readonly roomLine = el('div', 'roomline');
  /**
   * The way out, which is navigation rather than status: it belongs at the top
   * of the page with the other framing, not buried at the end of the footer
   * behind the room code and the player list.
   */
  private readonly leaveButton = button('tiny', 'leave', () => this.callbacks.onLeave());
  /** Right-aligned topbar actions (sound toggle while playing; settings + sound on invite). */
  private readonly topbarToggles = el('div', 'topbar-toggles');
  private readonly muteButton = el('button', 'topbar-sound');
  /** Beside the way out: both are about the session rather than the game. */
  private readonly settingsButton = button('tiny', 'settings', () =>
    this.callbacks.onOpenSettings(),
  );
  /** The project's name, at the left of the top bar outside a game. */
  private readonly wordmark = el('span', 'wordmark');
  private readonly noticeLine = el('div', 'notice');
  private readonly controlsLine = el('div', 'controls');
  /** Keycaps by the button they stand for, for the held-key highlight. */
  private readonly capsByButton = new Map<number, SVGSVGElement[]>();
  private readonly keyGroups = new Map<string, HTMLElement>();
  private soundLabel: HTMLElement | null = null;

  private screen: ScreenName = 'title';
  /** Which half of the title card is on show: mode choice or multiplayer lobby. */
  private titleStep: 'choose' | 'together' = 'choose';
  /** The room the error screen's "try again" would rejoin, if any. */
  private retryCode: string | null = null;
  private muted = false;
  private touchMode = false;
  /** Last button bitmask drawn; -1 so the first call always paints. */
  private heldBits = -1;

  constructor(
    private readonly host: HTMLElement,
    private readonly topbar: HTMLElement,
    private readonly footer: HTMLElement,
    private readonly callbacks: OverlayCallbacks,
    private readonly sprites: Uint8Array,
  ) {
    this.buildTitle();
    this.buildInvite();
    this.buildConnecting();
    this.buildError();
    this.buildControls();
    this.muteButton.type = 'button';
    this.muteButton.addEventListener('click', () => this.callbacks.onToggleMute());
    this.settingsButton.title = 'settings (Esc)';

    this.panel.append(this.titleView, this.inviteView, this.connectingView, this.errorView);
    this.host.append(this.panel);
    // The controls hint comes first, so the keys are always directly under the
    // canvas instead of after however much room and roster happens to be there.
    this.footer.replaceChildren(this.controlsLine, this.roomLine, this.roster, this.noticeLine);
    this.wordmark.setAttribute('aria-label', 'Celeste Classic Online');
    this.wordmark.append(pixelText('celeste classic online', 2));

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
      const btn = el('button', 'mode-choice');
      btn.type = 'button';
      const slot = el('span', 'mode-slot');
      slot.append(icon);
      btn.append(slot, el('span', '', label));
      btn.addEventListener('click', onClick);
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

    const hostButton = el('button', 'primary icon-btn');
    hostButton.type = 'button';
    hostButton.append(
      spriteIcon(this.sprites, SUMMIT_FLAG_SPRITE, 3),
      el('span', '', 'HOST A ROOM'),
    );
    hostButton.addEventListener('click', () => this.callbacks.onHost(this.name));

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
    const joinButton = el('button', 'icon-btn');
    joinButton.type = 'button';
    joinButton.append(spriteIcon(this.sprites, KEY_SPRITE, 3), el('span', '', 'JOIN'));
    joinButton.addEventListener('click', () => this.tryJoin());

    const joinRow = el('div', 'row join');
    joinRow.append(this.codeInput, joinButton);

    this.titleTogether.append(togetherHead, this.titleIdentity, hostButton, joinRow, this.joinHint);

    this.backButton.type = 'button';
    this.backButton.setAttribute('aria-label', 'Back');
    this.backButton.title = 'Back';
    this.backButton.append(backIcon(2));
    this.backButton.addEventListener('click', () => this.setTitleStep('choose'));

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

    this.cardMuteButton.type = 'button';
    this.cardMuteButton.addEventListener('click', () => this.callbacks.onToggleMute());

    const cardSettings = el('button', 'tool-btn');
    cardSettings.type = 'button';
    cardSettings.setAttribute('aria-label', 'Settings');
    cardSettings.title = 'Settings (Esc)';
    cardSettings.append(gearIcon(2));
    cardSettings.addEventListener('click', () => this.callbacks.onOpenSettings());

    this.titleTools.append(
      this.backButton,
      toolLink(GITHUB_URL, 'Source code on GitHub', branchIcon(2)),
      toolLink(HOW_IT_WORKS_URL, 'How it works', questionIcon(2)),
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
    // Someone followed a link to a particular room: joining it is the only
    // thing they came to do, so it is the only thing offered.
    this.inviteView.append(
      this.inviteHeading,
      this.inviteRoom,
      this.inviteIdentity,
      button('primary', 'join the room', () => this.tryJoin()),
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
    this.inviteRoom.textContent = `room ${code}`;

    if (this.screen === 'title' || this.screen === 'invite') this.show('invite');
  }

  private buildConnecting(): void {
    this.connectingView.append(
      this.connectingText,
      button('', 'cancel', () => this.callbacks.onLeave()),
    );
  }

  /**
   * Every exit from here is a way forward. The old screen offered only "back",
   * which dropped the code and left retyping it as the sole way to try again.
   */
  private buildError(): void {
    this.errorActions.append(
      button('', 'play solo', () => this.callbacks.onSolo()),
      button('', 'back', () => this.callbacks.onLeave()),
    );
    this.errorView.append(this.errorTitle, this.errorText, this.retryButton, this.errorActions);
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
    this.errorTitle.textContent = detail.title;
    this.errorText.textContent = detail.message;
    this.retryButton.textContent = code ? `try ${code} again` : 'try again';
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
      id: string,
      label: string,
      aria: string,
      keys: readonly { cap: SVGSVGElement; button?: number }[],
      onClick?: () => void,
    ): HTMLElement => {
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
      this.keyGroups.set(id, root);
      if (id === 'sound') this.soundLabel = text;
      return root;
    };

    this.controlsLine.replaceChildren(
      group('move', 'move', 'arrow keys to move', [
        { cap: arrowKey('left'), button: BTN_LEFT },
        { cap: arrowKey('up'), button: BTN_UP },
        { cap: arrowKey('down'), button: BTN_DOWN },
        { cap: arrowKey('right'), button: BTN_RIGHT },
      ]),
      group('jump', 'jump', 'Z or C to jump', [
        { cap: letterKey('z'), button: BTN_JUMP },
        { cap: letterKey('c'), button: BTN_JUMP },
      ]),
      group('dash', 'dash', 'X or V to dash', [
        { cap: letterKey('x'), button: BTN_DASH },
        { cap: letterKey('v'), button: BTN_DASH },
      ]),
      group('sound', 'sound', 'M to mute or unmute', [{ cap: letterKey('m') }], () =>
        this.callbacks.onToggleMute(),
      ),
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

  /** Switches the HUD between keyboard hints and touch-friendly topbar controls. */
  setTouchMode(enabled: boolean): void {
    if (enabled === this.touchMode) return;
    this.touchMode = enabled;
    document.body.classList.toggle('touch-mode', enabled);
    this.refreshFooter();
  }

  /** Syncs the footer's sound hint, card toggle and topbar button with mute state. */
  private refreshControls(): void {
    const soundText = this.muted ? 'muted' : 'sound';
    this.keyGroups.get('sound')?.classList.toggle('off', this.muted);
    if (this.soundLabel) this.soundLabel.textContent = soundText;

    const label = this.muted ? 'Unmute sound' : 'Mute sound';
    const title = `${label} (M)`;
    for (const btn of [this.cardMuteButton, this.muteButton]) {
      btn.setAttribute('aria-label', label);
      btn.setAttribute('aria-pressed', String(this.muted));
      btn.title = title;
      btn.classList.toggle('off', this.muted);
      btn.replaceChildren(this.muted ? soundOffIcon(2) : soundOnIcon(2));
    }
  }

  /** Collapses the footer when nothing inside it is shown (e.g. landing or solo on phone). */
  private refreshFooter(): void {
    const controlsVisible = !this.touchMode && !this.controlsLine.classList.contains('hidden');
    const hasRoom = this.roomLine.childElementCount > 0;
    const hasRoster = this.roster.childElementCount > 0;
    const hasNotice = !this.noticeLine.classList.contains('hidden');
    this.footer.classList.toggle(
      'hidden',
      !controlsVisible && !hasRoom && !hasRoster && !hasNotice,
    );
  }

  /** Shows or clears a non-fatal notice in the footer while playing. */
  setNotice(text: string): void {
    this.noticeLine.textContent = text;
    this.noticeLine.classList.toggle('hidden', text.length === 0);
    this.refreshFooter();
  }

  show(screen: ScreenName, detail = ''): void {
    const prev = this.screen;
    this.screen = screen;
    const inGame = isInGame(screen);

    this.panel.classList.toggle('hidden', inGame);
    // The landing screens let the room behind them show through.
    this.panel.classList.toggle('landing', screen === 'title' || screen === 'invite');
    this.titleView.classList.toggle('hidden', screen !== 'title');
    this.inviteView.classList.toggle('hidden', screen !== 'invite');
    this.connectingView.classList.toggle('hidden', screen !== 'connecting');
    this.errorView.classList.toggle('hidden', screen !== 'error');
    // The footer HUD only shows during a climb; the landing screens give the
    // full stage height to the mountain, card and race.
    this.controlsLine.classList.toggle('hidden', !inGame);
    this.refreshControls();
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
    // In a game: leave and settings on the left, speaker icon on the right.
    // On the title screen sound and settings live inside the card; invite
    // keeps both in the top bar.
    if (inGame) {
      this.topbarToggles.replaceChildren(this.muteButton);
      this.topbar.replaceChildren(this.leaveButton, this.settingsButton, this.topbarToggles);
    } else if (screen === 'invite') {
      this.topbarToggles.replaceChildren(this.settingsButton, this.muteButton);
      this.topbar.replaceChildren(this.wordmark, this.topbarToggles);
    } else {
      this.topbar.replaceChildren(this.wordmark);
    }
    this.topbar.classList.toggle('shell', !inGame);

    if (screen === 'connecting') this.connectingText.textContent = detail || 'connecting...';
    if (!inGame) {
      this.roomLine.replaceChildren();
      this.roster.replaceChildren();
      this.setNotice('');
    }
    this.refreshFooter();
  }

  /** Whether the game is running and should be taking input. */
  get inGame(): boolean {
    return isInGame(this.screen);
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
    if (this.panel.classList.contains('hidden')) return null;
    const views = [this.titleView, this.inviteView, this.connectingView, this.errorView];
    return views.find((view) => !view.classList.contains('hidden')) ?? null;
  }

  /** The room code line, with a share link people can copy. */
  setRoom(code: string, mode: TransportMode): void {
    const query = mode === 'broadcast' ? '?transport=local' : '';
    // Built when the button is pressed, not when the room opens, so that a
    // host who renames themselves mid-session shares the name they now have.
    const makeLink = (): string => {
      const from = this.name ? `&from=${encodeURIComponent(this.name)}` : '';
      return `${location.origin}${location.pathname}${query}#room=${code}${from}`;
    };

    let copyTimer: ReturnType<typeof setTimeout> | null = null;
    const copy = button('tiny', 'copy link', () => {
      const link = makeLink();
      if (!navigator.clipboard?.writeText) {
        copy.textContent = link;
        return;
      }
      void navigator.clipboard
        .writeText(link)
        .then(() => {
          copy.textContent = 'copied';
          if (copyTimer !== null) clearTimeout(copyTimer);
          copyTimer = setTimeout(() => {
            copy.textContent = 'copy link';
            copyTimer = null;
          }, 1500);
        })
        .catch(() => {
          copy.textContent = link;
        });
    });

    // No transport tag in the normal case: how the room is carried is our
    // problem, not the player's. The local-tabs transport is still called out,
    // because during development it is the one thing worth knowing.
    const parts: (HTMLElement | string)[] = [el('span', '', 'room '), el('b', '', code)];
    if (mode === 'broadcast') parts.push(el('span', 'tag', 'local'));
    parts.push(copy);
    this.roomLine.replaceChildren(...parts);
    this.refreshFooter();
  }

  setRoster(players: readonly PeerView[]): void {
    const rows = players.map((player) => {
      const row = el('div', 'player');
      // No colour here: it is the host that hands colours out, and the only
      // place one means anything is on the mountain, beside the climber it
      // belongs to.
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
      row.append(name, tag, ping);
      return row;
    });
    this.roster.replaceChildren(...rows);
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
