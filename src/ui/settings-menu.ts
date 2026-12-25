/**
 * The settings menu: a panel over the landing page or a climb, for the preferences that would
 * otherwise each want a button in the HUD.
 *
 * It holds no state of its own beyond what it is showing. Every change goes
 * straight out through `onChange`, and whoever owns the settings applies,
 * saves and (if it changed elsewhere, as mute does with the M key) hands the
 * new values back through `sync`.
 */

import { button, el } from './dom.ts';
import { pixelText, uiIcon } from './icons.ts';
import { KeySettings } from './key-settings.ts';
import { motion } from './motion.ts';
import {
  blitPreviewFrame,
  type SettingPreviewKey,
  type SettingPreviewSpec,
  type SettingsPreviewBank,
} from './settings-preview.ts';
import { type Preferences, isSilent, toggleSound, DEFAULT_PREFERENCES } from './settings.ts';

export interface SettingsMenuCallbacks {
  onChange(patch: Partial<Preferences>): void;
  onClose(): void;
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

const PLAYER_SETTINGS = {
  players: { key: 'showGhosts', label: 'climbers' },
  names: { key: 'showNames', label: 'name tags' },
  dashes: { key: 'dashEffects', label: 'dash effects' },
  hints: { key: 'roomHints', label: 'room hints' },
} as const satisfies Record<SettingPreviewKey, { key: keyof Preferences; label: string }>;

/**
 * The preference controls inside the settings menu.
 */
export class SettingsControls {
  readonly root = el('div', 'settings-controls');
  /** What you see of the others in a room: nothing a solo climb needs. */
  private readonly players = el('div', 'settings-players');

  private readonly muteBtn: HTMLButtonElement;
  private readonly volume = el('input', 'slider');
  private readonly volumeValue = el('span', 'value');
  private readonly controls = new Map<SettingPreviewKey, HTMLButtonElement>();
  private readonly animations: HTMLButtonElement;
  /** Why the animations are off, if it was not the player who turned them off. */
  private readonly animationsNote = el('p', 'settings-note');
  private readonly keys: KeySettings;
  private readonly previews: SettingsPreviewBank | null;
  private readonly infoButtons = new Map<SettingPreviewKey, HTMLButtonElement>();
  private lastPrefs: Readonly<Preferences> = DEFAULT_PREFERENCES;

  /** Floating hover/focus card mounted on document.body so overflow never clips it. */
  private popover: PreviewView | null = null;
  /** Inline drawer mounted below the switches on touch screens (no hover). */
  private inlineDrawer: PreviewView | null = null;
  private activeKey: SettingPreviewKey | null = null;
  private activeMode: 'float' | 'inline' | null = null;
  private animFrame = 0;
  private animTimer: ReturnType<typeof setInterval> | null = null;

