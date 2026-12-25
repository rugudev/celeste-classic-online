/**
 * The select tool: pick a piece of the room, pull a path out of it, and change
 * that path on the room itself, with a small box of settings beside whatever
 * is chosen. A cloud, which moves by itself, is chosen with a click. Our own code (MIT).
 */

import { SCREEN_W, type Gfx } from '../engine/gfx.ts';
import { MAX_RAILS, railGoes } from '../game/course-file.ts';
import { TILE_PLATFORM_RIGHT } from '../game/constants.ts';
import type { Rail, RailPoint } from '../game/course.ts';
import { CLOUD_SPEED, isCloud } from '../game/own/cloud.ts';
import { drawLine, drawPieces, drawStretch, placeOf, stretches } from '../game/own/rail.ts';
import { button, el } from '../ui/dom.ts';
import { editorIcon, type EditorIconName } from '../ui/icons.ts';
import { motion } from '../ui/motion.ts';
import {
  cellKey,
  cloudAt,
  cloudSettings,
  cloudSpan,
  moveCloud,
  removeCloud,
  setCloud,
  turnCloud,
  type Cell,
} from './clouds.ts';
import type { DraftLevel } from './draft.ts';
import {
  anchorOf,
  clearArea,
  extended,
  fitArea,
  lift,
  lineAt,
  pieceAt,
  placeAlong,
  putDown,
  replaced,
  routeOf,
  shifted,
  spliced,
  splitStretch,
  withRoute,
  withoutPoint,
  type Area,
  type PathPart,
  type Route,
} from './pieces.ts';
import { ROOM_SCALE } from './room-size.ts';

const YELLOW = 10;
const WHITE = 7;
const RED = 8;
/** How near the pointer must be to a piece's handle, in room pixels. */
const HANDLE_REACH = 7;
/** The gap between what is chosen and its box, and the box and the room's edge, on screen. */
const GAP = 12;
const EDGE = 4;

interface Choice {
  readonly name: string;
  readonly icon: EditorIconName;
  readonly set: () => void;
  readonly now?: boolean;
  /** Why it cannot be chosen, if it cannot. */
  readonly off?: string | undefined;
}

/** One button of the box. It opens a list of its choices, or flips between two, or does its only one. */
interface Setting {
  readonly name: string;
  readonly key: string;
  readonly choices: readonly Choice[];
}

type Act =
  | { readonly kind: 'box' | 'path'; readonly from: RailPoint; to: RailPoint }
  | { readonly kind: 'extend'; readonly part: PathPart; readonly from: RailPoint; to: RailPoint }
  | { readonly kind: 'cloud'; readonly was: Cell; readonly from: RailPoint; moved: boolean }
  | {
      readonly kind: 'drag';
      readonly part: PathPart;
      readonly from: RailPoint;
      moved: boolean;
      /** The point beneath it, which a click there chooses instead. */
      readonly under?: PathPart;
    };

/** What a press at a spot would take hold of. */
interface Aim {
  readonly handle: boolean;
  readonly part: PathPart | null;
  /** The point beneath a piece, which a click there chooses instead. */
  readonly under: PathPart | null;
}

interface PathToolOptions {
  /** The level on screen, and a name for it that changes when another is shown. */
  readonly level: () => DraftLevel;
  readonly levelKey: () => string;
  /** The room pixel at the top left of what is shown. */
  readonly view: () => { readonly x: number; readonly y: number };
  /** Whether it is the tool in hand, with the room there to edit. */
  readonly inHand: () => boolean;
  /** Called before the level changes, and once it has. A drag is one edit. */
  readonly beginEdit: () => void;
  readonly endEdit: () => void;
  readonly redraw: () => void;
  readonly say: (text: string) => void;
}

const same = (a: RailPoint, b: RailPoint): boolean => a[0] === b[0] && a[1] === b[1];
const cell = (x: number, y: number): RailPoint => [Math.floor(x / 8), Math.floor(y / 8)];

/** A point of a path, with an edge of its own so that it shows on the ground it is over. */
function drawNode(g: Gfx, x: number, y: number, colour: number): void {
  g.rectfill(x, y, x + 7, y + 7, 0);
  g.rect(x + 1, y + 1, x + 6, y + 6, colour);
  g.rectfill(x + 2, y + 2, x + 5, y + 5, 5);
  g.rectfill(x + 3, y + 3, x + 4, y + 4, 6);
}

