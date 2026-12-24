import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Gfx } from '../src/engine/gfx.ts';
import { drawRoomPicture } from '../src/ui/course-picture.ts';
import { GROUND_TILES, groundTile, paintGround } from '../src/editor/autotile.ts';
import {
  blankLevel,
  draftFileJson,
  draftFromJson,
  draftToJson,
  fromCourse,
  newDraft,
  problems,
  setRoute,
  syncMessages,
  toCourse,
} from '../src/editor/draft.ts';
import { paintTiles } from '../src/editor/paint.ts';
import {
  CLOUDS,
  GROUND,
  PALETTE,
  SPIKES,
  SPRINGS,
  facing,
  facingAs,
  heading,
  listed,
  turned,
  type Brush,
} from '../src/editor/palette.ts';
import { allowedSide, resizeLevel } from '../src/editor/resize.ts';
import { jsonText } from '../src/editor/json-text.ts';
import {
  deleteDraft,
  loadDrafts,
  loadPlayableCourses,
  saveDraft,
  saveReceived,
} from '../src/editor/saved.ts';
import { courseHash, parseCourse, serializeCourse } from '../src/game/course-file.ts';
import { CART_TYPES, Message, Platform, PlayerSpawn } from '../src/game/objects/index.ts';
import { World } from '../src/game/world.ts';
import { format, resolveConfig } from 'prettier';
import { classicCourse } from '../src/game/classic-course.ts';
import { loadCartMap } from './helpers/cart.ts';
import { MemoryStorage } from './helpers/storage.ts';
import { parseCourseRoutes } from '../src/ui/routes.ts';

const N = 16;
const tutorial = parseCourse(
  JSON.parse(readFileSync(resolve(import.meta.dirname, '../public/courses/tutorial.json'), 'utf8')),
);

beforeEach(() => {
  (globalThis as { localStorage?: unknown }).localStorage = new MemoryStorage();
});
afterEach(() => {
  delete (globalThis as { localStorage?: unknown }).localStorage;
});

describe('the ground brush', () => {
  it('picks the same edges as the tutorial was drawn with', () => {
    // Retiling a hand-checked course from scratch changes none of its ground.
    for (const level of tutorial.levels) {
      const tiles = level.tiles.slice();
      const ground = [...tiles.keys()].filter((i) => GROUND_TILES.has(tiles[i]));
      for (const i of ground) tiles[i] = 0;
      for (const i of ground) paintGround({ ...level, tiles }, i % N, Math.floor(i / N), true);
      expect(Array.from(tiles), level.title).toEqual(Array.from(level.tiles));
    }
  });

  it('fixes the neighbours of a cell it paints or clears', () => {
    const tiles = new Uint8Array(N * N);
    const room = { tiles, width: N, height: N };
    for (let x = 4; x <= 6; x++) paintGround(room, x, 8, true);
    expect([tiles[8 * N + 4], tiles[8 * N + 5], tiles[8 * N + 6]]).toEqual([
      groundTile(false, false, false, true),
      groundTile(false, false, true, true),
      groundTile(false, false, true, false),
    ]);
    paintGround(room, 5, 8, false);
    expect(tiles[8 * N + 5]).toBe(0);
    expect(tiles[8 * N + 4]).toBe(groundTile(false, false, false, false));
  });
});

