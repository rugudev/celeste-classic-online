import { RoomChat } from './chat.ts';
import { deviceIcon, editorIcon } from './icons.ts';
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
/**
 * The course played, as a head shows it: its name under a COURSE label. Where
 * it can be switched the name is a button, marked with a ▾, that does so.
 */
class CourseField {
  readonly root = el('div', 'console-head-info console-course');
  readonly pick: HTMLButtonElement;

  constructor(onPick: () => void) {
    this.pick = button('console-course-pick', undefined, onPick);
    this.pick.disabled = true;
    this.root.append(el('span', 'micro-label', 'COURSE'), this.pick);
  }

  set(title: string): void {
    this.pick.textContent = title.toUpperCase();
    this.pick.setAttribute('aria-label', `Course: ${title}`);
  }

  setEditable(editable: boolean, why = ''): void {
    this.pick.disabled = !editable;
    this.pick.title = editable ? why : '';
  }
}

export class GameConsole {
  readonly chat: RoomChat;
  readonly gameConsole = el('aside', 'game-console hidden');
  private readonly consoleRoomHead = el('div', 'console-head');
  /** The room code, which copies the room's link when clicked. */
  private readonly roomLabel = el('span', 'micro-label', 'ROOM');
  private readonly consoleRoomCode = el('span', 'console-code');
  private readonly consoleCopyBtn = button('console-room-copy', undefined, () =>
    this.copyFromCode(this.roomLabel, 'ROOM', 'LINK COPIED'),
  );
  /** The same in the narrow layout's room line. */
  private readonly lineRoomLabel = el('span', '', 'ROOM');
  private readonly lineRoomCode = el('b');
  private readonly lineCopyBtn = button('roomline-copy', undefined, () =>
    this.copyFromCode(this.lineRoomLabel, 'ROOM', 'COPIED'),
  );
  /** The course played, in the head beside the room code or the best altitude. */
  private readonly roomCourse = new CourseField(() => this.callbacks.onChangeCourse?.());
  private readonly soloCourse = new CourseField(() => this.callbacks.onChangeCourse?.());
  /** The same in the narrow layout's room line. */
  private readonly lineCourseName = el('span', 'roomline-course');
  private readonly lineCourseBtn = button('tiny hidden', 'CHANGE', () =>
    this.callbacks.onChangeCourse?.(),
  );
  private readonly consoleSoloHead = el('div', 'console-head hidden');
  private readonly soloBestValue = el('span', 'console-code', '100 M');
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
  /** Current room share parameters for copy-link buttons. */
  private activeRoomCode: string | null = null;
  private readonly copyTimers = new WeakMap<HTMLElement, ReturnType<typeof setTimeout>>();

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
    const roomInfo = el('div', 'console-head-info console-room');
    this.consoleCopyBtn.append(this.consoleRoomCode, editorIcon('copy', 2));
    this.lineCopyBtn.append(this.lineRoomCode, editorIcon('copy', 2));
    for (const b of [this.consoleCopyBtn, this.lineCopyBtn]) {
      b.title = 'Copy the link to this room';
    }
    roomInfo.append(this.roomLabel, this.consoleCopyBtn);
    this.consoleRoomHead.append(roomInfo, this.roomCourse.root);

    const soloInfo = el('div', 'console-head-info');
    soloInfo.append(el('span', 'micro-label', 'SOLO CLIMB · BEST'), this.soloBestValue);
    this.consoleSoloHead.append(soloInfo, this.soloCourse.root);
    this.soloCourse.setEditable(true, 'Climb another course');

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
      this.lineCopyBtn,
      this.hostAloneCopyBtn,
      this.roomCourse.pick,
      this.soloCourse.pick,
      this.lineCourseBtn,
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
    this.roomCourse.setEditable(false);
    this.lineCourseBtn.classList.add('hidden');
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

    this.consoleRoomHead.classList.toggle('hidden', solo);
    this.consoleSoloHead.classList.toggle('hidden', !solo);
    this.consoleTabs.classList.toggle('hidden', solo);

