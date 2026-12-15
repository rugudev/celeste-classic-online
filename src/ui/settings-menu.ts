/**
 * The settings menu: a panel over the stage for the preferences that would
 * otherwise each want a button in the HUD.
 *
 * It holds no state of its own beyond what it is showing. Every change goes
 * straight out through `onChange`, and whoever owns the settings applies,
 * saves and (if it changed elsewhere, as mute does with the M key) hands the
 * new values back through `sync`.
 */

import { button, el } from './dom.ts';
import { pixelText, uiIcon } from './icons.ts';
import {
  blitPreviewFrame,
  type SettingPreviewKey,
  type SettingPreviewSpec,
  type SettingsPreviewBank,
} from './settings-preview.ts';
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

/** Animation step duration for multi-frame visual previews (dashes). */
const PREVIEW_FRAME_MS = 240;

interface PreviewView {
  readonly root: HTMLElement;
  readonly title: HTMLElement;
  readonly desc: HTMLElement;
  readonly onWrap: HTMLElement;
  readonly offWrap: HTMLElement;
  readonly onCanvas: HTMLCanvasElement;
  readonly offCanvas: HTMLCanvasElement;
  readonly onCap: HTMLElement;
  readonly offCap: HTMLElement;
  readonly onBadge: HTMLElement;
  readonly offBadge: HTMLElement;
}

function buildPreviewView(className: string): PreviewView {
  const root = el('div', className);
  const title = el('div', 'pop-title');
  const desc = el('p', 'pop-desc');
  const pair = el('div', 'pop-pair');

  const makeSide = (): {
    wrap: HTMLElement;
    canvas: HTMLCanvasElement;
    cap: HTMLElement;
    badge: HTMLElement;
  } => {
    const wrap = el('div', 'pop-frame');
    const canvas = el('canvas', 'pop-canvas');
    const capRow = el('div', 'pop-cap');
    const cap = el('span');
    const badge = el('span', 'pop-badge', 'ON');
    capRow.append(cap, badge);
    wrap.append(canvas, capRow);
    return { wrap, canvas, cap, badge };
  };

  const onSide = makeSide();
  const offSide = makeSide();
  pair.append(onSide.wrap, offSide.wrap);
  root.append(title, desc, pair);

  return {
    root,
    title,
    desc,
    onWrap: onSide.wrap,
    offWrap: offSide.wrap,
    onCanvas: onSide.canvas,
    offCanvas: offSide.canvas,
    onCap: onSide.cap,
    offCap: offSide.cap,
    onBadge: onSide.badge,
    offBadge: offSide.badge,
  };
}

function paintPreviewView(
  view: PreviewView,
  spec: SettingPreviewSpec,
  isOn: boolean,
  frameIndex: number,
): void {
  view.title.textContent = spec.title;
  view.desc.textContent = spec.description;
  view.onCap.textContent = spec.onLabel;
  view.offCap.textContent = spec.offLabel;
  view.onWrap.classList.toggle('active', isOn);
  view.offWrap.classList.toggle('active', !isOn);
  view.onBadge.classList.toggle('hidden', !isOn);
  view.offBadge.classList.toggle('hidden', isOn);
  blitPreviewFrame(view.onCanvas, spec.onFrames[frameIndex % spec.onFrames.length]);
  blitPreviewFrame(view.offCanvas, spec.offFrames[frameIndex % spec.offFrames.length]);
}

function isSettingOn(prefs: Readonly<Preferences>, key: SettingPreviewKey): boolean {
  switch (key) {
    case 'players':
      return prefs.showGhosts;
    case 'names':
      return prefs.showNames;
    case 'dashes':
      return prefs.dashEffects;
    case 'hints':
      return prefs.roomHints;
  }
}

/**
 * Reusable preference controls, mounted either inside the live desktop side
 * console or inside the modal settings dialog on title/narrow/touch screens.
 */
export class SettingsControls {
  readonly root = el('div', 'settings-controls');
  private readonly playersHint = el('p', 'hint small');

