/**
 * The course editor's page: the levels as squares on the left, the room in
 * the middle, and on the right one box with two tabs: what to paint, and the
 * level shown. The three boxes are the room's height. Our own code (MIT).
 *
 * A level is named on its square, and its hint and messages are typed on the
 * room itself, with the text tool. Painting and every edit change the draft,
 * which is saved to this browser straight away. Playtest runs the draft in a
 * real `World`, from the level on screen, and comes back to whichever level
 * it ended on.
 *
 * This file holds the draft and what is chosen, and ties the parts together:
 * each has a file of its own, and reports back through callbacks.
 */

import { Gfx, SCREEN_W } from '../engine/gfx.ts';
import type { Pico8Audio } from '../engine/audio.ts';
import { Input, isEditableTarget } from '../engine/input.ts';
import type { CartAssets } from '../assets.ts';
import {
  MAX_COURSE_AUTHOR,
  MAX_COURSE_TITLE,
  MAX_LEVEL_TITLE,
  CourseError,
  parseCourse,
} from '../game/course-file.ts';
import { TILE_PLATFORM_RIGHT } from '../game/constants.ts';
import { CLOUD_WIDTH, drawCloud, isCloud, type CloudSettings } from '../game/own/cloud.ts';
import { placeOf } from '../game/own/rail.ts';
import type { World } from '../game/world.ts';
import { clampView, drawOwnTile, drawRoomPicture, spawnView } from '../ui/course-picture.ts';
import { button, el } from '../ui/dom.ts';
import { editorIcon, pixelText, uiIcon } from '../ui/icons.ts';
import { buttonMap } from '../ui/keys.ts';
import { decodeRoute, parseCourseRoutes, type EncodedRoute } from '../ui/routes.ts';
import { loadSettings } from '../ui/settings.ts';
import {
  cellKey,
  cloudAt,
  cloudSettings,
  cloudSpan,
  drawOutCloud,
  moveCloud,
  turnCloud,
  type Cell,
} from './clouds.ts';
import { CourseMenu } from './course-menu.ts';
import {
  setRoute,
  altitude,
  blankLevel,
  cloneLevel,
  draftFileJson,
  fromCourse,
  newDraft,
  problems,
  syncCells,
  toCourse,
  type Draft,
  type DraftLevel,
} from './draft.ts';
import {
  canSaveInPlace,
  isCancel,
  openFile,
  saveFileAs,
  writeFile,
  type CourseFile,
} from './files.ts';
import { HintBox } from './hint-box.ts';
import { History } from './history.ts';
import { jsonText } from './json-text.ts';
import { LevelSquares } from './level-squares.ts';
import { MessageBox } from './message-box.ts';
import { paintTiles } from './paint.ts';
import {
  GROUND,
  PALETTE,
  facing,
  facingAs,
  heading,
  listed,
  turned,
  type Brush,
} from './palette.ts';
import { PathTool, drawHiddenPaths } from './path-tool.ts';
import { brushRides, cellOf, paintPiece, pieceAt, replaced, spliced } from './pieces.ts';
import { playRoom, watchClears, type Run, type RunMode } from './playtest.ts';
import { LINE_H, ROOM_SCALE } from './room-size.ts';
import { allowedSide, resizeLevel } from './resize.ts';
import { RunBar } from './run-bar.ts';
import { deleteDraft, loadDrafts, saveDraft } from './saved.ts';
import {
  blurFocus,
  field,
  followField,
  headingMark,
  iconButton,
  sizeInput,
  textInput,
  tileIcon,
  toolButton,
  turnMark,
} from './widgets.ts';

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
const RUN_KEYS: Readonly<Record<string, RunMode>> = { F5: 'play', F6: 'record', F7: 'watch' };

type Tab = 'paint' | 'level';
const TABS: readonly Tab[] = ['paint', 'level'];
/** Painting tiles, picking what moves, or typing the room's hint and messages on it. */
type Tool = 'paint' | 'select' | 'text';

interface Stroke {
  readonly erase: boolean;
  saved: boolean;
  /** The piece that moves it began on, by its place in the level's rails: only that is painted. */
  readonly piece: number | null;
  /** Nothing is left of that piece: the stroke has nowhere to go on. */
  wiped?: boolean;
  /** The cloud it is drawing out or moving. */
  cloud?: CloudStroke;
}

interface CloudStroke {
  /** The cloud's cell now, and before the stroke if it was there. */
  home: Cell | null;
  readonly was: Cell | null;
  /** Where the stroke began. */
  readonly from: Cell;
  /** The room before the stroke. */
  readonly tiles: Uint8Array;
  readonly clouds: ReadonlyMap<string, CloudSettings>;
}

/** A press on a piece the brush paints: let go there, it turns; dragged off, it paints, or moves a cloud. */
interface Tap {
  readonly at: Cell;
  readonly cell: Cell;
  /** The cell the piece is kept in: a cloud reaches past its own. */
  readonly home: Cell;
  /** The brush that painted the piece as it is. */
  readonly placed: Brush;
}

export class Editor {
  private draft: Draft;
  private current = 0;
  private brush: Brush = GROUND;
  /** Brushes that turn, by the one `PALETTE` lists: as last turned, which its button shows and picks. */
  private readonly facing = new Map<Brush, Brush>();
  private tool: Tool = 'paint';
  private readonly history = new History<Draft>();
  /** The stroke in progress, and whether it has already pushed an undo step. */
  private stroke: Stroke | null = null;
  private tap: Tap | null = null;
  private hover: Cell | null = null;
  /** The same in room pixels: a piece that moves need not stand on the room's cells. */
  private pointer: Cell | null = null;
  private run: Run | null = null;

