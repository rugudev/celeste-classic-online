/**
 * The DOM overlay: title, join, and the in-game player list.
 *
 * Built in code rather than written into index.html so that the markup and
 * the behaviour that depends on it stay in one place. Everything is plain
 * DOM - no framework, and nothing here knows about the network beyond the
 * callbacks it is handed.
 */

import { PICO8_PALETTE } from '../engine/palette.ts';
import { ghostColour } from '../ghosts/render.ts';
import { MAX_NAME_LENGTH } from '../net/protocol.ts';
import type { PeerView } from '../net/session.ts';
import { CODE_LENGTH, normaliseRoomCode } from '../net/transport.ts';
import { bestRun, formatAltitude, formatDuration, formatWhen, type RunRecord } from './runs.ts';

export type ScreenName = 'title' | 'connecting' | 'solo' | 'playing' | 'error';

/**
 * How far into the "play with friends" choice the title screen is. Asking for
 * a name or a room code before someone has said they want to play together is
 * noise, and the code is pure noise for hosting - a host is given one.
 */
type TitleStep = 'choose' | 'host' | 'join';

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
}

function hex(colourIndex: number): string {
  const rgb = PICO8_PALETTE[ghostColour(colourIndex)];
  return `#${rgb.toString(16).padStart(6, '0')}`;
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
  private readonly connectingView = el('div', 'screen');
  private readonly errorView = el('div', 'screen');

  private readonly nameInput = el('input', 'field');
  private readonly codeInput = el('input', 'field code');
  private readonly joinHint = el('p', 'hint');
  private readonly chooseRow = el('div', 'row actions');
  private readonly nameRow = el('label', 'row');
  private readonly codeRow = el('label', 'row');
  private readonly actionsRow = el('div', 'row actions');
  private readonly confirmButton = button('primary', 'join room', () => this.confirmTogether());
  private readonly runsView = el('div', 'runs');
  private readonly connectingText = el('p', 'big');
  private readonly errorText = el('p', 'big');

  private readonly roster = el('div', 'roster');
  private readonly roomLine = el('div', 'roomline');
  private readonly noticeLine = el('div', 'notice');
  private readonly controlsLine = el('div', 'controls');

  private screen: ScreenName = 'title';
  private titleStep: TitleStep = 'choose';
  private muted = false;

  constructor(
    private readonly host: HTMLElement,
    private readonly footer: HTMLElement,
    private readonly callbacks: OverlayCallbacks,
  ) {
    this.buildTitle();
    this.buildConnecting();
    this.buildError();

    this.panel.append(this.titleView, this.connectingView, this.errorView);
    this.host.append(this.panel);
    this.footer.replaceChildren(this.roomLine, this.roster, this.noticeLine, this.controlsLine);

    this.show('title');
  }

  // -- construction --------------------------------------------------------

  /**
   * Playing alone needs nothing but the button, so it sits at the top on its
   * own. Below the rule, nothing is asked for until someone has chosen to host
   * or to join - and then only what that choice actually needs.
   */
  private buildTitle(): void {
    const heading = el('h1', 'logo', 'celeste online');
    const sub = el('p', 'hint', 'climb the mountain, alone or together');

    const soloButton = button('primary', 'play solo', () => {
      this.callbacks.onSolo();
    });

    const rule = el('div', 'rule', 'play with friends');

    this.chooseRow.append(
      button('', 'host a room', () => this.setTitleStep('host')),
      button('', 'join a room', () => this.setTitleStep('join')),
    );

    this.nameInput.type = 'text';
    this.nameInput.maxLength = MAX_NAME_LENGTH;
    this.nameInput.placeholder = 'your name';
    this.nameInput.setAttribute('aria-label', 'your name');
    this.nameInput.addEventListener('input', () => this.callbacks.onNameChange(this.name));
    this.nameInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') this.confirmTogether();
    });
    this.nameRow.append(el('span', 'label', 'name'), this.nameInput);

    this.codeInput.type = 'text';
    this.codeInput.maxLength = CODE_LENGTH;
    this.codeInput.placeholder = 'room code';
    this.codeInput.setAttribute('aria-label', 'room code');
    this.codeInput.addEventListener('input', () => {
      this.codeInput.value = this.codeInput.value.toUpperCase();
      this.joinHint.textContent = '';
    });
    this.codeInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') this.confirmTogether();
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
      this.codeRow,
      this.nameRow,
      this.actionsRow,
      this.joinHint,
      this.runsView,
    );

    this.setTitleStep('choose');
  }

  /** Shows only the fields the chosen way of playing together needs. */
  private setTitleStep(step: TitleStep): void {
    this.titleStep = step;
    const choosing = step === 'choose';

    this.chooseRow.classList.toggle('hidden', !choosing);
    this.codeRow.classList.toggle('hidden', step !== 'join');
    this.nameRow.classList.toggle('hidden', choosing);
    this.actionsRow.classList.toggle('hidden', choosing);
    this.confirmButton.textContent = step === 'host' ? 'create room' : 'join room';
    this.joinHint.textContent = '';

    if (step === 'join') this.codeInput.focus();
    else if (step === 'host') this.nameInput.focus();
  }

  private confirmTogether(): void {
    if (this.titleStep === 'host') this.callbacks.onHost(this.name);
    else if (this.titleStep === 'join') this.tryJoin();
  }

  private buildConnecting(): void {
    this.connectingView.append(
      this.connectingText,
      button('', 'cancel', () => this.callbacks.onLeave()),
    );
  }

  private buildError(): void {
    this.errorView.append(
      el('h2', 'logo', 'disconnected'),
      this.errorText,
      button('primary', 'back', () => this.callbacks.onLeave()),
    );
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
   * Prefills the code from a shared link and opens the join step, so arriving
   * by link is one click. Without the step change the code would sit in a
   * field that is still hidden behind "join a room".
   */
  setCode(code: string): void {
    this.codeInput.value = code;
    if (this.screen === 'title') this.setTitleStep('join');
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

  /** Reflects the mute state in the footer's controls hint. */
  setMuted(muted: boolean): void {
    this.muted = muted;
    this.refreshControls();
  }

  /** The ghost keys only do something when there are other players. */
  private refreshControls(): void {
    const keys = ['arrows move', 'Z/C jump', 'X/V dash'];
    if (this.screen === 'playing') keys.push('G ghosts', 'T names');
    keys.push(this.muted ? 'M sound on' : 'M mute');
    this.controlsLine.textContent = keys.join(' · ');
  }

  /** Shows or clears a non-fatal notice in the footer while playing. */
  setNotice(text: string): void {
    this.noticeLine.textContent = text;
    this.noticeLine.classList.toggle('hidden', text.length === 0);
  }

  show(screen: ScreenName, detail = ''): void {
    this.screen = screen;
    const inGame = isInGame(screen);

    this.panel.classList.toggle('hidden', inGame);
    this.titleView.classList.toggle('hidden', screen !== 'title');
    this.connectingView.classList.toggle('hidden', screen !== 'connecting');
    this.errorView.classList.toggle('hidden', screen !== 'error');
    this.controlsLine.classList.toggle('hidden', !inGame);
    this.refreshControls();
    if (screen === 'title') this.setTitleStep('choose');
    if (screen === 'connecting') this.connectingText.textContent = detail || 'connecting...';
    if (screen === 'error') this.errorText.textContent = detail;
    if (!inGame) {
      this.roomLine.replaceChildren();
      this.roster.replaceChildren();
      this.setNotice('');
    }
  }

  get current(): ScreenName {
    return this.screen;
  }

  /** Whether the game is running and should be taking input. */
  get inGame(): boolean {
    return isInGame(this.screen);
  }

  /** The footer bar for a single-player run. */
  setSolo(): void {
    this.roomLine.replaceChildren(
      el('span', 'tag', 'solo'),
      button('tiny', 'leave', () => this.callbacks.onLeave()),
    );
  }

  /** The room code line, with a share link people can copy. */
  setRoom(code: string, mode: TransportMode): void {
    const query = mode === 'broadcast' ? '?transport=local' : '';
    const link = `${location.origin}${location.pathname}${query}#room=${code}`;

    let copyTimer: ReturnType<typeof setTimeout> | null = null;
    const copy = button('tiny', 'copy link', () => {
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

    this.roomLine.replaceChildren(
      el('span', '', 'room '),
      el('b', '', code),
      el('span', 'tag', mode === 'broadcast' ? 'local' : 'p2p'),
      copy,
      button('tiny', 'leave', () => this.callbacks.onLeave()),
    );
  }

  setRoster(players: readonly PeerView[]): void {
    const rows = players.map((player) => {
      const row = el('div', 'player');
      const dot = el('span', 'dot');
      dot.style.background = hex(player.colour);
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
      row.append(dot, name, tag, ping);
      return row;
    });
    this.roster.replaceChildren(...rows);
  }
}

/** Reads a `#room=CODE` share link, if there is one. */
export function roomCodeFromHash(hash: string = location.hash): string | null {
  const match = /[#&]room=([^&]+)/i.exec(hash);
  if (!match) return null;
  try {
    return normaliseRoomCode(decodeURIComponent(match[1]));
  } catch {
    return null;
  }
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
