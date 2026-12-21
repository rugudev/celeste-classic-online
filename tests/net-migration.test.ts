/** The room carrying on when its host leaves (issue #21). */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TICK_MS } from '../src/engine/loop.ts';
import { PROTOCOL_VERSION, type ProtocolMessage } from '../src/net/protocol.ts';
import { HOST_ANSWER_MS, Session, type ChatEvent } from '../src/net/session.ts';
import type { PeerId, Target } from '../src/net/transport.ts';
import { MemoryNetwork, MemoryTransport } from './helpers/memory.ts';

/** A transport whose links to chosen peers can be cut without either leaving. */
class PatchyTransport extends MemoryTransport {
  readonly cut = new Set<PeerId>();

  override get peers(): readonly PeerId[] {
    return super.peers.filter((id) => !this.cut.has(id));
  }

  override send(to: Target, msg: ProtocolMessage): void {
    for (const id of to === 'all' ? this.peers : [to]) {
      if (!this.cut.has(id)) super.send(id, msg);
    }
  }

  lose(id: PeerId): void {
    this.cut.add(id);
    this.dropPeer(id);
  }

  regain(id: PeerId): void {
    this.cut.delete(id);
    this.acceptPeer(id);
  }
}

interface Player {
  session: Session;
  transport: PatchyTransport;
  notes: string[];
  leave(): Promise<void>;
}

