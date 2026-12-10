/**
 * The DOM overlay: title, join, and the in-game player list.
 *
 * Built in code rather than written into index.html so that the markup and
 * the behaviour that depends on it stay in one place. Everything is plain
 * DOM - no framework, and nothing here knows about the network beyond the
 * callbacks it is handed.
 */

import { PICO8_PALETTE } from '../engine/palette.ts';
import { ghostColour, GHOST_COLOURS, normaliseColourIndex } from '../ghosts/render.ts';
import { MAX_NAME_LENGTH } from '../net/protocol.ts';
import type { PeerView } from '../net/session.ts';
import { CODE_LENGTH, normaliseRoomCode } from '../net/transport.ts';

export type ScreenName = 'title' | 'connecting' | 'playing' | 'error';
export type TransportMode = 'trystero' | 'broadcast';

export interface OverlayCallbacks {
  onHost(name: string, colour: number, mode: TransportMode): void;
  onJoin(code: string, name: string, colour: number, mode: TransportMode): void;
  onLeave(): void;
  onIdentityChange(name: string, colour: number): void;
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

function controlsText(muted: boolean): string {
  const sound = muted ? 'M sound on' : 'M mute';
  return `arrows move · Z/C jump · X/V dash · G ghosts · T names · ${sound}`;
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
  private readonly connectingView = el('div', 'screen');
  private readonly errorView = el('div', 'screen');

  private readonly nameInput = el('input', 'field');
  private readonly codeInput = el('input', 'field code');
  private readonly swatches = el('div', 'swatches');
  private readonly modes = el('div', 'modes');
  private readonly joinHint = el('p', 'hint');
  private readonly connectingText = el('p', 'big');
  private readonly errorText = el('p', 'big');

  private readonly roster = el('div', 'roster');
  private readonly roomLine = el('div', 'roomline');
  private readonly noticeLine = el('div', 'notice');
  private readonly controlsLine = el('div', 'controls', controlsText(false));

  private colour = 0;
  private mode: TransportMode = 'trystero';
  private screen: ScreenName = 'title';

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

  private buildTitle(): void {
    const heading = el('h1', 'logo', 'celeste online');
    const sub = el('p', 'hint', 'race your friends through the mountain');

    this.nameInput.type = 'text';
    this.nameInput.maxLength = MAX_NAME_LENGTH;
    this.nameInput.placeholder = 'your name';
    this.nameInput.setAttribute('aria-label', 'your name');
    this.nameInput.addEventListener('input', () => this.emitIdentity());

    const nameRow = el('label', 'row');
    nameRow.append(el('span', 'label', 'name'), this.nameInput);

    const colourRow = el('div', 'row');
    colourRow.append(el('span', 'label', 'colour'), this.swatches);
    this.buildSwatches();

    const modeRow = el('div', 'row');
    modeRow.append(el('span', 'label', 'network'), this.modes);
    this.buildModes();

    const hostButton = button('primary', 'host a room', () => {
      this.callbacks.onHost(this.name, this.colour, this.mode);
    });

    this.codeInput.type = 'text';
    this.codeInput.maxLength = CODE_LENGTH;
    this.codeInput.placeholder = 'code';
    this.codeInput.setAttribute('aria-label', 'room code');
    this.codeInput.addEventListener('input', () => {
      this.codeInput.value = this.codeInput.value.toUpperCase();
      this.joinHint.textContent = '';
    });
    this.codeInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') this.tryJoin();
    });

    const joinRow = el('div', 'row join');
    joinRow.append(
      this.codeInput,
      button('', 'join', () => this.tryJoin()),
    );

    this.titleView.append(
      heading,
      sub,
      nameRow,
      colourRow,
      modeRow,
      hostButton,
      joinRow,
      this.joinHint,
    );
  }

  private buildModes(): void {
    const entries: { id: TransportMode; label: string; title: string }[] = [
      { id: 'trystero', label: 'online (p2p)', title: 'WebRTC via public Nostr relays' },
      { id: 'broadcast', label: 'local tabs', title: 'Offline multi-tab via BroadcastChannel' },
    ];
    for (const entry of entries) {
      const btn = button('mode', entry.label, () => {
        this.mode = entry.id;
        this.refreshModes();
      });
      btn.dataset.mode = entry.id;
      btn.title = entry.title;
      this.modes.append(btn);
    }
    this.refreshModes();
  }

  private refreshModes(): void {
    for (const child of this.modes.children) {
      const btn = child as HTMLButtonElement;
      btn.classList.toggle('chosen', btn.dataset.mode === this.mode);
    }
  }

  private buildSwatches(): void {
    GHOST_COLOURS.forEach((_, index) => {
      const btn = button('swatch', '', () => {
        this.colour = index;
        this.refreshSwatches();
        this.emitIdentity();
      });
      btn.style.background = hex(index);
      btn.title = `colour ${index + 1}`;
      btn.setAttribute('aria-label', `colour ${index + 1}`);
      this.swatches.append(btn);
    });
    this.refreshSwatches();
  }

  private refreshSwatches(): void {
    [...this.swatches.children].forEach((child, index) => {
      child.classList.toggle('chosen', index === this.colour);
    });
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
    this.callbacks.onJoin(code, this.name, this.colour, this.mode);
  }

  private emitIdentity(): void {
    this.callbacks.onIdentityChange(this.name, this.colour);
  }

  // -- state ---------------------------------------------------------------

  get name(): string {
    return this.nameInput.value.trim();
  }

  setIdentity(name: string, colour: number): void {
    this.nameInput.value = name;
    this.colour = normaliseColourIndex(colour);
    this.refreshSwatches();
  }

  /** Prefills the code from a shared link, so joining is one click. */
  setCode(code: string): void {
    this.codeInput.value = code;
  }

  setMode(mode: TransportMode): void {
    this.mode = mode;
    this.refreshModes();
  }

  /** Reflects the mute state in the footer's controls hint. */
  setMuted(muted: boolean): void {
    this.controlsLine.textContent = controlsText(muted);
  }

  /** Shows or clears a non-fatal notice in the footer while playing. */
  setNotice(text: string): void {
    this.noticeLine.textContent = text;
    this.noticeLine.classList.toggle('hidden', text.length === 0);
  }

  show(screen: ScreenName, detail = ''): void {
    this.screen = screen;
    this.panel.classList.toggle('hidden', screen === 'playing');
    this.titleView.classList.toggle('hidden', screen !== 'title');
    this.connectingView.classList.toggle('hidden', screen !== 'connecting');
    this.errorView.classList.toggle('hidden', screen !== 'error');
    this.controlsLine.classList.toggle('hidden', screen !== 'playing');
    if (screen === 'connecting') this.connectingText.textContent = detail || 'connecting...';
    if (screen === 'error') this.errorText.textContent = detail;
    if (screen !== 'playing') {
      this.roomLine.replaceChildren();
      this.roster.replaceChildren();
      this.setNotice('');
    }
  }

  get current(): ScreenName {
    return this.screen;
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

/** Reads `?transport=local` / `?transport=broadcast` from the query string. */
export function transportModeFromSearch(search: string = location.search): TransportMode {
  const params = new URLSearchParams(search);
  const raw = params.get('transport')?.toLowerCase();
  if (raw === 'local' || raw === 'broadcast' || params.has('local')) return 'broadcast';
  return 'trystero';
}
