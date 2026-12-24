/**
 * One running game. Everything the cart keeps in globals lives on an
 * instance, so worlds can be created, reset and replayed independently.
 *
 * Ported from Celeste Classic by Maddy Thorson and Noel Berry.
 * See LICENSE-ASSETS (CC BY-NC-SA 4.0).
 */

import type { Gfx } from '../engine/gfx.ts';
import { abs, cos, div, flr, fx, max, mid, min, mod, mul, Rng, sin } from '../engine/p8math.ts';
import { foreachLive } from './helpers.ts';
import { typeRegistry } from './type-registry.ts';
import {
  FLAG_ICE,
  FLAG_SOLID,
  K_DASH,
  K_JUMP,
  LAYER_BG,
  LAYER_FG,
  LAYER_MAIN,
  TILE_PLATFORM_LEFT,
  TILE_PLATFORM_RIGHT,
  TILE_SPIKE_CEILING,
  TILE_SPIKE_FLOOR,
  TILE_SPIKE_LEFT_WALL,
  TILE_SPIKE_RIGHT_WALL,
} from './constants.ts';
import {
  SCREEN_TILES,
  fitsScreen,
  levelTile,
  type Course,
  type Level,
  type LevelProp,
} from './course.ts';
import { drawHint } from './text.ts';
import type { GameObject, ObjectCtor } from './object.ts';
import {
  NO_INPUT,
  NULL_AUDIO,
  type AudioSink,
  type GameData,
  type HiddenThing,
  type InputSource,
} from './types.ts';

/**
 * A place in the room where a one-shot thing spawns, and whether it is still
 * there. Not from the cart; see `hiddenAt`.
 */
interface HintSite {
  readonly ctor: ObjectCtor;
  readonly x: number;
  readonly y: number;
  /** The object that spawned here, or null if this world never spawned it. */
  readonly obj: GameObject | null;
}

export interface Cloud {
  x: number;
  y: number;
  spd: number;
  w: number;
}

export interface Particle {
  x: number;
  y: number;
  s: number;
  spd: number;
  off: number;
  c: number;
}

export interface DeadParticle {
  x: number;
  y: number;
  t: number;
  spd: { x: number; y: number };
}

export interface WorldOptions {
  seed?: number;
  audio?: AudioSink;
  /** The tile spawn table. Defaults to the cart's, from objects/index.ts. */
  types?: readonly ObjectCtor[];
  /** Spawned by `load_room` on every non-title screen. */
  roomTitleType?: ObjectCtor | null;
  /** Spawned by `load_room` for tiles 11 and 12. */
  platformType?: ObjectCtor | null;
  /** Not from the cart: puts the level's rails in the room, once its tiles have spawned. */
  spawnRails?: (world: World) => void;
}

/** Not from the cart: `v` brought into `lo` to `hi`, wrapping round. Left as it is when inside. */
function wrapInto(v: number, lo: number, hi: number): number {
  return lo + mod(v - lo, hi - lo + 1);
}

/** Not from the cart: tiles that move about the room, such as a rail's. */
export interface MovingGround {
  /** `tileFlagAt`, for them. */
  flagAt(x: number, y: number, w: number, h: number, flag: number): boolean;
}

export class World {
  readonly course: Course;
  /** Sprite flags, one byte per tile number: solid, ice and the draw layers. */
  readonly flags: Uint8Array;
  readonly rng: Rng;
  readonly audio: AudioSink;
  private readonly types: readonly ObjectCtor[];
  private readonly roomTitleType: ObjectCtor | null;
  private readonly platformType: ObjectCtor | null;
  private readonly spawnRails: ((world: World) => void) | null;