export class PathTool {
  /** The box of settings, to lay over the room. */
  readonly node = el('div', 'ed-path-box hidden');
  /** What is picked of the room, which has no path yet. */
  private picked: Area | null = null;
  private chosen: PathPart | null = null;
  /** The cloud that is chosen instead, by its cell. */
  private cloud: Cell | null = null;
  private act: Act | null = null;
  /** Where the pointer is over the room, in room pixels. */
  private pointer: RailPoint | null = null;
  /** The setting whose choices are listed. */
  private listed = '';
  private shown = '';
  /** Ticks the spark on the chosen path has run for, and whether it is running. */
  private ticks = 0;
  private sparking = false;

  constructor(private readonly options: PathToolOptions) {
    this.node.setAttribute('role', 'group');
    this.node.setAttribute('aria-label', 'Path settings');
  }

  private get rails(): readonly Rail[] {
    return this.options.level().rails;
  }

  /** The tool was picked. */
  open(): void {
    this.fill();
    this.options.say(this.advice());
  }

  /** Brings the box up to date with the level on screen, as it is now. */
  fill(): void {
    const key = this.options.levelKey();
    if (key !== this.shown) {
      this.shown = key;
      this.letGo();
    }
    if (this.picked) this.picked = fitArea(this.options.level(), this.picked);
    if (this.chosen) {
      const rail = this.rails[this.chosen.rail];
      const most = { piece: 1, point: rail?.points.length, stretch: rail?.speed.length };
      if (!rail || this.chosen.at >= most[this.chosen.kind]) this.chosen = null;
    }
    const { cloud } = this;
    const level = this.options.level();
    if (cloud && !isCloud(level.tiles[cloud.y * level.width + cloud.x])) this.cloud = null;
    this.build();
    this.spark();
  }

  private letGo(): void {
    this.picked = null;
    this.chosen = null;
    this.cloud = null;
    this.act = null;
    this.listed = '';
  }

  private choose(part: PathPart | null, cloud: Cell | null = null): void {
    this.chosen = part;
    this.cloud = cloud;
    this.picked = null;
    this.listed = '';
    this.fill();
    this.options.say(this.advice());
    this.options.redraw();
  }

  // -- on the room ----------------------------------------------------------------

  private aim(x: number, y: number): Aim {
    const handle = this.handle();
    if (handle && Math.hypot(x - handle[0], y - handle[1]) < HANDLE_REACH) {
      return { handle: true, part: null, under: null };
    }
    const { chosen } = this;
    const piece = pieceAt(this.rails, x, y);
    // The path in hand is there to take hold of, even beneath what rides it.
    // Any other is where nothing covers it.
    let line = chosen && lineAt(this.rails, chosen.rail, x, y);
    for (let i = this.rails.length - 1; !line && piece < 0 && i >= 0; i--) {
      line = lineAt(this.rails, i, x, y);
    }
    // The first point is where a piece usually is: a drag there is the piece's,
    // and a click on a piece already chosen reaches the point.
    const covered = line?.at === 0 && piece === line.rail && !this.isChosen(line);
    if (line?.kind === 'point' && !covered) return { handle: false, part: line, under: null };
    if (piece < 0) return { handle: false, part: line, under: null };
    const under = line?.kind === 'point' && chosen?.kind === 'piece' ? line : null;
    return { handle: false, part: { rail: piece, kind: 'piece', at: 0 }, under };
  }

  private isChosen({ rail, kind, at }: PathPart): boolean {
    const { chosen } = this;
    return chosen?.rail === rail && chosen.kind === kind && chosen.at === at;
  }