describe('brushes that turn', () => {
  const tileOf = (brush: Brush | null): number | null =>
    brush?.kind === 'tile' ? brush.tile : null;
  const all = PALETTE.flatMap((group) => group.brushes);
  // Up from the floor, right from the left wall, down, then left.
  const WAYS = [
    { name: 'spikes', ways: SPIKES, clockwise: [17, 43, 27, 59] },
    { name: 'springs', ways: SPRINGS, clockwise: [18, 128, 129, 130] },
  ];

  it.each(WAYS)('$name are one entry in the palette', ({ ways }) => {
    expect(all.filter((b) => ways.includes(b))).toEqual([ways[0]]);
    for (const brush of ways) expect(listed(brush)).toBe(ways[0]);
  });

  it.each(WAYS)(
    '$name turn clockwise through their four tiles, and back',
    ({ ways, clockwise }) => {
      expect(ways.map(tileOf)).toEqual(clockwise);
      ways.forEach((brush, i) => {
        expect(tileOf(turned(brush))).toBe(clockwise[(i + 1) % 4]);
        expect(tileOf(turned(brush, true))).toBe(clockwise[(i + 3) % 4]);
      });
    },
  );

  it.each(WAYS)('$name paint the tile they face, one cell', ({ ways }) => {
    for (const brush of ways) {
      const level = blankLevel();
      const before = level.tiles.slice();
      paintTiles(level, brush, 5, 5, false);
      before[5 * N + 5] = tileOf(brush) ?? -1;
      expect(level.tiles).toEqual(before);
    }
  });

  it.each(WAYS)('$name are known by their tile, whichever way the brush faces', ({ ways }) => {
    ways.forEach((way, i) => {
      expect(facing(way)).toBe(i);
      for (const brush of ways) expect(facingAs(brush, tileOf(way) ?? -1)).toBe(way);
    });
  });

  it('have the clouds among them, which only change direction', () => {
    const [left, right] = CLOUDS;
    expect(CLOUDS.map(tileOf)).toEqual([11, 12]);
    expect(CLOUDS.map(heading)).toEqual(['left', 'right']);
    expect(CLOUDS.map(facing)).toEqual([null, null]);
    expect(all.filter((b) => CLOUDS.includes(b))).toEqual([left]);
    for (const back of [false, true]) {
      expect(turned(left, back)).toBe(right);
      expect(turned(right, back)).toBe(left);
    }
    expect(facingAs(left, 12)).toBe(right);
    expect(heading(SPIKES[0])).toBeNull();
  });

  it('show a cloud whole, where the game starts it', () => {
    const { flags } = loadCartMap();
    // Every tile filled, each in its own colour.
    const sprites = Uint8Array.from({ length: 128 * 128 }, (_, i) => ((i >> 3) % 15) + 1);
    for (const cloud of CLOUDS) {
      const draft = newDraft();
      const [level] = draft.levels;
      level.tiles.fill(0);
      paintTiles(level, cloud, 5, 5, false);
      const course = toCourse(draft);
      const g = new Gfx({ sprites, flags });
      drawRoomPicture(g, course.levels[0], { x: 0, y: 0 });
      const world = new World({ course, flags }, CART_TYPES);
      world.beginGame();
      const platform = world.objects.find((o) => o instanceof Platform);
      const game = new Gfx({ sprites, flags });
      game.rectfill(0, 0, 127, 127, 0);
      platform?.draw(game);
      let lit = 0;
      for (let y = 0; y < 128; y++) {
        for (let x = 0; x < 128; x++) {
          if (game.pget(x, y) !== 0) lit++;
          if (g.pget(x, y) !== game.pget(x, y)) throw new Error(`they differ at ${x},${y}`);
        }
      }
      expect(lit).toBe(16 * 8);
    }
  });

  it('do not take one object for another', () => {
    expect(facingAs(SPIKES[0], tileOf(SPRINGS[0]) ?? -1)).toBeNull();
    expect(facingAs(SPIKES[0], 0)).toBeNull();
    expect(facingAs(GROUND, 17)).toBeNull();
  });

  it('leave brushes that face one way alone', () => {
    const others = all.filter((b) => ![SPIKES[0], SPRINGS[0], CLOUDS[0]].includes(b));
    expect(others).toContain(GROUND);
    for (const brush of others) {
      expect(turned(brush)).toBeNull();
      expect(facing(brush)).toBeNull();
      expect(listed(brush)).toBe(brush);
    }
  });
});