  // -- the cart's globals -------------------------------------------------
  /**
   * The level being played, an index into `course.levels`. The cart keeps a
   * room position instead and derives this (`level_index`); for the classic
   * course the two are the same thing (see `classicCourse`).
   */
  level = 0;
  objects: GameObject[] = [];
  freeze = 0;
  shake = 0;
  willRestart = false;
  delayRestart = 0;
  /** 1-based, indexed `1 + levelIndex()`, as the cart does. */
  gotFruit: boolean[] = [];
  hasDashed = false;
  hasKey = false;
  sfxTimer = 0;
  pausePlayer = false;
  flashBg = false;
  musicTimer = 0;
  frames = 0;
  /**
   * Ticks this room has been open for, counting only the ones objects were
   * updated on.
   *
   * Not from the cart. Freeze frames skip `step`, so this counts fewer ticks
   * than the room has been on screen for - which is exactly the difference
   * `syncPlatforms` exists to close. It is also the clock a hint animates
   * from, since a thing that has been taken no longer has one of its own.
   */
  roomTicks = 0;
  /**
   * Ticks this room's rails have run for. Not from the cart. The same as
   * `roomTicks`, but with friends it is set to the room's shared clock (see
   * `syncRails`), which for rails must not wrap: each has a cycle of its own.
   */
  railTicks = 0;
  /** Not from the cart: the ground that moves about this room. Emptied by `loadLevel`. */
  movingGround: MovingGround[] = [];
  /** Where this room's one-shot things were. Rebuilt by `loadLevel`. */
  private hintSites: HintSite[] = [];
  seconds = 0;
  minutes = 0;
  deaths = 0;
  maxDjump = 1;
  startGame = false;
  startGameFlash = 0;
  /** The cart never resets this, not even in `title_screen`. */
  newBg = false;
  clouds: Cloud[] = [];
  particles: Particle[] = [];
  deadParticles: DeadParticle[] = [];

  /** The camera offset the cart applies in `_update`; `draw` consumes it. */
  shakeX = 0;
  shakeY = 0;

  /**
   * What the camera looks at, in room pixels: the middle of the view. Not
   * from the cart, whose rooms are all one screen; in a room that size it
   * never leaves the middle. Only drawing may read it (see `moveCamera`).
   */
  camX = SCREEN_TILES * 4;
  camY = SCREEN_TILES * 4;

  /** Whether the cart's `_draw` would have returned early this frame. */
  private drawFrozen = false;

  /** True when the current tick is a freeze frame and `draw` is a no-op. */
  get isFrozen(): boolean {
    return this.drawFrozen;
  }

  /** Whatever is driving this tick. Object code reads it through `btn`. */
  private input: InputSource = NO_INPUT;

  constructor(game: GameData, options: WorldOptions = {}) {
    this.course = game.course;
    this.flags = game.flags;
    this.rng = new Rng(options.seed ?? 1);
    this.audio = options.audio ?? NULL_AUDIO;
    this.types = options.types ?? [];
    this.roomTitleType = options.roomTitleType ?? null;
    this.platformType = options.platformType ?? null;
    this.spawnRails = options.spawnRails ?? null;

    // The cart builds clouds and particles at cartridge load, before _init.
    this.initClouds();
    this.initParticles();
    this.titleScreen();
  }

  // -- input ---------------------------------------------------------------

  // port of: btn
  btn(button: number): boolean {
    return this.input.btn(button);
  }

  // -- background ----------------------------------------------------------

  private initClouds(): void {
    // port of: the top-level clouds loop
    for (let i = 0; i <= 16; i++) {
      this.clouds.push({
        x: this.rng.rnd(128),
        y: this.rng.rnd(128),
        spd: 1 + this.rng.rnd(4),
        w: 32 + this.rng.rnd(32),
      });
    }
  }

  private initParticles(): void {
    // port of: the top-level particles loop
    for (let i = 0; i <= 24; i++) {
      this.particles.push({
        x: this.rng.rnd(128),
        y: this.rng.rnd(128),
        s: 0 + flr(div(this.rng.rnd(5), 4)),
        spd: 0.25 + this.rng.rnd(5),
        off: this.rng.rnd(1),
        c: 6 + flr(0.5 + this.rng.rnd(1)),
      });
    }
  }

  // -- room / level --------------------------------------------------------

  // port of: level_index
  levelIndex(): number {
    return this.level;
  }

  /** The level being played. */
  get currentLevel(): Level {
    return this.course.levels[this.level];
  }

  /** The level's size in pixels: 128 by 128 in the cart. */
  get roomWidth(): number {
    return this.currentLevel.width * 8;
  }

  get roomHeight(): number {
    return this.currentLevel.height * 8;
  }

  // port of: is_title
  isTitle(): boolean {
    return this.levelIndex() === this.course.titleLevel;
  }

  /** Whether this is the summit, where the climb ends. */
  isSummit(): boolean {
    return this.levelIndex() === this.course.summitLevel;
  }

  /**
   * What `room_title` shows on entering the level: its title, or else its
   * altitude, as the cart writes `(1 + level_index()) * 100 .. " m"`.
   */
  levelTitle(): string {
    return this.currentLevel.title ?? `${(1 + this.levelIndex()) * 100} m`;
  }

