import { button, el } from './dom.ts';
import { arrowKey, letterKey, namedKey, uiIcon, type Direction } from './icons.ts';
import { actionButton, keyLabel, type KeyAction, type KeyBindings } from './keys.ts';

const ARROW_KEYS: Readonly<Record<string, Direction>> = {
  ArrowLeft: 'left',
  ArrowRight: 'right',
  ArrowUp: 'up',
  ArrowDown: 'down',
};

/** The hint's groups: their actions, and how many of each one's keys fit. */
const KEY_GROUPS: readonly { label: string; actions: readonly KeyAction[]; show: number }[] = [
  { label: 'move', actions: ['left', 'up', 'down', 'right'], show: 1 },
  { label: 'jump', actions: ['jump'], show: 2 },
  { label: 'dash', actions: ['dash'], show: 2 },
];

export class Controls {
  readonly cardMuteButton = button('tool-btn', undefined, () => this.pressSound());
  readonly muteButton = button('topbar-icon', undefined, () => this.pressSound());
  readonly line = el('div', 'controls');
  /** Keycaps by the button they stand for, for the held-key highlight. */
  private readonly capsByButton = new Map<number, SVGSVGElement[]>();
  private soundBlocked = false;
  private readonly soundGroup: HTMLElement;
  private readonly soundLabel: HTMLElement;
  private readonly chatGroup: HTMLElement;
  private readonly pauseGroup: HTMLElement;
  private readonly pauseLabel: HTMLElement;
  /** The groups for the game's own controls, whose keys can change. */
  private readonly keyGroups = KEY_GROUPS.map(() => el('span', 'kgroup'));
  private keys: KeyBindings | null = null;
  private muted = false;
  /** Last button bitmask drawn; -1 so the first call always paints. */
  private heldBits = -1;

  constructor(
    private readonly onToggleMute: () => void,
    openChat: () => void,
    openPause: () => void,
  ) {
    const group = (
      label: string,
      aria: string,
      cap: SVGSVGElement,
      onClick: () => void,
    ): { root: HTMLElement; text: HTMLElement } => {
      const root = el('span', 'kgroup clickable');
      root.setAttribute('aria-label', aria);
      root.setAttribute('role', 'button');
      root.addEventListener('click', onClick);
      const text = el('span', 'klabel', label);
      root.append(cap, text);
      return { root, text };
    };

    const sound = group('sound', 'M to mute or unmute', letterKey('m'), () => this.pressSound());
    this.soundGroup = sound.root;
    this.soundLabel = sound.text;

    const chat = group('chat', 'T to open room chat', letterKey('t'), () => openChat());
    this.chatGroup = chat.root;

    const pause = group('pause', 'Escape to pause', namedKey('esc'), () => openPause());
    this.pauseGroup = pause.root;
    this.pauseLabel = pause.text;

    this.line.replaceChildren(...this.keyGroups, sound.root, chat.root, pause.root);
    this.setRoom(false);
    this.refreshControls();
  }

  /** In a room there is chat, and nothing pauses: Escape opens a menu. */
  setRoom(inRoom: boolean): void {
    this.chatGroup.classList.toggle('hidden', !inRoom);
    this.pauseLabel.textContent = inRoom ? 'menu' : 'pause';
    this.pauseGroup.setAttribute(
      'aria-label',
      inRoom ? 'Escape to open the menu' : 'Escape to pause',
    );
  }

  /** Shows the keys that play the game. */
  setKeys(keys: KeyBindings): void {
    if (keys === this.keys) return;
    this.keys = keys;
    this.capsByButton.clear();
    this.heldBits = -1;
    KEY_GROUPS.forEach(({ label, actions, show }, i) => {
      const names: string[] = [];
      const caps = actions.flatMap((action) => {
        const shown = keys[action].slice(0, show).map((code) => {
          names.push(keyLabel(code));
          return code in ARROW_KEYS ? arrowKey(ARROW_KEYS[code]) : namedKey(keyLabel(code));
        });
        this.capsByButton.set(actionButton(action), shown);
        return shown;
      });
      const group = this.keyGroups[i];
      group.setAttribute('aria-label', `${names.join(', ')} to ${label}`);
      group.replaceChildren(...caps, el('span', 'klabel', label));
    });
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

  setSound(muted: boolean, blocked: boolean): void {
    if (muted === this.muted && blocked === this.soundBlocked) return;
    this.muted = muted;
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
    this.onToggleMute();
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
    this.soundGroup.classList.toggle('off', silent);
    this.soundLabel.textContent = soundText;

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
}