  down(x: number, y: number): void {
    this.pointer = [x, y];
    const from = cell(x, y);
    const { handle, part, under } = this.aim(x, y);
    if (handle) this.act = { kind: 'path', from, to: from };
    else if (part?.kind === 'point') {
      const { loops, points } = this.rails[part.rail];
      const isEnd = !loops && (part.at === 0 || part.at === points.length - 1);
      // An end goes on from there, until it is the point that is chosen.
      const extend = isEnd && !this.isChosen(part);
      if (!isEnd) this.choose(part);
      this.act = extend
        ? { kind: 'extend', part, from, to: from }
        : { kind: 'drag', part, from, moved: false };
    } else {
      const cloud = part ? null : cloudAt(this.options.level(), { x, y });
      this.choose(part, cloud);
      if (cloud) this.act = { kind: 'cloud', was: cloud, from, moved: false };
      else if (part?.kind === 'piece') {
        this.act = { kind: 'drag', part, from, moved: false, ...(under && { under }) };
      } else if (!part) this.act = { kind: 'box', from, to: from };
    }
    this.place();
  }

  move(x: number, y: number): void {
    this.pointer = [x, y];
    const { act } = this;
    if (act?.kind === 'drag') this.dragTo(act, x, y);
    else if (act?.kind === 'cloud') this.dragCloud(act, x, y);
    else if (act) act.to = cell(x, y);
    if (act) this.place();
    this.options.redraw();
  }

  leave(): void {
    this.pointer = null;
  }

  up(): void {
    const { act } = this;
    this.act = null;
    if (!act) return;
    if (act.kind === 'drag') {
      if (act.moved) this.options.endEdit();
      else if (act.under) this.choose(act.under);
    } else if (act.kind === 'cloud') {
      if (act.moved) this.options.endEdit();
    } else if (act.kind === 'box') this.pick(act);
    else if (act.kind === 'extend') {
      if (same(act.from, act.to)) this.choose(act.part);
      else this.extend(act.part, act.to);
    } else if (!same(act.from, act.to)) this.lift(act.to);
    this.place();
    this.options.redraw();
  }

  private pick({ from, to }: { from: RailPoint; to: RailPoint }): void {
    this.picked = fitArea(this.options.level(), {
      x0: Math.min(from[0], to[0]),
      y0: Math.min(from[1], to[1]),
      x1: Math.max(from[0], to[0]),
      y1: Math.max(from[1], to[1]),
    });
    this.options.say(this.advice());
  }

  private lift(to: RailPoint): void {
    const area = this.picked;
    if (!area) return;
    if (this.rails.length >= MAX_RAILS) {
      this.options.say(`A room can have ${MAX_RAILS} paths.`);
      return;
    }
    if (same(anchorOf(area), to)) return;
    this.edit((level) => {
      const rail = lift(level, area, to);
      if (!rail) return;
      level.rails = [...level.rails, rail];
      this.picked = null;
      this.chosen = { rail: level.rails.length - 1, kind: 'piece', at: 0 };
    });
    this.options.say(this.advice());
  }

  private extend({ rail: i, at }: PathPart, to: RailPoint): void {
    const next = extended(this.rails[i], at === 0, to);
    if (!next) {
      this.options.say('The path cannot go there.');
      return;
    }
    this.chosen = next.loops
      ? { rail: i, kind: 'piece', at: 0 }
      : { rail: i, kind: 'stretch', at: at === 0 ? 0 : at };
    this.edit(() => this.put(i, next));
    this.options.say(this.advice());
  }

  private dragTo(act: Extract<Act, { kind: 'drag' }>, x: number, y: number): void {
    const { rail: i, kind, at } = act.part;
    const rail = this.rails[i];
    const { width, height } = this.options.level();
    let next = rail;
    if (kind === 'point') {
      const point = cell(x, y);
      if (point[0] < 0 || point[1] < 0 || point[0] >= width || point[1] >= height) return;
      const points = replaced(rail.points, at, point);
      if (same(point, rail.points[at]) || !railGoes(points, rail.loops)) return;
      next = { ...rail, points };
    } else {
      if (!act.moved && same(cell(x, y), act.from)) return;
      // A cell at a time, so that it lines up with the room.
      const start = Math.round(placeAlong(rail, x, y) / 8) * 8;
      if (start === rail.start) return;
      next = { ...rail, start };
    }
    if (!act.moved) {
      act.moved = true;
      this.options.beginEdit();
    }
    this.put(i, next);
  }

  private dragCloud(act: Extract<Act, { kind: 'cloud' }>, x: number, y: number): void {
    const { cloud } = this;
    if (!cloud) return;
    const [cx, cy] = cell(x, y);
    const to = { x: act.was.x + cx - act.from[0], y: act.was.y + cy - act.from[1] };
    if (cellKey(to) === cellKey(cloud)) return;
    this.moveCloud(cloud, to, () => {
      if (!act.moved) this.options.beginEdit();
      act.moved = true;
    });
  }