  /**
   * Not from the cart: the line over the title in a course that numbers its
   * levels, as "lesson 3 of 10". Null in the cart's course, and at the summit.
   */
  levelLabel(): string | null {
    const { levelLabel, summitLevel } = this.course;
    const i = this.levelIndex();
    if (levelLabel === undefined || i >= summitLevel) return null;
    return `${levelLabel} ${i + 1} of ${summitLevel}`;
  }

  // port of: title_screen
  titleScreen(): void {
    this.gotFruit = [];
    // The cart clears its 30 levels' entries; the climb is all before the summit.
    for (let i = 0; i < this.course.summitLevel; i++) this.gotFruit[1 + i] = false;
    this.frames = 0;
    this.deaths = 0;
    this.maxDjump = 1;
    this.startGame = false;
    this.startGameFlash = 0;
    this.audio.music(40, 0, 7);
    // A course without a title screen waits in its first level instead.
    this.loadLevel(this.course.titleLevel ?? 0);
  }

  // port of: begin_game
  beginGame(): void {
    this.frames = 0;
    this.seconds = 0;
    this.minutes = 0;
    this.musicTimer = 0;
    this.startGame = false;
    this.audio.music(0, 0, 7);
    this.loadLevel(0);
  }

  // port of: restart_room
  restartRoom(): void {
    this.willRestart = true;
    this.delayRestart = 15;
  }

  /**
   * port of: next_room
   *
   * The cart moves one room right, wrapping to the next row after column 7,
   * which is one level on. The songs it starts for particular rooms are the
   * levels' `music`, still started before the level loads.
   */
  nextLevel(): void {
    const next = this.level + 1;
    const song = this.course.levels[next]?.music;
    if (song !== undefined) this.audio.music(song, 500, 7);
    this.loadLevel(next);
  }

  /**
   * port of: load_room
   *
   * The spawn scan is column-major (tx outer, ty inner). That fixes the order
   * of `objects`, and `collide` returns the first match by index, so the scan
   * order is observable behaviour - do not "tidy" it into row-major.
   */
  loadLevel(index: number): void {
    this.hasDashed = false;
    this.hasKey = false;
    this.roomTicks = 0;
    this.railTicks = 0;
    this.movingGround = [];
    this.hintSites = [];

    for (const obj of [...this.objects]) this.destroyObject(obj);

    this.level = index;
    // Until the spawn places it, for a level without one.
    this.placeCamera({ x: 0, y: 0 });
    const { width, height } = this.currentLevel;

    for (let tx = 0; tx < width; tx++) {
      for (let ty = 0; ty < height; ty++) {
        const tile = this.tileAt(tx, ty);
        if (tile === TILE_PLATFORM_LEFT) {
          this.spawnPlatform(tx * 8, ty * 8, -1);
        } else if (tile === TILE_PLATFORM_RIGHT) {
          this.spawnPlatform(tx * 8, ty * 8, 1);
        } else {
          // The cart's foreach does not break; no two types share a tile.
          for (const ctor of this.types) {
            if (ctor.tile === tile) this.initObject(ctor, tx * 8, ty * 8);
          }
        }
      }
    }

    this.spawnRails?.(this);

    if (!this.isTitle() && this.roomTitleType !== null) {
      this.initObject(this.roomTitleType, 0, 0);
    }
  }

