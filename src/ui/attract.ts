/**
 * The title screen's backdrop: a race up the mountain, playing itself.
 * Our own code (MIT).
 *
 * Nothing here is faked. Every racer is a real world running the cart's
 * rules, fed a recorded route through each room (see `routes.ts`). The one
 * on screen is "you", the red-haired climber; the others are drawn the way
 * the race draws other players, as ghosts in their own colours. Now and then
 * a racer fumbles a few inputs, which is all it takes in this game to miss a
 * ledge or land on spikes, so the order changes from room to room: someone
 * is ahead of you, then behind, then gone back to the start of the room.
 *
 * It only runs on the title screens, never in a race, and makes no sound.
 */

import { TICK_HZ } from '../engine/loop.ts';
import type { Gfx } from '../engine/gfx.ts';
import { K_DASH, K_JUMP, K_LEFT, K_RIGHT, K_UP } from '../game/constants.ts';
import type { GameData } from '../game/types.ts';
import type { World } from '../game/world.ts';
import {
  clearGhostDash,
  createGhost,
  drawGhosts,
  ghostTerrain,
  resetGhostHair,
  updateGhostDash,
  updateGhostHair,
  type Ghost,
} from '../ghosts/render.ts';
import { snapshotToState } from '../ghosts/interp.ts';
import { captureSnapshot } from '../ghosts/snapshot.ts';
import { BitsInput, roomWorld, routeEnd, trimPauses, varyRoute, type RouteBook } from './routes.ts';

/**
 * The racers' colours: the first three a room would hand out, against your red.
 * No green and no pink - both games spend those on a double dash.
 */
export const RACER_COLOURS: readonly number[] = [10, 13, 9];

/**
 * How often a run through a room is retimed (see `varyRoute`), so racers on
 * the same recording still come out of the room at different moments.
 */
export const VARY_CHANCE = 0.8;

/** How often a run through a room has a slip in it. */
export const PLAYER_SLIP_CHANCE = 0.08;
export const RACER_SLIP_CHANCE = 0.3;

/** Ticks to watch a death before the room starts again: the cart's own delay. */
const DEATH_TICKS = 16;
/** Ticks past the end of a route before a racer who never left gives up. */
const STUCK_TICKS = 2 * TICK_HZ;
/** How long the summit is shown before the race starts again. */
export const SUMMIT_TICKS = 6 * TICK_HZ;
/**
 * The badge over the race. Not "replay", which reads as your own run played
 * back: this is a look at the course picked, climbed from recorded clears.
 */
const BADGE_WORD = 'preview';
/** The badge's left edge: a box around a dot and the word, ending 2px from the right. */
const BADGE_X = 125 - (BADGE_WORD.length * 4 + 7);
/** The badge's dot is on for this many ticks, then off for as many. */
const BLINK_TICKS = 15;

/** The most a racer waits before setting off up the mountain, in ticks. */
const START_STAGGER = 40;

/**
 * A bound on `spawnIn`. A spawn is about thirty ticks; this is only here so
 * that a room which somehow never produces a player cannot hang the title.
 */
const SPAWN_LIMIT = 120;

/** Frames into a room before a still frame is worth showing, and the limit. */
const PREROLL_MIN = 45;
const MAX_PREROLL = 20 * TICK_HZ;

/** What a fumble presses: a wrong direction, a jump or dash at the wrong time. */
const SLIP_INPUTS: readonly number[] = [
  0,
  1 << K_LEFT,
  1 << K_RIGHT,
  1 << K_JUMP,
  (1 << K_DASH) | (1 << K_UP),
  (1 << K_DASH) | (1 << K_LEFT),
  (1 << K_DASH) | (1 << K_RIGHT),
];

/** One climber: a world of their own, and where they are in the route. */
export class Racer {
  world!: World;
  level: number;
  /** Frames into the route through this room. */
  frame = 0;
  /**
   * Ticks since this racer entered the room, freeze frames included.
   *
   * `world.roomTicks` stops during a dash; this does not. The drawn
   * racer's room age is the clock every world in the room catches up to.
   */
  roomAge = 0;
  /** Rooms cleared since the race began, for keeping the pack together. */
  progress = 0;
  deaths = 0;
  private route: Uint8Array = new Uint8Array(0);
  private dying = 0;
  /** Ticks before this racer comes into the room, so the pack is spread out. */
  private wait = 0;
  private readonly input = new BitsInput();
  private readonly game: GameData;
  private readonly book: RouteBook;
  private readonly random: () => number;
  private readonly slipChance: number;
  /** How the racer is drawn; null for the one the screen follows. */
  readonly ghost: Ghost | null;