  /** Moves the chosen cloud, if nothing is in its way. `begin` is called before the level changes. */
  private moveCloud(from: Cell, to: Cell, begin: () => void): boolean {
    const level = this.options.level();
    const trial = { ...level, tiles: level.tiles.slice(), clouds: new Map(level.clouds) };
    const next = moveCloud(trial, from, to);
    if (!next) return false;
    begin();
    Object.assign(level, { tiles: trial.tiles, clouds: trial.clouds, routes: [] });
    this.cloud = next;
    return true;
  }

  // -- keys -----------------------------------------------------------------------

  /** Acts on a key. False leaves it to the rest of the editor. */
  key(e: KeyboardEvent): boolean {
    const nudge = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[
      e.key
    ];
    if (e.key === 'Escape') return this.cancel();
    if (e.key === 'Delete' || e.key === 'Backspace') this.remove();
    else if (nudge) return this.nudge(nudge[0], nudge[1]);
    else {
      const setting = this.settings().find((s) => s.key === e.key.toLowerCase());
      if (!setting) return false;
      this.step(setting);
    }
    return true;
  }

  /** Closes the list, or lets go of what is chosen. False if there was neither. */
  private cancel(): boolean {
    if (this.listed) {
      this.listed = '';
      this.build();
    } else if (this.chosen || this.picked || this.cloud) this.choose(null);
    else return false;
    return true;
  }

  /** Takes away what is chosen: a point, or a piece with its path, or what is picked. */
  private remove(): void {
    const { chosen, picked, cloud } = this;
    if (cloud) this.removeCloud(cloud);
    else if (picked) this.edit((level) => clearArea(level, picked));
    else if (chosen?.kind === 'point') this.removePoint(chosen);
    else if (chosen?.kind === 'piece') this.removePiece(chosen.rail);
  }

  private removeCloud(cloud: Cell): void {
    this.edit((level) => removeCloud(level, cloud));
    this.options.say('Deleted. Ctrl+Z brings it back.');
  }

  private removePiece(i: number): void {
    this.edit((level) => (level.rails = spliced(level.rails, i, 1)));
    this.options.say('Deleted, with its path. Ctrl+Z brings it back.');
  }

  /** Moves the chosen piece and its whole path, or the cloud, by a cell. */
  private nudge(dx: number, dy: number): boolean {
    const { cloud } = this;
    if (cloud) {
      const to = { x: cloud.x + dx, y: cloud.y + dy };
      if (this.moveCloud(cloud, to, this.options.beginEdit)) this.options.endEdit();
      return true;
    }
    if (this.chosen?.kind !== 'piece') return false;
    const i = this.chosen.rail;
    const next = shifted(this.rails[i], dx, dy, this.options.level());
    if (next) this.edit(() => this.put(i, next));
    return true;
  }

  // -- editing --------------------------------------------------------------------

  private put(i: number, rail: Rail): void {
    const level = this.options.level();
    level.rails = replaced(level.rails, i, rail);
    // A clear of the room as it was proves nothing about it now.
    level.routes = [];
  }

  private edit(edit: (level: DraftLevel) => void): void {
    this.options.beginEdit();
    const level = this.options.level();
    edit(level);
    level.routes = [];
    this.options.endEdit();
  }

  private removePoint({ rail: i, at }: PathPart): void {
    const next = withoutPoint(this.rails[i], at);
    // One point is no path.
    if (!next) {
      this.removePath(i);
      return;
    }
    this.chosen = {
      rail: i,
      kind: 'stretch',
      at: Math.min(Math.max(0, at - 1), next.speed.length - 1),
    };
    this.edit(() => this.put(i, next));
  }

  /** The next choice of a setting. */
  private step(setting: Setting): void {
    const choices = setting.choices.filter((c) => !c.off);
    if (choices.length === 0) return;
    this.listed = '';
    choices[(choices.findIndex((c) => c.now) + 1) % choices.length].set();
  }

  // -- the box --------------------------------------------------------------------

