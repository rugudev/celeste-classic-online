/**
 * The settings menu: a panel over the stage for the preferences that would
 * otherwise each want a button in the HUD.
 *
 * It holds no state of its own beyond what it is showing. Every change goes
 * straight out through `onChange`, and whoever owns the settings applies,
 * saves and (if it changed elsewhere, as mute does with the M key) hands the
 * new values back through `sync`.
 */

import { GHOST_OPACITIES, type GhostOpacity } from '../ghosts/render.ts';
import { button, el } from './dom.ts';
import { pixelText } from './icons.ts';
import type { Preferences } from './settings.ts';

/** Where the menu was opened from, which decides what it says about the game. */
export type MenuContext = 'title' | 'solo' | 'room';

export interface SettingsMenuCallbacks {
  onChange(patch: Partial<Preferences>): void;
  onClose(): void;
}

/**
 * A row of mutually exclusive buttons. Radios in all but looks: a segmented
 * control is one tap on a phone, where a select would be two and a native
 * radio is a target too small to hit.
 */
class Segmented<T> {
  readonly root = el('div', 'seg');
  private readonly buttons: { value: T; node: HTMLButtonElement }[] = [];

  constructor(
    label: string,
    options: readonly { value: T; text: string }[],
    onPick: (v: T) => void,
    blurOnPointer = false,
  ) {
    this.root.setAttribute('role', 'radiogroup');
    this.root.setAttribute('aria-label', label);
    for (const { value, text } of options) {
      const node = button('', text, () => onPick(value));
      node.setAttribute('role', 'radio');
      if (blurOnPointer) {
        // Clicking a live control beside the game must not trap arrow/enter keys.
        node.addEventListener('click', (e) => {
          if (e.detail > 0) node.blur();
        });
      }
      this.buttons.push({ value, node });
      this.root.append(node);
    }
  }

  set(value: T): void {
    for (const { value: v, node } of this.buttons) {
      node.setAttribute('aria-checked', String(v === value));
    }
  }

  setDisabled(disabled: boolean): void {
    for (const { node } of this.buttons) node.disabled = disabled;
  }
}

/**
 * Reusable preference controls, mounted either inside the live desktop side
 * console or inside the modal settings dialog on title/narrow/touch screens.
 */
export class SettingsControls {
  readonly root = el('div', 'settings-controls');
  private readonly playersHint = el('p', 'hint small');

  private readonly sound: Segmented<boolean>;
  private readonly volume = el('input', 'slider');
  private readonly volumeValue = el('span', 'value');
  private readonly ghosts: Segmented<boolean>;
  private readonly names: Segmented<boolean>;
  private readonly dashes: Segmented<boolean>;
  private readonly opacity: Segmented<GhostOpacity>;
  private readonly hints: Segmented<boolean>;
  private readonly race: Segmented<boolean>;

  constructor(
    onChange: (patch: Partial<Preferences>) => void,
    options: { blurOnPointer?: boolean; showTitleRace?: boolean } = {},
  ) {
    const blurOnPointer = options.blurOnPointer === true;
    const showTitleRace = options.showTitleRace !== false;

    const onOff = [
      { value: true, text: 'on' },
      { value: false, text: 'off' },
    ] as const;
    const showHide = [
      { value: true, text: 'show' },
      { value: false, text: 'hide' },
    ] as const;

    this.sound = new Segmented('sound', onOff, (on) => onChange({ muted: !on }), blurOnPointer);
    this.ghosts = new Segmented(
      'other players',
      showHide,
      (v) => onChange({ showGhosts: v }),
      blurOnPointer,
    );
    this.names = new Segmented(
      'name tags',
      showHide,
      (v) => onChange({ showNames: v }),
      blurOnPointer,
    );
    this.dashes = new Segmented(
      'dash effects',
      onOff,
      (v) => onChange({ dashEffects: v }),
      blurOnPointer,
    );
    this.opacity = new Segmented(
      'ghost opacity',
      GHOST_OPACITIES.map((value) => ({ value, text: `${value}%` })),
      (v) => onChange({ ghostOpacity: v }),
      blurOnPointer,
    );
    this.hints = new Segmented(
      'room hints',
      showHide,
      (v) => onChange({ roomHints: v }),
      blurOnPointer,
    );
    this.race = new Segmented(
      'title screen race',
      [
        { value: true, text: 'moving' },
        { value: false, text: 'still' },
      ],
      (v) => onChange({ titleRace: v }),
      blurOnPointer,
    );

    this.volume.type = 'range';
    this.volume.min = '0';
    this.volume.max = '100';
    this.volume.step = '5';
    this.volume.setAttribute('aria-label', 'volume');
    this.volume.addEventListener('input', () => {
      const volume = Number(this.volume.value) / 100;
      this.volumeValue.textContent = `${this.volume.value}%`;
      onChange({ volume });
    });
    if (blurOnPointer) {
      // A focused range slider eats arrow keys via isEditableTarget, so hand
      // focus back to the game as soon as a pointer drag finishes.
      this.volume.addEventListener('pointerup', () => this.volume.blur());
      this.volume.addEventListener('change', () => this.volume.blur());
    }

    const row = (label: string, ...control: HTMLElement[]): HTMLElement => {
      const node = el('div', 'row');
      node.append(el('span', 'label', label), ...control);
      return node;
    };

    this.root.append(
      el('div', 'rule', 'sound'),
      row('sound', this.sound.root),
      row('volume', this.volume, this.volumeValue),
      el('div', 'rule', 'other players'),
      row('players', this.ghosts.root),
      row('names', this.names.root),
      row('dashes', this.dashes.root),
      row('opacity', this.opacity.root),
      row('hints', this.hints.root),
      this.playersHint,
    );
    if (showTitleRace) {
      this.root.append(el('div', 'rule', 'title screen'), row('race', this.race.root));
    }
  }

