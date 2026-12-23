/**
 * The course editor's page: the levels as squares on the left, the room in
 * the middle, and on the right one box with three tabs: what to paint, the
 * level shown and the whole course. The three boxes are the room's height.
 * Our own code (MIT).
 *
 * A level is named on its square, and its hint and messages are typed on the
 * room itself, with the text tool. Painting and every edit change the draft,
 * which is saved to this browser straight away. Playtest runs the draft in a
 * real `World`, from the level on screen, and comes back to whichever level
 * it ended on.
 */

import { Gfx } from '../engine/gfx.ts';
import type { Pico8Audio } from '../engine/audio.ts';
import { Input, isEditableTarget } from '../engine/input.ts';
import { TICK_HZ, startLoop, type Loop } from '../engine/loop.ts';
import type { CartAssets } from '../assets.ts';
import {
  LEVEL_TILES,
  MAX_HINT_LINE,
  MAX_HINT_LINES,
  MAX_LEVEL_TITLE,
  MAX_COURSE_TITLE,
  MAX_PROP_TEXT,
  CourseError,
  parseCourse,
} from '../game/course-file.ts';
import type { Level } from '../game/course.ts';
import { CART_TYPES } from '../game/objects/index.ts';
import { drawHint } from '../game/text.ts';
import { World } from '../game/world.ts';
import { button, el } from '../ui/dom.ts';
import { editorIcon, flagIcon, pixelText, uiIcon, type EditorIconName } from '../ui/icons.ts';
import {
  BitsInput,
  decodeRoute,
  parseCourseRoutes,
  roomWorld,
  startingDjump,
} from '../ui/routes.ts';
import { GROUND_TILES, paintGround, retileAround } from './autotile.ts';
import { ClearRecorder } from './clears.ts';
import {
  addRoute,
  blankLevel,
  draftFileJson,
  cloneLevel,
  fromCourse,
  newDraft,
  problems,
  syncMessages,
  toCourse,
  type Draft,
} from './draft.ts';
import {
  canSaveInPlace,
  isCancel,
  openFile,
  saveFileAs,
  writeFile,
  type CourseFile,
} from './files.ts';
import { jsonText } from './json-text.ts';
import { GROUND, PALETTE, type Brush } from './palette.ts';
import { deleteDraft, loadDrafts, saveDraft } from './saved.ts';

const N = LEVEL_TILES;
/** On-screen pixels per PICO-8 pixel for the room. */
const ROOM_SCALE = 4;
/** The PICO-8 font: 4px a letter, gap included, and the hint's 8px a line. */
const LETTER_W = 4;
const LINE_H = 8;
/** The lowest a hint can start, in PICO-8 pixels from the top. */
const MAX_HINT_Y = 120;
/** Songs the cart's own rooms start, and "stop". */
const SONGS: readonly { value: number | null; label: string }[] = [
  { value: null, label: 'keep playing' },
  { value: -1, label: 'stop' },
  { value: 0, label: 'song 0 (first rooms)' },
  { value: 10, label: 'song 10' },
  { value: 20, label: 'song 20 (from 1300 m)' },
  { value: 30, label: 'song 30 (old site, summit)' },
  { value: 40, label: 'song 40 (title)' },
];
const UNDO_LIMIT = 200;

type Tab = 'paint' | 'level';
const TABS: readonly Tab[] = ['paint', 'level'];
type RunMode = 'play' | 'record' | 'watch';

/** How long a watched clear stays on its last frame before the next one starts. */
const WATCH_HOLD = TICK_HZ;
/** Ticks past a watched clear's last input before giving up on it leaving. */
const WATCH_SLACK = 2 * TICK_HZ;
/** Painting tiles, or typing the room's hint and messages on it. */
type Tool = 'paint' | 'text';

function field(label: string, input: HTMLElement, help?: string): HTMLLabelElement {
  const node = el('label', 'ed-field');
  node.append(el('span', 'ed-label', label), input);
  if (help) node.append(el('span', 'ed-help', help));
  return node;
}

function textInput(max: number, onInput: (value: string) => void): HTMLInputElement {
  const input = el('input', 'field');
  input.maxLength = max;
  input.spellcheck = false;
  input.addEventListener('input', () => onInput(input.value));
  return input;
}

/** A square icon button: the icon, with its name as the tooltip. */
function iconButton(icon: EditorIconName, name: string, onClick: () => void): HTMLButtonElement {
  const b = button('ed-icon', undefined, onClick);
  b.title = name;
  b.setAttribute('aria-label', name);
  b.append(editorIcon(icon));
  return b;
}

/** A toolbar button: the icon over its name. */
function toolButton(icon: EditorIconName, name: string, onClick: () => void): HTMLButtonElement {
  const b = button('ed-tool', undefined, onClick);
  // 6px icons at 3x: as tall as RECORD's and PLAY's.
  b.append(editorIcon(icon, 3), el('span', undefined, name));
  return b;
}

/** A small canvas showing one tile, for palette buttons. */
function tileIcon(gfx: Gfx, brush: Brush): HTMLCanvasElement {
  const canvas = el('canvas', 'ed-tile');
  const size = brush.kind === 'tile' ? brush.size : 1;
  canvas.width = 8 * size;
  canvas.height = 8 * size;
  const ctx = canvas.getContext('2d');
  if (!ctx) return canvas;
  gfx.pal();
  gfx.camera(0, 0);
  gfx.rectfill(0, 0, 127, 127, 0);
  if (brush.kind === 'ground') gfx.spr(37, 0, 0);
  else gfx.spr(brush.tile, 0, 0, size, size);
  // Copy just the corner the tile was drawn in.
  const full = document.createElement('canvas');
  full.width = 128;
  full.height = 128;
  const fullCtx = full.getContext('2d');
  if (fullCtx) {
    gfx.present(fullCtx);
    ctx.drawImage(full, 0, 0, canvas.width, canvas.height, 0, 0, canvas.width, canvas.height);
  }
  return canvas;
}

/**
 * The size of a monospace font whose letters are `advance` pixels apart, so
 * text typed over the room lines up with the PICO-8 letters drawn under it.
 */
function monospaceSize(advance: number): number {
  const ctx = document.createElement('canvas').getContext('2d');
  if (!ctx) return advance / 0.6;
  ctx.font = getComputedStyle(document.body).font;
  ctx.font = ctx.font.replace(/\d+(\.\d+)?px/, '100px');
  const width = ctx.measureText('0').width;
  return width > 0 ? (100 * advance) / width : advance / 0.6;
}

export class Editor {
  private draft: Draft;
  private current = 0;
  private brush: Brush = GROUND;
  private tool: Tool = 'paint';
  private readonly undo: Draft[] = [];
  private readonly redo: Draft[] = [];
  /** Whether the stroke in progress has already pushed an undo step. */
  private strokeSaved = false;
  private painting: 'paint' | 'erase' | null = null;
  private hover: { x: number; y: number } | null = null;
  /**
   * A run of the draft: `play` from the room shown, keeping nothing, or
   * `record`, the room shown alone, keeping its clear once you get out, or
   * `watch`, its recorded clears played back; `step` goes to another.
   */
  private play: {
    world: World;
    loop: Loop;
    mode: RunMode;
    step?: (by: number) => void;
  } | null = null;
  /** The level being dragged to a new place, by index. */
  private dragFrom: number | null = null;
  /** The hint being dragged up or down: where the pointer took hold of it. */
  private hintDrag: { offset: number } | null = null;
  /** The message tile whose text is open on the room, as `x,y`. */
  private messageCell: string | null = null;