  private cloudChoices(cloud: Cell): Setting[] {
    const level = this.options.level();
    const { speed } = cloudSettings(level, cloud);
    const right = level.tiles[cloud.y * level.width + cloud.x] === TILE_PLATFORM_RIGHT;
    const turn = (): void => this.edit((l) => turnCloud(l, cloud));
    const speeds = [
      ['Slow', 'slow', 10],
      ['Medium', 'medium', CLOUD_SPEED],
      ['Fast', 'fast', 40],
      ['Zip', 'zip', 80],
    ] as const;
    return [
      {
        name: 'Speed',
        key: 's',
        choices: speeds.map(([name, icon, v]) => ({
          name,
          icon,
          now: v === speed,
          set: () => this.edit((l) => setCloud(l, cloud, { speed: v })),
        })),
      },
      {
        name: 'Direction',
        key: 'r',
        choices: [
          { name: 'Left', icon: 'left', now: !right, set: turn },
          { name: 'Right', icon: 'right', now: right, set: turn },
        ],
      },
      {
        name: 'Delete',
        key: 'x',
        choices: [{ name: 'Delete', icon: 'trash', set: () => this.removeCloud(cloud) }],
      },
    ];
  }

  private settings(): Setting[] {
    const { chosen, cloud } = this;
    if (cloud) return this.cloudChoices(cloud);
    if (!chosen) return [];
    const { rail: i, kind, at } = chosen;
    const rail = this.rails[i];
    const change = (over: Partial<Rail>) => () =>
      this.edit(() => this.put(i, { ...rail, ...over }));
    const speeds = (now: number | null, set: (v: number) => readonly number[]): Setting => ({
      name: 'Speed',
      key: 's',
      choices: (
        [
          ['Slow', 'slow', 15],
          ['Medium', 'medium', 30],
          ['Fast', 'fast', 60],
          ['Zip', 'zip', 90],
        ] as const
      ).map(([name, icon, v]) => ({ name, icon, now: v === now, set: change({ speed: set(v) }) })),
    });
    const one = (name: string, key: string, icon: EditorIconName, off: string | undefined, set: () => void): Setting => ({ name, key, choices: [{ name, icon, off, set }] }); // prettier-ignore

    if (kind === 'stretch') {
      const split = splitStretch(rail, at);
      return [
        speeds(rail.speed[at], (v) => replaced(rail.speed, at, v)),
        one('Add a point', 'a', 'plus', split ? undefined : 'it is too short', () => {
          if (!split) return;
          this.chosen = { rail: i, kind: 'point', at: at + 1 };
          this.edit(() => this.put(i, split));
        }),
      ];
    }
    if (kind === 'point') {
      const waits = [
        ['No wait', 'wait0', 0],
        ['Half a second', 'wait1', 15],
        ['One second', 'wait2', 30],
      ] as const;
      return [
        {
          name: 'Wait here',
          key: 'w',
          choices: waits.map(([name, icon, v]) => ({
            name,
            icon,
            now: v === rail.wait[at],
            set: change({ wait: replaced(rail.wait, at, v) }),
          })),
        },
        one('Remove this point', 'x', 'trash', undefined, () => this.removePoint(chosen)),
      ];
    }
    const routes = [
      ['There and back', 'back-forth', 'back'],
      ['Loop, clockwise', 'clockwise', 'clockwise'],
      ['Loop, anticlockwise', 'anticlockwise', 'anticlockwise'],
    ] as const satisfies readonly (readonly [string, EditorIconName, Route])[];
    const lines = [
      ['Track', 'track', 'track'],
      ['Dots', 'dots', 'dots'],
      ['Hidden', 'hidden', 'none'],
    ] as const;
    return [
      speeds(rail.speed.every((v) => v === rail.speed[0]) ? rail.speed[0] : null, (v) =>
        rail.speed.map(() => v),
      ),
      {
        name: 'Route',
        key: 'l',
        choices: [
          ...routes.map(([name, icon, route]): Choice => {
            const next = withRoute(rail, route);
            return {
              name,
              icon,
              now: routeOf(rail) === route,
              off: next ? undefined : 'it needs three points',
              set: next ? change(next) : () => {},
            };
          }),
        ],
      },
      {
        name: 'Pace',
        key: 'e',
        choices: [
          { name: 'Steady', icon: 'steady', now: !rail.eased, set: change({ eased: false }) },
          {
            name: 'Slows at each point',
            icon: 'eased',
            now: rail.eased,
            set: change({ eased: true }),
          },
        ],
      },
      {
        name: 'Line',
        key: 'h',
        choices: lines.map(([name, icon, line]) => ({
          name,
          icon,
          now: rail.line === line,
          set: change({ line }),
        })),
      },
      one('Delete', 'x', 'trash', undefined, () => this.removePiece(i)),
    ];
  }

