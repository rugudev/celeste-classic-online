import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { GROUND_TILES, groundTile, paintGround } from '../src/editor/autotile.ts';
import {
  blankLevel,
  draftFileJson,
  draftFromJson,
  draftToJson,
  fromCourse,
  newDraft,
  problems,
  syncMessages,
  toCourse,
} from '../src/editor/draft.ts';
import { jsonText } from '../src/editor/json-text.ts';
import { deleteDraft, loadDrafts, loadPlayableCourses, saveDraft } from '../src/editor/saved.ts';
import { courseHash, parseCourse, serializeCourse } from '../src/game/course-file.ts';
import { CART_TYPES, Message, PlayerSpawn } from '../src/game/objects/index.ts';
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
      for (const i of ground) paintGround(tiles, i % N, Math.floor(i / N), true);
      expect(Array.from(tiles), level.title).toEqual(Array.from(level.tiles));
    }
  });

  it('fixes the neighbours of a cell it paints or clears', () => {
    const tiles = new Uint8Array(N * N);
    for (let x = 4; x <= 6; x++) paintGround(tiles, x, 8, true);
    expect([tiles[8 * N + 4], tiles[8 * N + 5], tiles[8 * N + 6]]).toEqual([
      groundTile(false, false, false, true),
      groundTile(false, false, true, true),
      groundTile(false, false, true, false),
    ]);
    paintGround(tiles, 5, 8, false);
    expect(tiles[8 * N + 5]).toBe(0);
    expect(tiles[8 * N + 4]).toBe(groundTile(false, false, false, false));
  });
});

describe('drafts', () => {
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

  it('read back exactly, and refuse what is not a draft', () => {
    const draft = fromCourse(tutorial);
    expect(draftFromJson(JSON.parse(JSON.stringify(draftToJson(draft))))).toEqual(draft);
    expect(draftFromJson({ ...draftToJson(draft), id: 'tutorial' })).toBeNull();
    expect(draftFromJson({ ...draftToJson(draft), levels: [] })).toBeNull();
    expect(draftFromJson('nonsense')).toBeNull();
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