  private readonly gfx: Gfx;
  private readonly input = new Input();
  private readonly root = el('div', 'ed');
  private readonly roomCanvas = el('canvas', 'ed-room');
  private readonly roomCtx: CanvasRenderingContext2D;
  private readonly status = el('span', 'ed-status');
  private readonly squares = el('div', 'ed-squares');
  /** The checks: all of them under RECORD; under PLAY, only what stops it. */
  private readonly problemList = el('ul', 'ed-checks-list');
  private readonly stopList = el('ul', 'ed-checks-list');
  private readonly recordSlot = el('span', 'ed-run-slot');
  private readonly playSlot = el('span', 'ed-run-slot');
  private readonly watchSlot = el('span', 'ed-run-slot');
  private readonly brushButtons = new Map<Brush, HTMLButtonElement>();
  private readonly tabButtons = new Map<Tab, HTMLButtonElement>();
  private readonly tabPanels = new Map<Tab, HTMLElement>();
  private readonly paintTool = button('ed-icon', undefined, () => this.setTool('paint'));
  private readonly textTool = button('ed-icon', undefined, () => this.setTool('text'));
  /** The ▾ beside the course's name, and the menu it opens: your courses, and Delete. */
  private readonly courseSwitch = button('ed-switch', undefined, () => this.toggleCourseMenu());
  private readonly courseMenu = el('div', 'ed-menu hidden');
  /** The start button, its count of checks to look at, and the checks under it. */
  private readonly start = el('div', 'ed-start');
  /** On RECORD: the rooms without a recorded clear. On PLAY: what stops the course running. */
  private readonly clearsBadge = el('span', 'ed-badge hidden');
  private readonly problemsBadge = el('span', 'ed-badge blocking hidden');
  /** On WATCH: how many clears the room shown has. */
  private readonly watchBadge = el('span', 'ed-badge quiet hidden');
  private readonly courseTitle = textInput(MAX_COURSE_TITLE, (v) =>
    this.change(() => (this.draft.title = v), false),
  );
  private readonly levelName = el('strong', 'ed-level-name');
  private readonly levelTitle = textInput(MAX_LEVEL_TITLE, (v) =>
    this.change(() => (this.level.title = v), false),
  );
  /** The chosen square's title field, typed in as the LEVEL tab's one is. */
  private squareTitle: HTMLInputElement | null = null;
  private readonly music = el('select', 'field');
  private readonly textList = el('div', 'ed-text-list');
  /** The hint, typed over the room: the room's own letters show through it. */
  private readonly hintBox = el('div', 'ed-hint-box');
  private readonly hintArea = el('textarea', 'ed-hint-area');
  private readonly hintHandle = button('ed-handle', undefined, () => this.hintArea.focus());
  private readonly hintTag = el('span', 'ed-hint-tag');
  private readonly messageBox = el('div', 'ed-message hidden');
  private readonly messageArea = el('textarea', 'field');
  private readonly messageLabel = el('span', 'ed-label');
  private readonly playButton = button('ed-tool ed-run ed-play', undefined, () =>
    this.toggleRun('play'),
  );
  private readonly recordButton = button('ed-tool ed-run ed-record', undefined, () =>
    this.toggleRun('record'),
  );
  private readonly watchButton = button('ed-tool ed-run ed-watch', undefined, () =>
    this.toggleRun('watch'),
  );
  private readonly saveButton = toolButton('save', 'SAVE', () => void this.saveToFile(false));
  /**
   * The file each draft was opened from or saved to, this visit: Save writes
   * back to it. Browsers without the File System Access API never have one.
   */
  private readonly files = new Map<string, { file: CourseFile; name: string }>();
  private readonly playNote = el('div', 'ed-play-note hidden', 'playtesting: esc to stop');

  constructor(
    host: HTMLElement,
    private readonly assets: CartAssets,
    private readonly audio: Pico8Audio,
  ) {
    this.gfx = new Gfx({
      sprites: assets.sprites,
      flags: assets.flags,
      tiles: new Uint8Array(0),
      mapWidth: 0,
      mapHeight: 0,
    });
    this.draft = loadDrafts()[0] ?? newDraft();
    const ctx = this.roomCanvas.getContext('2d');
    if (!ctx) throw new Error('this browser cannot draw the editor');
    this.roomCtx = ctx;
    this.build();
    host.append(this.root);
    this.hintArea.style.fontSize = `${monospaceSize(LETTER_W * ROOM_SCALE)}px`;
    this.input.attach(window);
    window.addEventListener('keydown', (e) => this.onKey(e));
    this.setBrush(GROUND);
    this.setTool('paint');
    this.showTab('paint');
    this.refresh();
  }

  private get level() {
    return this.draft.levels[this.current];
  }

  // -- building ---------------------------------------------------------------

  private build(): void {
    const body = el('div', 'ed-body');
    body.append(this.buildLevels(), this.buildStage(), this.buildTabs());
    this.root.append(this.buildBar(), body);
  }