  /** With too few points left, the piece stops where it sets off, as part of the room again, and is still picked. */
  private removePath(i: number): void {
    this.edit((level) => {
      const rail = level.rails[i];
      putDown(level, rail);
      level.rails = spliced(level.rails, i, 1);
      const at = placeOf(rail, 0);
      const [left, top] = [Math.round(at.x / 8), Math.round(at.y / 8)];
      const xs = rail.cells.map(([x]) => x + left);
      const ys = rail.cells.map(([, y]) => y + top);
      this.chosen = null;
      this.picked = {
        x0: Math.max(0, Math.min(...xs)),
        y0: Math.max(0, Math.min(...ys)),
        x1: Math.min(level.width - 1, Math.max(...xs)),
        y1: Math.min(level.height - 1, Math.max(...ys)),
      };
    });
    this.options.say('It stands still now. Ctrl+Z brings the path back.');
  }

  /** Opens a setting's list, or closes it. */
  private list(name: string): void {
    this.listed = this.listed === name ? '' : name;
    this.build();
  }

  private build(): void {
    const had = this.node.contains(document.activeElement)
      ? (document.activeElement as HTMLElement).dataset.name
      : undefined;
    const settings = this.options.inHand() ? this.settings() : [];
    const row = el('div', 'ed-path-row');
    const out: HTMLElement[] = [row];
    settings.forEach((setting, i) => {
      const { name, key, choices } = setting;
      const now = choices.find((c) => c.now) ?? choices[0];
      const known = choices.length === 1 || choices.some((c) => c.now);
      const lists = choices.length > 2;
      const open = this.listed === name;
      const b = button('ed-path-icon', undefined, () => {
        if (lists) this.list(name);
        else this.step(setting);
      });
      const value = choices.length === 1 ? name : `${name}: ${known ? now.name.toLowerCase() : 'mixed'}`; // prettier-ignore
      b.title = `${value} (${key.toUpperCase()})${choices.length === 1 && now.off ? `: ${now.off}` : ''}`;
      b.setAttribute('aria-label', value);
      b.dataset.name = name;
      b.disabled = choices.length === 1 && now.off !== undefined;
      b.append(editorIcon(now.icon));
      if (lists) {
        b.classList.add('lists');
        b.setAttribute('aria-expanded', String(open));
      }
      row.append(b);
      if (lists && open) out.push(this.buildList(setting, i));
    });
    this.node.replaceChildren(...out);
    this.place();
    if (had) this.node.querySelector<HTMLElement>(`[data-name="${had}"]`)?.focus();
  }

  private buildList({ name, choices }: Setting, column: number): HTMLElement {
    const list = el('div', 'ed-path-list');
    list.setAttribute('role', 'group');
    list.setAttribute('aria-label', name);
    list.style.setProperty('--column', String(column));
    for (const choice of choices) {
      const b = button('ed-path-choice', undefined, () => {
        this.listed = '';
        choice.set();
      });
      b.append(editorIcon(choice.icon), choice.name);
      if (choice.now !== undefined) b.setAttribute('aria-pressed', String(choice.now));
      b.disabled = choice.off !== undefined;
      if (choice.off) b.title = `Not here: ${choice.off}`;
      list.append(b);
    }
    return list;
  }