  constructor(
    game: GameData,
    book: RouteBook,
    random: () => number,
    slipChance: number,
    ghost: Ghost | null,
    level: number,
  ) {
    this.game = game;
    this.book = book;
    this.random = random;
    this.slipChance = slipChance;
    this.ghost = ghost;
    this.level = level;
    this.enter(level);
  }

  /** Starts `level` afresh, with a route through it - fumbled, sometimes. */
  enter(level: number, maySlip = true, wait = 0): void {
    this.level = level;
    this.world = roomWorld(this.game, level);
    this.frame = 0;
    this.roomAge = 0;
    this.dying = 0;
    // A room always starts fresh, so starting it late cannot spoil a route.
    this.wait = wait;

    const routes = this.book.get(level);
    if (!routes || routes.length === 0) {
      // The summit, or a room with no known way through: just be there.
      this.route = new Uint8Array(0);
    } else {
      let route = routes[Math.floor(this.random() * routes.length)];
      if (this.random() < VARY_CHANCE) route = varyRoute(this.game, level, route, this.random);
      this.route = maySlip && this.random() < this.slipChance ? this.slip(route) : route;
    }
    this.spawnIn();
    if (this.ghost) {
      this.syncGhost();
      resetGhostHair(this.ghost);
      clearGhostDash(this.ghost);
    }
  }

  /**
   * Plays the room's spawn out here rather than on screen.
   *
   * `player_spawn` shoots the climber up from under the screen, hangs her three
   * frames at the apex and drops her on the tile with a shake - about a second
   * before anyone moves. The ghost racers never showed theirs: a snapshot needs
   * a `Player` and a spawn is not one, so they simply appeared standing. Only
   * the climber the screen follows made an entrance, and that mismatch is what
   * read badly, not the entrance itself.
   *
   * The route's leading frames are spent here exactly as they were recorded -
   * while the game was ignoring them - so the run through the room is the same
   * one, and `roomAge` counts these ticks so the room clock still matches
   * `world.roomTicks` for `syncPlatforms`.
   *
   * This is the title race only. A real climb keeps the cart's timing, spawn
   * included, because race times depend on it.
   */
  private spawnIn(): void {
    for (let i = 0; i < SPAWN_LIMIT; i++) {
      if (this.world.objects.some((o) => o.isPlayer)) return;
      this.input.bits = this.frame < this.route.length ? this.route[this.frame] : 0;
      this.frame++;
      this.world.update(this.input);
      this.roomAge++;
    }
  }

  /** Whether there is a way out of this room to follow. */
  get hasRoute(): boolean {
    return this.route.length > 0;
  }

  /**
   * One simulation tick. Returns the level just reached when the racer
   * leaves the room, so the race can decide where they go next.
   */
  tick(): number | null {
    this.roomAge++;
    if (this.wait > 0) {
      this.wait--;
      this.syncGhost();
      return null;
    }
    if (this.dying > 0) {
      this.input.bits = 0;
      this.world.update(this.input);
      if (++this.dying >= DEATH_TICKS) this.enter(this.level, false);
      else this.syncGhost();
      return null;
    }

    this.input.bits = this.frame < this.route.length ? this.route[this.frame] : 0;
    this.frame++;
    this.world.update(this.input);

    let left: number | null = null;
    if (this.world.levelIndex() !== this.level) {
      left = this.world.levelIndex();
    } else if (this.world.deaths > 0) {
      this.deaths++;
      this.dying = 1;
    } else if (this.hasRoute && this.frame > this.route.length + STUCK_TICKS) {
      // A slip that left them stranded rather than dead: back to the start.
      this.enter(this.level, false);
      return null;
    }
    this.syncGhost();
    return left;
  }

  /** Whether the racer is in the room and alive: something to see. */
  get inPlay(): boolean {
    return this.wait === 0 && this.world.objects.some((o) => o.isPlayer);
  }