  private buildBar(): HTMLElement {
    const bar = el('header', 'ed-bar');
    const back = el('a', 'ed-back');
    back.href = './';
    back.title = 'Back to the game';
    back.setAttribute('aria-label', 'Back to the game');
    back.append(uiIcon('back'));
    const heading = el('div', 'ed-heading');
    const name = el('h1', 'ed-title');
    name.setAttribute('aria-label', 'Course editor');
    name.append(pixelText('course editor'));
    // The course's name is the heading: typed in place, with its menu beside it.
    const titled = el('div', 'ed-course-name');
    this.courseTitle.classList.add('ed-course-title');
    this.courseTitle.placeholder = 'Untitled';
    this.courseTitle.title = 'The course’s title: shown on the course page and the title card';
    this.courseTitle.setAttribute('aria-label', 'Course title');
    this.courseTitle.addEventListener('input', () => this.sizeTitle());
    this.courseSwitch.title = 'Your courses, and Delete';
    this.courseSwitch.setAttribute('aria-label', 'Switch course');
    this.courseSwitch.setAttribute('aria-haspopup', 'menu');
    this.courseSwitch.setAttribute('aria-expanded', 'false');
    this.courseSwitch.append(editorIcon('caret'));
    this.courseMenu.setAttribute('role', 'menu');
    this.courseMenu.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        this.closeCourseMenu();
        this.courseSwitch.focus();
        e.stopPropagation();
      }
    });
    titled.append(this.courseTitle, this.courseSwitch, this.courseMenu);
    heading.append(name, titled);
    const file = el('div', 'ed-file-tools');
    file.setAttribute('role', 'group');
    file.setAttribute('aria-label', 'File');
    file.append(
      toolButton('new', 'NEW', () => this.newCourse()),
      toolButton('open', 'OPEN', () => void this.openFromFile()),
      this.saveButton,
    );
    this.showPlay();
    // Each button has its badge on its corner and its checks under it.
    const checks = (title: string, list: HTMLElement): HTMLElement => {
      const pop = el('div', 'ed-checks-pop');
      const box = el('div', 'ed-checks-box');
      box.append(el('span', 'ed-label', title), list);
      pop.append(box);
      return pop;
    };
    this.recordSlot.append(this.recordButton, this.clearsBadge, checks('checks', this.problemList));
    this.playSlot.append(
      this.playButton,
      this.problemsBadge,
      checks('stops it running', this.stopList),
    );
    this.watchSlot.append(this.watchButton, this.watchBadge);
    this.start.append(this.watchSlot, this.recordSlot, this.playSlot);
    bar.append(back, heading, file, this.start);
    // A menu or the checks pinned open close at a click anywhere else.
    window.addEventListener('pointerdown', (e) => {
      const target = e.target as Node;
      for (const slot of [this.recordSlot, this.playSlot]) {
        if (!slot.contains(target)) slot.classList.remove('open');
      }
      if (!this.courseMenu.contains(target) && !this.courseSwitch.contains(target)) {
        this.closeCourseMenu();
      }
    });
    return bar;
  }

  private buildLevels(): HTMLElement {
    const card = el('aside', 'ed-card ed-levels');
    const head = el('div', 'ed-card-head');
    const title = el('h2', 'ed-h');
    title.setAttribute('aria-label', 'Levels');
    title.append(pixelText('levels'));
    head.append(
      title,
      iconButton('plus', 'Add a level after this one', () => this.addLevel()),
    );
    const scroll = el('div', 'ed-squares-scroll');
    scroll.append(this.squares);
    const foot = el('div', 'ed-card-foot');
    foot.append(
      iconButton('copy', 'Copy this level', () => this.duplicateLevel()),
      iconButton('trash', 'Delete this level', () => this.removeLevel()),
    );
    card.append(head, scroll, foot);
    return card;
  }

  private buildStage(): HTMLElement {
    const middle = el('section', 'ed-middle');
    this.roomCanvas.width = 128;
    this.roomCanvas.height = 128;
    this.roomCanvas.style.width = `${128 * ROOM_SCALE}px`;
    this.roomCanvas.style.height = `${128 * ROOM_SCALE}px`;
    this.roomCanvas.addEventListener('pointerdown', (e) => this.onPointer(e, 'down'));
    this.roomCanvas.addEventListener('pointermove', (e) => this.onPointer(e, 'move'));
    this.roomCanvas.addEventListener('pointerleave', () => {
      this.hover = null;
      this.drawRoom();
    });
    this.roomCanvas.addEventListener('dblclick', (e) => this.onDoubleClick(e));
    window.addEventListener('pointerup', () => this.endStroke());
    this.roomCanvas.addEventListener('contextmenu', (e) => e.preventDefault());

    this.buildHint();
    this.buildMessageBox();
    const frame = el('div', 'ed-frame');
    frame.append(this.roomCanvas, this.hintBox, this.messageBox, this.playNote);
    const stage = el('div', 'ed-stage');
    stage.append(frame);

    this.paintTool.title = 'Paint (left click paints, right click erases)';
    this.paintTool.setAttribute('aria-label', 'Paint');
    this.textTool.title = 'Text: type the hint and messages on the room (T)';
    this.textTool.setAttribute('aria-label', 'Text');
    this.textTool.append(editorIcon('text'));
    const tools = el('div', 'ed-tools');
    tools.append(this.paintTool, this.textTool, this.status);

    middle.append(stage, tools);
    return middle;
  }

  private buildHint(): void {
    const area = this.hintArea;
    area.spellcheck = false;
    area.wrap = 'off';
    area.placeholder = 'type a hint';
    area.setAttribute('aria-label', `Hint: up to ${MAX_HINT_LINES} lines of ${MAX_HINT_LINE}`);
    area.addEventListener('input', () => this.typeHint());
    area.addEventListener('keydown', (e) => {
      if (e.altKey && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
        this.nudgeHint(e.key === 'ArrowUp' ? -1 : 1, e.shiftKey);
        e.preventDefault();
      }
    });
    const handle = this.hintHandle;
    handle.title = 'Drag to move the hint up or down (or Alt+arrows while typing)';
    handle.setAttribute('aria-label', 'Move the hint: arrow keys');
    handle.append(editorIcon('drag'));
    handle.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
        this.nudgeHint(e.key === 'ArrowUp' ? -1 : 1, e.shiftKey);
        e.preventDefault();
      }
    });
    handle.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      const top = this.roomCanvas.getBoundingClientRect().top;
      this.hintDrag = { offset: (e.clientY - top) / ROOM_SCALE - this.level.hintY };
      this.pushUndo();
      handle.setPointerCapture(e.pointerId);
      e.preventDefault();
    });
    handle.addEventListener('pointermove', (e) => {
      if (!this.hintDrag) return;
      const top = this.roomCanvas.getBoundingClientRect().top;
      const y = Math.round((e.clientY - top) / ROOM_SCALE - this.hintDrag.offset);
      const hintY = Math.max(0, Math.min(MAX_HINT_Y, y));
      if (hintY === this.level.hintY) return;
      this.level.hintY = hintY;
      this.drawRoom();
    });
    const drop = (): void => {
      if (!this.hintDrag) return;
      this.hintDrag = null;
      saveDraft(this.draft);
      this.refresh(false);
    };
    handle.addEventListener('pointerup', drop);
    handle.addEventListener('pointercancel', drop);
    this.hintBox.append(this.hintTag, handle, area);
  }

  private buildMessageBox(): void {
    const area = this.messageArea;
    area.rows = 3;
    area.maxLength = MAX_PROP_TEXT;
    area.spellcheck = false;
    area.addEventListener('input', () => {
      const cell = this.messageCell;
      if (cell === null) return;
      this.change(() => this.level.messages.set(cell, area.value.replaceAll('\n', '#')), false);
    });
    area.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        this.closeMessage();
        e.stopPropagation();
        e.preventDefault();
      }
    });
    const head = el('div', 'ed-message-head');
    head.append(
      this.messageLabel,
      button('tiny', 'DONE', () => this.closeMessage()),
    );
    this.messageBox.append(head, area);
  }

  private buildTabs(): HTMLElement {
    const card = el('aside', 'ed-card ed-inspector');
    const bar = el('div', 'ed-tabs');
    bar.setAttribute('role', 'group');
    bar.setAttribute('aria-label', 'Show');
    for (const tab of TABS) {
      const b = button('ed-tab', tab.toUpperCase(), () => this.showTab(tab));
      this.tabButtons.set(tab, b);
      bar.append(b);
    }
    card.append(bar);

    const paint = el('div', 'ed-panel');
    for (const group of PALETTE) {
      const row = el('div', 'ed-palette');
      for (const brush of group.brushes) {
        const b = button('ed-brush', undefined, () => this.setBrush(brush));
        b.title = brush.name;
        b.setAttribute('aria-label', brush.name);
        b.append(tileIcon(this.gfx, brush));
        this.brushButtons.set(brush, b);
        row.append(b);
      }
      paint.append(el('h3', 'ed-label', group.name), row);
    }

    const level = el('div', 'ed-panel');
    for (const song of SONGS) {
      const option = el('option', undefined, song.label);
      option.value = song.value === null ? '' : String(song.value);
      this.music.append(option);
    }
    this.music.addEventListener('change', () =>
      this.change(
        () => (this.level.music = this.music.value === '' ? null : Number(this.music.value)),
      ),
    );
    const named = el('div', 'ed-level-head');
    named.append(this.levelName);
    this.levelTitle.setAttribute('aria-label', 'Title of this level (blank: the altitude)');
    const text = el('div', 'ed-field');
    text.append(el('span', 'ed-label', 'text in this room'), this.textList);
    level.append(
      named,
      field('title', this.levelTitle, 'Blank shows the altitude. Also typed on its square.'),
      field('music on arrival', this.music, 'Squares that change the music show a note.'),
      text,
    );

    this.tabPanels.set('paint', paint).set('level', level);
    card.append(paint, level);
    return card;
  }

  private showTab(tab: Tab): void {
    for (const [t, b] of this.tabButtons) b.setAttribute('aria-pressed', String(t === tab));
    for (const [t, panel] of this.tabPanels) panel.classList.toggle('hidden', t !== tab);
  }

  // -- the draft ----------------------------------------------------------------

  /**
   * Applies an edit, saves, and redraws. `fields` false leaves the inputs
   * alone, for edits made by typing in one: rewriting it would move the caret.
   */
  private change(edit: () => void, fields = true, undoable = true): void {
    if (undoable) this.pushUndo();
    edit();
    saveDraft(this.draft);
    this.refresh(fields);
  }

  private pushUndo(): void {
    this.undo.push(structuredClone(this.draft));
    if (this.undo.length > UNDO_LIMIT) this.undo.shift();
    this.redo.length = 0;
  }

  private step(from: Draft[], to: Draft[]): void {
    const previous = from.pop();
    if (!previous) return;
    to.push(structuredClone(this.draft));
    this.draft = previous;
    this.current = Math.min(this.current, this.draft.levels.length - 1);
    this.closeMessage();
    saveDraft(this.draft);
    this.refresh();
  }

  /** Shows another draft from the start, with nothing to undo. */
  private show(draft: Draft): void {
    this.draft = draft;
    this.current = 0;
    this.undo.length = 0;
    this.redo.length = 0;
    this.closeMessage();
    saveDraft(draft);
    this.refresh();
  }

  private openCourse(id: string): void {
    const draft = loadDrafts().find((d) => d.id === id);
    if (draft) this.show(draft);
  }

  private newCourse(): void {
    this.show(newDraft());
  }

  private deleteCourse(): void {
    if (!confirm(`Delete "${this.draft.title}"? This cannot be undone.`)) return;
    deleteDraft(this.draft.id);
    this.show(loadDrafts()[0] ?? newDraft());
  }

  /**
   * Saves the course to a file: the one it came from, or with `as`, or when
   * there is none, wherever the person picks. A file is only written when
   * the course can be played, because the game skips one it cannot.
   */
  private async saveToFile(as: boolean): Promise<void> {
    const found = problems(this.draft);
    if (found.length > 0) {
      this.status.textContent = `Not saved to a file: ${found[0]}`;
      return;
    }
    const text = jsonText(draftFileJson(this.draft));
    const id = this.draft.id;
    const known = this.files.get(id);
    try {
      if (known && !as) {
        await writeFile(known.file, text);
        this.status.textContent = `Saved to ${known.name}.`;
        return;
      }
      const name = `${this.draft.fileId || id}.json`;
      const file = await saveFileAs(text, known?.name ?? name);
      if (file) {
        this.files.set(id, { file, name: file.name });
        this.status.textContent = `Saved to ${file.name}.`;
      } else {
        this.status.textContent = `Downloaded ${name}.`;
      }
      this.showFile();
    } catch (err) {
      if (isCancel(err)) return;
      const why = err instanceof Error ? err.message : String(err);
      this.status.textContent = `Could not save: ${why}.`;
    }
  }

  private async openFromFile(): Promise<void> {
    let opened: Awaited<ReturnType<typeof openFile>>;
    try {
      opened = await openFile();
    } catch (err) {
      if (!isCancel(err)) this.status.textContent = 'Could not open that file.';
      return;
    }
    if (!opened) return;
    try {
      const json: unknown = JSON.parse(opened.text);
      const course = parseCourse(json);
      const raw =
        typeof json === 'object' && json !== null
          ? (json as { routes?: unknown }).routes
          : undefined;
      const draft = fromCourse(course, Math.random, parseCourseRoutes(raw, course.levels.length));
      // The same course opened again edits the draft already here.
      const same = loadDrafts().find(
        (d) => (d.fileId || d.id) === (draft.fileId || draft.id) && d.id.startsWith('my-'),
      );
      if (same && draft.fileId) draft.id = same.id;
      if (opened.file) this.files.set(draft.id, { file: opened.file, name: opened.name });
      this.show(draft);
      this.status.textContent = `Opened ${opened.name}.`;
    } catch (err) {
      const why = err instanceof CourseError ? err.message : 'it is not a course file';
      this.status.textContent = `Could not open ${opened.name}: ${why}.`;
    }
  }

  /** The title field is as wide as the title, so its ▾ follows it. */
  private sizeTitle(): void {
    const input = this.courseTitle;
    input.style.width = `${Math.max(input.value.length, input.placeholder.length, 4) + 1}ch`;
  }

  /** Which file Save writes to, in its tooltip. */
  private showFile(): void {
    const known = this.files.get(this.draft.id);
    this.saveButton.title = known
      ? `Save to ${known.name} (Ctrl+S; Ctrl+Shift+S saves elsewhere)`
      : canSaveInPlace()
        ? 'Save to a file: asks where the first time (Ctrl+S)'
        : 'Save: downloads a copy (Ctrl+S)';
  }

  private addLevel(): void {
    this.change(() => {
      this.draft.levels.splice(this.current + 1, 0, blankLevel());
      this.current += 1;
    });
  }

  private duplicateLevel(): void {
    this.change(() => {
      this.draft.levels.splice(this.current + 1, 0, cloneLevel(this.level));
      this.current += 1;
    });
  }

  private removeLevel(): void {
    if (this.draft.levels.length === 1) return;
    this.change(() => {
      this.draft.levels.splice(this.current, 1);
      this.current = Math.min(this.current, this.draft.levels.length - 1);
    });
  }

  /**
   * Moves level `from` to sit before the level now at `before` (the length
   * of the list for the end). The level on screen stays on screen.
   */
  private moveLevel(from: number, before: number): void {
    const to = before > from ? before - 1 : before;
    if (to === from || to < 0 || to >= this.draft.levels.length) return;
    this.change(() => {
      const shown = this.level;
      const [level] = this.draft.levels.splice(from, 1);
      this.draft.levels.splice(to, 0, level);
      this.current = this.draft.levels.indexOf(shown);
    });
  }

  private setBrush(brush: Brush): void {
    this.brush = brush;
    for (const [b, node] of this.brushButtons) node.classList.toggle('active', b === brush);
    this.paintTool.replaceChildren(tileIcon(this.gfx, brush));
    this.setTool('paint');
    this.status.textContent = `painting: ${brush.name}`;
  }

  private setTool(tool: Tool): void {
    this.tool = tool;
    this.paintTool.setAttribute('aria-pressed', String(tool === 'paint'));
    this.textTool.setAttribute('aria-pressed', String(tool === 'text'));
    this.root.classList.toggle('text-tool', tool === 'text');
    if (tool === 'paint') this.closeMessage();
    else
      this.status.textContent =
        'Type the hint on the room; drag its handle to move it. Click a message tile to write its message.';
    this.drawRoom();
  }

  // -- the hint and messages, on the room --------------------------------------------

  /** Takes what was typed, kept to the hint's lines and letters. */
  private typeHint(): void {
    const area = this.hintArea;
    const lines = area.value
      .split('\n')
      .slice(0, MAX_HINT_LINES)
      .map((l) => l.slice(0, MAX_HINT_LINE));
    const value = lines.join('\n');
    if (value !== area.value) {
      const caret = Math.min(area.selectionStart, value.length);
      area.value = value;
      area.setSelectionRange(caret, caret);
    }
    this.change(() => (this.level.hintLines = value === '' ? [] : lines), false);
  }

  private nudgeHint(by: -1 | 1, far: boolean): void {
    const hintY = Math.max(0, Math.min(MAX_HINT_Y, this.level.hintY + by * (far ? LINE_H : 1)));
    if (hintY !== this.level.hintY) this.change(() => (this.level.hintY = hintY), false);
  }

  /** Puts the hint's typing box over the hint the room draws. */
  private placeHint(): void {
    const level = this.level;
    const lines = Math.max(1, level.hintLines.length);
    const top = (level.hintY - 2) * ROOM_SCALE;
    this.hintBox.style.top = `${top}px`;
    this.hintBox.style.height = `${lines * LINE_H * ROOM_SCALE}px`;
    this.hintArea.style.lineHeight = `${LINE_H * ROOM_SCALE}px`;
    this.hintBox.classList.toggle('tag-below', top < 24);
    const used = level.hintLines.filter((l) => l.length > 0).length;
    const longest = Math.max(0, ...level.hintLines.map((l) => l.length));
    this.hintTag.textContent = `HINT · ${used} OF ${MAX_HINT_LINES} LINES · ${longest} OF ${MAX_HINT_LINE} LETTERS`;
  }

  private openMessage(cell: string): void {
    const text = this.level.messages.get(cell);
    if (text === undefined) return;
    this.messageCell = cell;
    const [x, y] = cell.split(',').map(Number);
    const tile = 8 * ROOM_SCALE;
    const box = this.messageBox;
    box.classList.remove('hidden');
    box.style.left = `${Math.max(4, Math.min(128 * ROOM_SCALE - 264, x * tile - 116))}px`;
    const below = y < N - 4;
    box.style.top = below ? `${(y + 1) * tile + 4}px` : '';
    box.style.bottom = below ? '' : `${(N - y) * tile + 4}px`;
    this.messageLabel.textContent = `message at ${cell}`;
    this.messageArea.value = text.replaceAll('#', '\n');
    this.messageArea.focus();
    this.drawRoom();
  }

  private closeMessage(): void {
    if (this.messageCell === null) return;
    this.messageCell = null;
    this.messageBox.classList.add('hidden');
    this.drawRoom();
  }

  // -- painting -----------------------------------------------------------------

  private cellAt(e: MouseEvent): { x: number; y: number } | null {
    const r = this.roomCanvas.getBoundingClientRect();
    const x = Math.floor(((e.clientX - r.left) / r.width) * N);
    const y = Math.floor(((e.clientY - r.top) / r.height) * N);
    return x >= 0 && y >= 0 && x < N && y < N ? { x, y } : null;
  }

  private onPointer(e: PointerEvent, kind: 'down' | 'move'): void {
    if (this.play) return;
    const cell = this.cellAt(e);
    this.hover = cell;
    if (this.tool === 'text') {
      if (kind === 'down' && cell) {
        const key = `${cell.x},${cell.y}`;
        if (this.level.messages.has(key)) {
          this.openMessage(key);
          e.preventDefault();
        } else this.closeMessage();
      }
      this.drawRoom();
      return;
    }
    if (kind === 'down') {
      this.painting = e.button === 2 ? 'erase' : e.button === 0 ? 'paint' : null;
      this.strokeSaved = false;
      this.roomCanvas.setPointerCapture(e.pointerId);
    }
    if (cell && this.painting) this.paintCell(cell.x, cell.y, this.painting === 'erase');
    else this.drawRoom();
    if (cell) {
      const tile = this.level.tiles[cell.y * N + cell.x];
      this.status.textContent = `cell ${cell.x},${cell.y} · tile ${tile} · painting: ${this.brush.name}`;
    }
  }

  /** Double-clicking the hint or a message tile while painting starts typing there. */
  private onDoubleClick(e: MouseEvent): void {
    if (this.play || this.tool === 'text') return;
    const cell = this.cellAt(e);
    if (!cell) return;
    const key = `${cell.x},${cell.y}`;
    const y = cell.y * 8;
    const { hintY, hintLines } = this.level;
    if (this.level.messages.has(key)) {
      this.setTool('text');
      this.openMessage(key);
    } else if (hintLines.length > 0 && y >= hintY - 8 && y < hintY + hintLines.length * LINE_H) {
      this.setTool('text');
      this.hintArea.focus();
    }
  }

  private endStroke(): void {
    if (!this.painting) return;
    this.painting = null;
    if (this.strokeSaved) {
      saveDraft(this.draft);
      this.refresh();
    }
  }

  /** One cell of a stroke. A stroke is one undo step, saved when it ends. */
  private paintCell(x: number, y: number, erase: boolean): void {
    const tiles = this.level.tiles;
    const before = tiles.slice();
    const brush = this.brush;
    if (erase || brush.kind === 'ground') {
      const ground = !erase;
      if (erase && !GROUND_TILES.has(tiles[y * N + x])) {
        tiles[y * N + x] = 0;
        retileAround(tiles, x, y);
      } else {
        paintGround(tiles, x, y, ground);
      }
    } else {
      for (let dy = 0; dy < brush.size; dy++) {
        for (let dx = 0; dx < brush.size; dx++) {
          const cx = x + dx;
          const cy = y + dy;
          if (cx >= N || cy >= N) continue;
          tiles[cy * N + cx] = brush.tile + dx + dy * 16;
          retileAround(tiles, cx, cy);
        }
      }
    }
    if (tiles.every((t, i) => t === before[i])) return;
    if (!this.strokeSaved) {
      // Undo goes back to before the stroke: the copy made before this cell.
      const snapshot = structuredClone(this.draft);
      snapshot.levels[this.current].tiles = before;
      this.undo.push(snapshot);
      if (this.undo.length > UNDO_LIMIT) this.undo.shift();
      this.redo.length = 0;
      this.strokeSaved = true;
    }
    // A clear of the room as it was proves nothing about it now.
    this.level.routes = [];
    syncMessages(this.level);
    this.drawRoom();
  }

  // -- showing ------------------------------------------------------------------

  /**
   * Redraws everything from the draft. `fields` false is for an edit typed
   * into one of the fields: the squares (and the title typed on one) stay,
   * and only the room's picture on its square is redrawn.
   */
  private refresh(fields = true): void {
    const d = this.draft;
    const course = toCourse(d);
    if (fields) {
      this.buildSquares(course.levels);
      this.courseTitle.value = d.title;
      this.sizeTitle();
      this.levelTitle.value = this.level.title;
      this.music.value = this.level.music === null ? '' : String(this.level.music);
      this.hintArea.value = this.level.hintLines.join('\n');
      this.buildTextList();
    } else {
      // Whichever title field was not typed in follows the other.
      for (const input of [this.levelTitle, this.squareTitle]) {
        if (input && input !== document.activeElement) input.value = this.level.title;
      }
      const pic = this.squares.children[this.current]?.querySelector('canvas');
      if (pic) this.drawLevel(course.levels[this.current], pic);
    }
    this.levelTitle.placeholder = this.altitude(this.current);
    this.levelName.textContent = `${this.current + 1}. ${this.level.title || this.altitude(this.current)}`;
    this.showFile();
    this.showChecks();
    this.showPlay();
    this.drawRoom();
  }

  private altitude(i: number): string {
    return `${(i + 1) * 100} m`;
  }

  /** The levels as squares: a picture of each room, numbered, to click and drag. */
  private buildSquares(levels: readonly Level[]): void {
    this.squareTitle = null;
    const last = this.draft.levels.length - 1;
    this.squares.replaceChildren(
      ...this.draft.levels.map((level, i) => {
        const chosen = i === this.current;
        const item = el('div', chosen ? 'ed-square active' : 'ed-square');
        const pic = button('ed-square-pic', undefined, () => {
          if (this.current === i) return;
          this.current = i;
          this.closeMessage();
          this.refresh();
        });
        const name = level.title || this.altitude(i);
        pic.setAttribute(
          'aria-label',
          `Level ${i + 1}: ${name}${i === last ? ', the summit' : ''}`,
        );
        pic.setAttribute('aria-pressed', String(chosen));
        pic.title = 'Click to edit, drag to move (Alt+arrows)';
        pic.draggable = true;
        const canvas = el('canvas');
        canvas.width = 128;
        canvas.height = 128;
        this.drawLevel(levels[i], canvas);
        const handle = el('span', 'ed-square-handle');
        handle.append(editorIcon('drag'));
        const number = el('span', 'ed-square-number');
        if (i === last) number.append(flagIcon(1));
        number.append(String(i + 1));
        if (level.music !== null) {
          const music = el('span', 'ed-square-music');
          music.title = `Music on arrival: ${level.music < 0 ? 'stop' : `song ${level.music}`}`;
          music.append(editorIcon('note', 1), level.music < 0 ? 'off' : String(level.music));
          number.append(music);
        }
        pic.append(canvas, handle, number);
        if (level.routes.length > 0) {
          const clear = el('span', 'ed-square-clear');
          clear.title = 'Has a recorded clear';
          clear.append(editorIcon('check', 1));
          pic.append(clear);
        }
        item.append(pic);
        if (chosen) {
          const title = textInput(MAX_LEVEL_TITLE, (v) =>
            this.change(() => (this.level.title = v), false),
          );
          title.classList.add('ed-square-title');
          title.value = level.title;
          title.placeholder = this.altitude(i);
          title.setAttribute('aria-label', `Title of level ${i + 1} (blank: the altitude)`);
          this.squareTitle = title;
          item.append(title);
        } else {
          item.append(el('span', 'ed-square-caption', name));
        }
        this.dragAndDrop(item, pic, i);
        return item;
      }),
    );
    this.squares.children[this.current]?.scrollIntoView({ block: 'nearest' });
  }

  /** Dragging a square onto another puts it before or after it, by which half. */
  private dragAndDrop(item: HTMLElement, pic: HTMLElement, i: number): void {
    const clear = (): void => {
      for (const node of this.squares.children) node.classList.remove('drop-before', 'drop-after');
    };
    pic.addEventListener('dragstart', (e) => {
      this.dragFrom = i;
      item.classList.add('dragging');
      e.dataTransfer?.setData('text/plain', String(i + 1));
      if (e.dataTransfer) e.dataTransfer.effectAllowed = 'move';
    });
    pic.addEventListener('dragend', () => {
      this.dragFrom = null;
      item.classList.remove('dragging');
      clear();
    });
    const before = (e: DragEvent): boolean => {
      const r = item.getBoundingClientRect();
      return e.clientX < r.left + r.width / 2;
    };
    item.addEventListener('dragover', (e) => {
      if (this.dragFrom === null) return;
      e.preventDefault();
      if (e.dataTransfer) e.dataTransfer.dropEffect = 'move';
      clear();
      item.classList.add(before(e) ? 'drop-before' : 'drop-after');
    });
    item.addEventListener('dragleave', (e) => {
      if (!item.contains(e.relatedTarget as Node | null)) {
        item.classList.remove('drop-before', 'drop-after');
      }
    });
    item.addEventListener('drop', (e) => {
      const from = this.dragFrom;
      if (from === null) return;
      e.preventDefault();
      clear();
      this.moveLevel(from, before(e) ? i : i + 1);
    });
  }

  /** The LEVEL tab's list of the room's hint and messages, to open on the room. */
  private buildTextList(): void {
    const level = this.level;
    const hint = button('ed-text-item', undefined, () => {
      this.setTool('text');
      this.hintArea.focus();
    });
    const lines = level.hintLines.filter((l) => l.length > 0);
    hint.append(el('span', 'ed-text-kind', 'HINT'), lines.join(' ') || 'none yet: type one');
    const items = [hint];
    for (const [cell, text] of level.messages) {
      const b = button('ed-text-item', undefined, () => {
        this.setTool('text');
        this.openMessage(cell);
      });
      b.append(el('span', 'ed-text-kind', 'MESSAGE'), text.replaceAll('#', ' ') || 'empty');
      items.push(b);
    }
    const note = el(
      'p',
      'ed-help',
      level.messages.size === 0
        ? 'Paint a message tile to give the room a message.'
        : 'Opens on the room, where you type it.',
    );
    this.textList.replaceChildren(...items, note);
  }

  private toggleCourseMenu(): void {
    if (this.courseMenu.classList.contains('hidden')) this.openCourseMenu();
    else this.closeCourseMenu();
  }

  /** Your courses in this browser, the one shown marked, and Delete under a line. */
  private openCourseMenu(): void {
    const d = this.draft;
    // A new course is not stored until its first edit, but is still the one shown.
    const drafts = loadDrafts();
    if (!drafts.some((draft) => draft.id === d.id)) drafts.unshift(d);
    const rooms = (n: number): string => `${n} ${n === 1 ? 'room' : 'rooms'}`;
    const items = drafts.map((draft) => {
      const shown = draft.id === d.id;
      const b = button(shown ? 'on' : '', undefined, () => {
        this.closeCourseMenu();
        if (!shown) this.openCourse(draft.id);
      });
      b.setAttribute('role', 'menuitemradio');
      b.setAttribute('aria-checked', String(shown));
      b.append(
        el('span', 'ed-menu-mark', shown ? '●' : ''),
        el('span', 'ed-menu-name', draft.title || 'Untitled'),
        el('span', 'ed-menu-count', rooms(Math.max(0, draft.levels.length - 1))),
      );
      return b;
    });
    const remove = button('danger', undefined, () => {
      this.closeCourseMenu();
      this.deleteCourse();
    });
    remove.setAttribute('role', 'menuitem');
    remove.append(editorIcon('trash'), `Delete “${d.title || 'Untitled'}”…`);
    this.courseMenu.replaceChildren(
      el('span', 'ed-menu-label', 'your courses, in this browser'),
      ...items,
      el('hr'),
      remove,
    );
    this.courseMenu.classList.remove('hidden');
    this.courseSwitch.setAttribute('aria-expanded', 'true');
    items.find((b) => b.classList.contains('on'))?.focus();
  }

  private closeCourseMenu(): void {
    this.courseMenu.classList.add('hidden');
    this.courseSwitch.setAttribute('aria-expanded', 'false');
  }

  /** The checks, under RECORD and PLAY, and a count on each: its clears, and what stops it. */
  private showChecks(): void {
    const d = this.draft;
    const found = problems(d);
    const rooms = d.levels.length - 1;
    const cleared = d.levels.slice(0, rooms).filter((l) => l.routes.length > 0).length;
    const items: HTMLLIElement[] = [];
    const item = (ok: boolean, text: string, stops = false): void => {
      const li = el('li', ok ? 'good' : stops ? 'bad stops' : 'bad');
      const mark = el('span', 'ed-check-mark');
      mark.append(editorIcon(ok ? 'check' : 'warn'));
      li.append(mark, text);
      items.push(li);
    };
    if (found.length === 0) item(true, 'In the course picker');
    for (const p of found) item(false, p, true);
    if (rooms > 0) {
      const missing = rooms - cleared;
      item(
        missing === 0,
        missing === 0
          ? `All ${rooms} rooms have a recorded clear`
          : `${cleared} of ${rooms} rooms have a recorded clear (optional: RECORD a room to keep one; the title race plays them)`,
      );
    }
    this.problemList.replaceChildren(...items);
    // PLAY's box shows only what stops it, and is not there when nothing does.
    this.stopList.replaceChildren(
      ...items.filter((li) => li.classList.contains('stops')).map((li) => li.cloneNode(true)),
    );
    this.playSlot.classList.toggle('no-checks', found.length === 0);
    const unrecorded = rooms > 0 ? rooms - cleared : 0;
    this.clearsBadge.textContent = String(unrecorded);
    this.clearsBadge.classList.toggle('hidden', unrecorded === 0);
    this.clearsBadge.title = `${unrecorded} ${unrecorded === 1 ? 'room has' : 'rooms have'} no recorded clear`;
    this.problemsBadge.textContent = String(found.length);
    this.problemsBadge.classList.toggle('hidden', found.length === 0);
    this.problemsBadge.title = `${found.length} ${found.length === 1 ? 'thing stops' : 'things stop'} the course from running`;
  }

  /** A room as the game shows it: the map and its hint. */
  private paintLevel(level: Level): void {
    const g = this.gfx;
    g.pal();
    g.camera(0, 0);
    g.rectfill(0, 0, 127, 127, 0);
    g.mapFrom(level, 0, 0, 0, 0, N, N);
    if (level.hint) drawHint(g, level.hint);
  }

  private drawLevel(level: Level | undefined, canvas: HTMLCanvasElement): void {
    const ctx = canvas.getContext('2d');
    if (!level || !ctx) return;
    this.paintLevel(level);
    this.gfx.present(ctx);
  }

  private drawRoom(): void {
    if (this.play) return;
    const g = this.gfx;
    this.paintLevel(toCourse(this.draft).levels[this.current]);
    if (this.tool === 'text') {
      // Where the messages are, to click.
      for (const cell of this.level.messages.keys()) {
        const [x, y] = cell.split(',').map(Number);
        g.rect(x * 8 - 1, y * 8 - 1, x * 8 + 8, y * 8 + 8, cell === this.messageCell ? 7 : 8);
      }
    } else if (this.hover) {
      const { x, y } = this.hover;
      const size = this.brush.kind === 'tile' ? this.brush.size : 1;
      g.rect(x * 8, y * 8, x * 8 + 8 * size - 1, y * 8 + 8 * size - 1, 7);
    }
    g.present(this.roomCtx);
    this.placeHint();
  }

  // -- playtest -----------------------------------------------------------------

  /**
   * RECORD and PLAY: each turns into STOP while it runs, and the other waits.
   * The summit has no way out, so it has nothing to record.
   */
  private showPlay(): void {
    const running = this.play?.mode ?? null;
    const summit = this.current === this.draft.levels.length - 1;
    const show = (
      b: HTMLButtonElement,
      mode: RunMode,
      icon: EditorIconName,
      name: string,
    ): void => {
      const on = running === mode;
      const label = on ? 'STOP' : name.toUpperCase();
      b.replaceChildren(editorIcon(on ? 'stop' : icon), el('span', undefined, label));
      b.classList.toggle('running', on);
      b.disabled = (running !== null && !on) || (mode === 'record' && summit && !on);
    };
    show(this.playButton, 'play', 'play', 'play');
    show(this.recordButton, 'record', 'record', 'record');
    show(this.watchButton, 'watch', 'watch', 'watch');
    const clears = this.level.routes.length;
    if (clears === 0 && running !== 'watch') this.watchButton.disabled = true;
    this.watchBadge.textContent = String(clears);
    this.watchBadge.classList.toggle('hidden', clears === 0);
    this.watchBadge.title = `${clears} recorded ${clears === 1 ? 'clear' : 'clears'} of this room`;
    this.watchButton.title =
      running === 'watch'
        ? 'Stop watching (F7 or Esc)'
        : clears === 0
          ? 'No recorded clear of this room to watch: RECORD one'
          : "Watch this room's recorded clears, as the title race plays them (F7)";
    this.playButton.title =
      running === 'play' ? 'Stop (F5 or Esc)' : 'Play from this room; nothing is recorded (F5)';
    this.recordButton.title =
      running === 'record'
        ? 'Stop recording (F6 or Esc)'
        : summit
          ? 'The summit has no way out, so nothing to record'
          : 'Record a clear of this room: play it alone, and get out (F6)';
  }

  private toggleRun(mode: RunMode): void {
    if (this.play) {
      if (this.play.mode === mode) this.stopPlay();
      return;
    }
    if (mode === 'record' && this.current === this.draft.levels.length - 1) return;
    if (mode === 'watch') this.startWatch();
    else this.startPlay(mode);
  }

  private startPlay(mode: RunMode): void {
    if (problems(this.draft).length > 0) {
      this.status.textContent = `Fix what the checks say to ${mode}.`;
      (mode === 'record' ? this.recordSlot : this.playSlot).classList.add('open');
      return;
    }
    this.closeMessage();
    const game = { course: toCourse(this.draft), flags: this.assets.flags };
    const world = new World(game, {
      ...CART_TYPES,
      seed: Math.floor(Math.random() * 0x7fffffff),
      // The climb's sound effects, but no music: the editor stays quiet.
      audio: { sfx: (n) => this.audio.sfx(n), music: () => {} },
    });
    world.beginGame();
    if (this.current > 0) {
      // As if climbed to here: past the orb's room, with its second dash.
      world.maxDjump = startingDjump(game.course, this.current);
      world.loadLevel(this.current);
    }
    this.input.reset();
    (document.activeElement as HTMLElement | null)?.blur();
    const room = this.current;
    const recorder = mode === 'record' ? new ClearRecorder(game, world) : null;
    const draft = this.draft;
    const loop = startLoop({
      update: () => {
        this.input.update();
        const bits = this.input.btnBits();
        world.update(this.input);
        const clear = recorder?.after(world, bits);
        if (!clear || clear.level !== room) return;
        // Out of the room: its clear is kept, and recording is done.
        const level = draft.levels[room];
        addRoute(level, clear.route);
        saveDraft(draft);
        this.stopPlay();
        this.status.textContent = `Recorded a clear of room ${room + 1} (${level.routes.length} kept).`;
      },
      render: () => {
        world.draw(this.gfx);
        this.gfx.present(this.roomCtx);
      },
    });
    this.play = { world, loop, mode };
    this.showPlay();
    this.playNote.textContent =
      mode === 'record'
        ? `recording room ${room + 1} · get out of it to keep the clear · esc to stop`
        : 'playing · esc to stop · nothing is recorded';
    this.playNote.classList.toggle('recording', mode === 'record');
    this.playNote.classList.remove('hidden');
    this.root.classList.add('playing');
  }

  /**
   * Plays the room's recorded clears back, one after another and round
   * again: each in a fresh room, as the title race plays them, holding on its
   * last frame for a moment before the next. Nothing is kept or changed.
   */
  private startWatch(): void {
    const routes = this.level.routes.map(decodeRoute);
    if (routes.length === 0) return;
    if (problems(this.draft).length > 0) {
      this.status.textContent = 'Fix what the checks say to watch.';
      this.recordSlot.classList.add('open');
      return;
    }
    this.closeMessage();
    (document.activeElement as HTMLElement | null)?.blur();
    const game = { course: toCourse(this.draft), flags: this.assets.flags };
    const room = this.current;
    const input = new BitsInput();
    let which = 0;
    let frame = 0;
    /** Ticks left on a finished clear's last frame; 0 while it plays. */
    let hold = 0;
    const begin = (index: number): void => {
      which = (index + routes.length) % routes.length;
      frame = 0;
      hold = 0;
      play.world = roomWorld(game, room);
      this.playNote.textContent =
        `watching clear ${which + 1} of ${routes.length} · room ${room + 1}` +
        (routes.length > 1 ? ' · ← → for another' : '') +
        ' · esc to stop';
    };
    const play: NonNullable<typeof this.play> = {
      world: roomWorld(game, room),
      mode: 'watch',
      step: (by) => begin(which + by),
      loop: startLoop({
        update: () => {
          if (hold > 0) {
            if (--hold === 0) begin(which + 1);
            return;
          }
          const route = routes[which];
          input.bits = frame < route.length ? route[frame] : 0;
          frame++;
          play.world.update(input);
          // Out of the room (or, never, stuck in it): the last frame drawn stays.
          if (play.world.levelIndex() !== room || frame > route.length + WATCH_SLACK) {
            hold = WATCH_HOLD;
          }
        },
        render: () => {
          if (hold > 0) return;
          play.world.draw(this.gfx);
          this.gfx.present(this.roomCtx);
        },
      }),
    };
    this.play = play;
    begin(0);
    this.showPlay();
    this.playNote.classList.remove('recording');
    this.playNote.classList.remove('hidden');
    this.root.classList.add('playing');
  }

  private stopPlay(): void {
    const play = this.play;
    if (!play) return;
    play.loop.stop();
    this.play = null;
    // Back to the level a play ended on; a recording stays on its room.
    if (play.mode === 'play') {
      this.current = Math.min(play.world.levelIndex(), this.draft.levels.length - 1);
    }
    this.showPlay();
    this.playNote.classList.add('hidden');
    this.root.classList.remove('playing');
    this.refresh();
  }

  private onKey(e: KeyboardEvent): void {
    if (e.key === 'Escape' && this.play) {
      this.stopPlay();
      e.preventDefault();
      return;
    }
    if (e.key === 'F5' || e.key === 'F6' || e.key === 'F7') {
      this.toggleRun(e.key === 'F5' ? 'play' : e.key === 'F6' ? 'record' : 'watch');
      e.preventDefault();
      return;
    }
    if ((e.key === 'ArrowLeft' || e.key === 'ArrowRight') && this.play?.step) {
      this.play.step(e.key === 'ArrowLeft' ? -1 : 1);
      e.preventDefault();
      return;
    }
    const mod = e.ctrlKey || e.metaKey;
    // Saving works from anywhere, a text field included, as in any editor.
    if (mod && e.key.toLowerCase() === 's' && !this.play) {
      void this.saveToFile(e.shiftKey);
      e.preventDefault();
      return;
    }
    if (e.key === 'Escape' && this.tool === 'text') {
      if (this.messageCell !== null) this.closeMessage();
      else {
        (document.activeElement as HTMLElement | null)?.blur();
        this.setTool('paint');
      }
      e.preventDefault();
      return;
    }
    if (this.play || isEditableTarget(e.target)) return;
    if (mod && e.key.toLowerCase() === 'z') {
      if (e.shiftKey) this.step(this.redo, this.undo);
      else this.step(this.undo, this.redo);
      e.preventDefault();
    } else if (mod && e.key.toLowerCase() === 'y') {
      this.step(this.redo, this.undo);
      e.preventDefault();
    } else if (e.altKey && e.key.startsWith('Arrow')) {
      // Moves the level on screen, as dragging its square does.
      const by = e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 1;
      this.moveLevel(this.current, this.current + (by < 0 ? -1 : 2));
      e.preventDefault();
    } else if (!mod && !e.altKey && e.key.toLowerCase() === 't') {
      this.setTool(this.tool === 'text' ? 'paint' : 'text');
      if (this.tool === 'text') this.hintArea.focus();
      e.preventDefault();
    }
  }
}