  /**
   * Boxes where this world is hiding something that a ghost can still see.
   *
   * Not from the cart. The other half of `blockedAt`: that one finds a ghost
   * inside something you have, this one finds them standing on, or reaching
   * for, something you have not got.
   *
   * Two kinds of gone, because the cart has two. A floor you crumbled, a
   * spring you flattened, a balloon you popped are all still objects in the
   * room, just not drawing, and say so with `isHiddenFromRoom`. A berry, a
   * fly fruit, a key, a chest or a fake wall is one-shot: using it calls
   * `destroy_object` and there is nothing left to ask - and on a level whose
   * fruit is already taken it never spawned in the first place. Those come
   * from the sites `loadLevel` recorded, which covers both the same way.
   *
   * It used to ask the map for that second group, behind a `gotFruit` check,
   * which is why opening a fake wall or pocketing a key showed no hint until
   * the level's berry was taken as well (issue #13).
   */
  hiddenAt(x: number, y: number, w: number, h: number): HiddenThing[] {
    const found: HiddenThing[] = [];
    const overlaps = (bx: number, by: number, bw: number, bh: number): boolean =>
      bx + bw > x && by + bh > y && bx < x + w && by < y + h;

    const add = (ctor: ObjectCtor, bx: number, by: number, obj: GameObject | null): void => {
      // The type's tile, not the object's `spr`: hiding is what zeroes that.
      const spr = ctor.tile ?? 0;
      const size = ctor.hintSize;
      if (spr === 0 || !overlaps(bx, by, size, size)) return;
      const cells = size / 8;
      const thing: HiddenThing = {
        x: bx,
        y: by,
        w: size,
        h: size,
        spr,
        sw: cells,
        sh: cells,
        outline: ctor.hintOutline,
      };
      // A thing still in the room draws itself, because it knows more than
      // the spot does - a balloon has its own bob. One that has been
      // destroyed, or never spawned, is drawn by its type from the spot and
      // the room's clock: asking the object would put a fly fruit that flew
      // off the top of the screen back on screen at the wrong height.
      thing.draw =
        obj !== null && !obj.destroyed
          ? (g) => obj.drawHidden(g)
          : (g) => ctor.drawHidden(g, this, bx, by);
      found.push(thing);
    };

    for (const other of this.objects) {
      if (other.isHiddenFromRoom) add(other.constructor as ObjectCtor, other.x, other.y, other);
    }

    for (const site of this.hintSites) {
      if (site.obj === null || site.obj.destroyed) add(site.ctor, site.x, site.y, site.obj);
    }

    return found;
  }

  /**
   * Whether a box sits inside something solid in this world.
   *
   * Not from the cart. `obj.is_solid` answers this for an object that belongs
   * to the world; a ghost does not - it is a position out of somebody else's
   * world, and the question here is whether *this* world disagrees about what
   * is in that spot. A peer who has dashed through a fake wall, or crumbled a
   * floor you have not touched, ends up drawn inside terrain you are still
   * showing (issue #13).
   *
   * Moving platforms are left out on purpose: they are one-way, so a climber
   * standing on one is not inside it. A `fall_floor` that has already dropped
   * is excluded too, by the same `collideable` check `collide` makes.
   */
  blockedAt(x: number, y: number, w: number, h: number): boolean {
    if (this.solidAt(x, y, w, h)) return true;
    const { fallFloor, fakeWall } = typeRegistry;
    for (const other of this.objects) {
      if (!other.collideable) continue;
      const ctor = other.constructor;
      if (ctor !== fallFloor && ctor !== fakeWall) continue;
      if (
        other.x + other.hitbox.x + other.hitbox.w > x &&
        other.y + other.hitbox.y + other.hitbox.h > y &&
        other.x + other.hitbox.x < x + w &&
        other.y + other.hitbox.y < y + h
      ) {
        return true;
      }
    }
    return false;
  }

  /**
   * Brings this world's platforms up to a shared number of steps.
   *
   * Not from the cart. Several worlds are drawn together - the title race's
   * racers, a room full of peers - and each one stops its platforms on its own
   * dash freezes, so they drift apart however identically they started. Giving
   * them all one clock to catch up to keeps them in phase. Issue #8.
   *
   * A world lags the clock when it has frozen, and leads it when it reached
   * the room first. Catching up replays the steps; leading starts the room
   * over and replays them, because the wrap is not a whole number of ticks
   * and so running forwards never comes back round to the same place.
   */
  syncPlatforms(target: number): void {
    const type = this.platformType;
    if (type === null || this.roomTicks === target) return;
    // Cast: only Platform is ever registered as the platform type, and these
    // two are ours rather than part of the object interface.
    const platforms = this.objects.filter((o) => o instanceof type) as (GameObject & {
      rewind(): void;
      catchUp(): void;
    })[];
    if (platforms.length === 0) {
      this.roomTicks = target;
      return;
    }
    if (this.roomTicks > target) {
      for (const p of platforms) p.rewind();
      this.roomTicks = 0;
    }
    while (this.roomTicks < target) {
      for (const p of platforms) p.catchUp();
      this.roomTicks += 1;
    }
  }

  /**
   * Puts the rails on a clock shared with friends. Not from the cart. Pieces
   * work out where they are from it, so there is nothing to catch up. The
   * title race does without: a recorded clear only works on the clock it was
   * recorded with, so its racers each keep their own.
   */
  syncRails(ticks: number): void {
    this.railTicks = ticks;
  }