  /** Puts the box beside what is chosen, wherever the room is scrolled to. Out of the way of a drag. */
  place(): void {
    const { act, chosen, cloud, node } = this;
    const dragging = act?.kind === 'drag' || act?.kind === 'cloud' ? act.moved : act !== null;
    const spot = chosen ? this.bounds(chosen) : cloud && this.cloudBounds(cloud);
    const shows = spot !== null && !dragging && this.options.inHand();
    node.classList.toggle('hidden', !shows);
    if (!shows) return;
    const { x0, y0, x1, y1 } = spot;
    const view = this.options.view();
    const side = SCREEN_W * ROOM_SCALE;
    const fit = (v: number, size: number): number =>
      Math.max(EDGE, Math.min(side - size - EDGE, v));
    const left = ((x0 + x1) / 2 - view.x) * ROOM_SCALE - node.offsetWidth / 2;
    const above = (y0 - view.y) * ROOM_SCALE - node.offsetHeight - GAP;
    const below = (y1 - view.y) * ROOM_SCALE + GAP;
    const top = fit(above >= EDGE ? above : below, node.offsetHeight);
    node.style.left = `${fit(left, node.offsetWidth)}px`;
    node.style.top = `${top}px`;
    // Its list opens away from what is chosen, if there is room.
    const list = node.querySelector<HTMLElement>('.ed-path-list');
    list?.classList.toggle('up', above >= EDGE && top > list.offsetHeight + EDGE);
  }

  private cloudBounds(cloud: Cell): Area {
    const { width } = cloudSettings(this.options.level(), cloud);
    return { ...cloudSpan(cloud, width), y0: cloud.y * 8 - 1, y1: cloud.y * 8 + 7 };
  }

  /** What is chosen, in room pixels. */
  private bounds({ rail: i, kind, at }: PathPart): Area {
    const rail = this.rails[i];
    if (kind === 'piece') {
      const { x, y } = placeOf(rail, 0);
      const xs = rail.cells.map(([cx]) => x + cx * 8);
      const ys = rail.cells.map(([, cy]) => y + cy * 8);
      return {
        x0: Math.min(...xs),
        y0: Math.min(...ys),
        x1: Math.max(...xs) + 8,
        y1: Math.max(...ys) + 8,
      };
    }
    if (kind === 'point') {
      const [x, y] = rail.points[at];
      return { x0: x * 8, y0: y * 8, x1: x * 8 + 8, y1: y * 8 + 8 };
    }
    // All of it, so that the box is clear of the points at its ends: they are next to be dragged.
    const [a, b] = stretches(rail)[at];
    return {
      x0: Math.min(a[0], b[0]) * 8,
      y0: Math.min(a[1], b[1]) * 8,
      x1: Math.max(a[0], b[0]) * 8 + 8,
      y1: Math.max(a[1], b[1]) * 8 + 8,
    };
  }

  // -- drawing --------------------------------------------------------------------

  /** The spot to pull a path out of what is picked, in room pixels: beside it, in view. */
  private handle(): RailPoint | null {
    const { picked } = this;
    if (!picked) return null;
    const right = this.options.view().x + SCREEN_W - 6;
    return [Math.min(right, (picked.x1 + 1) * 8 + 7), (picked.y0 + picked.y1 + 1) * 4];
  }

  private advice(): string {
    const { chosen, picked, cloud } = this;
    if (cloud) return 'Set its speed in the box. Drag it to move it, or use the arrow keys.';
    if (picked) return 'Drag the round handle to where it should go. Delete takes it away.';
    if (chosen?.kind === 'piece') {
      return 'Drag it to where it sets off, or drag the end of its path to go on. Arrow keys move it all.';
    }
    if (chosen?.kind === 'point')
      return 'Drag the point to bend the path. Delete takes the point away.';
    if (chosen) return 'Drag an end of the path to go on, or onto the other end to close a loop.';
    return 'Drag a box round anything in the room to make it move. Click a cloud to set its speed.';
  }

