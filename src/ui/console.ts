import { RoomChat } from './chat.ts';
import { deviceIcon, uiIcon } from './icons.ts';
import type { OverlayCallbacks, ScreenName } from './overlay.ts';
import { PICO8_PALETTE } from '../engine/palette.ts';
import { ghostColour } from '../ghosts/render.ts';
import type { PeerView } from '../net/session.ts';
import { button, el, releaseOnClick } from './dom.ts';
import { formatAltitude } from './runs.ts';
import { SettingsControls } from './settings-menu.ts';
import type { SettingsPreviewBank } from './settings-preview.ts';

/** Your own Madeline keeps red hair across the game, mountain gauge and roster. */
const SELF_PALETTE_INDEX = 8;

/** The roster chip's background and text colours: `--surface` and `--fg` in base.css. */
const CHIP_BACKGROUND = 0x1d2030;
const CHIP_TEXT = 0xfff1e8;
/** WCAG AA for text this small. */
const MIN_CONTRAST = 4.5;

function luminance(rgb: number): number {
  const channel = (shift: number): number => {
    const c = ((rgb >> shift) & 0xff) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(16) + 0.7152 * channel(8) + 0.0722 * channel(0);
}

function contrast(a: number, b: number): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

function mix(a: number, b: number, t: number): number {
  const channel = (shift: number): number => {
    const ca = (a >> shift) & 0xff;
    const cb = (b >> shift) & 0xff;
    return Math.round(ca + (cb - ca) * t) << shift;
  };
  return channel(16) | channel(8) | channel(0);
}

/**
 * A player's colour as name text on a roster chip. The roster names a player
 * in their colour, but dark purple, brown, lavender and red are too dark to
 * read on the panel, so those are lifted towards the text colour, just far
 * enough to read. The ghosts keep the true colour.
 */
export function readableNameColour(rgb: number): string {
  let shade = rgb;
  for (let t = 0.1; contrast(shade, CHIP_BACKGROUND) < MIN_CONTRAST && t < 1; t += 0.1) {
    shade = mix(rgb, CHIP_TEXT, t);
  }
  return `#${shade.toString(16).padStart(6, '0')}`;
}
export class GameConsole {
  readonly chat: RoomChat;
  readonly gameConsole = el('aside', 'game-console hidden');
  private readonly consoleRoomHead = el('div', 'console-head');
  private readonly consoleRoomCode = el('span', 'console-code');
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
  private readonly consoleHostAlone = el('div', 'console-empty');
  private readonly hostAloneCode = el('span', 'console-empty-code');
  private readonly hostAloneCopyBtn = button('primary console-cta', 'COPY INVITE LINK', () =>
    this.copyShareLink(this.hostAloneCopyBtn, 'COPY INVITE LINK'),
  );
  private readonly roomTabLabel = el('span', '', 'ROOM');
  private readonly consoleSettingsPane = el('div', 'console-pane console-settings hidden');
  readonly consoleSettings: SettingsControls;
  readonly consoleNotice = el('div', 'notice console-notice hidden');

  readonly roster = el('div', 'roster');
  readonly roomLine = el('div', 'roomline');
  /** Active tab inside the desktop multiplayer console. */
  private consoleTab: 'room' | 'settings' = 'room';
  /** Whether the user collapsed the solo side panel for pure centered focus. */
  private soloCollapsed = false;
  /** Current room share parameters for copy-link buttons. */
  private activeRoomCode: string | null = null;
  private readonly copyTimers = new WeakMap<HTMLButtonElement, ReturnType<typeof setTimeout>>();

  private solo = false;
  private visible = false;

  constructor(
    private readonly callbacks: OverlayCallbacks,
    private readonly playerName: () => string,
    previews?: SettingsPreviewBank,
  ) {
    this.consoleSettings = new SettingsControls(
      (patch) => this.callbacks.onPreferencesChange(patch),
      { blurOnPointer: true, ...(previews ? { previews } : {}) },
    );

    this.chat = new RoomChat(callbacks, this.consoleRoomPane, this.consoleHostAlone, () =>
      this.setConsoleTab('room'),
    );
    const roomInfo = el('div', 'console-head-info');
    roomInfo.append(el('span', 'micro-label', 'ROOM'), this.consoleRoomCode);
    this.consoleRoomHead.append(roomInfo, this.consoleCopyBtn);

    const soloInfo = el('div', 'console-head-info');
    soloInfo.append(el('span', 'micro-label', 'SOLO CLIMB · BEST'), this.soloBestValue);
    // Its icon and label follow the state; `syncConsoleView` sets them.
    this.consoleSoloHead.append(soloInfo, this.soloCollapseBtn);

    this.consoleTabs.setAttribute('role', 'tablist');
    this.roomTabBtn.replaceChildren(this.roomTabLabel, this.chat.roomTabBadge);
    this.roomTabBtn.setAttribute('role', 'tab');
    this.roomTabBtn.setAttribute('aria-selected', 'true');
    this.settingsTabBtn.setAttribute('role', 'tab');
    this.settingsTabBtn.setAttribute('aria-selected', 'false');
    releaseOnClick(
      this.roomTabBtn,
      this.settingsTabBtn,
      this.consoleCopyBtn,
      this.hostAloneCopyBtn,
      this.soloCollapseBtn,
    );
    this.consoleTabs.append(this.roomTabBtn, this.settingsTabBtn);

    const aloneTitle = el('span', 'micro-label', 'WAITING FOR CLIMBERS');
    const aloneCopy = el(
      'p',
      'console-empty-copy',
      'Share this link with friends. Their ghosts and chat will appear live here.',
    );
    this.consoleHostAlone.append(aloneTitle, this.hostAloneCode, aloneCopy, this.hostAloneCopyBtn);

    this.consoleRoomPane.append(this.consoleHostAlone);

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

  setConsoleTab(tab: 'room' | 'settings'): void {
    this.consoleTab = tab;
    const isSettings = tab === 'settings';
    this.roomTabBtn.classList.toggle('active', !isSettings);
    this.roomTabBtn.setAttribute('aria-selected', String(!isSettings));
    this.settingsTabBtn.classList.toggle('active', isSettings);
    this.settingsTabBtn.setAttribute('aria-selected', String(isSettings));
    if (!isSettings) this.chat.clearUnread();
    this.syncConsoleView();
  }

  private setSoloCollapsed(collapsed: boolean): void {
    if (collapsed === this.soloCollapsed) return;
    this.soloCollapsed = collapsed;
    this.syncConsoleView();

    this.callbacks.onLayoutChange?.();
  }

  layout(screen: ScreenName, wide: boolean) {
    this.solo = screen === 'solo';
    this.visible = wide && (this.solo || screen === 'playing');
    this.roster.className = wide ? 'console-roster' : 'roster';
    if (wide) this.consoleRoomPane.prepend(this.roster);
    else this.roomLine.after(this.roster);
    this.chat.mount(wide);
    this.syncConsoleView();
  }

  reset() {
    this.activeRoomCode = null;
    this.roomLine.replaceChildren();
    this.roster.replaceChildren();
    this.chat.reset();
  }

  /** Syncs which sections of the desktop left console are shown right now. */
  private syncConsoleView(): void {
    const solo = this.solo;
    const visible = this.visible;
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

  /** Updates the solo panel's best-altitude readout. */
  setBestAltitude(level: number): void {
    this.soloBestValue.textContent = formatAltitude(level).toUpperCase();
  }

  /** Flips between Room and Settings tabs inside the desktop multiplayer console. */
  toggleConsoleSettingsTab(): void {
    if (!this.visible || this.solo) return;
    this.setConsoleTab(this.consoleTab === 'settings' ? 'room' : 'settings');
  }

  private async copyShareLink(btn: HTMLButtonElement, defaultLabel: string): Promise<void> {
    const code = this.activeRoomCode;
    if (!code) return;
    // Built when the button is pressed, not when the room opens, so that a
    // host who renames themselves mid-session shares the name they now have.
    const name = this.playerName();
    const from = name ? `&from=${encodeURIComponent(name)}` : '';
    const link = `${location.origin}${location.pathname}#room=${code}${from}`;

    clearTimeout(this.copyTimers.get(btn));
    try {
      await navigator.clipboard.writeText(link);
      btn.textContent = 'COPIED!';
      this.copyTimers.set(
        btn,
        setTimeout(() => {
          btn.textContent = defaultLabel;
        }, 1500),
      );
    } catch {
      btn.textContent = link;
    }
  }

  /** The room code line, with a share link people can copy. */
  setRoom(code: string): void {
    this.activeRoomCode = code;
    this.consoleRoomCode.textContent = code;
    this.hostAloneCode.textContent = code;
    this.consoleCopyBtn.textContent = 'COPY LINK';
    this.hostAloneCopyBtn.textContent = 'COPY INVITE LINK';

    const copy = button('tiny', 'COPY LINK', () => this.copyShareLink(copy, 'COPY LINK'));
    this.roomLine.replaceChildren(el('span', '', 'ROOM '), el('b', '', code), copy);
  }

  setRoster(players: readonly PeerView[]): void {
    const makeChip = (player: PeerView): HTMLElement => {
      const row = el('div', 'player');
      // A fixed slot, so names line up whether or not the device wears a crown.
      const slot = el('span', 'player-icon');
      const index = player.isSelf ? SELF_PALETTE_INDEX : ghostColour(player.colour);
      // Host and away are drawn on the device icon: a crown, and dimming.
      slot.append(deviceIcon(player.device, { host: player.isHost, away: player.away }));
      const name = el('span', 'pname', player.name || 'unnamed');
      name.style.color = readableNameColour(PICO8_PALETTE[index]);
      // Your name is the only red one, which is mark enough to see; a screen
      // reader is told in words.
      const you = player.isSelf ? [el('span', 'sr-only', ', you')] : [];
      const ping = el(
        'span',
        'ping',
        player.isSelf ? '' : player.ping === null ? '...' : `${Math.round(player.ping)}ms`,
      );
      row.append(slot, name, ...you, ping);
      return row;
    };

    this.roster.replaceChildren(...players.map(makeChip));
    this.roomTabLabel.textContent = players.length > 0 ? `ROOM (${players.length})` : 'ROOM';

    this.chat.mount(this.visible, players.length);
  }
}