  /** Not from the cart: the type whose objects `tile` spawns, if it spawns one. */
  typeOf(tile: number): ObjectCtor | undefined {
    return tile === 0 ? undefined : this.types.find((type) => type.tile === tile);
  }

  private spawnPlatform(x: number, y: number, dir: number): void {
    if (this.platformType === null) return;
    const obj = this.initObject(this.platformType, x, y);
    if (obj) (obj as GameObject & { dir: number }).dir = dir;
  }

  // -- camera --------------------------------------------------------------

  /**
   * Not from the cart: points the camera at `obj` at once, as on entering a
   * room, but no further than the room's edges.
   */
  placeCamera(obj: { x: number; y: number }): void {
    this.camX = mid(obj.x + 4, 64, this.roomWidth - 64);
    this.camY = mid(obj.y + 4, 64, this.roomHeight - 64);
  }

  /**
   * Not from the cart: the camera of larger rooms, which moves as Evercore's
   * does, a quarter of the way to the player each tick. Only for drawing:
   * nothing in the game may depend on it, `rng` included.
   */
  private moveCamera(): void {
    for (const obj of this.objects) {
      if (!obj.cameraFollows) continue;
      this.placeCamera({
        x: this.camX + mul(obj.x + 4 - this.camX, 0.25) - 4,
        y: this.camY + mul(obj.y + 4 - this.camY, 0.25) - 4,
      });
    }
  }

  /** The room pixel at the view's top left: 0,0 in a room of one screen. */
  get viewX(): number {
    return flr(this.camX + 0.5) - 64;
  }

  get viewY(): number {
    return flr(this.camY + 0.5) - 64;
  }

  /** Draw in room pixels from here on, as the room's objects do. */
  roomCamera(g: Gfx): void {
    g.camera(this.viewX + this.shakeX, this.viewY + this.shakeY);
  }

  /** Draw in screen pixels: for what stays put while the room scrolls. */
  screenCamera(g: Gfx): void {
    g.camera(this.shakeX, this.shakeY);
  }

  // -- object lifecycle ----------------------------------------------------

  /**
   * port of: init_object
   *
   * The object is appended to the list BEFORE `init` runs, so anything it
   * spawns lands after it and its own `collide` already excludes itself.
   *
   * Not from the cart: every one-shot thing is noted here as a hint site,
   * whether it spawned or was skipped. Here rather than in `loadLevel`
   * because not all of them come from a tile - the berry inside a fake wall
   * and the one a chest drops are made in code, and a berry you have taken
   * leaves the room looking the same either way (issue #13).
   */
  initObject(ctor: ObjectCtor, x: number, y: number): GameObject | null {
    if (ctor.ifNotFruit && this.gotFruit[1 + this.levelIndex()]) {
      this.hintSites.push({ ctor, x, y, obj: null });
      return null;
    }
    const obj = new ctor(this, x, y);
    // The cart's `obj.spr = type.tile`. Several types depend on this beyond
    // being drawn: spring and balloon branch on their own sprite number.
    obj.spr = ctor.tile;
    this.objects.push(obj);
    obj.init();
    // After `init`, so the site is where the thing actually stood: a chest
    // moves itself 4px left of its own tile.
    if (ctor.ifNotFruit) this.hintSites.push({ ctor, x: obj.x, y: obj.y, obj });
    return obj;
  }

  // port of: destroy_object
  destroyObject(obj: GameObject): void {
    const i = this.objects.indexOf(obj);
    if (i >= 0) this.objects.splice(i, 1);
    obj.destroyed = true;
  }

  /** port of: kill_player */
  killPlayer(obj: GameObject): void {
    this.sfxTimer = 12;
    this.audio.sfx(0);
    this.deaths += 1;
    this.shake = 10;
    this.destroyObject(obj);
    this.deadParticles = [];
    for (let dir = 0; dir <= 7; dir++) {
      const angle = div(dir, 8);
      this.deadParticles.push({
        x: obj.x + 4,
        y: obj.y + 4,
        t: 10,
        spd: { x: mul(sin(angle), 3), y: mul(cos(angle), 3) },
      });
      // The cart really does call this inside the loop. Idempotent.
      this.restartRoom();
    }
  }

  /** port of: psfx - low priority sounds, muted for a while after a death. */
  psfx(n: number): void {
    if (this.sfxTimer <= 0) this.audio.sfx(n);
  }

