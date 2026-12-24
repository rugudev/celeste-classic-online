import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { classicCourse } from '../src/game/classic-course.ts';
import {
  courseHash,
  CourseError,
  parseCourse,
  serializeCourse,
  textHash,
  type CourseJson,
} from '../src/game/course-file.ts';
import { CART_TYPES, Message, PlayerSpawn } from '../src/game/objects/index.ts';
import { World } from '../src/game/world.ts';
import { loadCartMap } from './helpers/cart.ts';

const map = loadCartMap();
const fixture = (): CourseJson =>
  JSON.parse(
    readFileSync(resolve(import.meta.dirname, 'fixtures/courses/three-rooms.json'), 'utf8'),
  ) as CourseJson;

describe('course files', () => {
  it('read back exactly what was written', () => {
    const classic = classicCourse(map);
    const again = parseCourse(JSON.parse(JSON.stringify(serializeCourse(classic))));
    expect(serializeCourse(again)).toEqual(serializeCourse(classic));
    expect(again.levels[11].tiles).toEqual(classic.levels[11].tiles);
  });

  it('fingerprint the content, not just the name', () => {
    const classic = classicCourse(map);
    expect(courseHash(classic)).toBe(courseHash(classicCourse(map)));
    const json = serializeCourse(classic);
    json.levels[0] = { ...json.levels[0], title: 'changed' };
    expect(courseHash(parseCourse(json))).not.toBe(courseHash(classic));
  });

  it('say who made them, without it counting in the fingerprint', () => {
    const plain = parseCourse(fixture());
    const course = parseCourse({ ...fixture(), author: ' juniper ' });
    expect(course.author).toBe('juniper');
    expect(serializeCourse(course).author).toBe('juniper');
    // Builds from before there was one hash the course as it is without it.
    expect(courseHash(course)).toBe(courseHash(plain));
    expect(courseHash(plain)).toBe(textHash(JSON.stringify(serializeCourse(plain))));
    expect(parseCourse({ ...fixture(), author: '  ' })).not.toHaveProperty('author');
    expect(() => parseCourse({ ...fixture(), author: 'x'.repeat(25) })).toThrow(CourseError);
    expect(() => parseCourse({ ...fixture(), author: 7 })).toThrow(CourseError);
  });

  it('play: the test course loads its levels, props and summit', () => {
    const course = parseCourse(fixture());
    const w = new World({ course, flags: map.flags }, CART_TYPES);
    w.beginGame();
    expect(w.levelIndex()).toBe(0);
    expect(w.objects.some((o) => o instanceof PlayerSpawn)).toBe(true);
    w.nextLevel();
    expect(w.levelTitle()).toBe('spikes');
    const message = w.objects.find((o) => o instanceof Message) as Message | undefined;
    expect(message?.text).toBe('read this');
    w.nextLevel();
    expect(w.isSummit()).toBe(true);
    expect(w.isTitle()).toBe(false);
  });

  it.each<[string, (c: CourseJson) => unknown]>([
    ['not an object', () => 'course'],
    ['a newer format', (c) => ({ ...c, formatVersion: 99 })],
    ['a bad id', (c) => ({ ...c, id: 'Has Spaces' })],
    ['no levels', (c) => ({ ...c, levels: [] })],
    ['a level of the wrong size', (c) => ({ ...c, levels: [{ ...c.levels[0], width: 8 }] })],
    ['tiles that are not hex', (c) => ({ ...c, levels: [{ ...c.levels[0], tiles: 'zz' }] })],
    ['a summit past the end', (c) => ({ ...c, summitLevel: 3 })],
    ['a title screen before the summit', (c) => ({ ...c, titleLevel: 0 })],
    ['a control character in a title', (c) => ({ ...c, title: 'a\nb' })],
    ['a song out of range', (c) => ({ ...c, levels: [{ ...c.levels[0], music: 64 }] })],
    [
      'a prop off the level',
      (c) => ({ ...c, levels: [{ ...c.levels[0], props: [{ x: 16, y: 0, text: 'x' }] }] }),
    ],
    [
      'a hint off the bottom of the screen',
      (c) => ({ ...c, levels: [{ ...c.levels[0], hint: { lines: ['a', 'b'], y: 120 } }] }),
    ],
    [
      'a hint line too wide for the screen',
      (c) => ({ ...c, levels: [{ ...c.levels[0], hint: { lines: ['x'.repeat(31)], y: 0 } }] }),
    ],
    ['a hint without lines', (c) => ({ ...c, levels: [{ ...c.levels[0], hint: { y: 0 } }] })],
    ['a level label that is not text', (c) => ({ ...c, levelLabel: 3 })],
  ])('refuse %s, with a reason', (_what, make) => {
    expect(() => parseCourse(make(fixture()))).toThrow(CourseError);
  });

  it('keep hints and level labels, and fingerprint them', () => {
    const json: CourseJson = {
      ...fixture(),
      levelLabel: 'room',
    };
    json.levels[0] = { ...json.levels[0], hint: { lines: ['go up'], y: 12 } };
    const course = parseCourse(json);
    expect(course.levelLabel).toBe('room');
    expect(course.levels[0].hint).toEqual({ lines: ['go up'], y: 12 });
    expect(serializeCourse(course)).toEqual(json);
    expect(courseHash(course)).not.toBe(courseHash(parseCourse(fixture())));
  });
});