  private readonly gfx: Gfx;
  /** Playtests use the player's own controls. */
  private readonly input = new Input(buttonMap(loadSettings().keys));
  private readonly root = el('div', 'ed');
  private readonly roomCanvas = el('canvas', 'ed-room');
  private readonly roomCtx: CanvasRenderingContext2D;
  /** Scrolls a room larger than the screen: see `.ed-scroll` in editor.css. */
  private readonly scroller = el('div', 'ed-scroll');
  private readonly spacer = el('div');
  private readonly stage = el('div', 'ed-stage');
  private readonly frame = el('div', 'ed-frame');
  /** The room pixel at the canvas's top left. */
  private view = { x: 0, y: 0 };
  /** The level the view was last put on the spawn of. */
  private viewed = '';
  /** Beside a piece in the room that a click would turn. */
  private readonly turnMark = turnMark();
  private readonly status = el('span', 'ed-status');
  private readonly squares: LevelSquares;
  private readonly runBar = new RunBar((mode) => this.toggleRun(mode));
  private readonly courseMenu = new CourseMenu({
    shown: () => this.draft,
    onOpen: (draft) => this.show(draft),
    onDelete: () => this.deleteCourse(),
  });
  private readonly hint = new HintBox({
    level: () => this.level,
    roomTop: () => this.roomCanvas.getBoundingClientRect().top,
    beginEdit: () => this.pushUndo(),
    endEdit: () => this.commit(false),
    redraw: () => this.drawRoom(),
  });
  private readonly message = new MessageBox({
    onScreen: (x, y) => ({ x: x * 8 - this.view.x, y: y * 8 - this.view.y }),
    onType: (cell, text) => this.change(() => this.level.messages.set(cell, text), false),
    onToggle: () => this.drawRoom(),
  });
  private readonly paths = new PathTool({
    level: () => this.level,
    levelKey: () => this.levelKey(),
    view: () => this.view,
    inHand: () => this.tool === 'select' && !this.run,
    beginEdit: () => this.pushUndo(),
    endEdit: () => this.commit(),
    redraw: () => this.drawRoom(),
    say: (text) => (this.status.textContent = text),
  });
  /** By the brush as `PALETTE` lists it, whichever way it faces now. */
  private readonly brushButtons = new Map<Brush, HTMLButtonElement>();
  private readonly tabButtons = new Map<Tab, HTMLButtonElement>();
  private readonly tabPanels = new Map<Tab, HTMLElement>();
  private readonly paintTool = button('ed-icon', undefined, () => this.setTool('paint'));
  private readonly selectTool = button('ed-icon', undefined, () => this.setTool('select'));
  private readonly textTool = button('ed-icon', undefined, () => this.setTool('text'));
  private readonly courseTitle = textInput(MAX_COURSE_TITLE, (v) =>
    this.change(() => (this.draft.title = v), false),
  );
  private readonly author = textInput(MAX_COURSE_AUTHOR, (v) =>
    this.change(() => (this.draft.author = v), false),
  );
  private readonly levelTitle = textInput(MAX_LEVEL_TITLE, (v) => this.nameLevel(v));
  private readonly music = el('select', 'field');
  private readonly widthField = sizeInput('Width in tiles');
  private readonly heightField = sizeInput('Height in tiles');
  private readonly textList = el('div', 'ed-text-list');
  private readonly saveButton = toolButton('save', 'SAVE', () => void this.saveToFile(false));
  /**
   * The file each draft was opened from or saved to, this visit: Save writes
   * back to it. Browsers without the File System Access API never have one.
   */
  private readonly files = new Map<string, { file: CourseFile; name: string }>();
  private readonly playNote = el('div', 'ed-play-note hidden');
  /** Shown from a save the browser refused until one that works. */
  private readonly unsaved = el('p', 'ed-unsaved hidden');

  constructor(
    host: HTMLElement,
    private readonly assets: CartAssets,
    private readonly audio: Pico8Audio,
  ) {
    this.gfx = new Gfx(assets);
    this.squares = new LevelSquares(this.gfx, {
      onChoose: (level) => {
        this.current = level;
        this.message.close();
        this.refresh();
      },
      onMove: (from, before) => this.moveLevel(from, before),
      onTitle: (title) => this.nameLevel(title),
    });
    this.draft = loadDrafts()[0] ?? this.blankDraft();
    const ctx = this.roomCanvas.getContext('2d');
    if (!ctx) throw new Error('this browser cannot draw the editor');
    this.roomCtx = ctx;
    this.build();
    host.append(this.root);
    this.input.attach(window);
    window.addEventListener('keydown', (e) => this.onKey(e));
    this.setBrush(GROUND);
    this.showTab('paint');
    this.refresh();
  }

  private get level(): DraftLevel {
    return this.draft.levels[this.current];
  }

  private get atSummit(): boolean {
    return this.current === this.draft.levels.length - 1;
  }

  // -- building ---------------------------------------------------------------

