import { describe, it, expect, afterEach, vi } from 'vitest';
import { GHOST_COLOURS } from '../src/ghosts/render.ts';
import { BTN_RIGHT } from '../src/engine/input.ts';
import { TICK_MS } from '../src/engine/loop.ts';
import { CART_TYPES } from '../src/game/objects/index.ts';
import { World } from '../src/game/world.ts';
import { INTERP_DELAY_MS } from '../src/ghosts/interp.ts';
import { isSendTick } from '../src/ghosts/snapshot.ts';
import { connectedPair, MemoryNetwork, MemoryTransport } from './helpers/memory.ts';
import { PLATFORM_CYCLE } from '../src/game/objects/platform.ts';
import { PROTOCOL_VERSION, type ProtocolMessage } from '../src/net/protocol.ts';
import { PeerTimeline, Session, SILENT_AWAY_MS, type ChatEvent } from '../src/net/session.ts';
import { ALL, makeRoomCode, type Transport } from '../src/net/transport.ts';
import { loadCartGame, TestInput } from './helpers/cart.ts';

const cartMap = loadCartGame();

function makeWorld(seed = 1): World {
  const world = new World(cartMap, { ...CART_TYPES, seed });
  world.beginGame();
  return world;
}

describe('Session', () => {
  const cleanups: (() => Promise<void> | void)[] = [];

  afterEach(async () => {
    for (const fn of cleanups.splice(0).reverse()) await fn();
  });

  function track(session: Session, transport: Transport): void {
    cleanups.push(async () => {
      session.stop();
      await transport.leave();
    });
  }

  describe('platformPhase', () => {
    it('counts from the moment the host opened the room', async () => {
      const [hostT] = await connectedPair();
      let clock = 1000;
      const host = new Session({
        transport: hostT,
        name: 'host',
        isHost: true,
        now: () => clock,
      });
      track(host, hostT);
      host.start();

      expect(host.platformPhase()).toBe(0);
      clock = 1000 + 10 * TICK_MS;
      expect(host.platformPhase()).toBe(10);
    });

    it('stays inside one cycle, so catching up never runs away', async () => {
      const [hostT] = await connectedPair();
      let clock = 0;
      const host = new Session({
        transport: hostT,
        name: 'host',
        isHost: true,
        now: () => clock,
      });
      track(host, hostT);
      host.start();

      clock = (PLATFORM_CYCLE * 3 + 7) * TICK_MS;
      expect(host.platformPhase()).toBe(7);
      // A wider room's platforms take longer to come round.
      expect(host.platformPhase(PLATFORM_CYCLE * 2)).toBe(PLATFORM_CYCLE + 7);
      // Rails have cycles of their own, so theirs never wraps.
      expect(host.roomClock()).toBe(PLATFORM_CYCLE * 3 + 7);
    });

    it('has no answer with nobody to get an epoch from', async () => {
      const network = new MemoryNetwork();
      const aloneT = new MemoryTransport(network);
      await aloneT.join('room');
      const alone = new Session({
        transport: aloneT,
        name: 'guest',
        isHost: false,
        now: () => 1000,
      });
      track(alone, aloneT);
      alone.start();

      // Better no platforms shared than platforms placed by guesswork.
      expect(alone.platformPhase()).toBeNull();
      expect(alone.roomClock()).toBeNull();
    });

    it('agrees with the host from a joiner whose own clock is well off', async () => {
      const network = new MemoryNetwork();
      const hostT = new MemoryTransport(network);
      const joinT = new MemoryTransport(network);
      await hostT.join('room');

      let hostTime = 1000;
      const host = new Session({
        transport: hostT,
        name: 'host',
        isHost: true,
        now: () => hostTime,
      });
      // The joiner's clock is five seconds off, which is what the offsets the
      // ghosts already use are there to absorb.
      const skew = 5000;
      const joiner = new Session({
        transport: joinT,
        name: 'guest',
        isHost: false,
        now: () => hostTime + skew,
      });
      track(host, hostT);
      track(joiner, joinT);
      host.start();

      await joinT.join('room');
      joiner.start();

      host.sample(hostTime);
      joiner.sample(hostTime + skew);

      hostTime = 1000 + 40 * TICK_MS;
      expect(host.platformPhase()).toBe(40);
      expect(joiner.platformPhase()).toBe(40);
    });
  });

  it('exchanges live snapshots between two sessions so each sees the other ghost move', async () => {
    const [hostT, joinT] = await connectedPair();
    let clock = 1000;
    const now = (): number => clock;

    const host = new Session({ transport: hostT, name: 'host', isHost: true, now });
    const joiner = new Session({ transport: joinT, name: 'guest', isHost: false, now });
    track(host, hostT);
    track(joiner, joinT);

    host.start();
    joiner.start();

    expect(host.roster().map((p) => p.name)).toEqual(['host', 'guest']);
    expect(joiner.roster().map((p) => p.name)).toEqual(['guest', 'host']);
    expect(joiner.host).toBe(hostT.selfId);

    const hostWorld = makeWorld(1);
    const joinWorld = makeWorld(2);
    const hostInput = new TestInput();
    const joinInput = new TestInput();

    // Let both players finish spawning, then run right for a second.
    const hostXs: number[] = [];
    const joinXs: number[] = [];

    for (let frame = 0; frame < 60; frame++) {
      if (frame >= 20) {
        hostInput.set(BTN_RIGHT);
        joinInput.set(BTN_RIGHT);
      }
      hostWorld.update(hostInput);
      joinWorld.update(joinInput);

      host.tick(hostWorld, frame);
      joiner.tick(joinWorld, frame);

      // Sample far enough into the run that the play-out buffer has data.
      host.sample(clock);
      joiner.sample(clock);

      const seenByHost = host.visibleGhosts()[0]?.state;
      const seenByJoiner = joiner.visibleGhosts()[0]?.state;
      if (seenByHost) hostXs.push(seenByHost.x);
      if (seenByJoiner) joinXs.push(seenByJoiner.x);

      clock += TICK_MS;
    }

    // Advance past playout delay to observe the end of the run.
    clock += INTERP_DELAY_MS;
    host.sample(clock);
    joiner.sample(clock);
    const finalAtHost = host.visibleGhosts()[0]?.state;
    const finalAtJoiner = joiner.visibleGhosts()[0]?.state;
    if (finalAtHost) hostXs.push(finalAtHost.x);
    if (finalAtJoiner) joinXs.push(finalAtJoiner.x);

    expect(hostXs.length).toBeGreaterThan(5);
    expect(joinXs.length).toBeGreaterThan(5);
    // Both ghosts should visibly move right in room 0.
    expect(hostXs[hostXs.length - 1]).toBeGreaterThan(hostXs[0] + 5);
    expect(joinXs[joinXs.length - 1]).toBeGreaterThan(joinXs[0] + 5);
    expect(finalAtHost?.room).toBe(0);
    expect(finalAtJoiner?.room).toBe(0);
  });

  it('refuses a joiner running a mismatched protocol version and ignores its snapshots', async () => {
    const [hostT, badT] = await connectedPair();
    const host = new Session({ transport: hostT, name: 'host', isHost: true });
    track(host, hostT);
    cleanups.push(() => badT.leave());
    host.start();

    const received: { reason: string; version: number }[] = [];
    badT.onMessage((msg) => {
      if (msg.t === 'refused') received.push({ reason: msg.reason, version: msg.version });
    });

    badT.send(ALL, {
      t: 'hello',
      version: PROTOCOL_VERSION + 99,
      name: 'future',
      colour: 0,
      device: 'desktop',
      away: false,
    });

    expect(received).toHaveLength(1);
    expect(received[0].reason).toContain('newer');
    expect(received[0].version).toBe(PROTOCOL_VERSION);
    expect(host.roster()).toHaveLength(1);
    expect(host.visibleGhosts()).toHaveLength(0);

    // Even if the refused peer sends snapshots anyway, they are dropped.
    badT.sendSnapshot(ALL, new Uint8Array(11).buffer);
    expect(host.visibleGhosts()).toHaveLength(0);
  });

  it('refuses a hello in a shape this version does not know, rather than ignore it', async () => {
    const [hostT, futureT] = await connectedPair();
    const host = new Session({ transport: hostT, name: 'host', isHost: true });
    track(host, hostT);
    cleanups.push(() => futureT.leave());
    host.start();

    const refusals: string[] = [];
    futureT.onMessage((msg) => {
      if (msg.t === 'refused') refusals.push(msg.reason);
    });

    // A later version might rename or drop any field but the version.
    const hello = { t: 'hello', version: PROTOCOL_VERSION + 1, nick: 'future' };
    // Cast: this is deliberately not a hello this version could send.
    futureT.send(ALL, hello as unknown as ProtocolMessage);

    expect(refusals).toHaveLength(1);
    expect(refusals[0]).toContain('newer');
    expect(host.roster()).toHaveLength(1);
  });

  it('greets in a shape a protocol 3 host can read, so it is refused rather than ignored', async () => {
    const [oldHostT, joinT] = await connectedPair();
    const joiner = new Session({ transport: joinT, name: 'guest', isHost: false });
    track(joiner, joinT);
    cleanups.push(() => oldHostT.leave());

    const hellos: Record<string, unknown>[] = [];
    oldHostT.onMessage((msg) => {
      if (msg.t === 'hello') hellos.push({ ...msg });
    });
    joiner.start();

    // What a protocol 3 build checked before it would read a hello at all.
    const isFinite = (v: unknown): boolean => typeof v === 'number' && Number.isFinite(v);
    expect(hellos).toHaveLength(1);
    const [hello] = hellos;
    expect(
      isFinite(hello.version) && typeof hello.name === 'string' && isFinite(hello.colour),
    ).toBe(true);
  });

  it('emits onRefused when the host rejects us', async () => {
    const [hostT, joinT] = await connectedPair();
    const joiner = new Session({ transport: joinT, name: 'guest', isHost: false });
    track(joiner, joinT);
    cleanups.push(() => hostT.leave());

    const reasons: string[] = [];
    joiner.onRefused((r) => reasons.push(r));
    joiner.start();

    hostT.send(joinT.selfId, {
      t: 'refused',
      reason: 'outdated client',
      version: PROTOCOL_VERSION + 1,
    });

    expect(reasons).toEqual(['outdated client']);
  });

  it('admits a ninth player and updates every roster', async () => {
    const network = new MemoryNetwork();
    const room = makeRoomCode();
    const sessions: Session[] = [];
    for (let i = 0; i < 9; i++) {
      const name = `p${i}`;
      const transport = new MemoryTransport(network, name);
      await transport.join(room);
      const session = new Session({ transport, name, isHost: i === 0 });
      track(session, transport);
      session.start();
      sessions.push(session);
    }

    for (const session of sessions) {
      expect(session.isJoined).toBe(true);
      expect(session.roster()).toHaveLength(9);
      expect(session.roster().some((player) => player.id === 'p8')).toBe(true);
    }

    // Colours go out in order, and repeat only once all of them are worn.
    const colourOf = (session: Session, id: string): number | undefined =>
      session.roster().find((player) => player.id === id)?.colour;
    const expected = [0, 1, 2, 3, 4, 5, 0, 1, 2];
    for (const session of sessions) {
      // Everyone sees everyone else in the same colour.
      expect(expected.map((_, i) => colourOf(session, `p${i}`))).toEqual(expected);
    }
  });

  // The host is always the first to join, so join order puts them right after
  // you: the two who matter most stay in view when a big room's roster scrolls.
  it('lists you first, then the host, then everyone else in the order they joined', async () => {
    const network = new MemoryNetwork();
    const room = makeRoomCode();
    const sessions: Session[] = [];
    for (let i = 0; i < 5; i++) {
      const transport = new MemoryTransport(network, `p${i}`);
      await transport.join(room);
      const session = new Session({ transport, name: `p${i}`, isHost: i === 0 });
      track(session, transport);
      session.start();
      sessions.push(session);
    }
    const order = (session: Session): string[] => session.roster().map((p) => p.id);
    expect(order(sessions[0])).toEqual(['p0', 'p1', 'p2', 'p3', 'p4']);
    expect(order(sessions[3])).toEqual(['p3', 'p0', 'p1', 'p2', 'p4']);
  });

  it("hands a departed player's colour to the next to join", async () => {
    const network = new MemoryNetwork();
    const room = makeRoomCode();
    const join = async (name: string, isHost: boolean): Promise<Session> => {
      const transport = new MemoryTransport(network, name);
      await transport.join(room);
      const session = new Session({ transport, name, isHost });
      track(session, transport);
      session.start();
      return session;
    };
    const colours = (session: Session): Record<string, number> =>
      Object.fromEntries(session.roster().map((p) => [p.name, p.colour]));

    const host = await join('host', true);
    await join('alice', false);
    const bob = await join('bob', false);
    expect(colours(host)).toEqual({ host: 0, alice: 1, bob: 2 });

    // Alice keeps her colour when Bob leaves; the next to join takes his.
    bob.stop();
    const carol = await join('carol', false);
    expect(colours(host)).toEqual({ host: 0, alice: 1, carol: 2 });
    expect(colours(carol)).toEqual(colours(host));
  });

  it("shows everyone each player's device, and a switch to touch mid-game", async () => {
    const network = new MemoryNetwork();
    const room = makeRoomCode();
    const join = async (
      name: string,
      isHost: boolean,
      device?: 'desktop' | 'touch',
    ): Promise<Session> => {
      const transport = new MemoryTransport(network, name);
      await transport.join(room);
      // Leaving it out is how most callers start: as a desktop player.
      const session = new Session({ transport, name, isHost, ...(device && { device }) });
      track(session, transport);
      session.start();
      return session;
    };
    const devices = (session: Session): Record<string, string> =>
      Object.fromEntries(session.roster().map((p) => [p.name, p.device]));

    const host = await join('host', true, 'desktop');
    const alice = await join('alice', false, 'touch');
    const bob = await join('bob', false);
    for (const session of [host, alice, bob]) {
      expect(devices(session)).toEqual({ host: 'desktop', alice: 'touch', bob: 'desktop' });
    }

    let changes = 0;
    alice.onRosterChange(() => changes++);
    bob.setDevice('touch');
    for (const session of [host, alice, bob]) expect(devices(session).bob).toBe('touch');
    expect(changes).toBeGreaterThan(0);

    // Saying the same again sends nothing.
    changes = 0;
    bob.setDevice('touch');
    expect(changes).toBe(0);
  });

  describe('a player whose tab is hidden (issue #22)', () => {
    /** Room 2,1: level 10, so "where they are" can't be mistaken for a default 0. */
    const PAUSED_LEVEL = 10;

    /** Plays a few frames in level 10, then stops ticking, as a hidden tab does. */
    function playThenPause(session: Session, clock: { t: number }): void {
      const world = makeWorld();
      world.loadLevel(PAUSED_LEVEL);
      const input = new TestInput();
      for (let frame = 0; frame < 30; frame++) {
        world.update(input);
        session.tick(world, frame);
        clock.t += TICK_MS;
      }
    }

    async function room() {
      const network = new MemoryNetwork();
      const code = makeRoomCode();
      const clock = { t: 1000 };
      const join = async (name: string, isHost: boolean) => {
        const transport = new MemoryTransport(network, name);
        await transport.join(code);
        const session = new Session({ transport, name, isHost, now: () => clock.t });
        track(session, transport);
        return { session, transport };
      };
      return { clock, join };
    }

    const levelOf = (session: Session, name: string): number | null | undefined =>
      session.roster().find((p) => p.name === name)?.level;

    it('is placed for a newcomer straight away, though it sends nothing new', async () => {
      const { clock, join } = await room();
      const host = await join('host', true);
      host.session.start();
      const alice = await join('alice', false);
      alice.session.start();
      playThenPause(alice.session, clock);

      const bob = await join('bob', false);
      bob.session.start();

      expect(levelOf(bob.session, 'alice')).toBe(PAUSED_LEVEL);
      expect(levelOf(host.session, 'alice')).toBe(PAUSED_LEVEL);
    });

    it('is placed within a second for a newcomer that missed the first send', async () => {
      vi.useFakeTimers();
      try {
        const { clock, join } = await room();
        const host = await join('host', true);
        host.session.start();
        const alice = await join('alice', false);
        alice.session.start();
        playThenPause(alice.session, clock);

        // Bob hears of alice from the host's roster a moment after her
        // snapshot reaches him, so he drops it, as can happen over WebRTC.
        const bob = await join('bob', false);
        const bobT = bob.transport as unknown as {
          emitSnapshot(raw: unknown, from: string): void;
        };
        const deliver = bobT.emitSnapshot.bind(bobT);
        let dropped = 0;
        bobT.emitSnapshot = (raw, from) => {
          if (from === alice.transport.selfId && dropped++ === 0) return;
          deliver(raw, from);
        };
        bob.session.start();
        expect(dropped).toBe(1);
        expect(levelOf(bob.session, 'alice')).toBeNull();

        clock.t += 1000;
        vi.advanceTimersByTime(1000);
        expect(levelOf(bob.session, 'alice')).toBe(PAUSED_LEVEL);
      } finally {
        vi.useRealTimers();
      }
    });

    it('tells everyone, newcomers too, when a player is away and when they are back', async () => {
      const { join } = await room();
      const host = await join('host', true);
      host.session.start();
      const alice = await join('alice', false);
      alice.session.start();
      const awayOf = (session: Session, name: string): boolean | undefined =>
        session.roster().find((p) => p.name === name)?.away;

      alice.session.setAway(true);
      expect(awayOf(host.session, 'alice')).toBe(true);
      const sent = vi.spyOn(alice.transport, 'send');
      alice.session.setAway(true);
      expect(sent).not.toHaveBeenCalled();

      const bob = await join('bob', false);
      bob.session.start();
      expect(awayOf(bob.session, 'alice')).toBe(true);

      alice.session.setAway(false);
      for (const s of [host.session, bob.session]) expect(awayOf(s, 'alice')).toBe(false);
    });

    it('counts a peer as away when no new frame comes for a while, said or not', async () => {
      vi.useFakeTimers();
      try {
        const { clock, join } = await room();
        const host = await join('host', true);
        host.session.start();
        const alice = await join('alice', false);
        alice.session.start();
        playThenPause(alice.session, clock);
        // Read from the roster as last handed out, as the console shows it:
        // a quiet peer sends nothing to prompt a redraw by itself.
        const read = (): boolean | undefined =>
          host.session.roster().find((p) => p.name === 'alice')?.away;
        let shown = read();
        host.session.onRosterChange(() => {
          shown = read();
        });
        const awayAtHost = (): boolean | undefined => shown;
        // Frozen outright, as a phone in the background can be: not even a pong.
        const quiet = [
          vi.spyOn(alice.transport, 'send').mockImplementation(() => {}),
          vi.spyOn(alice.transport, 'sendSnapshot').mockImplementation(() => {}),
        ];

        const wait = (ms: number): void => {
          clock.t += ms;
          vi.advanceTimersByTime(ms);
        };
        wait(SILENT_AWAY_MS - 500);
        expect(awayAtHost()).toBe(false);
        wait(1000);
        expect(awayAtHost()).toBe(true);

        // A new frame, and they are back.
        for (const spy of quiet) spy.mockRestore();
        const world = makeWorld();
        world.update(new TestInput());
        alice.session.tick(world, 30);
        wait(1000);
        expect(awayAtHost()).toBe(false);
      } finally {
        vi.useRealTimers();
      }
    });

    it('sends nothing extra while the game is running', async () => {
      vi.useFakeTimers();
      try {
        const { clock, join } = await room();
        const host = await join('host', true);
        host.session.start();
        const alice = await join('alice', false);
        alice.session.start();

        const sent = vi.spyOn(alice.transport, 'sendSnapshot');
        const world = makeWorld();
        const input = new TestInput();
        let sendTicks = 0;
        for (let frame = 0; frame < 90; frame++) {
          world.update(input);
          alice.session.tick(world, frame);
          if (isSendTick(frame)) sendTicks++;
          clock.t += TICK_MS;
          vi.advanceTimersByTime(TICK_MS);
        }
        expect(sent).toHaveBeenCalledTimes(sendTicks);
      } finally {
        vi.useRealTimers();
      }
    });
  });

  it('drops malformed snapshot bytes without throwing', async () => {
    const [hostT, joinT] = await connectedPair();
    const host = new Session({ transport: hostT, name: 'host', isHost: true });
    const joiner = new Session({ transport: joinT, name: 'guest', isHost: false });
    track(host, hostT);
    track(joiner, joinT);
    host.start();
    joiner.start();

    expect(() => {
      joinT.sendSnapshot(ALL, new Uint8Array([1, 2, 3]).buffer); // too short
      joinT.sendSnapshot(ALL, new Uint8Array(0).buffer); // empty
    }).not.toThrow();

    host.sample(2000);
    expect(host.visibleGhosts()[0]?.state).toBeNull();
  });

  it('updates rosters when a peer leaves, and hands over when the host does', async () => {
    const network = new MemoryNetwork();
    const room = makeRoomCode();
    const hostT = new MemoryTransport(network, 'host');
    const aT = new MemoryTransport(network, 'a');
    const bT = new MemoryTransport(network, 'b');
    await hostT.join(room);
    await aT.join(room);
    await bT.join(room);

    const host = new Session({ transport: hostT, name: 'host', isHost: true });
    const a = new Session({ transport: aT, name: 'alice', isHost: false });
    const b = new Session({ transport: bT, name: 'bob', isHost: false });
    track(host, hostT);
    track(a, aT);
    track(b, bT);

    host.start();
    a.start();
    b.start();

    expect(host.roster()).toHaveLength(3);
    expect(a.roster()).toHaveLength(3);

    // Peer b leaves cleanly: host and a both drop b.
    b.stop();
    await bT.leave();
    expect(host.roster().map((p) => p.name)).toEqual(['host', 'alice']);
    expect(a.roster().map((p) => p.name)).toEqual(['alice', 'host']);

    // Host leaves: a, the only one left, takes over.
    host.stop();
    await hostT.leave();

    expect(a.host).toBe('a');
    expect(a.roster().map((p) => p.name)).toEqual(['alice']);
  });

  it('propagates identity changes and records ping measurements in the roster', async () => {
    const [hostT, joinT] = await connectedPair();
    const now = (): number => 1000;
    const host = new Session({
      transport: hostT,
      name: 'host',
      isHost: true,
      now,
    });
    const joiner = new Session({
      transport: joinT,
      name: 'old',
      isHost: false,
      now,
    });
    track(host, hostT);
    track(joiner, joinT);

    host.start();
    joiner.start();

    // Synchronous MemoryTransport already completed the initial ping/pong on start().
    const peerEntry = joiner.roster().find((p) => !p.isSelf);
    expect(peerEntry?.ping).toBe(0);

    // A rename propagates to the host and ghost, and keeps the colour given.
    const colourBefore = host.roster().find((p) => !p.isSelf)?.colour;
    joiner.setIdentity('newname');
    expect(host.roster().find((p) => !p.isSelf)?.name).toBe('newname');
    expect(host.roster().find((p) => !p.isSelf)?.colour).toBe(colourBefore);
    expect(host.visibleGhosts()[0]?.name).toBe('newname');
  });

  it('ignores a colour a peer claims for itself and refused messages sent to the host', async () => {
    const [hostT, peerT] = await connectedPair();
    const host = new Session({ transport: hostT, name: 'host', isHost: true });
    track(host, hostT);
    cleanups.push(() => peerT.leave());

    const refusedReasons: string[] = [];
    host.onRefused((r) => refusedReasons.push(r));
    host.start();

    // An older build's hello still names a colour; the host gives out its own.
    const claim = {
      t: 'hello',
      version: PROTOCOL_VERSION,
      name: 'weird',
      colour: 3,
      device: 'desktop',
      away: false,
    };
    // Cast: the type only allows the placeholder 0, but a peer can send anything.
    peerT.send(ALL, claim as unknown as ProtocolMessage);
    peerT.send(hostT.selfId, { t: 'refused', reason: 'spoofed', version: PROTOCOL_VERSION });

    expect(refusedReasons).toEqual([]);
    const peer = host.roster().find((p) => !p.isSelf);
    expect(peer?.colour).toBe(1);
    expect(host.visibleGhosts()[0]?.colour).toBe(GHOST_COLOURS[1]);
  });

  it('does not emit duplicate roster updates when a peer says bye and then disconnects', async () => {
    const [hostT, joinT] = await connectedPair();
    const host = new Session({ transport: hostT, name: 'host', isHost: true });
    const joiner = new Session({ transport: joinT, name: 'guest', isHost: false });
    track(host, hostT);
    track(joiner, joinT);
    host.start();
    joiner.start();

    let updates = 0;
    host.onRosterChange(() => updates++);

    joiner.stop(); // sends 'bye'
    await joinT.leave(); // fires transport onPeerLeave

    expect(updates).toBe(1);
    expect(host.roster()).toHaveLength(1);
  });

  it('reports how far up the mountain each peer is, for the climb gauge', async () => {
    const [hostT, joinT] = await connectedPair();
    let clock = 1000;
    const now = (): number => clock;

    const host = new Session({ transport: hostT, name: 'host', isHost: true, now });
    const joiner = new Session({ transport: joinT, name: 'guest', isHost: false, now });
    track(host, hostT);
    track(joiner, joinT);

    host.start();
    joiner.start();

    // Nothing has been heard from the joiner yet, and we never report our own.
    const before = host.roster();
    expect(before.map((p) => p.level)).toEqual([null, null]);

    const joinWorld = makeWorld(3);
    joinWorld.nextLevel();
    joinWorld.nextLevel();
    const input = new TestInput();
    for (let frame = 0; frame < 10; frame++) {
      joinWorld.update(input);
      joiner.tick(joinWorld, frame);
      clock += TICK_MS;
    }

    const after = host.roster();
    expect(after.find((p) => p.isSelf)?.level).toBeNull();
    expect(after.find((p) => !p.isSelf)?.level).toBe(joinWorld.levelIndex());
    expect(joinWorld.levelIndex()).toBe(2);
  });

  it('counts a host as joined the moment it starts, because it is in its own room', async () => {
    const [hostT] = await connectedPair();
    const host = new Session({ transport: hostT, name: 'host', isHost: true });
    track(host, hostT);

    let joins = 0;
    host.onJoined(() => joins++);
    expect(host.isJoined).toBe(false);

    host.start();

    expect(host.isJoined).toBe(true);
    expect(joins).toBe(1);
  });

  it('does not count a joiner as joined until a host answers', async () => {
    const [hostT, joinT] = await connectedPair();
    const joiner = new Session({ transport: joinT, name: 'guest', isHost: false });
    track(joiner, joinT);
    cleanups.push(() => hostT.leave());

    let joins = 0;
    joiner.onJoined(() => joins++);

    // Fake timers from before `start`, so that the joiner's own ping interval
    // is one of them. MemoryTransport delivers synchronously, so nothing else
    // here needs waiting for.
    vi.useFakeTimers();
    try {
      joiner.start();

      // A connected transport and a discovered peer are not a room: nobody
      // has said they are hosting one yet.
      expect(joiner.isJoined).toBe(false);
      expect(joins).toBe(0);

      // A host starting this late never saw the first hello, so being welcomed
      // at all depends on the greeting being repeated.
      const host = new Session({ transport: hostT, name: 'host', isHost: true });
      track(host, hostT);
      host.start();
      expect(joiner.isJoined).toBe(false);

      vi.advanceTimersByTime(1100);

      expect(joiner.isJoined).toBe(true);
      expect(joiner.host).toBe(hostT.selfId);
      expect(joins).toBe(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it('repeats its greeting until answered, and stops once refused', async () => {
    const [hostT, joinT] = await connectedPair();
    const joiner = new Session({ transport: joinT, name: 'guest', isHost: false });
    track(joiner, joinT);
    cleanups.push(() => hostT.leave());

    let hellos = 0;
    hostT.onMessage((msg) => {
      if (msg.t === 'hello') hellos++;
    });

    vi.useFakeTimers();
    try {
      joiner.start();
      expect(hellos).toBe(1);

      // Nobody has answered, so it asks again.
      vi.advanceTimersByTime(1100);
      expect(hellos).toBe(2);

      hostT.send(joinT.selfId, {
        t: 'refused',
        reason: 'outdated client',
        version: PROTOCOL_VERSION,
      });

      // Asking again would only be refused again, once per second.
      vi.advanceTimersByTime(3100);
      expect(hellos).toBe(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it('announces joining only once, however many lobby messages arrive', async () => {
    const [hostT, joinT] = await connectedPair();
    const host = new Session({ transport: hostT, name: 'host', isHost: true });
    const joiner = new Session({ transport: joinT, name: 'guest', isHost: false });
    track(host, hostT);
    track(joiner, joinT);

    let joins = 0;
    joiner.onJoined(() => joins++);
    host.start();
    joiner.start();

    expect(joins).toBe(1);

    // A later roster broadcast is not a second arrival.
    host.setIdentity('host2');

    expect(joins).toBe(1);
  });

  describe('chat', () => {
    it('delivers chat messages between peers with authoritative sender name and colour', async () => {
      const [hostT, joinT] = await connectedPair();
      const host = new Session({ transport: hostT, name: 'alex', isHost: true });
      const joiner = new Session({ transport: joinT, name: 'maya', isHost: false });
      track(host, hostT);
      track(joiner, joinT);

      const hostLog: ChatEvent[] = [];
      const joinLog: ChatEvent[] = [];
      host.onChat((e) => hostLog.push(e));
      joiner.onChat((e) => joinLog.push(e));

      host.start();
      joiner.start();

      // Host heard maya join; maya does not get spammed with existing members on welcome.
      expect(hostLog).toEqual([
        expect.objectContaining({ kind: 'system', name: 'maya', text: 'maya joined the climb' }),
      ]);
      expect(joinLog).toEqual([]);

      expect(joiner.sendChat('  glhf!\nready?  ')).toBe(true);

      expect(joinLog[0]).toMatchObject({
        kind: 'chat',
        name: 'maya',
        isSelf: true,
        text: 'glhf! ready?',
      });
      expect(hostLog[1]).toMatchObject({
        kind: 'chat',
        name: 'maya',
        colour: 1,
        isSelf: false,
        text: 'glhf! ready?',
      });

      // Empty or whitespace-only chat is ignored.
      expect(host.sendChat('   \n\t  ')).toBe(false);
    });

    it('drops chat from unauthenticated peers and announces departures once', async () => {
      const network = new MemoryNetwork();
      const hostT = new MemoryTransport(network);
      const rogueT = new MemoryTransport(network);
      const guestT = new MemoryTransport(network);
      await hostT.join('room');
      await rogueT.join('room');
      await guestT.join('room');

      const host = new Session({ transport: hostT, name: 'host', isHost: true });
      const guest = new Session({ transport: guestT, name: 'guest', isHost: false });
      track(host, hostT);
      track(guest, guestT);
      cleanups.push(() => rogueT.leave());

      const hostLog: ChatEvent[] = [];
      host.onChat((e) => hostLog.push(e));

      host.start();
      guest.start();

      // Rogue never sent hello, so its chat must be ignored.
      rogueT.send(ALL, { t: 'chat', text: 'spoofed!' });
      expect(hostLog.some((e) => e.text === 'spoofed!')).toBe(false);

      // Guest leaves cleanly -> one departure note.
      guest.stop();
      await guestT.leave();
      const leftNotes = hostLog.filter((e) => e.kind === 'system' && e.text.includes('left'));
      expect(leftNotes).toHaveLength(1);
      expect(leftNotes[0].text).toBe('guest left the climb');
    });

    it('rate-limits rapid bursts and recovers after the window passes', async () => {
      const [hostT, joinT] = await connectedPair();
      let clock = 1000;
      const now = (): number => clock;
      const host = new Session({ transport: hostT, name: 'host', isHost: true, now });
      const joiner = new Session({
        transport: joinT,
        name: 'guest',
        isHost: false,
        now,
      });
      track(host, hostT);
      track(joiner, joinT);

      host.start();
      joiner.start();

      for (let i = 0; i < 5; i++) expect(host.sendChat(`msg ${i}`)).toBe(true);
      expect(host.sendChat('msg 5 (blocked)')).toBe(false);

      clock += 3100;
      expect(host.sendChat('msg 6 (allowed)')).toBe(true);
    });
  });
});

describe('PeerTimeline', () => {
  it('smooths arrival jitter using the sender frame counter and re-anchors on large jumps', () => {
    const timeline = new PeerTimeline();
    // First packet arrives with 40ms latency (base = 1040).
    const t0 = timeline.timeFor(0, 1040);
    // Next packet arrives faster (20ms latency -> re-anchors base to 1020).
    const t2 = timeline.timeFor(2, 1020 + 2 * TICK_MS);
    // Next packet is delayed by 120ms of jitter -> still lands cleanly on the 30 Hz grid.
    const t4 = timeline.timeFor(4, 1020 + 4 * TICK_MS + 120);

    expect(t0).toBe(1040);
    expect(t4 - t2).toBeCloseTo(2 * TICK_MS, 5);

    // A suspended-tab jump (> 500ms) re-anchors instead of falling far behind.
    const t6 = timeline.timeFor(6, 5000);
    expect(t6).toBe(5000);
  });
});
