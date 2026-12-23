import { describe, expect, it } from 'vitest';
import { COURSE_ORDER, orderCourses, rankByIds } from '../src/courses.ts';
import type { Course } from '../src/game/course.ts';

/** Only the id matters to the order, so the rest of a course is left out. */
const entry = (id: string) => ({ game: { course: { id } as unknown as Course } });
const ids = (entries: readonly { game: { course: Course } }[]) =>
  entries.map((e) => e.game.course.id);

describe('orderCourses', () => {
  it('offers the tutorial first, then classic', () => {
    const list = [entry('classic'), entry('tutorial'), entry('my-abc')];
    expect(ids(orderCourses(list))).toEqual(['tutorial', 'classic', 'my-abc']);
    expect(COURSE_ORDER.slice(0, 2)).toEqual(['tutorial', 'classic']);
  });

  it('keeps every course it does not name in the order it came, after those it does', () => {
    const list = [entry('b'), entry('x'), entry('a'), entry('y')];
    expect(ids(orderCourses(list, rankByIds(['a', 'b'])))).toEqual(['a', 'b', 'x', 'y']);
  });

  it('ignores ids it is given that no course has', () => {
    const list = [entry('b'), entry('a')];
    expect(ids(orderCourses(list, rankByIds(['gone', 'a'])))).toEqual(['a', 'b']);
  });

  it('takes any rule as a rank, highest first, ties as they came', () => {
    const list = [entry('ab'), entry('abcd'), entry('c'), entry('xy')];
    const longest = (course: Course) => course.id.length;
    expect(ids(orderCourses(list, longest))).toEqual(['abcd', 'ab', 'xy', 'c']);
  });

  it('leaves the list it is given as it was', () => {
    const list = [entry('classic'), entry('tutorial')];
    orderCourses(list);
    expect(ids(list)).toEqual(['classic', 'tutorial']);
  });
});