  setSoloHint(solo: boolean): void {
    this.playersHint.textContent = solo ? 'these apply when you play with friends' : '';
  }

  focusFirst(): void {
    this.root.querySelector<HTMLButtonElement>('button[aria-checked="true"]')?.focus();
  }

  /** Shows the given values, e.g. after mute was toggled from the keyboard. */
  sync(prefs: Readonly<Preferences>): void {
    this.sound.set(!prefs.muted);
    const percent = Math.round(prefs.volume * 100);
    this.volume.value = String(percent);
    this.volumeValue.textContent = `${percent}%`;
    this.volume.disabled = prefs.muted;

    this.ghosts.set(prefs.showGhosts);
    this.names.set(prefs.showNames);
    this.dashes.set(prefs.dashEffects);
    this.opacity.set(prefs.ghostOpacity);
    this.hints.set(prefs.roomHints);
    this.race.set(prefs.titleRace);
    // Nothing to tune about players who are not being drawn - and nothing to
    // explain about them either, which is what the hints are for.
    for (const control of [this.names, this.dashes, this.opacity, this.hints]) {
      control.setDisabled(!prefs.showGhosts);
    }
  }
}

export class SettingsMenu {
  private readonly root = el('div', 'overlay settings-overlay hidden');
  private readonly panel = el('div', 'screen settings');
  private readonly status = el('p', 'hint');
  private readonly controls: SettingsControls;

  private opened = false;
  /** Focus before opening, so closing hands it back. */
  private returnFocus: HTMLElement | null = null;

  constructor(
    host: HTMLElement,
    private readonly callbacks: SettingsMenuCallbacks,
  ) {
    this.controls = new SettingsControls((patch) => this.callbacks.onChange(patch));

    const heading = el('h2', 'modal-heading');
    heading.append(el('span', 'sr-only', 'settings'), pixelText('settings', 3));

    const done = button('primary modal-cta', 'DONE', () => this.callbacks.onClose());

    this.panel.setAttribute('role', 'dialog');
    this.panel.setAttribute('aria-modal', 'true');
    this.panel.setAttribute('aria-label', 'settings');
    this.panel.append(heading, this.status, this.controls.root, done);

    this.root.append(this.panel);
    // A click on the dimmed backdrop, outside the panel, closes the menu.
    this.root.addEventListener('click', (e) => {
      if (e.target === this.root) this.callbacks.onClose();
    });
    host.append(this.root);
  }

  get isOpen(): boolean {
    return this.opened;
  }

  open(prefs: Readonly<Preferences>, context: MenuContext): void {
    this.sync(prefs);
    this.status.textContent =
      context === 'solo'
        ? 'paused'
        : context === 'room'
          ? 'the climb carries on while this is open'
          : '';
    this.controls.setSoloHint(context === 'solo');

    if (!this.opened) {
      const active = document.activeElement;
      this.returnFocus = active instanceof HTMLElement ? active : null;
    }
    this.opened = true;
    this.root.classList.remove('hidden');
    this.controls.focusFirst();
  }

  close(): void {
    if (!this.opened) return;
    this.opened = false;
    this.root.classList.add('hidden');
    const back = this.returnFocus;
    this.returnFocus = null;
    if (back?.isConnected) back.focus();
  }

  /** Shows the given values, e.g. after mute was toggled from the keyboard. */
  sync(prefs: Readonly<Preferences>): void {
    this.controls.sync(prefs);
  }
}
