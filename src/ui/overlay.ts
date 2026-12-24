/** Coordinates the screen, shared top bar and responsive placement of gameplay controls. */
import { VERSION_LABEL } from '../version.ts';
import { Controls } from './controls.ts';
import { GameConsole } from './console.ts';
import { Landing, type Invite } from './landing.ts';
import { pixelText, uiIcon } from './icons.ts';
import type { ConnectionError } from '../net/connection.ts';
import { button, el, releaseOnClick } from './dom.ts';
import type { Preferences } from './settings.ts';
import type { SettingsPreviewBank } from './settings-preview.ts';

export type ScreenName = 'title' | 'invite' | 'connecting' | 'solo' | 'playing' | 'error';
/** The screens where the game itself is running and taking input. */
function isInGame(screen: ScreenName): boolean {
  return screen === 'solo' || screen === 'playing';
}

export interface OverlayCallbacks {
  onSolo(): void;
  /** A different course was picked for solo play and hosting. */
  onPickCourse(id: string): void;
  /** A room's host or a solo climber asked to switch course. */
  onSwitchCourse(): void;
  onHost(name: string): void;
  onJoin(code: string, name: string): void;
  onLeave(): void;
  onNameChange(name: string): void;
  onToggleMute(): void;
  onOpenSettings(): void;
  /** Your records were asked for: on one course, or on all of them. */
  onOpenRecords(course?: string): void;
  onPreferencesChange(patch: Partial<Preferences>): void;
  onLayoutChange?(): void;
  onSendChat(text: string): boolean;
  onChatFocus?(): void;
}

export class Overlay {
  readonly controls: Controls;
  readonly side: GameConsole;
  readonly cards: Landing;
  private readonly leaveButton = button('topbar-btn', undefined, () => this.callbacks.onLeave());
  /** Right-aligned topbar actions. */
  private readonly topbarToggles = el('div', 'topbar-toggles');
  /** Gear button in topbar (used on invite, narrow viewports, and touch mode). */
  private readonly settingsButton = button('topbar-icon', undefined, () =>
    this.callbacks.onOpenSettings(),
  );
  /** The project's name, kept in the top bar across landing and gameplay. */
  private readonly wordmark = el('span', 'wordmark');
  private readonly noticeLine = el('div', 'notice');