describe('drafts', () => {
  it("replaces a room's clears with the one just recorded", () => {
    const level = blankLevel();
    level.routes = [[[1, 10]], [[2, 20]]];
    setRoute(level, [[3, 5]]);
    expect(level.routes).toEqual([[[3, 5]]]);
  });

  it('start playable: a floor and a place to land, as the summit', () => {
    const draft = newDraft();
    expect(draft.id).toMatch(/^my-/);
    expect(problems(draft)).toEqual([]);
    const course = toCourse(draft);
    expect(course.summitLevel).toBe(0);
    const world = new World({ course, flags: loadCartMap().flags }, CART_TYPES);
    world.beginGame();
    expect(world.objects.some((o) => o instanceof PlayerSpawn)).toBe(true);
  });

  it('say what stops them being played', () => {
    const draft = newDraft();
    draft.levels.push(blankLevel());
    draft.levels[1].tiles.fill(0);
    draft.levels[0].tiles[5] = PlayerSpawn.tile;
    draft.levels[0].hintLines = ['x'.repeat(40)];
    const found = problems(draft);
    expect(found).toContain('Level 1 has 2 places to land: keep one.');
    expect(found).toContain('Level 2 has nowhere to land: place the player.');
    draft.levels[0].tiles[5] = 0;
    draft.levels[1] = blankLevel();
    expect(problems(draft)).toEqual([expect.stringMatching(/hint/)]);
  });

  it('keep message texts with their tiles', () => {
    const level = blankLevel();
    level.tiles[3 * N + 7] = Message.tile;
    syncMessages(level);
    expect([...level.messages.keys()]).toEqual(['7,3']);
    level.messages.set('7,3', 'hello#there');
    const course = toCourse({ ...newDraft(), levels: [level] });
    expect(course.levels[0].props).toEqual([{ x: 7, y: 3, text: 'hello#there' }]);
    level.tiles[3 * N + 7] = 0;
    syncMessages(level);
    expect(level.messages.size).toBe(0);
  });

  it('round-trip a course: the tutorial edits back into itself', () => {
    const again = toCourse(fromCourse(tutorial), true);
    expect(serializeCourse(again)).toEqual(serializeCourse(tutorial));
    expect(courseHash(again)).toBe(courseHash(tutorial));
  });

  it('give a shipped course an id of ours, and keep its own for its file', () => {
    const draft = fromCourse(tutorial);
    expect(draft.id).toMatch(/^my-/);
    expect(draft.fileId).toBe('tutorial');
    expect(toCourse(draft).id).toBe(draft.id);
    expect(toCourse(draft, true).id).toBe('tutorial');
    const own = newDraft();
    expect(fromCourse(toCourse(own)).id).toBe(own.id);
    expect(toCourse(own, true).id).toBe(own.id);
  });

  it('are stored as they are, and listed in the game only once playable', () => {
    const good = newDraft();
    good.title = 'good';
    const broken = newDraft();
    broken.title = 'broken';
    broken.levels[0].tiles.fill(0);
    saveDraft(good);
    saveDraft(broken);
    expect(loadDrafts().map((d) => d.id)).toEqual([broken.id, good.id]);
    expect(loadPlayableCourses().map((c) => c.course.id)).toEqual([good.id]);
    deleteDraft(good.id);
    expect(loadDrafts().map((d) => d.id)).toEqual([broken.id]);
  });

  it('are not kept while blank, as New course makes them', () => {
    const draft = newDraft();
    saveDraft(draft);
    expect(loadDrafts()).toEqual([]);
    draft.levels[0].tiles[5 * N + 5] = PlayerSpawn.tile + 1;
    saveDraft(draft);
    expect(loadDrafts().map((d) => d.id)).toEqual([draft.id]);
    // Undone back to blank, it goes again.
    draft.levels[0].tiles[5 * N + 5] = 0;
    saveDraft(draft);
    expect(loadDrafts()).toEqual([]);
    // One stored blank by an older build is not offered as a course.
    localStorage.setItem(
      'celeste-classic-online.editor.drafts',
      JSON.stringify([draftToJson(draft)]),
    );
    expect(loadPlayableCourses()).toEqual([]);
  });

  it('say when the browser would not store them, and when it does again', () => {
    const store = new MemoryStorage();
    (globalThis as { localStorage?: unknown }).localStorage = store;
    const draft = newDraft();
    draft.title = 'first';
    expect(saveDraft(draft)).toBe(true);

    // Full: what is there still reads, and nothing more goes in.
    const { setItem } = store;
    store.setItem = () => {
      throw new DOMException('full', 'QuotaExceededError');
    };
    draft.title = 'second';
    expect(saveDraft(draft)).toBe(false);
    expect(loadDrafts().map((d) => d.title)).toEqual(['first']);
    expect(deleteDraft(draft.id)).toBe(false);
    // A new course has nothing to lose yet, so nothing to warn about.
    expect(saveDraft(newDraft())).toBe(true);

    store.setItem = setItem;
    expect(saveDraft(draft)).toBe(true);
    expect(loadDrafts().map((d) => d.title)).toEqual(['second']);

    // Turned off altogether.
    store.broken = true;
    expect(saveDraft(draft)).toBe(false);
  });

  it('read back exactly, and refuse what is not a draft', () => {
    const draft = fromCourse(tutorial);
    expect(draftFromJson(JSON.parse(JSON.stringify(draftToJson(draft))))).toEqual(draft);
    expect(draftFromJson({ ...draftToJson(draft), id: 'tutorial' })).toBeNull();
    expect(draftFromJson({ ...draftToJson(draft), levels: [] })).toBeNull();
    expect(draftFromJson('nonsense')).toBeNull();
  });
});

