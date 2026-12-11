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
import { arrowKey, letterKey } from './icons.ts';
import { bestRun, formatAltitude, formatDuration, formatWhen, type RunRecord } from './runs.ts';

export type ScreenName = 'title' | 'invite' | 'connecting' | 'solo' | 'playing' | 'error';

/**
 * How far into the "play with friends" choice the title screen is.
 *
 * The landing screen offers three things and asks for nothing. Only once
 * someone has said how they want to play does it ask for what that needs -
 * a nickname either way, and a code for joining. Typing a code is the rare
 * path now that a share link opens its own screen, so keeping the field out
 * of the way until it is wanted costs almost nothing.
 */
type TitleStep = 'choose' | 'host' | 'join';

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
  onClearRuns(): void;
  onToggleMute(): void;
  onToggleGhosts(): void;
  onToggleNames(): void;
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
   * A room worth another attempt, if there is one. A wrong code is worth
   * retyping, and a host who closed their tab may well be back. Never set for
   * a host's own room: rejoining that as a client would reach nobody.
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

/** How many recent runs the title screen lists. */
const RUNS_SHOWN = 5;

function button(className: string, text: string, onClick: () => void): HTMLButtonElement {
  const node = el('button', className, text);
  node.type = 'button';
  node.addEventListener('click', onClick);
  return node;
}

export class Overlay {
  private readonly panel = el('div', 'overlay');
  private readonly titleView = el('div', 'screen');
  private readonly inviteView = el('div', 'screen');
  private readonly connectingView = el('div', 'screen');
  private readonly errorView = el('div', 'screen');

  private readonly nameInput = el('input', 'field');
  private readonly codeInput = el('input', 'field code');
  private readonly joinHint = el('p', 'hint');
  private readonly codeRow = el('label', 'row');
  private readonly chooseRow = el('div', 'row actions');
  private readonly actionsRow = el('div', 'row actions');
  private readonly confirmButton = button('primary', 'join room', () => this.confirm());
  private readonly runsView = el('div', 'runs');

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
  /** Tappable audio/ghost toggles for touch devices, where there is no keyboard. */
  private readonly topbarToggles = el('div', 'topbar-toggles');
  private readonly muteButton = button('tiny', 'sound', () => this.callbacks.onToggleMute());
  private readonly ghostsButton = button('tiny', 'ghosts', () => this.callbacks.onToggleGhosts());
  private readonly namesButton = button('tiny', 'names', () => this.callbacks.onToggleNames());
  private readonly noticeLine = el('div', 'notice');
  private readonly controlsLine = el('div', 'controls');
  /** Keycaps by the button they stand for, for the held-key highlight. */
  private readonly capsByButton = new Map<number, SVGSVGElement[]>();
  private readonly keyGroups = new Map<string, HTMLElement>();
  private soundLabel: HTMLElement | null = null;

  private screen: ScreenName = 'title';
  private titleStep: TitleStep = 'choose';
  /** The room the error screen's "try again" would rejoin, if any. */
  private retryCode: string | null = null;
  private muted = false;
  private showGhosts = true;
  private showNames = true;
  private touchMode = false;
  /** Last button bitmask drawn; -1 so the first call always paints. */
  private heldBits = -1;

  constructor(
    private readonly host: HTMLElement,
    private readonly topbar: HTMLElement,
    private readonly footer: HTMLElement,
    private readonly callbacks: OverlayCallbacks,
  ) {
    this.buildTitle();
    this.buildInvite();
    this.buildConnecting();
    this.buildError();
    this.buildControls();
    this.topbarToggles.append(this.ghostsButton, this.namesButton, this.muteButton);

    this.panel.append(this.titleView, this.inviteView, this.connectingView, this.errorView);
    this.host.append(this.panel);
    // The controls hint comes first, so the keys are always directly under the
    // canvas instead of after however much room and roster happens to be there.
    this.footer.replaceChildren(this.controlsLine, this.roomLine, this.roster, this.noticeLine);

    this.show('title');
  }

  // -- construction --------------------------------------------------------