  private readonly muteBtn: HTMLButtonElement;
  private readonly volume = el('input', 'slider');
  private readonly volumeValue = el('span', 'value');
  private readonly ghosts: Segmented<boolean>;
  private readonly names: Segmented<boolean>;
  private readonly dashes: Segmented<boolean>;
  private readonly hints: Segmented<boolean>;

  private readonly previews: SettingsPreviewBank | null;
  private readonly infoButtons = new Map<SettingPreviewKey, HTMLButtonElement>();
  private readonly infoRows = new Map<SettingPreviewKey, HTMLElement>();
  private lastPrefs: Readonly<Preferences> | null = null;

  /** Floating hover/focus card mounted on document.body so overflow never clips it. */
  private popover: PreviewView | null = null;
  /** Inline drawer mounted below a row on touch screens (no hover). */
  private inlineDrawer: PreviewView | null = null;
  private activeKey: SettingPreviewKey | null = null;
  private activeAnchor: HTMLButtonElement | null = null;
  private activeMode: 'float' | 'inline' | null = null;
  private animFrame = 0;
  private animTimer: ReturnType<typeof setInterval> | null = null;

  constructor(
    onChange: (patch: Partial<Preferences>) => void,
    options: {
      blurOnPointer?: boolean;
      previews?: SettingsPreviewBank;
    } = {},
  ) {
    const blurOnPointer = options.blurOnPointer === true;
    this.previews = options.previews ?? null;

    const onOff = [
      { value: true, text: 'on' },
      { value: false, text: 'off' },
    ] as const;
    const showHide = [
      { value: true, text: 'show' },
      { value: false, text: 'hide' },
    ] as const;

    this.muteBtn = button('mute-btn', undefined, () => {
      const muted = this.lastPrefs?.muted ?? false;
      const volume = this.lastPrefs?.volume ?? 1;
      if (muted) {
        onChange({ muted: false, ...(volume === 0 ? { volume: 1 } : {}) });
      } else if (volume === 0) {
        onChange({ volume: 1 });
      } else {
        onChange({ muted: true });
      }
    });
    this.muteBtn.append(uiIcon('soundOn', 2));
    if (blurOnPointer) {
      this.muteBtn.addEventListener('click', (e) => {
        if (e.detail > 0) this.muteBtn.blur();
      });
    }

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
    this.hints = new Segmented(
      'room hints',
      showHide,
      (v) => onChange({ roomHints: v }),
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
      const unmute = this.lastPrefs?.muted === true && volume > 0;
      onChange({ volume, ...(unmute ? { muted: false } : {}) });
    });
    if (blurOnPointer) {
      // A focused range slider eats arrow keys via isEditableTarget, so hand
      // focus back to the game as soon as a pointer drag finishes.
      this.volume.addEventListener('pointerup', () => this.volume.blur());
      this.volume.addEventListener('change', () => this.volume.blur());
    }

    const row = (
      label: string,
      infoKey: SettingPreviewKey | null,
      ...control: HTMLElement[]
    ): HTMLElement => {
      const wrap = el('div', 'settings-row-wrap');
      const node = el('div', 'row');
      const labelGroup = el('span', 'label-group');
      labelGroup.append(el('span', 'label', label));

      if (infoKey && this.previews) {
        const infoBtn = button('info-btn', undefined, () => {
          if (this.isTouch()) {
            if (this.activeMode === 'inline' && this.activeKey === infoKey) this.hidePreview();
            else this.showInline(infoKey, infoBtn);
          } else if (this.activeMode === 'float' && this.activeKey === infoKey) {
            this.hidePreview();
          } else {
            this.showFloating(infoKey, infoBtn);
          }
        });
        infoBtn.setAttribute('aria-label', `About ${label} setting`);
        infoBtn.append(uiIcon('info', 1));

        infoBtn.addEventListener('mouseenter', () => {
          if (!this.isTouch()) this.showFloating(infoKey, infoBtn);
        });
        infoBtn.addEventListener('mouseleave', () => {
          if (this.activeMode === 'float' && this.activeKey === infoKey) this.hidePreview();
        });
        infoBtn.addEventListener('focus', () => {
          if (!this.isTouch()) this.showFloating(infoKey, infoBtn);
        });
        infoBtn.addEventListener('blur', () => {
          if (this.activeMode === 'float' && this.activeKey === infoKey) this.hidePreview();
        });
        if (blurOnPointer) {
          infoBtn.addEventListener('click', (e) => {
            if (e.detail > 0) infoBtn.blur();
          });
        }

        this.infoButtons.set(infoKey, infoBtn);
        this.infoRows.set(infoKey, wrap);
        labelGroup.append(infoBtn);
      }

      node.append(labelGroup, ...control);
      wrap.append(node);
      return wrap;
    };

