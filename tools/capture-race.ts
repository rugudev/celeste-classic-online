/**
 * Watches the title screen's race for the things that look wrong, and films
 * them. Debug only; nothing here ships. Our own code (MIT).
 *
 *   npm run capture                     report what it found
 *   npm run capture -- --gifs           and write GIFs of the worst of it
 *   npm run capture -- --book=searched  run the race on the search's routes
 *   npm run capture -- --seeds=1,2,3 --out=capture --seconds=140
 *
 * The race takes its random numbers as an argument, so a seed fixes
 * everything: a moment this finds can be filmed again, frame for frame, and
 * compared after a change. Two things are watched for:
 *
 *   rides-nothing  a racer stands on a moving platform that is somewhere else
 *                  in the world being drawn, so it looks like it is riding
 *                  thin air. Each racer runs its own `World` and only one of
 *                  them is on screen - see issue #8.
 *   stands-still   a racer alive in the room and not moving. Long enough and
 *                  it reads as frozen rather than as someone playing.
 *
 * It only reports what it sees. Whether a thing is a bug is a judgement: a
 * climber going up a narrow shaft hops on the spot and that is just the room.
 */

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { decodeSpriteSheet } from '../src/assets.ts';
import { Gfx, SCREEN_H, SCREEN_W, type GfxAssets } from '../src/engine/gfx.ts';
import { PICO8_PALETTE } from '../src/engine/palette.ts';
import { Platform } from '../src/game/objects/platform.ts';
import type { GameObject } from '../src/game/object.ts';
import type { MapData } from '../src/game/types.ts';
import { Attract, type Racer } from '../src/ui/attract.ts';
import { parseRoutes, preferRoutes, type RouteBook } from '../src/ui/routes.ts';
import { encodeGif, scalePixels, type GifColour, type GifFrame } from './gif.ts';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const assets = resolve(root, 'public/assets');

/** Whole pixels per game pixel in the GIFs. */
const SCALE = 3;
/** 30 Hz is about 3.3 cs a frame; 6 plays it back at roughly half speed. */
const DELAY_CS = 6;
/** Ticks either side of a moment, so there is context around it. */
const PAD = 25;
/** The longest clip worth writing, in frames. */
const MAX_FRAMES = 160;
/** Ticks of stillness before it is worth reporting. */
const STILL_TICKS = 45;
/** Moments this far apart in one racer's room are counted as one. */
const JOIN_TICKS = 30;

interface Options {
  readonly book: 'recorded' | 'searched';
  readonly seeds: readonly number[];
  readonly seconds: number;
  readonly gifs: boolean;
  readonly out: string;
}

function parseArgs(argv: readonly string[]): Options {
  const flag = (name: string): string | undefined =>
    argv
      .find((a) => a.startsWith(`--${name}=`))
      ?.split('=')
      .slice(1)
      .join('=');
  const book = flag('book') ?? 'recorded';
  if (book !== 'recorded' && book !== 'searched') {
    throw new Error(`--book must be "recorded" or "searched", got "${book}"`);
  }
  return {
    book,
    seeds: (flag('seeds') ?? '1,2,3,4,5').split(',').map((s) => Number.parseInt(s, 10)),
    seconds: Number.parseInt(flag('seconds') ?? '130', 10),
    gifs: argv.includes('--gifs'),
    out: flag('out') ?? 'capture',
  };
}

async function loadAssets(): Promise<{ gfxAssets: GfxAssets; map: MapData }> {
  const sheet = readFileSync(resolve(assets, 'sprites.png'));
  const mapJson = JSON.parse(readFileSync(resolve(assets, 'map.json'), 'utf8')) as {
    width: number;
    height: number;
    tiles: number[];
  };
  const flags = Uint8Array.from(
    JSON.parse(readFileSync(resolve(assets, 'flags.json'), 'utf8')) as number[],
  );
  const tiles = Uint8Array.from(mapJson.tiles);
  return {
    // `Gfx` needs the map's width as well as its tiles: without it `mget`
    // indexes with NaN and the whole terrain layer quietly vanishes.
    gfxAssets: {
      sprites: await decodeSpriteSheet(new Uint8Array(sheet)),
      flags,
      tiles,
      mapWidth: mapJson.width,
      mapHeight: mapJson.height,
    },
    map: { tiles, flags, width: mapJson.width, height: mapJson.height },
  };
}

function loadBook(which: Options['book']): RouteBook {
  const read = (name: string): RouteBook =>
    parseRoutes(JSON.parse(readFileSync(resolve(assets, name), 'utf8')));
  const recorded = read('routes.json');
  const searched = read('routes-searched.json');
  // Exactly what main.ts builds for the default race and for `?race=searched`.
  return which === 'searched' ? preferRoutes(searched, recorded) : preferRoutes(recorded, searched);
}

/** Deterministic, so a seed replays a race exactly. */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** The cart's overlap test, with `b` offset by (ox, oy). */
function overlaps(a: GameObject, b: GameObject, ox: number, oy: number): boolean {
  return (
    b.x + b.hitbox.x + b.hitbox.w > a.x + a.hitbox.x + ox &&
    b.y + b.hitbox.y + b.hitbox.h > a.y + a.hitbox.y + oy &&
    b.x + b.hitbox.x < a.x + a.hitbox.x + a.hitbox.w + ox &&
    b.y + b.hitbox.y < a.y + a.hitbox.y + a.hitbox.h + oy
  );
}

