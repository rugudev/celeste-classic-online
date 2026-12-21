/**
 * Both sides' state as one flat shape: path -> value, with paths in the
 * cart's terms (`objects[2].spd.x`, `got_fruit[4]`, `clouds[1].w`). Lua
 * tables are 1-based, so JS arrays are shifted by one. Our own code (MIT).
 */

import { GameObject } from '../../src/game/object.ts';
import {
  Balloon,
  BigChest,
  Chest,
  FakeWall,
  FallFloor,
  Flag,
  FlyFruit,
  Fruit,
  Key,
  LifeUp,
  Message,
  Orb,
  Platform,
  Player,
  PlayerSpawn,
  RoomTitle,
  Smoke,
  Spring,
} from '../../src/game/objects/index.ts';
import type { World } from '../../src/game/world.ts';
import {
  CART_ONLY,
  GLOBAL_NIL_IS_DEFAULT,
  NIL_IS_DEFAULT,
  PORT_OBJECT_DROPPED,
  PORT_ONLY,
  type FieldRule,
  type GlobalRule,
} from './known-divergences.ts';

/** A reference to another object, by its 1-based place in `objects`. */
export interface Ref {
  readonly ref: number;
}

/** `null` is Lua's nil. */
export type Value = number | boolean | string | null | Ref;

export type State = Map<string, Value>;

/**
 * A 16.16 number as PICO-8's `tostr(v, true)` writes it, `0xfffe.8000`, as
 * the exact double it stands for: -1.5.
 */
export function fromFixedHex(hex: string): number {
  const m = /^0x([0-9a-f]{4})\.([0-9a-f]{4})$/i.exec(hex);
  if (!m) throw new Error(`not a 16.16 hex number: ${hex}`);
  return (parseInt(m[1] + m[2], 16) | 0) / 0x10000;
}

/** Parses the state dump harness.lua writes. */
export function parseCartDump(dump: string): State {
  const state: State = new Map();
  for (const line of dump.split('\n')) {
    if (line === '') continue;
    const [path, kind, raw = ''] = line.split('\t');
    let v: Value;
    if (kind === 'x') v = fromFixedHex(raw);
    else if (kind === 'b') v = raw === '1';
    else if (kind === 's') v = raw;
    else if (kind === 'z') v = null;
    else if (kind === 'r') v = { ref: Number(raw) };
    else throw new Error(`bad dump line: ${line}`);
    state.set(path, v);
  }
  return state;
}

const TYPE_NAMES = new Map<unknown, string>([
  [Player, 'player'],
  [PlayerSpawn, 'player_spawn'],
  [Spring, 'spring'],
  [Balloon, 'balloon'],
  [FallFloor, 'fall_floor'],
  [Smoke, 'smoke'],
  [Fruit, 'fruit'],
  [FlyFruit, 'fly_fruit'],
  [LifeUp, 'lifeup'],
  [FakeWall, 'fake_wall'],
  [Key, 'key'],
  [Chest, 'chest'],
  [Platform, 'platform'],
  [Message, 'message'],
  [BigChest, 'big_chest'],
  [Orb, 'orb'],
  [Flag, 'flag'],
  [RoomTitle, 'room_title'],
]);

