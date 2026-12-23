/**
 * Reads the assets `npm run extract` writes to public/assets, for the tools
 * and the tests. Our own code (MIT). The app fetches them instead: see
 * src/assets.ts.
 */

import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { classicGame } from '../src/game/classic-course.ts';
import type { GameData, MapData } from '../src/game/types.ts';
import { parseRoutes, preferRoutes, type RouteBook } from '../src/ui/routes.ts';

export const ASSETS_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '../public/assets');

function readJson(name: string): unknown {
  return JSON.parse(readFileSync(resolve(ASSETS_DIR, name), 'utf8'));
}

/** The cart's whole map and its sprite flags. */
export function loadCartMap(): MapData {
  const map = readJson('map.json') as { width: number; height: number; tiles: number[] };
  return {
    tiles: Uint8Array.from(map.tiles),
    flags: Uint8Array.from(readJson('flags.json') as number[]),
    width: map.width,
    height: map.height,
  };
}

/** The cart's rooms as the classic course. */
export function loadCartGame(): GameData {
  return classicGame(loadCartMap());
}

/** One of the shipped route files, parsed. */
export function loadRouteFile(name: 'routes.json' | 'routes-searched.json'): RouteBook {
  return parseRoutes(readJson(name));
}

/** The routes the title screen's race runs on: recordings first, then the search's. */
export function loadRaceRoutes(): RouteBook {
  return preferRoutes(loadRouteFile('routes.json'), loadRouteFile('routes-searched.json'));
}