type Kind = 'rides-nothing' | 'stands-still';

interface Episode {
  readonly kind: Kind;
  readonly seed: number;
  readonly racer: number;
  readonly level: number;
  readonly from: number;
  to: number;
  readonly detail: string;
}

/** What the watchers remember about one racer between ticks. */
interface Watch {
  still: number;
  where: string;
}

function watchRace(map: MapData, book: RouteBook, seed: number, ticks: number): Episode[] {
  const attract = new Attract(map, book, mulberry32(seed));
  const watches: Watch[] = attract.racers.map(() => ({ still: 0, where: '' }));
  const episodes: Episode[] = [];

  const note = (kind: Kind, racer: number, level: number, tick: number, detail: string): void => {
    const open = episodes.find(
      (e) => e.kind === kind && e.racer === racer && e.level === level && tick - e.to <= JOIN_TICKS,
    );
    if (open) open.to = tick;
    else episodes.push({ kind, seed, racer, level, from: tick, to: tick, detail });
  };

  for (let tick = 0; tick < ticks; tick++) {
    attract.tick();
    const shown = attract.player.world.objects.filter((o) => o instanceof Platform);

    attract.racers.forEach((racer: Racer, i) => {
      const watch = watches[i];
      const them =
        racer.inPlay && racer.level === attract.player.level
          ? racer.world.objects.find((o) => o.isPlayer)
          : undefined;
      if (!them) {
        watch.still = 0;
        watch.where = '';
        return;
      }

      const riding = racer.world.objects.find(
        (o) => o instanceof Platform && overlaps(o, them, 0, -1),
      );
      if (riding && !shown.some((p) => overlaps(p, them, 0, -1))) {
        note(
          'rides-nothing',
          i,
          racer.level,
          tick,
          `on a platform at x=${riding.x.toFixed(1)}, with nothing under them on screen`,
        );
      }

      const where = `${Math.round(them.x)},${Math.round(them.y)}`;
      watch.still = where === watch.where ? watch.still + 1 : 0;
      watch.where = where;
      if (watch.still >= STILL_TICKS) {
        note('stands-still', i, racer.level, tick, `still at (${where}) for ${watch.still} ticks`);
      }
    });
  }
  return episodes;
}

/** Replays a race and draws the frames in `[from, to)`. */
function film(
  map: MapData,
  gfxAssets: GfxAssets,
  book: RouteBook,
  seed: number,
  from: number,
  to: number,
): GifFrame[] {
  const gfx = new Gfx(gfxAssets);
  const attract = new Attract(map, book, mulberry32(seed));
  const frames: GifFrame[] = [];
  for (let tick = 0; tick < to; tick++) {
    attract.tick();
    // On a dash freeze the game draws nothing and the canvas keeps the last
    // picture, so a capture holds it too rather than going black. Ticks before
    // the clip are drawn as well, or one that opens on a freeze would start on
    // a frame nothing has painted.
    if (!attract.world.isFrozen) {
      gfx.cls(0);
      attract.draw(gfx);
    }
    if (tick < from) continue;
    frames.push({
      pixels: scalePixels(Uint8Array.from(gfx.screen), SCREEN_W, SCREEN_H, SCALE),
      delayCs: DELAY_CS,
    });
  }
  return frames;
}

const options = parseArgs(process.argv.slice(2));
const { gfxAssets, map } = await loadAssets();
const book = loadBook(options.book);
const ticks = options.seconds * 30;

const found = options.seeds.flatMap((seed) => watchRace(map, book, seed, ticks));
found.sort((a, b) => b.to - b.from - (a.to - a.from));

const counts = new Map<Kind, number>();
for (const e of found) counts.set(e.kind, (counts.get(e.kind) ?? 0) + 1);
console.log(
  `${options.book} routes, seeds ${options.seeds.join(',')}, ${options.seconds}s each: ` +
    `${found.length} moments` +
    (counts.size > 0
      ? ` (${[...counts].map(([k, n]) => `${n} ${k}`).join(', ')})`
      : ' - nothing to report'),
);
for (const e of found.slice(0, 12)) {
  console.log(
    `  ${e.kind.padEnd(14)} room ${String(e.level).padStart(2)} racer ${e.racer} ` +
      `seed ${e.seed} t=${e.from}..${e.to} (${e.to - e.from + 1} ticks) - ${e.detail}`,
  );
}

if (options.gifs && found.length > 0) {
  const dir = resolve(root, options.out);
  mkdirSync(dir, { recursive: true });
  const palette: GifColour[] = PICO8_PALETTE.map((c) => [
    (c >> 16) & 0xff,
    (c >> 8) & 0xff,
    c & 0xff,
  ]);
  // One clip per room and kind, worst first, so a run doesn't write fifty
  // versions of the same moment.
  const seen = new Set<string>();
  for (const e of found) {
    const key = `${e.kind}:${e.level}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const from = Math.max(0, e.from - PAD);
    const to = Math.min(from + MAX_FRAMES, e.to + PAD);
    const frames = film(map, gfxAssets, book, e.seed, from, to);
    const name = `${e.kind}-room${e.level}-${options.book}-seed${e.seed}.gif`;
    const gif = encodeGif(SCREEN_W * SCALE, SCREEN_H * SCALE, palette, frames);
    writeFileSync(resolve(dir, name), gif);
    console.log(
      `  wrote ${options.out}/${name} (${frames.length} frames, ${(gif.length / 1024).toFixed(0)} KB)`,
    );
  }
}