  constructor(
    onChange: (patch: Partial<Preferences>) => void,
    options: {
      previews?: SettingsPreviewBank;
    } = {},
  ) {
    this.previews = options.previews ?? null;

    this.muteBtn = button('mute-btn', undefined, () => onChange(toggleSound(this.lastPrefs)));
    this.muteBtn.append(uiIcon('soundOn', 2));

    this.volume.type = 'range';
    this.volume.min = '0';
    this.volume.max = '100';
    this.volume.step = '5';
    this.volume.setAttribute('aria-label', 'volume');
    this.volume.addEventListener('input', () => {
      const volume = Number(this.volume.value) / 100;
      this.volumeValue.textContent = `${this.volume.value}%`;
      const unmute = this.lastPrefs.muted && volume > 0;
      onChange({ volume, ...(unmute ? { muted: false } : {}) });
    });
    const toggle = (previewKey: SettingPreviewKey): HTMLElement => {
      const { key, label } = PLAYER_SETTINGS[previewKey];
      const wrap = el('div', 'settings-toggle');
      const control = button('', label, () => onChange({ [key]: !this.lastPrefs[key] }));
      control.setAttribute('role', 'switch');
      this.controls.set(previewKey, control);
      wrap.append(control);
      if (!this.previews) return wrap;

      const show = (): void => {
        if (!this.isTouch()) this.showPreview(previewKey, control, 'float');
      };
      const hide = (): void => {
        if (this.activeMode === 'float' && this.activeKey === previewKey) this.hidePreview();
      };
      wrap.addEventListener('mouseenter', show);
      wrap.addEventListener('mouseleave', hide);
      control.addEventListener('focus', () => {
        if (control.matches(':focus-visible')) show();
      });
      control.addEventListener('blur', hide);

      // A touch screen has no hover, so there a button shows the preview.
      const info = button('info-btn', undefined, () => {
        if (this.activeMode === 'inline' && this.activeKey === previewKey) this.hidePreview();
        else this.showPreview(previewKey, info, 'inline');
      });
      info.setAttribute('aria-label', `About ${label}`);
      info.append(uiIcon('info', 1));
      this.infoButtons.set(previewKey, info);
      wrap.append(info);
      return wrap;
    };
    const toggles = el('div', 'settings-toggles');
    toggles.append(...(Object.keys(PLAYER_SETTINGS) as SettingPreviewKey[]).map(toggle));
    this.players.setAttribute('role', 'group');
    this.players.setAttribute('aria-label', 'friends on your screen');
    this.players.append(el('div', 'rule', 'friends on your screen'), toggles);

    this.animations = button('', 'animations', () => onChange({ animations: !motion.on }));
    this.animations.setAttribute('role', 'switch');
    this.animationsNote.id = 'animations-note';
    this.animations.setAttribute('aria-describedby', this.animationsNote.id);
    const animationsWrap = el('div', 'settings-toggle');
    animationsWrap.append(this.animations);
    const motionRow = el('div', 'settings-toggles');
    motionRow.append(animationsWrap, this.animationsNote);
    // What is in effect can change on its own, with the system's preference.
    motion.onChange(() => this.showMotion());
    this.showMotion();

    this.keys = new KeySettings((keys) => onChange({ keys }), this.previews);

    const soundRow = el('div', 'row sound-row');
    soundRow.append(this.muteBtn, this.volume, this.volumeValue);

    this.root.append(
      el('div', 'rule', 'sound'),
      soundRow,
      el('div', 'rule', 'motion'),
      motionRow,
      this.players,
      this.keys.root,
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
    const panelRect = (anchor.closest('.screen') ?? this.root).getBoundingClientRect();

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

  private showPreview(
    key: SettingPreviewKey,
    anchor: HTMLButtonElement,
    mode: 'float' | 'inline',
  ): void {
    if (!this.previews) return;
    this.hidePreview();
    const view =
      mode === 'inline' ? buildPreviewView('settings-inline-preview') : this.ensurePopover();
    this.activeKey = key;
    this.activeMode = mode;
    this.animFrame = 0;
    this.syncInfoButtonStates();
    this.renderActivePreview(view);
    if (mode === 'inline') {
      this.inlineDrawer = view;
      this.players.append(view.root);
    } else {
      view.root.classList.add('visible');
      this.positionPopover(view.root, anchor);
    }
    this.startAnimationIfNeeded(view);
  }

  private renderActivePreview(view: PreviewView): void {
    if (!this.previews || !this.activeKey) return;
    const spec = this.previews.get(this.activeKey);
    const on = this.lastPrefs[PLAYER_SETTINGS[this.activeKey].key];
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
    this.activeMode = null;
    this.syncInfoButtonStates();
  }

  /** Leaves out what only matters with others around. */
  setSolo(solo: boolean): void {
    this.players.classList.toggle('hidden', solo);
  }

  /** Whether the next key pressed becomes one of the game's. */
  get choosingKey(): boolean {
    return this.keys.choosing;
  }

  focusFirst(): void {
    this.muteBtn.focus();
  }

  /** Shows what is really in effect, whether the player or the system decided it. */
  private showMotion(): void {
    this.animations.setAttribute('aria-checked', String(motion.on));
    this.animationsNote.textContent = motion.offBySystem ? 'off: your system reduces motion' : '';
  }

  /** Shows the given values, e.g. after mute was toggled from the keyboard. */
  sync(prefs: Readonly<Preferences>): void {
    this.lastPrefs = { ...prefs };
    const percent = Math.round(prefs.volume * 100);
    const silent = isSilent(prefs);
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

    for (const [preview, control] of this.controls) {
      const { key } = PLAYER_SETTINGS[preview];
      control.setAttribute('aria-checked', String(prefs[key]));
      control.disabled = key !== 'showGhosts' && !prefs.showGhosts;
    }

    this.keys.sync(prefs.keys);

    // Keep any visible preview's active highlight synced with the new values.
    if (this.activeMode === 'float' && this.popover) {
      this.renderActivePreview(this.popover);
    } else if (this.activeMode === 'inline' && this.inlineDrawer) {
      this.renderActivePreview(this.inlineDrawer);
    }
  }
}

/** What the menu opens over: the landing page, a climb alone, or one in a room. */
export type SettingsPlace = 'landing' | 'solo' | 'room';

/** What opening the menu does to what is under it. */
const PLACE_STATUS: Record<SettingsPlace, string> = {
  landing: '',
  solo: 'paused',
  room: 'the climb carries on while this is open',
};

export class SettingsMenu {
  private readonly root = el('div', 'overlay settings-overlay hidden');
  readonly panel = el('div', 'screen settings');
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

  /** Whether the next key pressed becomes one of the game's, and is for nothing else. */
  get choosingKey(): boolean {
    return this.opened && this.controls.choosingKey;
  }

  open(prefs: Readonly<Preferences>, place: SettingsPlace): void {
    this.sync(prefs);
    this.status.textContent = PLACE_STATUS[place];
    this.controls.setSolo(place === 'solo');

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