describe('a course saved from a friend’s room', () => {
  const sent = { ...toCourse(fromCourse(tutorial)), title: 'Cinder Caves', author: 'juniper' };

  it('is kept as it was sent: its id, its fingerprint and who made it', () => {
    const kept = saveReceived(sent);
    expect(kept && courseHash(kept)).toBe(courseHash(sent));
    expect(kept).toMatchObject({ id: sent.id, author: 'juniper' });
    expect(loadPlayableCourses().map((c) => courseHash(c.course))).toEqual([courseHash(sent)]);
  });

  it('goes beside one of yours with its id, and never over it', () => {
    saveReceived(sent);
    const first = JSON.stringify(loadDrafts()[0]);
    const again = saveReceived(sent);
    expect(again?.id).toMatch(/^my-/);
    expect(again?.id).not.toBe(sent.id);
    expect(again?.title).toBe('Cinder Caves 2');
    expect(saveReceived({ ...sent, title: 'Cinder Caves' })?.title).toBe('Cinder Caves 3');
    expect(loadDrafts()).toHaveLength(3);
    expect(JSON.stringify(loadDrafts()[2])).toBe(first);
    const long = saveReceived({ ...sent, title: 'x'.repeat(40) });
    expect(long?.title).toBe(`${'x'.repeat(38)} 2`);
  });

  it('never takes the id of a course that comes with the game', () => {
    const kept = saveReceived({ ...sent, id: 'classic' });
    expect(kept?.id).toMatch(/^my-/);
    expect(loadDrafts()[0].fileId).toBe('');
  });

  it('says when it could not be kept', () => {
    const store = new MemoryStorage();
    store.broken = true;
    (globalThis as { localStorage?: unknown }).localStorage = store;
    expect(saveReceived(sent)).toBeNull();
    // Two places to land: the editor would not call it playable.
    const [room, ...rest] = sent.levels;
    const tiles = room.tiles.slice();
    tiles[0] = tiles[1] = PlayerSpawn.tile;
    store.broken = false;
    expect(saveReceived({ ...sent, levels: [{ ...room, tiles }, ...rest] })).toBeNull();
    expect(loadDrafts()).toEqual([]);
  });
});

describe('who made a course', () => {
  it('starts as the name given, and alone is not worth keeping', () => {
    const draft = newDraft(Math.random, 'robin');
    expect(toCourse(draft).author).toBe('robin');
    expect(saveDraft(draft)).toBe(true);
    expect(loadDrafts()).toEqual([]);
    expect(toCourse({ ...draft, author: ' ' })).not.toHaveProperty('author');
  });

  it('is nobody in drafts from before there was one', () => {
    const { author, ...old } = draftToJson(newDraft(Math.random, 'robin'));
    expect(author).toBe('robin');
    expect(draftFromJson(old)?.author).toBe('');
  });
});

describe('saved course files', () => {
  async function prettier(text: string): Promise<string> {
    const options = await resolveConfig(resolve(import.meta.dirname, '../public/courses/x.json'));
    return format(text, { ...options, parser: 'json' });
  }

  it('are laid out as Prettier would, so they pass the lint', async () => {
    const draft = fromCourse(tutorial);
    // Hints that fit on one line and ones that do not, high enough on the
    // screen for their lines, and message texts.
    draft.levels[0].hintLines = ['short', 'lines'];
    draft.levels[0].hintY = 40;
    draft.levels[1].hintLines = ['x'.repeat(30), 'y'.repeat(30), 'z'.repeat(30), 'w'.repeat(30)];
    draft.levels[1].hintY = 40;
    draft.levels[2].tiles[3 * N + 7] = Message.tile;
    syncMessages(draft.levels[2]);
    draft.levels[2].messages.set('7,3', 'a message#on two lines');
    for (const course of [tutorial, toCourse(draft, true), classicCourse(loadCartMap())]) {
      const text = jsonText(serializeCourse(course));
      expect(text).toBe(await prettier(text));
      expect(parseCourse(JSON.parse(text))).toEqual(course);
    }
  });

  it('write the shipped tutorial exactly as it is', () => {
    const file = readFileSync(
      resolve(import.meta.dirname, '../public/courses/tutorial.json'),
      'utf8',
    );
    const routes = parseCourseRoutes(JSON.parse(file), tutorial.levels.length);
    expect(jsonText(draftFileJson(fromCourse(tutorial, Math.random, routes)))).toBe(file);
  });
});