describe('host migration', () => {
  let network: MemoryNetwork;
  let players: Player[];

  beforeEach(() => {
    vi.useFakeTimers();
    network = new MemoryNetwork();
    players = [];
  });

  afterEach(async () => {
    for (const player of players) await player.leave();
    vi.useRealTimers();
  });

  /** `skew` sets this player's clock apart from everyone else's. */
  async function enter(id: string, isHost = false, skew = 0): Promise<Player> {
    const transport = new PatchyTransport(network, id);
    await transport.join('ABCDE');
    const session = new Session({
      transport,
      name: id,
      isHost,
      now: () => Date.now() + skew,
    });
    const notes: string[] = [];
    session.onChat((event: ChatEvent) => {
      if (event.kind === 'system') notes.push(event.text);
    });
    session.start();
    const leave = async (): Promise<void> => {
      session.stop();
      await transport.leave();
    };
    const player = { session, transport, notes, leave };
    players.push(player);
    return player;
  }

  function cutLink(a: Player, b: Player): void {
    a.transport.lose(b.transport.selfId);
    b.transport.lose(a.transport.selfId);
  }

  function restoreLink(a: Player, b: Player): void {
    a.transport.regain(b.transport.selfId);
    b.transport.regain(a.transport.selfId);
  }

  const names = (p: Player): string[] =>
    p.session
      .roster()
      .map((view) => view.name)
      .sort();
  const hosts = (...ps: Player[]): (string | null)[] => ps.map((p) => p.session.host);
  const colours = (p: Player): Record<string, number> =>
    Object.fromEntries(p.session.roster().map((view) => [view.name, view.colour]));

  const hostNotes = (p: Player): string[] => p.notes.filter((n) => n.includes('host'));

  it('passes the room to whoever has been in it longest', async () => {
    const host = await enter('host', true);
    const zoe = await enter('zoe');
    const bob = await enter('bob');
    const carol = await enter('carol');
    const before = colours(bob);

    await host.leave();
    expect(hosts(zoe, bob, carol)).toEqual(['zoe', 'zoe', 'zoe']);
    for (const p of [zoe, bob, carol]) expect(names(p)).toEqual(['bob', 'carol', 'zoe']);
    delete before.host;
    expect(colours(bob)).toEqual(before);
    expect(bob.notes.slice(-2)).toEqual(['host left the climb', 'zoe is now the host']);
    expect(zoe.notes.slice(-2)).toEqual(['host left the climb', 'you are now the host']);

    // The new host admits people, and the next handover works the same way.
    const dave = await enter('dave');
    expect(dave.session.isJoined).toBe(true);
    expect(dave.notes).toEqual([]);
    expect(colours(dave).dave).toBe(0); // the old host's colour, now free
    await zoe.leave();
    expect(hosts(bob, carol, dave)).toEqual(['bob', 'bob', 'bob']);
  });

  it('hands over when the host just drops, without a goodbye', async () => {
    const host = await enter('host', true);
    const alice = await enter('alice');
    const bob = await enter('bob');
    await host.transport.leave();
    expect(hosts(alice, bob)).toEqual(['alice', 'alice']);
  });

  it('keeps the platforms where they were, across different clocks', async () => {
    const host = await enter('host', true, 100_000);
    const alice = await enter('alice', false, 7000);
    const bob = await enter('bob', false, -3000);
    await vi.advanceTimersByTimeAsync(5010);
    const phase = bob.session.platformPhase();
    expect(phase).not.toBeNull();

    await host.leave();
    expect(alice.session.platformPhase()).toBe(phase);
    expect(bob.session.platformPhase()).toBe(phase);

    const carol = await enter('carol', false, 42);
    await vi.advanceTimersByTimeAsync(20 * TICK_MS);
    expect(carol.session.platformPhase()).toBe(alice.session.platformPhase());
  });

  it('settles when the host and the next in line leave together', async () => {
    const host = await enter('host', true);
    const alice = await enter('alice');
    const bob = await enter('bob');
    const carol = await enter('carol');
    // Bob hears about alice first, carol about the host first.
    bob.transport.dropPeer('alice');
    carol.transport.dropPeer('host');
    await alice.leave();
    await host.leave();
    expect(hosts(bob, carol)).toEqual(['bob', 'bob']);
  });

  it('moves on when the next in line never answers', async () => {
    const host = await enter('host', true);
    const alice = await enter('alice');
    const bob = await enter('bob');
    const carol = await enter('carol');
    // A frozen tab: still connected, but silent.
    vi.spyOn(alice.transport, 'send').mockImplementation(() => {});
    await host.leave();
    expect(hosts(bob, carol)).toEqual(['alice', 'alice']);
    expect(hostNotes(carol)).toEqual(['host left the climb']); // not until she hosts
    await vi.advanceTimersByTimeAsync(HOST_ANSWER_MS + 2000);
    expect(hosts(bob, carol)).toEqual(['bob', 'bob']);

    expect(hostNotes(carol)).toEqual(['host left the climb', 'bob is now the host']);
    expect(hostNotes(bob)).toEqual(['host left the climb', 'you are now the host']);

    // Once she thaws, she is first in line again.
    vi.mocked(alice.transport.send).mockRestore();
    await vi.advanceTimersByTimeAsync(3000);
    expect(hosts(alice, bob, carol)).toEqual(['alice', 'alice', 'alice']);
    for (const p of [alice, bob, carol]) expect(names(p)).toEqual(['alice', 'bob', 'carol']);
    for (const p of [bob, carol]) expect(p.notes).toContain('alice is now the host');
  });

  it('merges two hosts once they can reach each other', async () => {
    const host = await enter('host', true);
    const alice = await enter('alice');
    const bob = await enter('bob');
    cutLink(alice, bob);
    // The host still lists both to both.
    await vi.advanceTimersByTimeAsync(2000);
    await host.leave();
    await vi.advanceTimersByTimeAsync(HOST_ANSWER_MS + 2000);
    expect(hosts(alice, bob)).toEqual(['alice', 'bob']);

    restoreLink(alice, bob);
    await vi.advanceTimersByTimeAsync(3000);
    expect(hosts(alice, bob)).toEqual(['alice', 'alice']);
    for (const p of [alice, bob]) expect(names(p)).toEqual(['alice', 'bob']);
  });

  it('takes a host who reloads back in as a guest', async () => {
    const host = await enter('host', true);
    const alice = await enter('alice');
    const bob = await enter('bob');
    await vi.advanceTimersByTimeAsync(5000);
    await host.leave();
    await vi.advanceTimersByTimeAsync(2000);

    // Reloading reopens the same code as its creator, under a new peer id.
    const back = await enter('back', true, 9000);
    await vi.advanceTimersByTimeAsync(3000);
    expect(hosts(alice, bob, back)).toEqual(['alice', 'alice', 'alice']);
    for (const p of [alice, bob, back]) expect(names(p)).toEqual(['alice', 'back', 'bob']);
    expect(hostNotes(back)).toEqual([]);
    expect(hostNotes(bob)).toEqual(['host left the climb', 'alice is now the host']);
    expect(back.session.platformPhase()).toBe(alice.session.platformPhase());
    expect(new Set(Object.values(colours(back))).size).toBe(3);
  });

  it('takes a reloaded host back in even if the new host greets it first', async () => {
    const host = await enter('host', true);
    const alice = await enter('alice');
    const bob = await enter('bob');
    await vi.advanceTimersByTimeAsync(5000);
    await host.leave();
    await vi.advanceTimersByTimeAsync(2500);

    // Its opening messages are lost, so it hears from alice before it speaks.
    const send = vi.spyOn(PatchyTransport.prototype, 'send').mockImplementation(() => {});
    const back = await enter('back', true, 9000);
    send.mockRestore();
    await vi.advanceTimersByTimeAsync(5000);
    expect(hosts(alice, bob, back)).toEqual(['alice', 'alice', 'alice']);
    for (const p of [alice, bob, back]) expect(names(p)).toEqual(['alice', 'back', 'bob']);
    expect(hostNotes(back)).toEqual([]);
    expect(hostNotes(bob)).toEqual(['host left the climb', 'alice is now the host']);
  });

  it('is not thrown out by a second host on another version', async () => {
    const host = await enter('host', true);
    const alice = await enter('alice');
    const refused = vi.fn();
    alice.session.onRefused(refused);
    host.transport.send('alice', {
      t: 'refused',
      reason: 'newer version',
      version: PROTOCOL_VERSION + 1,
    });
    expect(refused).not.toHaveBeenCalled();
    expect(alice.session.isJoined).toBe(true);
  });
});