  // -- map queries ---------------------------------------------------------

  fget(tile: number, flag: number): boolean {
    return (this.flags[tile & 0xff] & (1 << flag)) !== 0;
  }

  /**
   * port of: tile_at
   *
   * Outside the level this is 0. The cart would read the neighbouring room
   * off its map there, but every caller keeps inside the room.
   */
  tileAt(x: number, y: number): number {
    return levelTile(this.currentLevel, x, y);
  }

  /**
   * Not from the cart: the settings for the object spawned at pixel `x`,`y`
   * of this level, such as a message's text.
   */
  propAt(x: number, y: number): LevelProp | undefined {
    return this.currentLevel.props?.find((p) => p.x * 8 === x && p.y * 8 === y);
  }

  /**
   * port of: tile_flag_at
   *
   * The upper bounds are deliberately unfloored: PICO-8's numeric `for`
   * truncates towards the limit, and `i <= limit` with a fractional limit
   * behaves the same way here. The cart's 15 is the last column and row of a
   * 16x16 room.
   *
   * Not from the cart: ground that moves counts too, in rooms that have any.
   */
  tileFlagAt(x: number, y: number, w: number, h: number, flag: number): boolean {
    const { width, height } = this.currentLevel;
    for (let i = max(0, flr(div(x, 8))); i <= min(width - 1, div(x + w - 1, 8)); i++) {
      for (let j = max(0, flr(div(y, 8))); j <= min(height - 1, div(y + h - 1, 8)); j++) {
        if (this.fget(this.tileAt(i, j), flag)) return true;
      }
    }
    for (const ground of this.movingGround) if (ground.flagAt(x, y, w, h, flag)) return true;
    return false;
  }

  // port of: solid_at
  solidAt(x: number, y: number, w: number, h: number): boolean {
    return this.tileFlagAt(x, y, w, h, FLAG_SOLID);
  }

  // port of: ice_at
  iceAt(x: number, y: number, w: number, h: number): boolean {
    return this.tileFlagAt(x, y, w, h, FLAG_ICE);
  }

  /** port of: spikes_at - each spike tile only kills from its own side. */
  spikesAt(x: number, y: number, w: number, h: number, xspd: number, yspd: number): boolean {
    const { width, height } = this.currentLevel;
    for (let i = max(0, flr(div(x, 8))); i <= min(width - 1, div(x + w - 1, 8)); i++) {
      for (let j = max(0, flr(div(y, 8))); j <= min(height - 1, div(y + h - 1, 8)); j++) {
        const tile = this.tileAt(i, j);
        if (
          tile === TILE_SPIKE_FLOOR &&
          (mod(y + h - 1, 8) >= 6 || y + h === j * 8 + 8) &&
          yspd >= 0
        ) {
          return true;
        }
        if (tile === TILE_SPIKE_CEILING && mod(y, 8) <= 2 && yspd <= 0) return true;
        if (tile === TILE_SPIKE_LEFT_WALL && mod(x, 8) <= 2 && xspd <= 0) return true;
        if (
          tile === TILE_SPIKE_RIGHT_WALL &&
          (mod(x + w - 1, 8) >= 6 || x + w === i * 8 + 8) &&
          xspd >= 0
        ) {
          return true;
        }
      }
    }
    return false;
  }

  // -- the frame -----------------------------------------------------------

  /** port of: _update, followed by the mutating half of _draw */
  update(input: InputSource): void {
    this.input = input;

    this.frames = mod(this.frames + 1, 30);
    if (this.frames === 0 && this.levelIndex() < this.course.summitLevel) {
      this.seconds = mod(this.seconds + 1, 60);
      if (this.seconds === 0) this.minutes += 1;
    }

    if (this.musicTimer > 0) {
      this.musicTimer -= 1;
      if (this.musicTimer <= 0) this.audio.music(10, 0, 7);
    }

    if (this.sfxTimer > 0) this.sfxTimer -= 1;

    // Everything below is skipped while frozen.
    if (this.freeze > 0) {
      this.freeze -= 1;
    } else {
      this.step();
    }

    // `_draw` makes its own freeze check, after `_update` has run and
    // possibly set it (a dash does, mid-frame). Capture that decision here so
    // the draw-phase logic and the rendering agree on it - and note that the
    // frame on which freeze reaches 0 IS drawn.
    this.drawFrozen = this.freeze > 0;
    if (!this.drawFrozen) this.updateLate();
  }