    const soundRow = el('div', 'row sound-row');
    soundRow.append(this.muteBtn, this.volume, this.volumeValue);

    this.root.append(
      el('div', 'rule', 'sound'),
      soundRow,
      el('div', 'rule', 'other players'),
      row('players', 'players', this.ghosts.root),
      row('names', 'names', this.names.root),
      row('dashes', 'dashes', this.dashes.root),
      row('hints', 'hints', this.hints.root),
      this.playersHint,
    );
  }

  private isTouch(): boolean {
    return document.body.classList.contains('touch-mode');
  }

  private ensurePopover(): PreviewView {
    if (!this.popover) {
      this.popover = buildPreviewView('settings-popover');
      this.popover.root.setAttribute('role', 'tooltip');
      document.body.append(this.popover.root);
    }
    return this.popover;
  }

  private positionPopover(popoverEl: HTMLElement, anchor: HTMLButtonElement): void {
    const pad = 12;
    const gap = 12;
    const popW = popoverEl.offsetWidth || 304;
    const popH = popoverEl.offsetHeight || 200;
    const anchorRect = anchor.getBoundingClientRect();
    const panelRect = (
      anchor.closest('.game-console, .screen') ?? this.root
    ).getBoundingClientRect();

    let left = panelRect.right + gap;
    let top = anchorRect.top + anchorRect.height / 2 - popH / 2;

    if (left + popW > window.innerWidth - pad) {
      const flippedLeft = panelRect.left - gap - popW;
      if (flippedLeft >= pad) {
        left = flippedLeft;
      } else {
        // Narrow viewport: place centered above or below the row.
        left = Math.max(pad, Math.min(window.innerWidth - popW - pad, panelRect.left));
        top =
          anchorRect.bottom + gap + popH <= window.innerHeight - pad
            ? anchorRect.bottom + gap
            : anchorRect.top - gap - popH;
      }
    }

    top = Math.max(pad, Math.min(window.innerHeight - popH - pad, top));
    popoverEl.style.left = `${Math.round(left)}px`;
    popoverEl.style.top = `${Math.round(top)}px`;
  }

  private showFloating(key: SettingPreviewKey, anchor: HTMLButtonElement): void {
    if (!this.previews) return;
    this.clearInline();
    this.stopAnimation();

    const pop = this.ensurePopover();
    this.activeKey = key;
    this.activeAnchor = anchor;
    this.activeMode = 'float';
    this.animFrame = 0;

    this.syncInfoButtonStates();
    this.renderActivePreview(pop);
    pop.root.classList.add('visible');
    this.positionPopover(pop.root, anchor);
    this.startAnimationIfNeeded(pop);
  }

  private showInline(key: SettingPreviewKey, anchor: HTMLButtonElement): void {
    if (!this.previews) return;
    this.popover?.root.classList.remove('visible');
    this.clearInline();
    this.stopAnimation();

    const rowWrap = this.infoRows.get(key);
    if (!rowWrap) return;

    const drawer = buildPreviewView('settings-inline-preview');
    this.inlineDrawer = drawer;
    this.activeKey = key;
    this.activeAnchor = anchor;
    this.activeMode = 'inline';
    this.animFrame = 0;

    this.syncInfoButtonStates();
    this.renderActivePreview(drawer);
    rowWrap.append(drawer.root);
    this.startAnimationIfNeeded(drawer);
  }

  private renderActivePreview(view: PreviewView): void {
    if (!this.previews || !this.activeKey) return;
    const spec = this.previews.get(this.activeKey);
    const on = this.lastPrefs ? isSettingOn(this.lastPrefs, this.activeKey) : true;
    paintPreviewView(view, spec, on, this.animFrame);
  }

  private startAnimationIfNeeded(view: PreviewView): void {
    if (!this.previews || !this.activeKey) return;
    const spec = this.previews.get(this.activeKey);
    if (spec.onFrames.length <= 1 && spec.offFrames.length <= 1) return;
    this.animTimer = setInterval(() => {
      this.animFrame += 1;
      this.renderActivePreview(view);
    }, PREVIEW_FRAME_MS);
  }

  private stopAnimation(): void {
    if (this.animTimer !== null) {
      clearInterval(this.animTimer);
      this.animTimer = null;
    }
  }

  private clearInline(): void {
    this.inlineDrawer?.root.remove();
    this.inlineDrawer = null;
  }

  private syncInfoButtonStates(): void {
    for (const [key, btn] of this.infoButtons) {
      const open = this.activeKey === key && this.activeMode !== null;
      btn.classList.toggle('active', open);
      btn.setAttribute('aria-expanded', String(open));
    }
  }

  /** Closes any open hover popover or inline preview drawer. */
  hidePreview(): void {
    this.stopAnimation();
    this.popover?.root.classList.remove('visible');
    this.clearInline();
    this.activeKey = null;
    this.activeAnchor = null;
    this.activeMode = null;
    this.syncInfoButtonStates();
  }

  setSoloHint(solo: boolean): void {
    this.playersHint.textContent = solo ? 'these apply when you play with friends' : '';
  }

  focusFirst(): void {
    this.muteBtn.focus();
  }

  /** Shows the given values, e.g. after mute was toggled from the keyboard. */
  sync(prefs: Readonly<Preferences>): void {
    this.lastPrefs = { ...prefs };
    const percent = Math.round(prefs.volume * 100);
    const silent = prefs.muted || percent === 0;
    const muteLabel = silent ? 'Unmute sound' : 'Mute sound';
    this.muteBtn.replaceChildren(uiIcon(silent ? 'soundOff' : 'soundOn', 2));
    this.muteBtn.classList.toggle('off', silent);
    this.muteBtn.setAttribute('aria-pressed', String(silent));
    this.muteBtn.setAttribute('aria-label', muteLabel);
    this.muteBtn.title = `${muteLabel} (M)`;

    this.volume.value = String(percent);
    this.volume.classList.toggle('muted', prefs.muted);
    this.volumeValue.textContent = `${percent}%`;
    this.volumeValue.classList.toggle('muted', prefs.muted);

    this.ghosts.set(prefs.showGhosts);
    this.names.set(prefs.showNames);
    this.dashes.set(prefs.dashEffects);
    this.hints.set(prefs.roomHints);
    // Nothing to tune about players who are not being drawn - and nothing to
    // explain about them either, which is what the hints are for.
    for (const control of [this.names, this.dashes, this.hints]) {
      control.setDisabled(!prefs.showGhosts);
    }

    // Keep any visible preview's active highlight synced with the new values.
    if (this.activeMode === 'float' && this.popover && this.activeAnchor) {
      this.renderActivePreview(this.popover);
    } else if (this.activeMode === 'inline' && this.inlineDrawer) {
      this.renderActivePreview(this.inlineDrawer);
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
    previews?: SettingsPreviewBank,
  ) {
    this.controls = new SettingsControls((patch) => this.callbacks.onChange(patch), {
      ...(previews ? { previews } : {}),
    });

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
    this.controls.hidePreview();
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
