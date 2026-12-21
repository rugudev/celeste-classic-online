import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { classicGame } from '../../src/game/classic-course.ts';
import type { GameData, MapData } from '../../src/game/types.ts';
import type { World } from '../../src/game/world.ts';
import { parseRoutes, preferRoutes, type RouteBook } from '../../src/ui/routes.ts';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');

/** The real extracted cart map, for tests that need the actual rooms. */
export function loadCartMap(): MapData {
  const assets = resolve(root, 'public/assets');
  const map = JSON.parse(readFileSync(resolve(assets, 'map.json'), 'utf8')) as {
    width: number;
    height: number;
    tiles: number[];
  };
  const flags = JSON.parse(readFileSync(resolve(assets, 'flags.json'), 'utf8')) as number[];
  return {
    tiles: Uint8Array.from(map.tiles),
    flags: Uint8Array.from(flags),
    width: map.width,
    height: map.height,
  };
}

/** The real cart's rooms as the classic course, for tests that play them. */
export function loadCartGame(): GameData {
  return classicGame(loadCartMap());
}

/** A tile that is solid in the real cart, reused for synthetic rooms. */
export const SOLID_TILE = 32;
/** A tile that is both solid and ice in the real cart. */
export const ICE_TILE = 66;

/**
 * An empty 128x64 map, as the classic course. `paint` can drop tiles into
 * it; coordinates are absolute map cells, so level 0 is cells 0..15 in both
 * axes and level 1 is 16..31 across.
 */
export function blankMap(
  paint?: (set: (x: number, y: number, tile: number) => void) => void,
): GameData {
  const width = 128;
  const height = 64;
  const tiles = new Uint8Array(width * height);
  const flags = new Uint8Array(256);
  flags[SOLID_TILE] = 0b0000_0001; // solid
  flags[ICE_TILE] = 0b0001_0001; // solid + ice
  paint?.((x, y, tile) => {
    tiles[y * width + x] = tile;
  });
  return classicGame({ tiles, flags, width, height });
}

/** A level 0 with a solid floor across the bottom of the playfield. */
export function flatRoomMap(floorRow = 12): GameData {
  return blankMap((set) => {
    for (let tx = 0; tx < 16; tx++) set(tx, floorRow, SOLID_TILE);
  });
}

/** Holds a button bitmask that tests can set directly. */
export class TestInput {
  held = 0;
  btn(button: number): boolean {
    return (this.held & (1 << button)) !== 0;
  }
  set(...buttons: number[]): void {
    this.held = buttons.reduce((bits, b) => bits | (1 << b), 0);
  }
  clear(): void {
    this.held = 0;
  }
}

/**
 * A complete snapshot of everything a tick may change. Used to prove that
 * replaying the same inputs reproduces a run exactly, and that drawing
 * changes nothing.
 */
export function digest(w: World): string {
  const n = (v: number): string => v.toFixed(6);
  const parts: string[] = [
    `level ${w.level}`,
    `t ${w.frames} ${w.seconds} ${w.minutes} ${w.deaths}`,
    `frz ${w.freeze} shake ${w.shake} ${n(w.shakeX)} ${n(w.shakeY)}`,
    `restart ${w.willRestart ? 1 : 0} ${w.delayRestart}`,
    `flags ${w.hasDashed ? 1 : 0}${w.hasKey ? 1 : 0}${w.pausePlayer ? 1 : 0}${w.flashBg ? 1 : 0}${w.newBg ? 1 : 0}`,
    `sfx ${w.sfxTimer} music ${w.musicTimer}`,
    `djump ${w.maxDjump} start ${w.startGame ? 1 : 0} ${w.startGameFlash}`,
    `fruit ${w.gotFruit.map((b) => (b ? 1 : 0)).join('')}`,
  ];

  for (const o of w.objects) {
    parts.push(
      `${o.constructor.name} ${n(o.x)} ${n(o.y)} ${n(o.spd.x)} ${n(o.spd.y)} ` +
        `${n(o.rem.x)} ${n(o.rem.y)} ${n(o.spr)} ${o.flip.x ? 1 : 0}${o.flip.y ? 1 : 0} ` +
        `${o.collideable ? 1 : 0}${o.solids ? 1 : 0}`,
    );
    // Hair is advanced by updateLate, so it belongs in the digest: it is the
    // most likely thing to drift if drawing ever mutates state again.
    const hair = (o as { hair?: { x: number; y: number }[] }).hair;
    if (hair) parts.push(`  hair ${hair.map((h) => `${n(h.x)},${n(h.y)}`).join(' ')}`);
  }

  for (const c of w.clouds) parts.push(`cloud ${n(c.x)} ${n(c.y)}`);
  for (const p of w.particles) parts.push(`part ${n(p.x)} ${n(p.y)} ${n(p.off)}`);
  for (const p of w.deadParticles) parts.push(`dead ${n(p.x)} ${n(p.y)} ${p.t}`);

  return parts.join('|');
}

/** One of the shipped route files, parsed. */
export function loadRouteFile(name: 'routes.json' | 'routes-searched.json'): RouteBook {
  return parseRoutes(JSON.parse(readFileSync(resolve(root, 'public/assets', name), 'utf8')));
}

/** The routes the title screen's race runs on: recordings first, then the search's. */
export function loadRaceRoutes(): RouteBook {
  return preferRoutes(loadRouteFile('routes.json'), loadRouteFile('routes-searched.json'));
}