  /** port of: the body of _update below its freeze check */
  private step(): void {
    // Screenshake. The cart calls camera() here; we record the offset and
    // let draw apply it, so that drawing stays free of side effects.
    if (this.shake > 0) {
      this.shake -= 1;
      this.shakeX = 0;
      this.shakeY = 0;
      if (this.shake > 0) {
        this.shakeX = -2 + this.rng.rnd(5);
        this.shakeY = -2 + this.rng.rnd(5);
      }
    }

    if (this.willRestart && this.delayRestart > 0) {
      this.delayRestart -= 1;
      if (this.delayRestart <= 0) {
        this.willRestart = false;
        this.loadLevel(this.level);
      }
    }

    this.roomTicks += 1;
    this.railTicks += 1;

    // Move then update, per object, in one pass - so a speed set this frame
    // lands next frame, and later objects see earlier ones already moved.
    foreachLive(this.objects, (obj) => {
      obj.move(obj.spd.x, obj.spd.y);
      obj.update();
    });

    this.moveCamera();

    // port of: the title start flow at the end of _update
    if (this.isTitle()) {
      if (!this.startGame && (this.btn(K_JUMP) || this.btn(K_DASH))) {
        this.audio.music(-1);
        this.startGameFlash = 50;
        this.startGame = true;
        this.audio.sfx(38);
      }
      if (this.startGame) {
        this.startGameFlash -= 1;
        if (this.startGameFlash <= -30) this.beginGame();
      }
    }
  }

  /**
   * Everything the cart mutates inside `_draw`, in the cart's draw order.
   *
   * Kept as a separate phase rather than left in `draw` so that it runs
   * exactly once per 30 Hz tick: our renderer runs at the display's refresh
   * rate, and the ending sequence, the message typewriter and the hair chain
   * must not advance at 120 Hz. `_draw` returns early while frozen, and so
   * does this - its caller already returned above.
   */
  private updateLate(): void {
    // Clouds: the cart skips these entirely on the title screen.
    if (!this.isTitle()) {
      for (const c of this.clouds) {
        c.x += c.spd;
        // The cart wraps after drawing, but a cloud past x=128 is fully off
        // screen, so wrapping first is pixel-identical.
        if (c.x > 128) {
          c.x = -c.w;
          c.y = this.rng.rnd(128 - 8);
        }
      }
    }

    // Objects, in the cart's two-pass draw order (early: platform & big_chest).
    foreachLive(this.objects, (obj) => {
      if (obj.drawsEarly) obj.updateLate();
    });
    foreachLive(this.objects, (obj) => {
      if (!obj.drawsEarly) obj.updateLate();
    });

    for (const p of this.particles) {
      p.x += p.spd;
      p.y += sin(p.off);
      p.off += min(fx(0.05), div(p.spd, 32));
      if (p.x > 128 + 4) {
        p.x = -4;
        p.y = this.rng.rnd(128);
      }
    }

    for (const p of [...this.deadParticles]) {
      p.x += p.spd.x;
      p.y += p.spd.y;
      p.t -= 1;
      // The cart deletes at t<=0 but still draws that frame at t=0. Deleting
      // at t<0 instead reproduces the same ten drawn frames exactly.
      if (p.t < 0) {
        const i = this.deadParticles.indexOf(p);
        if (i >= 0) this.deadParticles.splice(i, 1);
      }
    }
  }