  private build(): void {
    const body = el('div', 'ed-body');
    body.append(this.buildLevels(), this.buildStage(), this.buildTabs());
    this.unsaved.setAttribute('role', 'alert');
    this.unsaved.append(
      editorIcon('warn'),
      'Your latest changes are not saved: this browser’s storage is full or turned off. ' +
        'Use SAVE to keep the course in a file.',
    );
    this.root.append(this.buildBar(), body, this.unsaved);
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
    this.courseTitle.addEventListener('input', () => this.sizeFields());
    titled.append(this.courseTitle, this.courseMenu.toggle, this.courseMenu.menu);
    const by = el('label', 'ed-author');
    this.author.placeholder = 'no author';
    this.author.title = 'Who made the course: shown on its tag';
    this.author.setAttribute('aria-label', 'Author');
    this.author.addEventListener('input', () => this.sizeFields());
    by.append('by', this.author);
    heading.append(name, titled, by);
    const file = el('div', 'ed-file-tools');
    file.setAttribute('role', 'group');
    file.setAttribute('aria-label', 'File');
    file.append(
      toolButton('new', 'NEW', () => this.show(this.blankDraft())),
      toolButton('open', 'OPEN', () => void this.openFromFile()),
      this.saveButton,
    );
    bar.append(back, heading, file, this.runBar.node);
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
    scroll.append(this.squares.node);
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
    const canvas = this.roomCanvas;
    canvas.width = 128;
    canvas.height = 128;
    canvas.style.width = `${128 * ROOM_SCALE}px`;
    canvas.style.height = `${128 * ROOM_SCALE}px`;
    canvas.addEventListener('pointerdown', (e) => this.onPointer(e, 'down'));
    canvas.addEventListener('pointermove', (e) => this.onPointer(e, 'move'));
    canvas.addEventListener('pointerleave', () => {
      this.hover = null;
      this.pointer = null;
      this.paths.leave();
      this.drawRoom();
    });
    canvas.addEventListener('dblclick', (e) => this.onDoubleClick(e));
    window.addEventListener('pointerup', () => {
      this.endTap();
      this.endStroke();
      this.paths.up();
    });
    window.addEventListener('pointercancel', () => (this.tap = null));
    canvas.addEventListener('contextmenu', (e) => e.preventDefault());

    this.spacer.append(canvas);
    this.scroller.append(this.spacer);
    this.scroller.addEventListener('scroll', () => this.onScroll());
    const { frame, stage } = this;
    frame.append(
      this.scroller,
      this.hint.node,
      this.message.node,
      this.paths.node,
      this.turnMark,
      this.playNote,
    );
    stage.append(frame);

    this.paintTool.title = 'Paint (left click paints, right click erases)';
    this.paintTool.setAttribute('aria-label', 'Paint');
    this.textTool.title = 'Text: type the hint and messages on the room (T)';
    this.textTool.setAttribute('aria-label', 'Text');
    this.textTool.append(editorIcon('text'));
    const tools = el('div', 'ed-tools');
    this.selectTool.title =
      'Select: drag a box round anything to make it move, or click a cloud to set its speed (M)';
    this.selectTool.setAttribute('aria-label', 'Select');
    this.selectTool.append(editorIcon('select'));
    tools.append(this.paintTool, this.selectTool, this.textTool, this.status);

    middle.append(stage, tools);
    return middle;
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
        const b = button('ed-brush', undefined, () => this.pressBrush(brush));
        this.faceButton(b, brush);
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
    this.levelTitle.setAttribute('aria-label', 'Title of this level (blank: the altitude)');
    const size = el('div', 'ed-field');
    const sizes = el('div', 'ed-size');
    sizes.append(this.widthField, this.heightField);
    this.widthField.addEventListener('change', () => this.resize('width'));
    this.heightField.addEventListener('change', () => this.resize('height'));
    size.append(
      el('span', 'ed-label', 'size in tiles: wide, high'),
      sizes,
      el('span', 'ed-help', '16 by 16 is one screen. A room grows to the right and upwards.'),
    );
    const text = el('div', 'ed-field');
    text.append(el('span', 'ed-label', 'text in this room'), this.textList);
    level.append(
      field('title', this.levelTitle, 'Blank shows the altitude. Also typed on its square.'),
      size,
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
  private change(edit: () => void, fields = true): void {
    this.pushUndo();
    edit();
    this.commit(fields);
  }

  private pushUndo(): void {
    this.history.push(structuredClone(this.draft));
  }

  private commit(fields = true): void {
    this.store(this.draft);
    this.refresh(fields);
  }

  /** Saves `draft` to this browser, and says so for as long as it cannot. */
  private store(draft: Draft): void {
    this.unsaved.classList.toggle('hidden', saveDraft(draft));
  }

  private step(way: 'undo' | 'redo'): void {
    const draft = this.history[way](this.draft);
    if (!draft) return;
    this.draft = draft;
    this.current = Math.min(this.current, draft.levels.length - 1);
    this.message.close();
    this.commit();
  }

  /** Shows another draft from the start, with nothing to undo. */
  private show(draft: Draft): void {
    this.draft = draft;
    this.current = 0;
    this.history.clear();
    this.message.close();
    this.commit();
  }

  private deleteCourse(): void {
    if (!confirm(`Delete "${this.draft.title}"? This cannot be undone.`)) return;
    deleteDraft(this.draft.id);
    this.show(loadDrafts()[0] ?? this.blankDraft());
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
      const draft = fromCourse(course, Math.random, parseCourseRoutes(json, course.levels.length));
      // The same course opened again edits the draft already here.
      const same = loadDrafts().find((d) => (d.fileId || d.id) === (draft.fileId || draft.id));
      if (same && draft.fileId) draft.id = same.id;
      if (opened.file) this.files.set(draft.id, { file: opened.file, name: opened.name });
      this.show(draft);
      this.status.textContent = `Opened ${opened.name}.`;
    } catch (err) {
      const why = err instanceof CourseError ? err.message : 'it is not a course file';
      this.status.textContent = `Could not open ${opened.name}: ${why}.`;
    }
  }

  /** The title and author fields are as wide as what is in them, so the title's ▾ follows it. */
  private sizeFields(): void {
    for (const input of [this.courseTitle, this.author]) {
      input.style.width = `${Math.max(input.value.length, input.placeholder.length, 4) + 1}ch`;
    }
  }

  /** A new course, by you: the name you play under. */
  private blankDraft(): Draft {
    return newDraft(Math.random, loadSettings().name);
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

  private nameLevel(title: string): void {
    this.change(() => (this.level.title = title), false);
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

  /** A palette button picks its brush, and turns the one already in hand. */
  private pressBrush(entry: Brush): void {
    const inHand = this.tool === 'paint' && listed(this.brush) === entry;
    this.setBrush((inHand && turned(this.brush)) || (this.facing.get(entry) ?? entry));
  }

  private setBrush(brush: Brush): void {
    this.brush = brush;
    const entry = listed(brush);
    if (turned(brush)) {
      this.facing.set(entry, brush);
      const b = this.brushButtons.get(entry);
      if (b) this.faceButton(b, brush);
    }
    for (const [b, node] of this.brushButtons) node.classList.toggle('active', b === entry);
    this.paintTool.replaceChildren(tileIcon(this.gfx, brush));
    this.setTool('paint');
  }

  /** Puts a brush's picture and name on its palette button. */
  private faceButton(b: HTMLButtonElement, brush: Brush): void {
    const way = facing(brush);
    const to = heading(brush);
    b.title = turned(brush) ? `${brush.name} (click again or R to ${this.turning()})` : brush.name;
    b.setAttribute('aria-label', brush.name);
    b.replaceChildren(tileIcon(this.gfx, brush));
    if (to) b.append(headingMark(to));
    if (way === null) return;
    const mark = turnMark();
    mark.dataset.way = String(way);
    b.append(mark);
  }

  private painting(): string {
    return `painting: ${this.brush.name}${heading(this.brush) ? ' · drag for a longer one' : ''}${turned(this.brush) ? ` · R to ${this.turning()}` : ''}`;
  }

  private setTool(tool: Tool): void {
    this.tool = tool;
    this.paintTool.setAttribute('aria-pressed', String(tool === 'paint'));
    this.selectTool.setAttribute('aria-pressed', String(tool === 'select'));
    this.textTool.setAttribute('aria-pressed', String(tool === 'text'));
    this.root.classList.toggle('text-tool', tool === 'text');
    if (tool !== 'text') this.message.close();
    this.paths.open();
    if (tool === 'paint') {
      this.showTab('paint');
      this.status.textContent = this.painting();
    } else if (tool === 'text')
      this.status.textContent =
        'Type the hint on the room; drag its handle to move it. Click a message tile to write its message.';
    this.drawRoom();
  }

  private openMessage(cell: string): void {
    const text = this.level.messages.get(cell);
    if (text === undefined) return;
    const [x, y] = cell.split(',').map(Number);
    this.reveal(x, y);
    this.message.show(cell, text);
  }

  // -- a room larger than the screen --------------------------------------------

  /** Which level is on screen. */
  private levelKey(): string {
    return `${this.draft.id} ${this.current}`;
  }

  /** Fits the scroll area to the room, on the spawn if it is another level than before. */
  private fitScroll(): void {
    const { level, scroller, spacer, stage } = this;
    scroller.classList.toggle('wide', level.width * 8 > SCREEN_W);
    scroller.classList.toggle('tall', level.height * 8 > SCREEN_W);
    spacer.style.width = `${level.width * 8 * ROOM_SCALE}px`;
    spacer.style.height = `${level.height * 8 * ROOM_SCALE}px`;
    // Where scrollbars take up room, they go beside the canvas, not over it.
    const side = SCREEN_W * ROOM_SCALE;
    scroller.style.width = `${side}px`;
    scroller.style.height = `${side}px`;
    const right = scroller.offsetWidth - scroller.clientWidth;
    const under = scroller.offsetHeight - scroller.clientHeight;
    scroller.style.width = `${side + right}px`;
    scroller.style.height = `${side + under}px`;
    stage.style.paddingRight = right > 0 ? `${6 + right}px` : '';
    stage.style.paddingBottom = under > 0 ? `${6 + under}px` : '';

    const viewed = this.levelKey();
    if (viewed !== this.viewed) {
      this.viewed = viewed;
      this.scrollTo(spawnView(level));
    } else this.scrollTo(this.view);
  }

  /** Shows the room from `view`, or as near as its edges allow. */
  private scrollTo(view: { x: number; y: number }): void {
    this.scroller.scrollLeft = view.x * ROOM_SCALE;
    this.scroller.scrollTop = view.y * ROOM_SCALE;
    this.readScroll();
  }

  private readScroll(): void {
    const { level, scroller, frame } = this;
    const half = SCREEN_W / 2;
    this.view = clampView(
      level,
      scroller.scrollLeft / ROOM_SCALE + half,
      scroller.scrollTop / ROOM_SCALE + half,
    );
    frame.style.setProperty('--grid-x', `${-this.view.x * ROOM_SCALE}px`);
    frame.style.setProperty('--grid-y', `${-this.view.y * ROOM_SCALE}px`);
    this.message.place();
    this.paths.place();
  }

  private onScroll(): void {
    this.readScroll();
    this.hover = null;
    this.pointer = null;
    this.drawRoom();
  }

  /** Scrolls to a cell, if it is not in view. */
  private reveal(x: number, y: number): void {
    const { view } = this;
    const seen = (at: number, from: number): boolean => at >= from && at + 8 <= from + SCREEN_W;
    if (seen(x * 8, view.x) && seen(y * 8, view.y)) return;
    this.scrollTo(clampView(this.level, x * 8 + 4, y * 8 + 4));
    this.drawRoom();
  }

  /** Takes the size typed into one of the fields, or the nearest the room may have. */
  private resize(typed: 'width' | 'height'): void {
    const level = this.level;
    const size = { width: level.width, height: level.height };
    const input = typed === 'width' ? this.widthField : this.heightField;
    const other = typed === 'width' ? size.height : size.width;
    const asked = Number(input.value);
    size[typed] = allowedSide(asked, other);
    input.value = String(size[typed]);
    if (size[typed] !== asked) {
      this.status.textContent = `A room ${other} tiles ${typed === 'width' ? 'high' : 'wide'} can be 16 to ${allowedSide(Infinity, other)} ${typed === 'width' ? 'wide' : 'high'}.`;
    }
    if (size[typed] === level[typed]) return;
    this.message.close();
    this.change(() => {
      const down = resizeLevel(level, size.width, size.height);
      // A clear of the room as it was proves nothing about it now.
      level.routes = [];
      this.view = { x: this.view.x, y: this.view.y + down * 8 };
    });
  }

  // -- painting -----------------------------------------------------------------

  /** Where the pointer is, in room pixels, or null if it is off the room. */
  private pointAt(e: MouseEvent): Cell | null {
    const r = this.roomCanvas.getBoundingClientRect();
    const x = ((e.clientX - r.left) / r.width) * SCREEN_W;
    const y = ((e.clientY - r.top) / r.height) * SCREEN_W;
    if (x < 0 || y < 0 || x >= SCREEN_W || y >= SCREEN_W) return null;
    return { x: x + this.view.x, y: y + this.view.y };
  }

  private cellAt(e: MouseEvent): Cell | null {
    const at = this.pointAt(e);
    return at && { x: Math.floor(at.x / 8), y: Math.floor(at.y / 8) };
  }

  private onPointer(e: PointerEvent, kind: 'down' | 'move'): void {
    if (this.run) return;
    const cell = this.cellAt(e);
    const at = this.pointAt(e);
    this.hover = cell;
    this.pointer = at;
    if (this.tool === 'text') {
      if (kind === 'down' && cell) {
        const key = cellKey(cell);
        if (this.level.messages.has(key)) {
          this.openMessage(key);
          e.preventDefault();
        } else this.message.close();
      }
      this.drawRoom();
      return;
    }
    if (this.tool === 'select') {
      if (at && kind === 'down' && e.button === 0) {
        this.roomCanvas.setPointerCapture(e.pointerId);
        this.paths.down(at.x, at.y);
      } else if (at) this.paths.move(at.x, at.y);
      return;
    }
    const placed = this.stroke ? null : this.turnable();
    if (kind === 'down' && e.button === 0 && at && cell && placed) {
      this.roomCanvas.setPointerCapture(e.pointerId);
      this.tap = { at, cell, home: this.homeCell(cell, at), placed };
      return;
    }
    if (kind === 'move' && this.tap) {
      const { tap } = this;
      if (cell && cellKey(cell) === cellKey(tap.cell)) return;
      this.tap = null;
      this.startStroke(tap.at, false, heading(tap.placed) ? tap.home : null);
      if (!heading(tap.placed)) this.paintAt(tap.at, tap.cell);
    } else if (kind === 'down') {
      const paints = e.button === 0 || e.button === 2;
      this.stroke = null;
      if (paints && at) this.startStroke(at, e.button === 2);
      this.roomCanvas.setPointerCapture(e.pointerId);
    }
    if (at && cell && this.stroke) this.paintAt(at, cell);
    else this.drawRoom();
    if (cell) this.sayCell(cell);
  }

  /** What is at a cell, and what the brush in hand would do there. */
  private sayCell({ x, y }: Cell): void {
    const tile = this.level.tiles[y * this.level.width + x];
    const placed = this.stroke ? null : this.turnable();
    const more = placed && heading(placed) ? ', drag to move' : '';
    const does = placed
      ? `${placed.name} · click to ${this.turning(placed)}${more}`
      : this.painting();
    this.status.textContent = `cell ${x},${y} · tile ${tile} · ${does}`;
  }

  /** The piece under the pointer, as the brush that painted it, if a click would turn it. */
  private turnable(): Brush | null {
    const { hover, pointer, level } = this;
    if (this.tool !== 'paint' || !hover || !pointer) return null;
    const rail = level.rails[this.pieceUnder(pointer, false)];
    if (!rail) {
      const { x, y } = this.homeCell(hover, pointer);
      return facingAs(this.brush, level.tiles[y * level.width + x]);
    }
    const [cx, cy] = cellOf(rail, pointer.x, pointer.y);
    const under = rail.cells.find(([x, y]) => x === cx && y === cy);
    return under ? facingAs(this.brush, under[2]) : null;
  }

  /** The cell of the cloud that reaches a spot, or else the spot's own. */
  private homeCell(cell: Cell, at: Cell): Cell {
    return cloudAt(this.level, at) ?? cell;
  }

  /** What another click does to a brush that turns, in words. */
  private turning(brush = this.brush): string {
    return heading(brush) ? 'change direction' : 'turn';
  }

  /** Turns the piece that was clicked, and the brush with it, as one edit. */
  private endTap(): void {
    const { tap } = this;
    this.tap = null;
    const brush = tap && turned(tap.placed);
    if (!tap || !brush || this.run || this.tool !== 'paint') return;
    this.setBrush(brush);
    if (heading(brush)) {
      this.change(() => {
        turnCloud(this.level, tap.home);
        this.level.routes = [];
      });
    } else {
      this.startStroke(tap.at, false);
      this.paintAt(tap.at, tap.home);
      this.endStroke();
    }
    this.sayCell(tap.cell);
  }

  /** Double-clicking the hint or a message tile while painting starts typing there. */
  private onDoubleClick(e: MouseEvent): void {
    if (this.run || this.tool !== 'paint') return;
    const cell = this.cellAt(e);
    if (!cell) return;
    const key = cellKey(cell);
    // Two quick clicks there were two turns.
    if (this.turnable()) return;
    // The hint is fixed to the screen, not the room.
    const y = cell.y * 8 - this.view.y;
    const { hintY, hintLines } = this.level;
    if (this.level.messages.has(key)) {
      this.setTool('text');
      this.openMessage(key);
    } else if (hintLines.length > 0 && y >= hintY - 8 && y < hintY + hintLines.length * LINE_H) {
      this.setTool('text');
      this.hint.focus();
    }
  }

  private endStroke(): void {
    const stroke = this.stroke;
    this.stroke = null;
    if (stroke?.saved) this.commit();
  }

  /** `moved` is the cloud that the stroke moves, instead of painting. */
  private startStroke(at: Cell, erase: boolean, moved: Cell | null = null): void {
    const piece = this.pieceUnder(at, erase);
    this.stroke = { erase, saved: false, piece: piece < 0 ? null : piece };
    if (erase || !heading(this.brush)) return;
    this.stroke.cloud = {
      home: moved,
      was: moved,
      from: { x: Math.floor(at.x / 8), y: Math.floor(at.y / 8) },
      tiles: this.level.tiles.slice(),
      clouds: new Map(this.level.clouds),
    };
  }

  /** One dab of the stroke in progress. */
  private paintAt(at: Cell, cell: Cell): void {
    const { stroke } = this;
    if (!stroke) return;
    if (stroke.piece !== null) this.paintMoving(at, stroke, stroke.piece);
    else if (stroke.cloud) this.dragCloud(cell, stroke, stroke.cloud);
    // Whichever part of a cloud is wiped, all of it goes.
    else this.paintCell(stroke.erase ? this.homeCell(cell, at) : cell, stroke);
  }

  /** The piece that moves at a spot, which a stroke from there paints; or -1. */
  private pieceUnder({ x, y }: Cell, erase: boolean): number {
    return erase || brushRides(this.brush) ? pieceAt(this.level.rails, x, y) : -1;
  }

  /** The same for a stroke on a piece that moves. Wiping the last of it takes its path too. */
  private paintMoving({ x, y }: Cell, stroke: Stroke, i: number): void {
    const { level } = this;
    const rail = level.rails[i];
    if (!rail || stroke.wiped) return;
    const next = paintPiece(rail, this.brush, x, y, stroke.erase);
    if (next === rail) return;
    if (!stroke.saved) this.pushUndo();
    stroke.wiped = next === null;
    stroke.saved = true;
    level.rails = next ? replaced(level.rails, i, next) : spliced(level.rails, i, 1);
    level.routes = [];
    this.drawRoom();
  }

  /** A stroke of the cloud brush: a new cloud, longer the further it is drawn, or a placed one moved. */
  private dragCloud(to: Cell, stroke: Stroke, cloud: CloudStroke): void {
    const { level, brush } = this;
    const { was, from } = cloud;
    if (brush.kind !== 'tile') return;
    // From the room as it was each time, so that what it passes over stays.
    const next = { ...level, tiles: cloud.tiles.slice(), clouds: new Map(cloud.clouds) };
    let home: Cell | null = was;
    if (!was) home = drawOutCloud(next, brush.tile, from, to.x);
    else if (cellKey(to) !== cellKey(from)) {
      home = moveCloud(next, was, { x: was.x + to.x - from.x, y: was.y + to.y - from.y });
    }
    // Something is there: it stays where it got to.
    if (!home) return;
    if (!stroke.saved) this.pushUndo();
    stroke.saved = true;
    cloud.home = home;
    Object.assign(level, { tiles: next.tiles, clouds: next.clouds, routes: [] });
    syncCells(level);
    this.drawRoom();
  }

  /** One cell of a stroke. A stroke is one undo step, saved when it ends. */
  private paintCell({ x, y }: Cell, stroke: Stroke): void {
    const tiles = this.level.tiles;
    const before = tiles.slice();
    paintTiles(this.level, this.brush, x, y, stroke.erase);
    if (tiles.every((t, i) => t === before[i])) return;
    if (!stroke.saved) {
      // Undo goes back to before the stroke: the copy made before this cell.
      const snapshot = structuredClone(this.draft);
      snapshot.levels[this.current].tiles = before;
      this.history.push(snapshot);
      stroke.saved = true;
    }
    // A clear of the room as it was proves nothing about it now.
    this.level.routes = [];
    syncCells(this.level);
    this.drawRoom();
  }

  // -- showing ------------------------------------------------------------------

  /**
   * Redraws everything from the draft. `fields` false is for an edit typed
   * into one of the fields: the squares (and the title typed on one) stay,
   * and only the room's picture on its square is redrawn.
   */
  private refresh(fields = true): void {
    const { draft, level, current } = this;
    const rooms = toCourse(draft).levels;
    if (fields) {
      this.squares.show(draft.levels, rooms, current);
      this.courseTitle.value = draft.title;
      this.author.value = draft.author;
      this.sizeFields();
      this.levelTitle.value = level.title;
      this.music.value = level.music === null ? '' : String(level.music);
      this.widthField.value = String(level.width);
      this.heightField.value = String(level.height);
      this.hint.fill();
      this.buildTextList();
    } else {
      // Whichever title field was not typed in follows the other.
      followField(this.levelTitle, level.title);
      this.squares.update(level, rooms[current], current);
    }
    this.paths.fill();
    this.levelTitle.placeholder = altitude(current);
    this.showFile();
    this.runBar.showChecks(draft);
    this.showRun();
    this.fitScroll();
    this.drawRoom();
  }

  /** The LEVEL tab's list of the room's hint and messages, to open on the room. */
  private buildTextList(): void {
    const level = this.level;
    const hint = button('ed-text-item', undefined, () => {
      this.setTool('text');
      this.hint.focus();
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

  private showRun(): void {
    this.runBar.showRun(this.run?.mode ?? null, this.level.routes.length, this.atSummit);
  }

  private drawRoom(): void {
    this.turnMark.classList.add('hidden');
    if (this.run) return;
    const g = this.gfx;
    drawRoomPicture(g, toCourse(this.draft).levels[this.current], this.view);
    g.camera(this.view.x, this.view.y);
    drawHiddenPaths(g, this.level.rails);
    this.drawHeadings();
    if (this.tool === 'select') this.paths.draw(g);
    else if (this.tool === 'text') {
      // Where the messages are, to click.
      for (const cell of this.level.messages.keys()) {
        const [x, y] = cell.split(',').map(Number);
        g.rect(x * 8 - 1, y * 8 - 1, x * 8 + 8, y * 8 + 8, cell === this.message.cell ? 7 : 8);
      }
    } else if (this.hover) {
      const { x, y, moves } = this.brushSpot(this.hover);
      const inHand = this.stroke?.cloud?.home;
      if (inHand) this.ringCloud(inHand);
      else if (!this.stroke && this.turnable()) this.drawTurnable(x, y);
      else if (heading(this.brush) && !this.stroke?.erase) this.drawCloudBrush(x, y);
      else {
        // Which way it faces, before it is painted.
        if (this.brush.kind === 'tile' && turned(this.brush) && !this.stroke?.erase) {
          g.rectfill(x, y, x + 7, y + 7, 0);
          g.spr(this.brush.tile, x, y);
          drawOwnTile(g, this.brush.tile, x, y);
        }
        const side = this.brush.kind === 'tile' ? this.brush.size * 8 : 8;
        // Yellow where it joins a piece that moves.
        g.rect(x, y, x + side - 1, y + side - 1, moves ? 10 : 7);
      }
    }
    g.camera(0, 0);
    g.present(this.roomCtx);
    this.hint.place();
  }

  /** A small arrow at the end each cloud moves to: its picture is the same both ways. */
  private drawHeadings(): void {
    const { level } = this;
    level.tiles.forEach((tile, i) => {
      if (!isCloud(tile)) return;
      const home = { x: i % level.width, y: Math.floor(i / level.width) };
      this.drawHeading(tile, home, cloudSettings(level, home).width);
    });
  }

  private drawHeading(tile: number, home: Cell, width: number): void {
    const right = tile === TILE_PLATFORM_RIGHT;
    const { x0, x1 } = cloudSpan(home, width);
    const room = this.level.width * 8;
    // Under the cloud where the room ends beside it.
    const ends = right ? x1 + 3 >= room : x0 < 4;
    const x = right ? (ends ? room - 3 : x1 + 2) : ends ? 2 : x0 - 3;
    const y = home.y * 8 + (ends ? 5 : 0);
    this.gfx.rectfill(x, y, x, y + 2, 10);
    this.gfx.pset(x + (right ? 1 : -1), y + 1, 10);
  }

  /** The cloud the brush would place, and which way it would go. */
  private drawCloudBrush(x: number, y: number): void {
    if (this.brush.kind !== 'tile') return;
    drawCloud(this.gfx, x - 4, y, CLOUD_WIDTH);
    this.drawHeading(this.brush.tile, { x: x / 8, y: y / 8 }, CLOUD_WIDTH);
    this.gfx.rect(x - 5, y - 2, x + 12, y + 7, 7);
  }

  private ringCloud(home: Cell): void {
    const { x0, x1 } = cloudSpan(home, cloudSettings(this.level, home).width);
    this.gfx.rect(x0 - 1, home.y * 8 - 2, x1, home.y * 8 + 7, 10);
  }

  /** Rings the piece at a spot in room pixels, with the turn mark at its corner. */
  private drawTurnable(x: number, y: number): void {
    if (heading(this.brush) && this.hover && this.pointer) {
      // Its arrow is always there: a cloud is not turned, only sent the other way.
      this.ringCloud(this.homeCell(this.hover, this.pointer));
      return;
    }
    this.gfx.rect(x - 1, y - 1, x + 8, y + 8, 10);
    const { turnMark: mark, view } = this;
    // On its left where the room ends on its right.
    const left = x - view.x > SCREEN_W - 13 ? x - view.x - 5 : x - view.x + 10;
    mark.style.left = `${left * ROOM_SCALE}px`;
    mark.style.top = `${Math.max(0, y - view.y - 1) * ROOM_SCALE}px`;
    mark.classList.remove('hidden');
  }

  /** Where the brush would paint, in room pixels: on the room, or on a piece that moves. */
  private brushSpot(cell: Cell): Cell & { moves: boolean } {
    const { pointer, stroke } = this;
    const { rails } = this.level;
    const i = stroke ? (stroke.piece ?? -1) : pointer ? this.pieceUnder(pointer, false) : -1;
    if (!pointer || !rails[i]) return { x: cell.x * 8, y: cell.y * 8, moves: false };
    const at = placeOf(rails[i], 0);
    const [cx, cy] = cellOf(rails[i], pointer.x, pointer.y);
    return { x: at.x + cx * 8, y: at.y + cy * 8, moves: true };
  }

  // -- playtest -----------------------------------------------------------------

  private toggleRun(mode: RunMode): void {
    if (!this.run) this.startRun(mode);
    else if (this.run.mode === mode) this.stopRun();
  }

  private startRun(mode: RunMode): void {
    const { draft, level } = this;
    if (mode === 'record' && this.atSummit) return;
    if (mode === 'watch' && level.routes.length === 0) return;
    if (problems(draft).length > 0) {
      this.status.textContent = `Fix what the checks say to ${mode}.`;
      this.runBar.openChecks(mode);
      return;
    }
    this.message.close();
    blurFocus();
    const room = this.current;
    const options = {
      game: { course: toCourse(draft), flags: this.assets.flags },
      room,
      draw: (world: World) => {
        world.draw(this.gfx);
        this.gfx.present(this.roomCtx);
      },
      note: (text: string) => (this.playNote.textContent = text),
    };
    if (mode === 'watch') this.run = watchClears(options, level.routes.map(decodeRoute));
    else {
      const { input, audio } = this;
      const onClear = (route: EncodedRoute): void => {
        // Out of the room: its clear is kept, and recording is done.
        const replaced = level.routes.length > 0;
        setRoute(level, route);
        this.store(draft);
        this.stopRun();
        this.status.textContent = `${replaced ? 'Replaced the' : 'Recorded a'} clear of room ${room + 1}.`;
      };
      this.run = playRoom({
        ...options,
        input,
        audio,
        onClear: mode === 'record' ? onClear : undefined,
      });
    }
    this.showRun();
    this.playNote.classList.toggle('recording', mode === 'record');
    this.playNote.classList.remove('hidden');
    this.root.classList.add('playing');
  }

  private stopRun(): void {
    const run = this.run;
    if (!run) return;
    run.stop();
    this.run = null;
    // Back to the level a play ended on; a recording stays on its room.
    if (run.mode === 'play') this.current = Math.min(run.level(), this.draft.levels.length - 1);
    this.playNote.classList.add('hidden');
    this.root.classList.remove('playing');
    this.refresh();
  }

  private onKey(e: KeyboardEvent): void {
    if (this.handleKey(e)) e.preventDefault();
  }

  /** Acts on a shortcut. False leaves the key to the browser. */
  private handleKey(e: KeyboardEvent): boolean {
    const mod = e.ctrlKey || e.metaKey;
    const key = e.key.toLowerCase();
    const mode = RUN_KEYS[e.key];
    if (e.key === 'Escape' && this.run) this.stopRun();
    else if (mode) this.toggleRun(mode);
    else if ((e.key === 'ArrowLeft' || e.key === 'ArrowRight') && this.run?.step) {
      this.run.step(e.key === 'ArrowLeft' ? -1 : 1);
    } else if (this.run) return false;
    // Saving works from anywhere, a text field included, as in any editor.
    else if (mod && key === 's') void this.saveToFile(e.shiftKey);
    else if (e.key === 'Escape' && this.tool === 'text') {
      if (this.message.cell !== null) this.message.close();
      else {
        blurFocus();
        this.setTool('paint');
      }
    } else if (isEditableTarget(e.target)) return false;
    else if (this.tool === 'select' && !mod && !e.altKey && this.paths.key(e)) return true;
    else if (e.key === 'Escape' && this.tool === 'select') this.setTool('paint');
    else if (mod && key === 'z') this.step(e.shiftKey ? 'redo' : 'undo');
    else if (mod && key === 'y') this.step('redo');
    else if (e.altKey && e.key.startsWith('Arrow')) {
      // Moves the level on screen, as dragging its square does.
      const back = e.key === 'ArrowLeft' || e.key === 'ArrowUp';
      this.moveLevel(this.current, this.current + (back ? -1 : 2));
    } else if (!mod && !e.altKey && key === 't') {
      this.setTool(this.tool === 'text' ? 'paint' : 'text');
      if (this.tool === 'text') this.hint.focus();
    } else if (!mod && !e.altKey && key === 'm') {
      this.setTool(this.tool === 'select' ? 'paint' : 'select');
    } else if (!mod && !e.altKey && key === 'r' && this.tool === 'paint') {
      const brush = turned(this.brush, e.shiftKey);
      if (!brush) return false;
      this.setBrush(brush);
    } else return false;
    return true;
  }
}
