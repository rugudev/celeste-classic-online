import { BTN_DASH, BTN_DOWN, BTN_JUMP, BTN_LEFT, BTN_RIGHT, BTN_UP } from '../engine/input.ts';
import { button, el } from './dom.ts';
import { arrowKey, letterKey, uiIcon } from './icons.ts';

export class Controls {
  readonly cardMuteButton = button('tool-btn', undefined, () => this.pressSound());
  readonly muteButton = button('topbar-icon', undefined, () => this.pressSound());
  readonly line = el('div', 'controls');
  /** Keycaps by the button they stand for, for the held-key highlight. */
  private readonly capsByButton = new Map<number, SVGSVGElement[]>();
  private soundBlocked = false;
  private readonly soundGroup: HTMLElement;
  private readonly soundLabel: HTMLElement;
  readonly chatGroup: HTMLElement;
  private muted = false;
  /** Last button bitmask drawn; -1 so the first call always paints. */
  private heldBits = -1;

  constructor(
    private readonly onToggleMute: () => void,
    openChat: () => void,
  ) {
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

    const chat = group('chat', 'T to open room chat', [{ cap: letterKey('t') }], () => openChat());
    this.chatGroup = chat.root;
    chat.root.classList.add('hidden');

    this.line.replaceChildren(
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
    this.refreshControls();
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