  /**
   * port of: _draw - rendering only; all mutation happened in updateLate.
   *
   * `underObjects` is ours, not the cart's: it draws other players' ghosts
   * into the room after the terrain and before every object, so your own
   * character is drawn over them, and foreground tiles and particles over
   * both, as they are over you.
   */
  draw(g: Gfx, underObjects?: (g: Gfx) => void): void {
    if (this.drawFrozen) return;

    g.pal();

    // port of: the start-game flash palette remap
    if (this.startGame) {
      let c = 10;
      if (this.startGameFlash > 10) {
        if (this.frames % 10 < 5) c = 7;
      } else if (this.startGameFlash > 5) {
        c = 2;
      } else if (this.startGameFlash > 0) {
        c = 1;
      } else {
        c = 0;
      }
      if (c < 10) {
        g.pal(6, c);
        g.pal(12, c);
        g.pal(13, c);
        g.pal(5, c);
        g.pal(1, c);
        g.pal(7, c);
      }
    }

    // Background
    let bgCol = 0;
    if (this.flashBg) bgCol = this.frames / 5;
    else if (this.newBg) bgCol = 2;
    g.rectfill(0, 0, 128, 128, bgCol);

    this.screenCamera(g);

    // Not from the cart: in a room larger than the screen, the clouds and the
    // snow scroll with it, as in Evercore, and wrap around the view. Only here,
    // as they are drawn: moving the real ones would let the camera change when
    // they wrap, and so the order of the `rng` calls.
    const scrolls = !fitsScreen(this.currentLevel);

    if (!this.isTitle()) {
      for (const cloud of this.clouds) {
        const x = scrolls ? wrapInto(cloud.x - this.viewX, -cloud.w, 128) : cloud.x;
        g.rectfill(
          x,
          cloud.y,
          x + cloud.w,
          cloud.y + 4 + (1 - cloud.w / 64) * 12,
          this.newBg ? 14 : 1,
        );
      }
    }

    const level = this.currentLevel;
    // Only the tiles in view, with one to spare each way for the screenshake.
    const tx = max(0, flr(this.viewX / 8) - 1);
    const ty = max(0, flr(this.viewY / 8) - 1);
    const tw = min(level.width - tx, SCREEN_TILES + 3);
    const th = min(level.height - ty, SCREEN_TILES + 3);

    this.roomCamera(g);
    g.map(level, tx, ty, tx * 8, ty * 8, tw, th, LAYER_BG);

    for (const obj of this.objects) {
      if (obj.drawsEarly) obj.draw(g);
    }

    const off = this.isTitle() ? -4 : 0;
    g.map(level, tx, ty, tx * 8 + off, ty * 8, tw, th, LAYER_MAIN);

    // Not from the cart, which has no hints: our courses' text for the level.
    if (level.hint) {
      this.screenCamera(g);
      drawHint(g, level.hint);
      this.roomCamera(g);
    }

    underObjects?.(g);

    for (const obj of this.objects) {
      if (!obj.drawsEarly) obj.draw(g);
    }

    g.map(level, tx, ty, tx * 8, ty * 8, tw, th, LAYER_FG);

    this.screenCamera(g);
    for (const p of this.particles) {
      const x = scrolls ? wrapInto(p.x - this.viewX, -4, 132) : p.x;
      const y = scrolls ? wrapInto(p.y - this.viewY, 0, 127) : p.y;
      g.rectfill(x, y, x + p.s, y + p.s, p.c);
    }
    this.roomCamera(g);

    for (const p of this.deadParticles) {
      g.rectfill(p.x - p.t / 5, p.y - p.t / 5, p.x + p.t / 5, p.y + p.t / 5, 14 + (p.t % 2));
    }

    this.screenCamera(g);

    // Black bars outside the screen, so screenshake does not reveal anything.
    g.rectfill(-5, -5, -1, 133, 0);
    g.rectfill(-5, -5, 133, -1, 0);
    g.rectfill(-5, 128, 133, 133, 0);
    g.rectfill(128, -5, 133, 133, 0);

    if (this.isTitle()) {
      g.print('x+c', 58, 80, 5);
      g.print('matt thorson', 42, 96, 5);
      g.print('noel berry', 46, 102, 5);
    }

    // The bars close in on the cart's flag, in the middle of the screen. A
    // larger room has no such spot, and goes without them, as in Evercore.
    if (this.isSummit() && !scrolls) {
      const p = this.objects.find((o) => o.isPlayer);
      if (p) {
        const diff = min(24, 40 - abs(p.x + 4 - 64));
        g.rectfill(0, 0, diff, 128, 0);
        g.rectfill(128 - diff, 0, 128, 128, 0);
      }
    }
  }

  /** port of: draw_time */
  drawTime(g: Gfx, x: number, y: number): void {
    const s = this.seconds;
    const m = this.minutes % 60;
    const h = flr(this.minutes / 60);
    g.rectfill(x, y, x + 32, y + 6, 0);
    const pad = (n: number): string => (n < 10 ? `0${n}` : `${n}`);
    g.print(`${pad(h)}:${pad(m)}:${pad(s)}`, x + 1, y + 1, 7);
  }

  /** How many fruit have been collected, for the summit score card. */
  fruitCount(): number {
    let score = 0;
    for (let i = 1; i <= this.course.levels.length; i++) if (this.gotFruit[i]) score += 1;
    return score;
  }
}