    const showSettings = solo || this.consoleTab === 'settings';
    this.consoleRoomPane.classList.toggle('hidden', showSettings);
    this.consoleSettingsPane.classList.toggle('hidden', !showSettings);
    if (!showSettings) this.consoleSettings.hidePreview();
    this.consoleSettings.setSoloHint(solo);
  }

  /** Updates the solo panel's best-altitude readout, on a course whose summit is `summit`. */
  setBestAltitude(level: number, summit: number): void {
    this.soloBestValue.textContent = formatAltitude(level, summit).toUpperCase();
  }

  /** Flips between Room and Settings tabs inside the desktop multiplayer console. */
  toggleConsoleSettingsTab(): void {
    if (!this.visible || this.solo) return;
    this.setConsoleTab(this.consoleTab === 'settings' ? 'room' : 'settings');
  }

  /** The room's link, or null outside a room. */
  private shareLink(): string | null {
    const code = this.activeRoomCode;
    if (!code) return null;
    // Built when it is copied, not when the room opens, so that a host who
    // renames themselves mid-session shares the name they now have.
    const name = this.playerName();
    const from = name ? `&from=${encodeURIComponent(name)}` : '';
    return `${location.origin}${location.pathname}#room=${code}${from}`;
  }

  /** Shows `text` in `target` for a moment, then `rest` again. */
  private flash(target: HTMLElement, text: string, rest: string, ms = 1500): void {
    clearTimeout(this.copyTimers.get(target));
    target.textContent = text;
    target.classList.add('flashed');
    this.copyTimers.set(
      target,
      setTimeout(() => {
        target.textContent = rest;
        target.classList.remove('flashed');
      }, ms),
    );
  }

  private async copyShareLink(btn: HTMLButtonElement, defaultLabel: string): Promise<void> {
    const link = this.shareLink();
    if (!link) return;
    try {
      await navigator.clipboard.writeText(link);
      this.flash(btn, 'COPIED!', defaultLabel);
    } catch {
      clearTimeout(this.copyTimers.get(btn));
      btn.textContent = link;
    }
  }

  /** A click on the room code: the label over it says whether the link was copied. */
  private async copyFromCode(label: HTMLElement, rest: string, done: string): Promise<void> {
    const link = this.shareLink();
    if (!link) return;
    try {
      await navigator.clipboard.writeText(link);
      this.flash(label, done, rest);
    } catch {
      // As wide as LINK COPIED, so the head does not shift. The address bar
      // holds the room's link too, without the sender's name.
      this.flash(label, 'COPY FAILED', rest, 3000);
    }
  }

  /** The room code line, with a share link people can copy. */
  setRoom(code: string): void {
    this.activeRoomCode = code;
    this.consoleRoomCode.textContent = code;
    this.lineRoomCode.textContent = code;
    this.consoleCopyBtn.setAttribute('aria-label', `Room ${code}: copy its link`);
    this.lineCopyBtn.setAttribute('aria-label', `Room ${code}: copy its link`);
    this.hostAloneCode.textContent = code;
    this.hostAloneCopyBtn.textContent = 'COPY INVITE LINK';

    this.lineCourseBtn.title = 'Switch the room to another course';
    this.roomLine.replaceChildren(
      this.lineRoomLabel,
      this.lineCopyBtn,
      this.lineCourseName,
      this.lineCourseBtn,
    );
  }

  /** The course being played, by name. */
  setCourse(title: string): void {
    this.roomCourse.set(title);
    this.soloCourse.set(title);
    this.lineCourseName.textContent = title;
  }

  /** The narrow layout's line in a solo climb: the course, and a way to switch it. */
  setSoloCourse(title: string): void {
    this.setCourse(title);
    this.lineCourseBtn.title = 'Climb another course';
    this.lineCourseBtn.classList.remove('hidden');
    this.roomLine.replaceChildren(
      el('span', '', 'COURSE '),
      this.lineCourseName,
      this.lineCourseBtn,
    );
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
    // Only the host switches the course, and hosts can change hands.
    const hosting = players.some((p) => p.isSelf && p.isHost);
    this.roomCourse.setEditable(hosting, 'Switch the room to another course');
    this.lineCourseBtn.classList.toggle('hidden', !hosting);
    this.roomTabLabel.textContent = players.length > 0 ? `ROOM (${players.length})` : 'ROOM';

    this.chat.mount(this.visible, players.length);
  }
}