  /** What is picked and chosen, over the room. Drawn in room pixels. */
  draw(g: Gfx): void {
    const { act, chosen, picked, pointer, cloud } = this;
    // What a press would take hold of lights up. Not the cell: nothing is painted.
    const over = pointer && !act ? this.aim(...pointer) : null;
    const lit = over?.part && !this.isChosen(over.part) ? over.part : null;
    if (lit?.kind === 'stretch') {
      const rail = this.rails[lit.rail];
      drawStretch(g, stretches(rail)[lit.at], WHITE);
      drawPieces(g, { rails: [rail] });
    }
    if (chosen) {
      const rail = this.rails[chosen.rail];
      if (chosen.kind === 'stretch') drawStretch(g, stretches(rail)[chosen.at], YELLOW);
      drawPieces(g, { rails: [rail] });
      rail.points.forEach(([x, y], at) =>
        drawNode(g, x * 8, y * 8, chosen.kind === 'point' && chosen.at === at ? YELLOW : WHITE),
      );
      // The piece's own spot on the path, unless it is on a point: that shows it.
      const { x: px, y: py } = placeOf(rail, 0);
      if (!rail.points.some(([x, y]) => x * 8 === px && y * 8 === py)) drawNode(g, px, py, WHITE);
      if (chosen.kind === 'piece') {
        const { x0, y0, x1, y1 } = this.bounds(chosen);
        g.rect(x0 - 1, y0 - 1, x1, y1, YELLOW);
      }
      if (this.sparking) {
        const { x, y } = placeOf(rail, this.ticks);
        g.rectfill(x + 2, y + 2, x + 5, y + 5, 0);
        g.rectfill(x + 3, y + 3, x + 4, y + 4, WHITE);
      }
    }
    const ringed = over?.under ?? (lit?.kind === 'stretch' ? null : lit);
    if (ringed) {
      const { x0, y0, x1, y1 } = this.bounds(ringed);
      // Apart from it, to show on snow as well.
      g.rect(x0 - 1, y0 - 1, x1, y1, 0);
      g.rect(x0 - 2, y0 - 2, x1 + 1, y1 + 1, WHITE);
    }
    const ring = (at: Cell, colour: number): void => {
      const { x0, y0, x1, y1 } = this.cloudBounds(at);
      g.rect(x0 - 1, y0 - 1, x1, y1, colour);
    };
    const free = over && !over.handle && !over.part && pointer;
    const under = free ? cloudAt(this.options.level(), { x: pointer[0], y: pointer[1] }) : null;
    if (under) ring(under, WHITE);
    if (cloud) ring(cloud, YELLOW);
    const handle = this.handle();
    if (picked && handle) {
      g.rect(picked.x0 * 8 - 1, picked.y0 * 8 - 1, picked.x1 * 8 + 8, picked.y1 * 8 + 8, YELLOW);
      const held = over?.handle || act?.kind === 'path';
      if (held) g.circfill(handle[0], handle[1], 5, WHITE);
      g.circfill(handle[0], handle[1], held ? 4 : 3, YELLOW);
      g.circfill(handle[0], handle[1], 1, 0);
    }
    if (act?.kind === 'box') {
      const [x0, x1] = [Math.min(act.from[0], act.to[0]), Math.max(act.from[0], act.to[0])];
      const [y0, y1] = [Math.min(act.from[1], act.to[1]), Math.max(act.from[1], act.to[1])];
      g.rect(x0 * 8, y0 * 8, x1 * 8 + 7, y1 * 8 + 7, WHITE);
    } else if ((act?.kind === 'path' || act?.kind === 'extend') && !same(act.from, act.to)) {
      const start = act.kind === 'extend' ? this.rails[act.part.rail].points[act.part.at] : picked && anchorOf(picked); // prettier-ignore
      if (start && !same(start, act.to)) drawStretch(g, [start, act.to], RED);
      // The point it would make.
      drawNode(g, act.to[0] * 8, act.to[1] * 8, RED);
    }
  }

  /** Runs a spark along the chosen path at its real speed, for as long as one is chosen. */
  private spark(): void {
    if (this.sparking || !this.chosen || !this.options.inHand()) return;
    if (!motion.on) return;
    this.sparking = true;
    const began = performance.now();
    const step = (now: number): void => {
      if (!this.chosen || !this.options.inHand()) {
        this.sparking = false;
        return;
      }
      requestAnimationFrame(step);
      const ticks = Math.max(0, Math.floor(((now - began) * 30) / 1000));
      if (ticks === this.ticks) return;
      this.ticks = ticks;
      this.options.redraw();
    };
    requestAnimationFrame(step);
  }
}

/** The dots the editor shows a hidden path by, whatever tool is in hand. */
export function drawHiddenPaths(g: Gfx, rails: readonly Rail[]): void {
  const hidden = rails.filter((rail) => rail.line === 'none');
  for (const rail of hidden) drawLine(g, rail, 'dots');
  drawPieces(g, { rails: hidden });
}