  private wideGame = false;
  private touchMode = false;
  constructor(
    host: HTMLElement,
    workspace: HTMLElement,
    private readonly canvasCol: HTMLElement,
    private readonly topbar: HTMLElement,
    private readonly footer: HTMLElement,
    private readonly callbacks: OverlayCallbacks,
    sprites: Uint8Array,
    previews?: SettingsPreviewBank,
  ) {
    this.controls = new Controls(
      () => callbacks.onToggleMute(),
      () => this.side.chat.openChatInput(),
    );
    this.cards = new Landing(callbacks, sprites, this.controls.cardMuteButton, previews);
    this.side = new GameConsole(callbacks, () => this.cards.name, previews);
    this.buildTopbarControls();
    host.append(
      this.cards.panel,
      this.side.chat.chatOverlay,
      this.side.chat.chatToast,
      el('div', 'version', VERSION_LABEL),
    );
    workspace.prepend(this.side.gameConsole);
    // Under the canvas; shown only on the wide title screen (layout.ts, layout.css).
    canvasCol.append(this.cards.shelf.root);
    // The controls hint comes first, so the keys are always directly under the
    // canvas instead of after however much room and roster happens to be there.
    this.footer.replaceChildren(
      this.controls.line,
      this.side.roomLine,
      this.side.roster,
      this.noticeLine,
    );
    const goHome = (): void => {
      this.cards.closeLandingSettings(false);
      if (this.cards.current === 'title') this.cards.setTitleStep('choose');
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

  private buildTopbarControls(): void {
    this.leaveButton.append(uiIcon('back', 1), el('span', '', 'LEAVE'));
    this.leaveButton.setAttribute('aria-label', 'Leave game');
    this.leaveButton.title = 'Leave to title';

    this.settingsButton.append(uiIcon('gear'));
    this.settingsButton.setAttribute('aria-label', 'Settings');
    this.settingsButton.title = 'Settings (Esc)';

    releaseOnClick(this.controls.muteButton, this.side.chat.chatToggleButton);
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

  /** Syncs the top bar across landing, invite, solo and multiplayer screens. */
  private syncTopbar(): void {
    const inGame = this.inGame;
    if (inGame) {
      const toggles: HTMLElement[] = [];
      // On wide desktops settings & chat live inline inside the console; on
      // narrow or touch screens topbar buttons open them as overlay sheets.
      if (!this.wideGame) {
        if (this.cards.current === 'playing') toggles.push(this.side.chat.chatToggleButton);
        toggles.push(this.settingsButton);
      }
      toggles.push(this.controls.muteButton);
      this.topbarToggles.replaceChildren(...toggles);
      // The wordmark stays the bar's first child so entering a game cannot shift it.
      // Leave follows it, and takes the corner when the wordmark drops on narrow phones.
      this.topbar.replaceChildren(this.wordmark, this.leaveButton, this.topbarToggles);
    } else if (this.cards.current === 'invite') {
      this.topbarToggles.replaceChildren(this.settingsButton, this.controls.muteButton);
      this.topbar.replaceChildren(this.wordmark, this.topbarToggles);
    } else {
      this.topbar.replaceChildren(this.wordmark);
    }
    this.topbar.classList.toggle('shell', !inGame);
  }

  /** Switches between the wide 2-column desktop gameplay layout and the narrow/touch stack. */
  setWideGame(wide: boolean): void {
    const next = wide && !this.touchMode;
    if (next === this.wideGame) return;
    this.wideGame = next;

    this.syncLayout();
  }

  private syncLayout(): void {
    this.syncControls();
    this.side.layout(this.cards.current, this.wideGame);
    this.syncTopbar();
    this.refreshFooter();
  }

  private refreshFooter(): void {
    const visible =
      this.inGame &&
      !this.wideGame &&
      (!this.touchMode || this.cards.current === 'playing' || !!this.noticeLine.textContent);
    this.footer.classList.toggle('hidden', !visible);
  }

  /** Wide landing reserves the same space for keys as a climb. */
  private syncControls(): void {
    const wide = this.wideGame;
    const parent = wide ? this.canvasCol : this.footer;
    if (this.controls.line.parentElement !== parent) {
      if (wide) parent.append(this.controls.line);
      else parent.prepend(this.controls.line);
    }
    this.controls.line.classList.toggle('hidden', !this.inGame && !wide);
    this.controls.line.classList.toggle('controls-reserved', !this.inGame && wide);
  }

  /** Keeps the inline desktop settings synced with the player's preferences. */
  syncPreferences(prefs: Readonly<Preferences>): void {
    this.controls.setKeys(prefs.keys);
    this.side.consoleSettings.sync(prefs);
    this.cards.landingSettings.sync(prefs);
  }

  /** Shows or clears a non-fatal notice while playing. */
  setNotice(text: string): void {
    this.noticeLine.textContent = text;
    this.noticeLine.classList.toggle('hidden', text.length === 0);
    this.side.consoleNotice.textContent = text;
    this.side.consoleNotice.classList.toggle('hidden', text.length === 0);
    this.refreshFooter();
  }

  showError(detail: ConnectionError) {
    this.cards.showError(detail);
    this.show('error');
  }

  setInvite(invite: Invite) {
    if (!this.landing) return;
    if (!this.cards.setInvite(invite)) return;
    this.show('invite');
  }

  show(screen: ScreenName, detail = '') {
    this.cards.show(screen, detail);

    this.controls.chatGroup.classList.toggle('hidden', screen !== 'playing');
    if (screen === 'playing') this.side.setConsoleTab('room');
    if (!this.inGame) {
      this.side.reset();
      this.setNotice('');
    }
    this.syncLayout();
  }

  /** Whether the game is running and should be taking input. */
  get inGame(): boolean {
    return isInGame(this.cards.current);
  }

  /** Whether the desktop left console stands beside the game. */
  get consoleVisible(): boolean {
    return this.inGame && this.wideGame;
  }

  /** The screen showing right now. */
  get current(): ScreenName {
    return this.cards.current;
  }

  /** Whether a landing screen (title or invite) is up. */
  get landing(): boolean {
    return this.cards.landing;
  }

  /** The left console while it is beside the game, for the same purpose. */
  get consoleBox(): HTMLElement | null {
    return this.consoleVisible ? this.side.gameConsole : null;
  }
}