  /**
   * Playing alone needs nothing but the button, so it sits at the top on its
   * own. Below the rule are the two ways to play together, and nothing else
   * until one of them is chosen.
   */
  private buildTitle(): void {
    const heading = el('h1', 'logo', 'celeste online');
    const sub = el('p', 'hint', 'climb the mountain, alone or together');

    const soloButton = button('primary', 'play solo', () => {
      this.callbacks.onSolo();
    });

    const rule = el('div', 'rule', 'play with friends');

    this.chooseRow.append(
      button('', 'host', () => this.setTitleStep('host')),
      button('', 'join', () => this.setTitleStep('join')),
    );

    this.buildIdentity();

    this.codeInput.type = 'text';
    this.codeInput.maxLength = CODE_LENGTH;
    this.codeInput.placeholder = 'room code';
    this.codeInput.setAttribute('aria-label', 'room code');
    this.codeInput.addEventListener('input', () => {
      this.codeInput.value = this.codeInput.value.toUpperCase();
      this.joinHint.textContent = '';
    });
    this.codeInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') this.confirm();
    });
    this.codeRow.append(el('span', 'label', 'code'), this.codeInput);

    this.actionsRow.append(
      this.confirmButton,
      button('', 'back', () => this.setTitleStep('choose')),
    );

    this.titleView.append(
      heading,
      sub,
      soloButton,
      rule,
      this.chooseRow,
      this.titleIdentity,
      this.codeRow,
      this.actionsRow,
      this.joinHint,
      this.runsView,
    );
  }

  /** Shows only what the chosen way of playing together actually needs. */
  private setTitleStep(step: TitleStep): void {
    this.titleStep = step;
    const choosing = step === 'choose';

    this.chooseRow.classList.toggle('hidden', !choosing);
    this.identityRow.classList.toggle('hidden', choosing);
    this.codeRow.classList.toggle('hidden', step !== 'join');
    this.actionsRow.classList.toggle('hidden', choosing);
    this.confirmButton.textContent = step === 'host' ? 'create room' : 'join room';
    this.joinHint.textContent = '';

    if (step === 'join') this.codeInput.focus();
    else if (step === 'host') this.nameInput.focus();
  }

  private confirm(): void {
    if (this.titleStep === 'host') this.callbacks.onHost(this.name);
    else if (this.titleStep === 'join') this.tryJoin();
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
      // On an invitation there is only one thing Enter can mean.
      if (this.screen === 'invite') this.tryJoin();
      else this.confirm();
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
      this.retryButton,
      button('', 'play solo', () => this.callbacks.onSolo()),
      button('', 'back', () => this.callbacks.onLeave()),
    );
    this.errorView.append(this.errorTitle, this.errorText, this.errorActions);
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
   * Draws the solo run history. Only the most recent few are listed - the
   * point is to see progress at a glance, not to scroll a log.
   */
  setRuns(runs: readonly RunRecord[]): void {
    this.runsView.replaceChildren();
    this.runsView.classList.toggle('hidden', runs.length === 0);
    if (runs.length === 0) return;

    const head = el('div', 'runs-head');
    head.append(
      el('span', '', `your runs (${runs.length})`),
      button('tiny', 'clear', () => this.callbacks.onClearRuns()),
    );
    this.runsView.append(head);

    const addRow = (run: RunRecord, className: string, when: string): void => {
      const row = el('div', className);
      row.append(
        el('span', 'run-alt', formatAltitude(run.level, run.completed)),
        el('span', 'run-time', formatDuration(run.seconds)),
        el('span', 'run-stat', `${run.deaths}✝`),
        el('span', 'run-stat', `${run.berries}✦`),
        el('span', 'run-when', when),
      );
      this.runsView.append(row);
    };

    const best = bestRun(runs);
    if (best) addRow(best, 'run best', 'best');
    for (const run of runs.slice(0, RUNS_SHOWN)) {
      addRow(run, 'run', formatWhen(run.startedAt));
    }
    if (runs.length > RUNS_SHOWN) {
      this.runsView.append(el('div', 'runs-more', `+${runs.length - RUNS_SHOWN} older`));
    }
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
      group('ghosts', 'ghosts', 'G to show or hide other players', [{ cap: letterKey('g') }], () =>
        this.callbacks.onToggleGhosts(),
      ),
      group('names', 'names', 'T to show or hide their names', [{ cap: letterKey('t') }], () =>
        this.callbacks.onToggleNames(),
      ),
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

  /** Dims the ghost and name keys when what they switch is off. */
  setToggles(options: { ghosts: boolean; names: boolean }): void {
    this.showGhosts = options.ghosts;
    this.showNames = options.names;
    this.refreshControls();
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

  /** The ghost keys only do something when there are other players. */
  private refreshControls(): void {
    const soundText = this.muted ? 'muted' : 'sound';
    this.keyGroups.get('sound')?.classList.toggle('off', this.muted);
    if (this.soundLabel) this.soundLabel.textContent = soundText;
    this.muteButton.textContent = soundText;
    this.muteButton.classList.toggle('off', this.muted);

    const together = this.screen === 'playing';
    this.keyGroups.get('ghosts')?.classList.toggle('hidden', !together);
    this.keyGroups.get('ghosts')?.classList.toggle('off', !this.showGhosts);
    this.keyGroups.get('names')?.classList.toggle('hidden', !together);
    this.keyGroups.get('names')?.classList.toggle('off', !this.showNames);

    this.ghostsButton.classList.toggle('hidden', !together);
    this.ghostsButton.classList.toggle('off', !this.showGhosts);
    this.namesButton.classList.toggle('hidden', !together);
    this.namesButton.classList.toggle('off', !this.showNames);
  }

  /** Collapses the footer when nothing inside it is shown (e.g. solo on phone). */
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
    this.screen = screen;
    const inGame = isInGame(screen);

    this.panel.classList.toggle('hidden', inGame);
    this.titleView.classList.toggle('hidden', screen !== 'title');
    this.inviteView.classList.toggle('hidden', screen !== 'invite');
    this.connectingView.classList.toggle('hidden', screen !== 'connecting');
    this.errorView.classList.toggle('hidden', screen !== 'error');
    // Shown while choosing as well as while playing: the keys are the clearest
    // explanation of the game anywhere in the UI, and hiding them until after
    // the first click left a new player to guess them.
    this.controlsLine.classList.toggle('hidden', screen === 'connecting' || screen === 'error');
    this.refreshControls();
    // One nickname field, moved to whichever screen is asking for it.
    if (screen === 'title') {
      this.titleIdentity.append(this.identityRow);
      this.setTitleStep('choose');
    } else if (screen === 'invite') {
      this.inviteIdentity.append(this.identityRow);
      this.identityRow.classList.remove('hidden');
    }
    // Left empty rather than hidden when there is nowhere to leave to: an empty
    // bar collapses, so the title screens keep the height for the mountain.
    this.topbar.replaceChildren(...(inGame ? [this.leaveButton, this.topbarToggles] : []));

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
