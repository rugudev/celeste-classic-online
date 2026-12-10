import { describe, it, expect, afterEach } from 'vitest';
import { BroadcastTransport } from '../src/net/broadcast.ts';
import { MemoryNetwork, MemoryTransport } from '../src/net/memory.ts';
import { PROTOCOL_VERSION, type ProtocolMessage } from '../src/net/protocol.ts';
import { ALL, makeRoomCode, type PeerId, type Transport } from '../src/net/transport.ts';

const hello = (name: string): ProtocolMessage => ({
  t: 'hello',
  version: PROTOCOL_VERSION,
  name,
  colour: 0,
});

/** Lets the event loop deliver anything queued. */
const settle = async (): Promise<void> => {
  for (let i = 0; i < 3; i++) await new Promise((r) => setTimeout(r, 0));
};

interface Harness {
  name: string;
  create(): Transport;
}

/**
 * The same suite runs against every transport, so they cannot drift apart.
 * The Trystero adapter is the one implementation this cannot reach - which
 * is exactly why that adapter is kept as thin as possible.
 */
function conformanceSuite(makeHarness: () => Harness): void {
  const harness = makeHarness();
  const open: Transport[] = [];

  const spawn = async (room: string): Promise<Transport> => {
    const t = harness.create();
    open.push(t);
    await t.join(room);
    await settle();
    return t;
  };

  afterEach(async () => {
    await Promise.all(open.map((t) => t.leave().catch(() => undefined)));
    open.length = 0;
    await settle();
  });

  describe(harness.name, () => {
    it('reports itself connected with an id once joined', async () => {
      const a = await spawn(makeRoomCode());
      expect(a.connected).toBe(true);
      expect(a.selfId).toBeTruthy();
      expect(a.peers).toEqual([]);
    });

    it('refuses to join twice', async () => {
      const a = await spawn(makeRoomCode());
      await expect(a.join('OTHER')).rejects.toThrow();
    });

    it('discovers a peer that joins after it', async () => {
      const room = makeRoomCode();
      const a = await spawn(room);
      const seen: PeerId[] = [];
      a.onPeerJoin((id) => seen.push(id));

      const b = await spawn(room);
      await settle();

      expect(seen).toEqual([b.selfId]);
      expect(a.peers).toEqual([b.selfId]);
    });

    it('discovers a peer that was already there', async () => {
      const room = makeRoomCode();
      const a = await spawn(room);
      const b = await spawn(room);
      await settle();
      expect(b.peers).toEqual([a.selfId]);
    });

    it('delivers a broadcast to others but never back to the sender', async () => {
      const room = makeRoomCode();
      const a = await spawn(room);
      const b = await spawn(room);

      const atA: ProtocolMessage[] = [];
      const atB: ProtocolMessage[] = [];
      a.onMessage((m) => atA.push(m));
      b.onMessage((m) => atB.push(m));

      a.send(ALL, hello('ann'));
      await settle();

      expect(atB).toEqual([hello('ann')]);
      expect(atA).toEqual([]);
    });

    it('delivers an addressed message to only that peer', async () => {
      const room = makeRoomCode();
      const a = await spawn(room);
      const b = await spawn(room);
      const c = await spawn(room);
      await settle();

      const atB: ProtocolMessage[] = [];
      const atC: ProtocolMessage[] = [];
      b.onMessage((m) => atB.push(m));
      c.onMessage((m) => atC.push(m));

      a.send(b.selfId, hello('for b'));
      await settle();

      expect(atB).toEqual([hello('for b')]);
      expect(atC).toEqual([]);
    });

    it('carries snapshot bytes intact on their own path', async () => {
      const room = makeRoomCode();
      const a = await spawn(room);
      const b = await spawn(room);

      const bytes: Uint8Array[] = [];
      const msgs: ProtocolMessage[] = [];
      b.onSnapshot((d) => bytes.push(d));
      b.onMessage((m) => msgs.push(m));

      const payload = new Uint8Array([1, 2, 250, 0, 99, 11]);
      a.sendSnapshot(ALL, payload.buffer);
      await settle();

      expect(bytes).toHaveLength(1);
      expect(Array.from(bytes[0])).toEqual([1, 2, 250, 0, 99, 11]);
      // Snapshots must not surface as protocol messages.
      expect(msgs).toEqual([]);
    });

    it('does not let the receiver mutate the sender’s buffer', async () => {
      const room = makeRoomCode();
      const a = await spawn(room);
      const b = await spawn(room);

      const payload = new Uint8Array([5, 5, 5]);
      let received: Uint8Array | null = null;
      b.onSnapshot((d) => {
        received = d;
      });
      a.sendSnapshot(ALL, payload.buffer);
      await settle();

      expect(received).not.toBeNull();
      received![0] = 99;
      expect(payload[0]).toBe(5);
    });

    it('keeps separate rooms separate', async () => {
      const a = await spawn(makeRoomCode());
      const b = await spawn(makeRoomCode());
      await settle();

      const atB: ProtocolMessage[] = [];
      b.onMessage((m) => atB.push(m));
      a.send(ALL, hello('ann'));
      await settle();

      expect(atB).toEqual([]);
      expect(a.peers).toEqual([]);
      expect(b.peers).toEqual([]);
    });

    it('tells the others when a peer leaves', async () => {
      const room = makeRoomCode();
      const a = await spawn(room);
      const b = await spawn(room);
      await settle();

      const gone: PeerId[] = [];
      a.onPeerLeave((id) => gone.push(id));

      await b.leave();
      await settle();

      expect(gone).toEqual([b.selfId]);
      expect(a.peers).toEqual([]);
      expect(b.connected).toBe(false);
    });

    it('ignores sends once it has left', async () => {
      const room = makeRoomCode();
      const a = await spawn(room);
      const b = await spawn(room);
      const atB: ProtocolMessage[] = [];
      b.onMessage((m) => atB.push(m));

      await a.leave();
      expect(() => a.send(ALL, hello('ghost'))).not.toThrow();
      await settle();
      expect(atB).toEqual([]);
    });

    it('stops calling a listener that unsubscribed', async () => {
      const room = makeRoomCode();
      const a = await spawn(room);
      const b = await spawn(room);

      const seen: ProtocolMessage[] = [];
      const off = b.onMessage((m) => seen.push(m));
      a.send(ALL, hello('one'));
      await settle();
      off();
      a.send(ALL, hello('two'));
      await settle();

      expect(seen).toHaveLength(1);
    });

    it('keeps delivering to other listeners when one throws', async () => {
      const room = makeRoomCode();
      const a = await spawn(room);
      const b = await spawn(room);

      const seen: ProtocolMessage[] = [];
      b.onMessage(() => {
        throw new Error('listener blew up');
      });
      b.onMessage((m) => seen.push(m));

      a.send(ALL, hello('ann'));
      await settle();
      expect(seen).toHaveLength(1);
    });

    it('drops a malformed message rather than passing it on', async () => {
      const room = makeRoomCode();
      const a = await spawn(room);
      const b = await spawn(room);

      const seen: ProtocolMessage[] = [];
      b.onMessage((m) => seen.push(m));

      // Cast: deliberately sending something no honest peer would send.
      a.send(ALL, { t: 'hello', version: 'not a number' } as unknown as ProtocolMessage);
      a.send(ALL, { t: 'nonsense' } as unknown as ProtocolMessage);
      await settle();

      expect(seen).toEqual([]);
    });
  });
}

conformanceSuite(() => {
  const network = new MemoryNetwork();
  return { name: 'MemoryTransport', create: () => new MemoryTransport(network) };
});

conformanceSuite(() => ({
  name: 'BroadcastTransport',
  create: () => new BroadcastTransport({ heartbeatMs: 10_000, timeoutMs: 30_000 }),
}));

describe('BroadcastTransport presence', () => {
  it('drops a peer that goes quiet, since a closed tab may never say goodbye', async () => {
    const room = makeRoomCode();
    const a = new BroadcastTransport({ heartbeatMs: 10, timeoutMs: 40 });
    const b = new BroadcastTransport({ heartbeatMs: 10_000, timeoutMs: 40 });
    await a.join(room);
    await b.join(room);
    await settle();
    expect(a.peers).toEqual([b.selfId]);

    const gone: PeerId[] = [];
    a.onPeerLeave((id) => gone.push(id));

    // b stops heartbeating without leaving, as a crashed tab would.
    await new Promise((r) => setTimeout(r, 120));

    expect(gone).toEqual([b.selfId]);
    expect(a.peers).toEqual([]);

    await a.leave();
    await b.leave();
  });
});