  private syncGhost(): void {
    if (!this.ghost) return;
    const s = captureSnapshot(this.world, 0);
    // Not here yet: still finishing the room before, as far as anyone knows.
    if (this.wait > 0) s.dead = true;
    this.ghost.state = snapshotToState(s);
    updateGhostHair(this.ghost);
    updateGhostDash(this.ghost);
  }

  /**
   * A copy of the route with a few frames of the wrong buttons in it.
   *
   * A fumble is meant to end one of two ways: the racer recovers and gets out
   * late, or it dies and starts the room again. Both read as a person playing.
   * The third way - alive, off-route and unable to finish - does not: the
   * racer stands there running out a route that no longer fits until
   * `STUCK_TICKS` resets the room. So every fumble is replayed first, the same
   * way `varyRoute` checks its retimings, and one that strands the racer is
   * thrown away. If none of `tries` fumbles is any good the clean route is
   * used, and that run simply goes right.
   */
  private slip(route: Uint8Array, tries = 6): Uint8Array {
    for (let t = 0; t < tries; t++) {
      const out = route.slice();
      const length = 3 + Math.floor(this.random() * 8);
      const at = Math.floor(this.random() * Math.max(1, out.length - length));
      const bits = SLIP_INPUTS[Math.floor(this.random() * SLIP_INPUTS.length)];
      out.fill(bits, at, at + length);
      if (routeEnd(this.game, this.level, out, STUCK_TICKS).kind !== 'stranded') return out;
    }
    return route;
  }
}

export class Attract {
  /** The climber the screen follows. */
  readonly player: Racer;
  readonly racers: Racer[];
  private readonly ghosts: Ghost[];
  /** Set by `holdStill`: the race stays on one frame. */
  private still = false;
  /** Set by `showHints`: whether the room marks what it is hiding. */
  private hints = true;
  private readonly levels: number[];
  /** The course's summit, where the race ends and starts over. */
  private readonly summit: number;
  private summitTicks = 0;
  /** Ticks since the race last started at the bottom: the preview's clock. */
  private raceTicks = 0;
  private readonly random: () => number;

  /**
   * Any course can be shown, routes or not. Without them there is no race:
   * just you, standing in its first room, so the title screen still shows
   * the course picked, and the gauge beside it, the same way as for any other.
   */
  constructor(game: GameData, book: RouteBook, random: () => number = Math.random) {
    this.random = random;
    this.summit = game.course.summitLevel;
    const raced = [...book.keys()].filter((l) => l < this.summit).sort((a, b) => a - b);
    this.levels = raced.length > 0 ? raced : [0];
    // Done once here rather than per room entry: the trim is the same every
    // time, and checking it costs a replay.
    const trimmed: RouteBook = new Map(
      [...book].map(([level, routes]) => [
        level,
        routes.map((route) => trimPauses(game, level, route)),
      ]),
    );
    const first = this.levels[0];
    this.player = new Racer(game, trimmed, random, PLAYER_SLIP_CHANCE, null, first);
    this.racers = (raced.length > 0 ? RACER_COLOURS : []).map(
      (colour, i) =>
        new Racer(
          game,
          trimmed,
          random,
          RACER_SLIP_CHANCE,
          createGhost(`racer-${i}`, '', colour),
          first,
        ),
    );
    this.ghosts = this.racers.flatMap((r) => (r.ghost ? [r.ghost] : []));
    this.start();
  }

  /** Whether a route book has anything in it to race through, below `game`'s summit. */
  static hasRoutes(book: RouteBook, game: GameData): boolean {
    return [...book.keys()].some((l) => l < game.course.summitLevel);
  }

  /** The world on screen. */
  get world(): World {
    return this.player.world;
  }

  /**
   * For players who turn the race off in the settings menu: it stops on one
   * frame. Not
   * its first, which is an empty room with everyone still on their way in,
   * but a moment a little way into a room with you and others in it.
   */
  /**
   * Whether the race marks what a room is hiding, as the game does. Off, the
   * title screen shows the climb and nothing drawn over it.
   */
  showHints(on: boolean): void {
    this.hints = on;
  }

  holdStill(still: boolean): void {
    if (still && !this.still) {
      for (let i = 0; i < MAX_PREROLL && !this.picture(); i++) this.tick();
    }
    this.still = still;
  }