describe('rooms larger than the screen', () => {
  const at = (l: ReturnType<typeof blankLevel>, x: number, y: number): number =>
    l.tiles[y * l.width + x];

  it('grow to the right and upwards, taking the floor, the spawn and messages along', () => {
    const level = blankLevel();
    level.tiles[13 * N + 5] = Message.tile;
    level.messages.set('5,13', 'hello');
    expect(resizeLevel(level, 40, 30)).toBe(14);
    expect([level.width, level.height, level.tiles.length]).toEqual([40, 30, 1200]);
    expect(at(level, 2, 27)).toBe(PlayerSpawn.tile);
    expect([...level.messages]).toEqual([['5,27', 'hello']]);
    syncMessages(level);
    expect([...level.messages]).toEqual([['5,27', 'hello']]);
    // The floor used to run off the room's side. Now it ends in the open.
    expect(at(level, 15, 28)).toBe(groundTile(false, true, true, false));
  });

  it('shrink back to what they were, dropping what no longer fits', () => {
    const level = blankLevel();
    const before = level.tiles.slice();
    resizeLevel(level, 40, 40);
    level.tiles[3 * 40 + 30] = Message.tile;
    syncMessages(level);
    resizeLevel(level, 16, 16);
    expect(level.messages.size).toBe(0);
    // Its floor runs off the sides again, so its ends are drawn without an edge.
    const spots = [...before.keys()].filter((i) => !GROUND_TILES.has(before[i]));
    for (const i of spots) expect(level.tiles[i]).toBe(before[i]);
    for (const i of before.keys()) {
      expect(GROUND_TILES.has(level.tiles[i])).toBe(GROUND_TILES.has(before[i]));
    }
  });

  it('keep to the sizes a course file may have', () => {
    expect([1, 16, 17.4, 500, NaN].map((n) => allowedSide(n, 16))).toEqual([16, 16, 17, 128, 16]);
    expect(allowedSide(100, 64)).toBe(64);
  });

  it('are painted to their own edges', () => {
    const level = blankLevel();
    resizeLevel(level, 40, 20);
    paintTiles(level, { kind: 'tile', name: 'x', tile: 64, size: 2 }, 39, 19, false);
    expect(at(level, 39, 19)).toBe(64);
    expect(level.tiles).toHaveLength(800);
    paintTiles(level, { kind: 'tile', name: 'x', tile: 64, size: 2 }, 30, 5, false);
    expect([at(level, 30, 5), at(level, 31, 5), at(level, 30, 6), at(level, 31, 6)]).toEqual([
      64, 65, 80, 81,
    ]);
  });

  it('are kept in drafts and files, and drafts from before them still read', () => {
    const draft = newDraft();
    resizeLevel(draft.levels[0], 40, 20);
    const again = draftFromJson(JSON.parse(JSON.stringify(draftToJson(draft))));
    expect(again).toEqual(draft);
    const course = parseCourse(draftFileJson(draft));
    expect([course.formatVersion, course.levels[0].width]).toEqual([2, 40]);
    expect(fromCourse(course).levels[0].tiles).toEqual(draft.levels[0].tiles);

    const old = draftToJson(newDraft());
    for (const level of old.levels) {
      delete level.width;
      delete level.height;
    }
    expect(draftFromJson(old)?.levels[0].width).toBe(16);
    for (const width of [8, 1e9, 16.5, 'wide']) {
      const bad = { ...old, levels: [{ ...old.levels[0], width }] };
      expect(draftFromJson(bad)).toBeNull();
    }
  });

  it('say when a room holds too much to be played', () => {
    const draft = newDraft();
    const level = draft.levels[0];
    resizeLevel(level, 64, 64);
    level.tiles.fill(22, 0, 300);
    expect(problems(draft)).toEqual(['Level 1 has more than 256 objects.']);
  });
});