/** `dashEffectTime` -> `dash_effect_time`. */
export function snake(name: string): string {
  return name.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`);
}

function walkPort(
  out: State,
  path: string,
  v: unknown,
  objects: readonly GameObject[],
  depth: number,
): void {
  if (typeof v === 'number' || typeof v === 'boolean' || typeof v === 'string') {
    out.set(path, v);
    return;
  }
  if (v === null || v === undefined) {
    out.set(path, null);
    return;
  }
  if (typeof v !== 'object' || depth > 6) return;
  if (v instanceof GameObject) {
    out.set(path, { ref: objects.indexOf(v) + 1 });
    return;
  }
  if (Array.isArray(v)) {
    v.forEach((item, i) => walkPort(out, `${path}[${i + 1}]`, item, objects, depth + 1));
    return;
  }
  for (const [k, child] of Object.entries(v)) {
    if (typeof child === 'function') continue;
    const p = /^\d+$/.test(k) ? `${path}[${k}]` : `${path}.${snake(k)}`;
    walkPort(out, p, child, objects, depth + 1);
  }
}

/** The port's state in the cart's terms. */
export function portState(w: World): State {
  const out: State = new Map();
  const typeOf = (o: GameObject): string =>
    TYPE_NAMES.get(o.constructor) ?? `?${o.constructor.name}`;
  const objects = w.objects.filter((o) => !PORT_OBJECT_DROPPED(typeOf(o), o));

  // got_fruit is 1-based in the port already, with index 0 unused.
  const gotFruit: Record<string, boolean> = {};
  w.gotFruit.forEach((b, i) => {
    gotFruit[String(i)] = b;
  });

  const globals: Record<string, unknown> = {
    // The cart's room position. The port keeps the level number, which for the
    // classic course is the cart's level_index: room x + room y * 8.
    room: { x: w.level % 8, y: Math.floor(w.level / 8) },
    freeze: w.freeze,
    shake: w.shake,
    will_restart: w.willRestart,
    delay_restart: w.delayRestart,
    got_fruit: gotFruit,
    has_dashed: w.hasDashed,
    sfx_timer: w.sfxTimer,
    has_key: w.hasKey,
    pause_player: w.pausePlayer,
    flash_bg: w.flashBg,
    music_timer: w.musicTimer,
    frames: w.frames,
    seconds: w.seconds,
    minutes: w.minutes,
    deaths: w.deaths,
    max_djump: w.maxDjump,
    start_game: w.startGame,
    start_game_flash: w.startGameFlash,
    new_bg: w.newBg,
    clouds: w.clouds,
    particles: w.particles,
    // See DEAD_PARTICLE_RULE in known-divergences.ts.
    dead_particles: w.deadParticles.filter((p) => p.t > 0),
    cam: { x: w.shakeX, y: w.shakeY },
  };
  for (const [name, v] of Object.entries(globals)) walkPort(out, name, v, objects, 0);

  objects.forEach((o, i) => {
    const base = `objects[${i + 1}]`;
    out.set(`${base}.type`, typeOf(o));
    for (const [k, v] of Object.entries(o)) {
      if (k === 'world' || typeof v === 'function') continue;
      walkPort(out, `${base}.${snake(k)}`, v, objects, 1);
    }
  });
  return out;
}

export interface Difference {
  readonly path: string;
  /** `undefined`: this side has no such field at all. */
  readonly cart: Value | undefined;
  readonly port: Value | undefined;
}

const OBJECT_PATH = /^objects\[(\d+)\]\.(.+)$/;

/**
 * Whether a rule list covers `path`. Object rules match on the object's
 * type (taken from whichever side has the object) and its field path.
 */
function covered(
  objectRules: readonly FieldRule[],
  globalRules: readonly GlobalRule[],
  path: string,
  cart: State,
  port: State,
): boolean {
  const m = OBJECT_PATH.exec(path);
  if (!m) return globalRules.some((r) => r.path.test(path));
  const typePath = `objects[${m[1]}].type`;
  const type = cart.get(typePath) ?? port.get(typePath);
  return objectRules.some(
    (r) => (r.type === '*' || r.type.split('|').includes(String(type))) && r.field.test(m[2]),
  );
}

function isZero(v: Value | undefined): boolean {
  return v === undefined || v === null || v === 0 || v === false;
}

function same(a: Value, b: Value): boolean {
  if (typeof a === 'object' && a !== null && typeof b === 'object' && b !== null)
    return a.ref === b.ref;
  if (typeof a === 'number' && typeof b === 'number')
    return a === b || (Number.isNaN(a) && Number.isNaN(b));
  return a === b;
}

/** Every path where the two states disagree, after the known divergences. */
export function compareStates(cart: State, port: State): Difference[] {
  const diffs: Difference[] = [];
  const paths = new Set([...cart.keys(), ...port.keys()]);
  for (const path of paths) {
    const c = cart.get(path);
    const p = port.get(path);
    // A Lua field holding nil does not exist, and neither does a JS undefined.
    const cartNil = c === undefined || c === null;
    const portNil = p === undefined || p === null;
    if (cartNil && portNil) continue;
    if (c !== undefined && p !== undefined && same(c, p)) continue;
    if (cartNil && isZero(p) && covered(NIL_IS_DEFAULT, GLOBAL_NIL_IS_DEFAULT, path, cart, port))
      continue;
    if (c === undefined && covered(PORT_ONLY, [], path, cart, port)) continue;
    if (p === undefined && covered(CART_ONLY, [], path, cart, port)) continue;
    diffs.push({ path, cart: c, port: p });
  }
  return diffs.sort((a, b) => a.path.localeCompare(b.path, 'en', { numeric: true }));
}