  /** Whether this frame shows a race: you, and at least two others, in play. */
  private picture(): boolean {
    const you = this.player.world.objects.find((o) => o.isPlayer);
    if (this.player.frame < PREROLL_MIN || !you) return false;
    const apart = this.racers.filter((r) => {
      const them =
        r.inPlay && r.level === this.player.level
          ? r.world.objects.find((o) => o.isPlayer)
          : undefined;
      return them !== undefined && Math.abs(them.x - you.x) + Math.abs(them.y - you.y) >= 12;
    });
    return apart.length >= 2;
  }

  /** Everyone back to the bottom of the mountain. */
  start(): void {
    this.summitTicks = 0;
    this.raceTicks = 0;
    this.player.progress = 0;
    this.player.enter(this.levels[0]);
    for (const racer of this.racers) {
      racer.progress = 0;
      racer.enter(this.levels[0], true, this.stagger());
    }
  }

  /** One simulation tick of the whole race. */
  tick(): void {
    if (this.still) return;
    this.raceTicks++;

    if (this.player.level === this.summit) {
      this.player.tick();
      if (++this.summitTicks >= SUMMIT_TICKS) this.start();
      return;
    }

    const reached = this.player.tick();
    if (reached !== null) this.advance(this.player, reached);

    for (const racer of this.racers) {
      const next = racer.tick();
      if (next !== null) this.advance(racer, next);
      // Nobody gets more than a room away, or the screen would be empty.
      if (Math.abs(racer.progress - this.player.progress) > 1) {
        racer.progress = this.player.progress;
        racer.enter(this.player.level, false, this.stagger());
      }
    }

    this.syncRoom();
  }

  /**
   * Puts every world in the room on the drawn racer's clock - issue #8.
   *
   * The screen shows one world and several racers are drawn into it, so a
   * platform that is somewhere else in their world shows up as a climber
   * riding thin air. The drawn racer's room age is the reference because it
   * is the one the room on screen belongs to: it starts a room at phase zero,
   * the way the cart does and the way the recorded routes were taken.
   */
  private syncRoom(): void {
    const clock = this.player.roomAge;
    this.player.world.syncPlatforms(clock);
    for (const racer of this.racers) {
      if (racer.level === this.player.level) racer.world.syncPlatforms(clock);
    }
  }

  /** Paints the room you are in, and everyone else who is in it too. */
  draw(g: Gfx): void {
    const world = this.player.world;
    // The other racers go under the one being followed, as they would in play.
    // A freeze frame draws nothing, so they cannot smear over it either.
    world.draw(g, (under) => {
      drawGhosts(under, this.ghosts, world.levelIndex(), {
        showName: false,
        ...ghostTerrain(world, this.hints),
      });
    });
    this.drawPreviewMarks(g);
  }

  /** The preview's clock, as m:ss. */
  get clock(): string {
    const seconds = Math.floor(this.raceTicks / TICK_HZ);
    return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
  }

  /**
   * What says this is a recording, as a video player would: a blinking red
   * dot and PREVIEW at the top right, and the run's clock at the bottom right.
   * Top right because the cart's own clock takes the top left as a room
   * starts. Drawn over everything, on a black box so it reads on any room.
   */
  private drawPreviewMarks(g: Gfx): void {
    g.camera(0, 0);
    g.rectfill(BADGE_X, 2, 125, 10, 0);
    if (Math.floor(this.raceTicks / BLINK_TICKS) % 2 === 0) {
      g.rectfill(BADGE_X + 2, 5, BADGE_X + 3, 6, 8);
    }
    g.print(BADGE_WORD, BADGE_X + 6, 4, 7);
    const clock = this.clock;
    const left = 125 - (clock.length * 4 + 2);
    g.rectfill(left, 117, 125, 125, 0);
    g.print(clock, left + 2, 119, 6);
  }

  /** Where a racer goes after leaving a room: the next one with a way through. */
  private advance(racer: Racer, reached: number): void {
    racer.progress++;
    const next = this.levels.find((l) => l >= reached);
    // The one you are watching goes straight in; the others take a moment.
    racer.enter(next ?? this.summit, true, racer === this.player ? 0 : this.stagger(12));
  }

  /** A random delay before a racer comes in, in ticks. */
  private stagger(most = START_STAGGER): number {
    return Math.floor(this.random() * (most + 1));
  }
}
