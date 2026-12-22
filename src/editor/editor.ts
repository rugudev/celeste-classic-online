/**
 * The course editor's page: levels on the left, the room in the middle, what
 * to paint and the level's settings on the right. Our own code (MIT).
 *
 * Painting and every field edit change the draft, which is saved to this
 * browser straight away. Playtest runs the draft in a real `World`, from the
 * level on screen, and comes back to whichever level it ended on.
 */

import { Gfx } from '../engine/gfx.ts';
import type { Pico8Audio } from '../engine/audio.ts';
import { Input, isEditableTarget } from '../engine/input.ts';
import { startLoop, type Loop } from '../engine/loop.ts';
import type { CartAssets } from '../assets.ts';
import {
  LEVEL_TILES,
  MAX_HINT_LINE,
  MAX_HINT_LINES,
  MAX_LEVEL_LABEL,
  MAX_LEVEL_TITLE,
  MAX_COURSE_TITLE,
  MAX_PROP_TEXT,
  CourseError,
  parseCourse,
} from '../game/course-file.ts';
import { CART_TYPES } from '../game/objects/index.ts';
import { drawHint } from '../game/text.ts';
import { World } from '../game/world.ts';
import { button, el } from '../ui/dom.ts';
import { parseCourseRoutes, startingDjump } from '../ui/routes.ts';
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

function field(label: string, input: HTMLElement): HTMLLabelElement {
  const node = el('label', 'ed-field');
  node.append(el('span', 'ed-label', label), input);
  return node;
}

