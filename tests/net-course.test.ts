import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { courseEntry, resolveRoomCourse, roomCourse, sameContent } from '../src/courses.ts';
import { classicCourse } from '../src/game/classic-course.ts';
import { parseCourse } from '../src/game/course-file.ts';
import { Session } from '../src/net/session.ts';
import { makeRoomCode, type Transport } from '../src/net/transport.ts';
import { loadCartMap } from './helpers/cart.ts';
import { MemoryNetwork, MemoryTransport } from './helpers/memory.ts';

const map = loadCartMap();
const classic = courseEntry(classicCourse(map), map.flags);
const custom = courseEntry(
  parseCourse(
    JSON.parse(
      readFileSync(resolve(import.meta.dirname, 'fixtures/courses/three-rooms.json'), 'utf8'),
    ),
  ),
  map.flags,
  false,
);

describe('a room plays its host’s course', () => {
  const cleanups: (() => Promise<void> | void)[] = [];
  afterEach(async () => {
    for (const fn of cleanups.splice(0).reverse()) await fn();
  });

  async function peer(network: MemoryNetwork, room: string, id: string, host = false) {
    const transport = new MemoryTransport(network, id);
    await transport.join(room);
    const session = new Session({
      transport,
      name: id,
      isHost: host,
      ...(host ? { course: roomCourse(custom) } : {}),
    });
    cleanups.push(async () => {
      session.stop();
      await (transport as Transport).leave();
    });
    return { session, transport };
  }

  it('lets the host switch the room to another course, sending it to everyone', async () => {
    const network = new MemoryNetwork();
    const room = makeRoomCode();
    const host = await peer(network, room, 'host', true);
    const alice = await peer(network, room, 'alice');
    host.session.start();
    alice.session.start();
    const heard: { who: string; by: string | null }[] = [];
    host.session.onCourseChange((by) => heard.push({ who: 'host', by }));
    alice.session.onCourseChange((by) => heard.push({ who: 'alice', by }));

    // Only the host may, and not to the course already playing.
    expect(alice.session.setCourse(roomCourse(classic))).toBe(false);
    expect(host.session.setCourse(roomCourse(custom))).toBe(false);
    expect(heard).toEqual([]);

    expect(host.session.setCourse(roomCourse(classic))).toBe(true);
    expect(heard).toEqual([
      { who: 'alice', by: 'host' },
      { who: 'host', by: 'host' },
    ]);
    expect(alice.session.course?.ref).toEqual(roomCourse(classic).ref);
    expect(resolveRoomCourse([classic], alice.session.course, map.flags)).toBe(classic);

    // And back to one alice does not have: it comes with the message.
    host.session.setCourse(roomCourse(custom));
    expect(resolveRoomCourse([classic], alice.session.course, map.flags)).toMatchObject({
      hash: custom.hash,
    });

    // Whoever joins now is welcomed onto the course the room plays.
    const bob = await peer(network, room, 'bob');
    bob.session.start();
    expect(bob.session.course?.ref).toEqual(roomCourse(custom).ref);
  });

  it('takes a course only from the host', async () => {
    const network = new MemoryNetwork();
    const room = makeRoomCode();
    const host = await peer(network, room, 'host', true);
    const alice = await peer(network, room, 'alice');
    const bob = await peer(network, room, 'bob');
    host.session.start();
    alice.session.start();
    bob.session.start();
    let changes = 0;
    bob.session.onCourseChange(() => changes++);
    alice.transport.send('bob', { t: 'course', course: roomCourse(classic).ref });
    expect(changes).toBe(0);
    expect(bob.session.course?.ref).toEqual(roomCourse(custom).ref);
  });

  it('sends a course the joiner does not have, and the next host sends it on', async () => {
    const network = new MemoryNetwork();
    const room = makeRoomCode();
    const host = await peer(network, room, 'host', true);
    const alice = await peer(network, room, 'alice');
    host.session.start();
    alice.session.start();

    expect(alice.session.course?.ref).toEqual({ id: 'three-rooms', hash: custom.hash });
    expect(resolveRoomCourse([classic], alice.session.course, map.flags)).toMatchObject({
      hash: custom.hash,
    });

    // The host leaves; alice hosts, and hands the course to whoever comes next.
    host.session.stop();
    await host.transport.leave();
    const bob = await peer(network, room, 'bob');
    bob.session.start();
    expect(bob.session.isJoined).toBe(true);
    const entry = resolveRoomCourse([classic], bob.session.course, map.flags);
    expect(typeof entry === 'string' ? entry : entry.game.course.title).toBe('Three rooms');
  });
});

describe('resolveRoomCourse', () => {
  it('plays a course this build has, by id and fingerprint', () => {
    expect(resolveRoomCourse([classic], roomCourse(classic), map.flags)).toBe(classic);
  });

  it('only sends the name of a course every build has', () => {
    expect(roomCourse(classic).data).toBeUndefined();
    expect(roomCourse(custom).data).toBeDefined();
  });

  it('turns away a different version of a course it has, saying so', () => {
    const other = { ref: { id: 'classic', hash: 'not-the-same' } };
    expect(resolveRoomCourse([classic], other, map.flags)).toMatch(/different version/);
  });

  it('turns away a course it neither has nor was sent', () => {
    expect(resolveRoomCourse([classic], { ref: { id: 'x', hash: 'y' } }, map.flags)).toMatch(
      /doesn't have/,
    );
    expect(resolveRoomCourse([classic], null, map.flags)).toMatch(/didn't say/);
  });

  it('says who made it to whoever joins', () => {
    const signed = courseEntry({ ...custom.game.course, author: 'juniper' }, map.flags, false);
    const joined = resolveRoomCourse([], roomCourse(signed), map.flags);
    expect(typeof joined === 'string' ? joined : joined.game.course.author).toBe('juniper');
  });

  it('is the same course under another name, id or author, but not with other rooms', () => {
    const { course } = custom.game;
    const renamed = { ...course, id: 'my-other', title: 'Other', author: 'robin' };
    expect(sameContent(course, renamed)).toBe(true);
    expect(sameContent(course, { ...course, levels: [...course.levels].reverse() })).toBe(false);
  });

  it('turns away sent data that is broken, or not the course named', () => {
    const { ref, data = null } = roomCourse(custom);
    expect(resolveRoomCourse([], { ref, data: { nonsense: true } }, map.flags)).toMatch(
      /can't be played/,
    );
    expect(resolveRoomCourse([], { ref: { ...ref, hash: 'other' }, data }, map.flags)).toMatch(
      /doesn't match/,
    );
  });
});