function textInput(max: number, onInput: (value: string) => void): HTMLInputElement {
  const input = el('input', 'field');
  input.maxLength = max;
  input.spellcheck = false;
  input.addEventListener('input', () => onInput(input.value));
  return input;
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

export class Editor {
  private draft: Draft;
  private current = 0;
  private brush: Brush = GROUND;
  private readonly undo: Draft[] = [];
  private readonly redo: Draft[] = [];
  /** Whether the stroke in progress has already pushed an undo step. */
  private strokeSaved = false;
  private painting: 'paint' | 'erase' | null = null;
  private hover: { x: number; y: number } | null = null;
  private play: { world: World; loop: Loop } | null = null;

  private readonly gfx: Gfx;
  private readonly input = new Input();
  private readonly root = el('div', 'ed');
  private readonly roomCanvas = el('canvas', 'ed-room');
  private readonly roomCtx: CanvasRenderingContext2D;
  private readonly status = el('div', 'ed-status');
  private readonly levelList = el('ol', 'ed-levels');
  private readonly problemList = el('ul', 'ed-problems');
  /** Which rooms have a recorded clear: optional, and what the title race plays. */
  private readonly clearList = el('p', 'ed-note');
  private readonly brushButtons = new Map<Brush, HTMLButtonElement>();
  private readonly sheetCanvas = el('canvas', 'ed-sheet');
  private readonly courseSelect = el('select', 'field');
  private readonly courseTitle = textInput(MAX_COURSE_TITLE, (v) =>
    this.change(() => (this.draft.title = v), false),
  );
  private readonly levelLabel = textInput(MAX_LEVEL_LABEL, (v) =>
    this.change(() => (this.draft.levelLabel = v), false),
  );
  private readonly levelTitle = textInput(MAX_LEVEL_TITLE, (v) =>
    this.change(() => (this.level.title = v), false),
  );
  private readonly music = el('select', 'field');
  private readonly hint = el('textarea', 'field ed-hint');
  private readonly hintY = el('input', 'field');
  private readonly messages = el('div', 'ed-messages');
  private readonly playButton = button('primary', 'PLAYTEST', () => this.togglePlay());
  private readonly saveButton = button('', 'SAVE', () => void this.saveToFile(false));
  private readonly fileNote = el('span', 'ed-file');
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
    this.input.attach(window);
    window.addEventListener('keydown', (e) => this.onKey(e));
    this.refresh();
  }

  private get level() {
    return this.draft.levels[this.current];
  }

  // -- building ---------------------------------------------------------------

  private build(): void {
    const bar = el('header', 'ed-bar');
    const back = el('a', 'ed-back', '< back to the game');
    back.href = './';
    this.courseSelect.addEventListener('change', () => this.openCourse(this.courseSelect.value));
    bar.append(
      back,
      field('course', this.courseSelect),
      field('title', this.courseTitle),
      field('banner word', this.levelLabel),
      button('', 'NEW', () => this.newCourse()),
      button('', 'OPEN', () => void this.openFromFile()),
      this.saveButton,
      button('', 'SAVE AS', () => void this.saveToFile(true)),
      button('', 'DELETE', () => this.deleteCourse()),
      this.fileNote,
      this.playButton,
    );
    this.levelLabel.placeholder = 'e.g. lesson';

    const left = el('aside', 'ed-left');
    const levelButtons = el('div', 'ed-row');
    levelButtons.append(
      button('', '+', () => this.addLevel()),
      button('', 'COPY', () => this.duplicateLevel()),
      button('', '↑', () => this.moveLevel(-1)),
      button('', '↓', () => this.moveLevel(1)),
      button('', 'DEL', () => this.removeLevel()),
    );
    left.append(el('h2', 'ed-h', 'levels'), this.levelList, levelButtons);
    left.append(el('p', 'ed-note', 'The last level is the summit.'));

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
    window.addEventListener('pointerup', () => this.endStroke());
    this.roomCanvas.addEventListener('contextmenu', (e) => e.preventDefault());
    const frame = el('div', 'ed-frame');
    frame.append(this.roomCanvas, this.playNote);
    middle.append(
      frame,
      this.status,
      el('p', 'ed-note', 'Left click paints, right click erases. Ctrl+Z undoes.'),
      el('h2', 'ed-h', 'problems'),
      this.problemList,
      el('h2', 'ed-h', 'recorded clears'),
      this.clearList,
    );

    const right = el('aside', 'ed-right');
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
      right.append(el('h2', 'ed-h', group.name), row);
    }
    this.buildSheet();
    right.append(el('h2', 'ed-h', 'all tiles'), this.sheetCanvas);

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
    this.hint.rows = MAX_HINT_LINES;
    this.hint.spellcheck = false;
    this.hint.placeholder = `up to ${MAX_HINT_LINES} lines of ${MAX_HINT_LINE} letters`;
    this.hint.addEventListener('input', () =>
      this.change(() => (this.level.hintLines = this.hint.value.split('\n')), false),
    );
    this.hintY.type = 'number';
    this.hintY.min = '0';
    this.hintY.max = '120';
    this.hintY.addEventListener('input', () =>
      this.change(
        () => (this.level.hintY = Math.max(0, Math.floor(Number(this.hintY.value) || 0))),
        false,
      ),
    );
    right.append(
      el('h2', 'ed-h', 'level'),
      field('title (blank: altitude)', this.levelTitle),
      field('music on arrival', this.music),
      field('hint on screen', this.hint),
      field('hint height (px from top)', this.hintY),
      this.messages,
    );

    const body = el('div', 'ed-body');
    body.append(left, middle, right);
    this.root.append(bar, body);
  }

  /** The cart's sprite sheet, top half: every tile a room can use. */
  private buildSheet(): void {
    this.sheetCanvas.width = 128;
    this.sheetCanvas.height = 64;
    const ctx = this.sheetCanvas.getContext('2d');
    const full = document.createElement('canvas');
    full.width = 128;
    full.height = 128;
    const fullCtx = full.getContext('2d');
    if (ctx && fullCtx) {
      const g = this.gfx;
      g.pal();
      g.camera(0, 0);
      g.rectfill(0, 0, 127, 127, 0);
      for (let t = 0; t < 128; t++) g.spr(t, (t % 16) * 8, Math.floor(t / 16) * 8);
      g.present(fullCtx);
      ctx.drawImage(full, 0, 0, 128, 64, 0, 0, 128, 64);
    }
    this.sheetCanvas.addEventListener('click', (e) => {
      const r = this.sheetCanvas.getBoundingClientRect();
      const x = Math.floor(((e.clientX - r.left) / r.width) * 16);
      const y = Math.floor(((e.clientY - r.top) / r.height) * 8);
      const tile = y * 16 + x;
      if (tile > 0 && tile < 128)
        this.setBrush({ kind: 'tile', name: `tile ${tile}`, tile, size: 1 });
    });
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
    saveDraft(this.draft);
    this.refresh();
  }

  private openCourse(id: string): void {
    const draft = loadDrafts().find((d) => d.id === id);
    if (!draft) return;
    this.draft = draft;
    this.current = 0;
    this.undo.length = 0;
    this.redo.length = 0;
    saveDraft(draft);
    this.refresh();
  }

  private newCourse(): void {
    this.draft = newDraft();
    this.current = 0;
    this.undo.length = 0;
    this.redo.length = 0;
    saveDraft(this.draft);
    this.refresh();
  }

  private deleteCourse(): void {
    if (!confirm(`Delete "${this.draft.title}"? This cannot be undone.`)) return;
    deleteDraft(this.draft.id);
    this.draft = loadDrafts()[0] ?? newDraft();
    this.current = 0;
    this.undo.length = 0;
    this.redo.length = 0;
    saveDraft(this.draft);
    this.refresh();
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
      this.draft = draft;
      this.current = 0;
      this.undo.length = 0;
      this.redo.length = 0;
      saveDraft(draft);
      this.refresh();
      this.status.textContent = `Opened ${opened.name}.`;
    } catch (err) {
      const why = err instanceof CourseError ? err.message : 'it is not a course file';
      this.status.textContent = `Could not open ${opened.name}: ${why}.`;
    }
  }

  /** Which file Save writes to, next to the buttons. */
  private showFile(): void {
    const known = this.files.get(this.draft.id);
    this.fileNote.textContent = known
      ? `saves to ${known.name}`
      : canSaveInPlace()
        ? 'not saved to a file yet'
        : 'save downloads a copy';
    this.saveButton.title = known ? `Save to ${known.name} (Ctrl+S)` : 'Save to a file (Ctrl+S)';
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

  private moveLevel(by: -1 | 1): void {
    const to = this.current + by;
    if (to < 0 || to >= this.draft.levels.length) return;
    this.change(() => {
      const [level] = this.draft.levels.splice(this.current, 1);
      this.draft.levels.splice(to, 0, level);
      this.current = to;
    });
  }

  private setBrush(brush: Brush): void {
    this.brush = brush;
    for (const [b, node] of this.brushButtons) node.classList.toggle('active', b === brush);
    this.status.textContent = `painting: ${brush.name}`;
  }

  // -- painting -----------------------------------------------------------------

  private cellAt(e: PointerEvent): { x: number; y: number } | null {
    const r = this.roomCanvas.getBoundingClientRect();
    const x = Math.floor(((e.clientX - r.left) / r.width) * N);
    const y = Math.floor(((e.clientY - r.top) / r.height) * N);
    return x >= 0 && y >= 0 && x < N && y < N ? { x, y } : null;
  }

  private onPointer(e: PointerEvent, kind: 'down' | 'move'): void {
    if (this.play) return;
    const cell = this.cellAt(e);
    this.hover = cell;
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

  private refresh(fields = true): void {
    const d = this.draft;
    this.courseSelect.replaceChildren(
      ...loadDrafts().map((draft) => {
        const option = el('option', undefined, draft.title || 'Untitled');
        option.value = draft.id;
        option.selected = draft.id === d.id;
        return option;
      }),
    );
    this.levelList.replaceChildren(
      ...d.levels.map((level, i) => {
        const summit = i === d.levels.length - 1;
        const name = level.title || `${(i + 1) * 100} m`;
        const item = el('li', i === this.current ? 'active' : undefined);
        const mark = level.routes.length > 0 ? ' ✓' : '';
        const b = button('ed-level', `${i + 1}. ${name}${summit ? ' (summit)' : ''}${mark}`, () => {
          this.current = i;
          this.refresh();
        });
        item.append(b);
        return item;
      }),
    );
    if (fields) {
      this.courseTitle.value = d.title;
      this.levelLabel.value = d.levelLabel;
      this.levelTitle.value = this.level.title;
      this.music.value = this.level.music === null ? '' : String(this.level.music);
      this.hint.value = this.level.hintLines.join('\n');
      this.hintY.value = String(this.level.hintY);
    }
    this.levelTitle.placeholder = `${(this.current + 1) * 100} m`;
    this.showFile();
    this.buildMessages(fields);
    const found = problems(d);
    this.problemList.replaceChildren(
      ...(found.length > 0 ? found : ['None: this course is in the game’s course picker.']).map(
        (p) => el('li', found.length > 0 ? 'bad' : 'good', p),
      ),
    );
    const rooms = d.levels.length - 1;
    const cleared = d.levels.slice(0, rooms).filter((l) => l.routes.length > 0).length;
    this.clearList.textContent =
      rooms === 0
        ? 'A course of one room is all summit: there is nothing to clear.'
        : `${cleared} of ${rooms} rooms (✓ in the list). Optional: playtest a room to ` +
          'record a clear; painting it forgets them. The title race plays them.';
    this.drawRoom();
  }

  private buildMessages(fields: boolean): void {
    const { messages } = this.level;
    if (!fields && this.messages.childElementCount === messages.size) return;
    this.messages.replaceChildren(
      ...[...messages].map(([cell, text]) => {
        const area = el('textarea', 'field');
        area.rows = 3;
        area.maxLength = MAX_PROP_TEXT;
        area.value = text.replaceAll('#', '\n');
        area.addEventListener('input', () =>
          this.change(() => this.level.messages.set(cell, area.value.replaceAll('\n', '#')), false),
        );
        return field(`message at ${cell}`, area);
      }),
    );
  }

  private drawRoom(): void {
    if (this.play) return;
    const g = this.gfx;
    const level = toCourse(this.draft).levels[this.current];
    g.pal();
    g.camera(0, 0);
    g.rectfill(0, 0, 127, 127, 0);
    g.mapFrom(level, 0, 0, 0, 0, N, N);
    if (level.hint) drawHint(g, level.hint);
    if (this.hover) {
      const { x, y } = this.hover;
      const size = this.brush.kind === 'tile' ? this.brush.size : 1;
      g.rect(x * 8, y * 8, x * 8 + 8 * size - 1, y * 8 + 8 * size - 1, 7);
    }
    g.present(this.roomCtx);
  }

  // -- playtest -----------------------------------------------------------------

  private togglePlay(): void {
    if (this.play) this.stopPlay();
    else this.startPlay();
  }

  private startPlay(): void {
    if (problems(this.draft).length > 0) {
      this.status.textContent = 'Fix the problems below to playtest.';
      return;
    }
    const game = { course: toCourse(this.draft), flags: this.assets.flags };
    const world = new World(game, {
      ...CART_TYPES,
      seed: Math.floor(Math.random() * 0x7fffffff),
      audio: this.audio,
    });
    world.beginGame();
    if (this.current > 0) {
      // As if climbed to here: past the orb's room, with its second dash.
      world.maxDjump = startingDjump(game.course, this.current);
      world.loadLevel(this.current);
    }
    this.input.reset();
    (document.activeElement as HTMLElement | null)?.blur();
    const recorder = new ClearRecorder(game, world);
    const draft = this.draft;
    let cleared = 0;
    const loop = startLoop({
      update: () => {
        this.input.update();
        const bits = this.input.btnBits();
        world.update(this.input);
        const clear = recorder.after(world, bits);
        const level = clear ? draft.levels[clear.level] : undefined;
        if (!clear || !level) return;
        addRoute(level, clear.route);
        saveDraft(draft);
        cleared++;
        this.playNote.textContent = `playtesting: esc to stop · recorded ${cleared} ${
          cleared === 1 ? 'clear' : 'clears'
        }, last of level ${clear.level + 1}`;
      },
      render: () => {
        world.draw(this.gfx);
        this.gfx.present(this.roomCtx);
      },
    });
    this.play = { world, loop };
    this.playButton.textContent = 'STOP';
    this.playNote.textContent = 'playtesting: esc to stop · clears are recorded';
    this.playNote.classList.remove('hidden');
    this.root.classList.add('playing');
  }

  private stopPlay(): void {
    const play = this.play;
    if (!play) return;
    play.loop.stop();
    this.play = null;
    this.audio.music(-1);
    // Back to the level the playtest ended on.
    this.current = Math.min(play.world.levelIndex(), this.draft.levels.length - 1);
    this.playButton.textContent = 'PLAYTEST';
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
    const mod = e.ctrlKey || e.metaKey;
    // Saving works from anywhere, a text field included, as in any editor.
    if (mod && e.key.toLowerCase() === 's' && !this.play) {
      void this.saveToFile(e.shiftKey);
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
    }
  }
}
