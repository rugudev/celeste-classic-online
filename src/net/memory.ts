/**
 * An in-process transport, for tests.
 *
 * Delivery is synchronous, so a test can send a message and assert on the
 * result on the very next line with no waiting and no flakiness. That makes
 * it the right tool for exercising the session and protocol layers; the
 * BroadcastChannel transport covers the asynchronous case for real.
 */

import {
  ALL,
  Emitter,
  TransportError,
  makeRoomCode,
  type PeerId,
  type Target,
  type Transport,
  type Unsubscribe,
} from './transport.ts';
import { isProtocolMessage, type ProtocolMessage } from './protocol.ts';

/** The shared bus every MemoryTransport in a test connects through. */
export class MemoryNetwork {
  private readonly rooms = new Map<string, Set<MemoryTransport>>();

  /** Dropped messages, so tests can assert nothing was silently lost. */
  readonly undelivered: { to: Target; from: PeerId }[] = [];

  members(room: string): MemoryTransport[] {
    return [...(this.rooms.get(room) ?? [])];
  }

  join(room: string, member: MemoryTransport): PeerId[] {
    let set = this.rooms.get(room);
    if (!set) {
      set = new Set();
      this.rooms.set(room, set);
    }
    const existing = [...set].map((m) => m.selfId);
    set.add(member);
    for (const other of set) {
      if (other !== member) other.acceptPeer(member.selfId);
    }
    return existing;
  }

  leave(room: string, member: MemoryTransport): void {
    const set = this.rooms.get(room);
    if (!set) return;
    set.delete(member);
    if (set.size === 0) this.rooms.delete(room);
    for (const other of set) other.dropPeer(member.selfId);
  }

  deliver(room: string, from: PeerId, to: Target, deliverTo: (m: MemoryTransport) => void): void {
    const set = this.rooms.get(room);
    if (!set) return;
    let delivered = false;
    for (const member of set) {
      if (member.selfId === from) continue;
      if (to !== ALL && member.selfId !== to) continue;
      delivered = true;
      deliverTo(member);
    }
    if (!delivered && to !== ALL) this.undelivered.push({ to, from });
  }
}

let counter = 0;

export class MemoryTransport implements Transport {
  readonly selfId: PeerId;

  private readonly network: MemoryNetwork;
  private readonly knownPeers = new Set<PeerId>();
  private room: string | null = null;

  private readonly messages = new Emitter<[ProtocolMessage, PeerId]>();
  private readonly snapshots = new Emitter<[Uint8Array, PeerId]>();
  private readonly joins = new Emitter<[PeerId]>();
  private readonly leaves = new Emitter<[PeerId]>();
  private readonly errors = new Emitter<[TransportError]>();

  constructor(network: MemoryNetwork, id?: PeerId) {
    this.network = network;
    this.selfId = id ?? `mem-${++counter}`;
  }

  get peers(): readonly PeerId[] {
    return [...this.knownPeers];
  }

  get connected(): boolean {
    return this.room !== null;
  }

  join(roomCode: string): Promise<void> {
    if (this.room !== null) {
      return Promise.reject(new TransportError('join-failed', 'already joined a room'));
    }
    this.room = roomCode;
    for (const id of this.network.join(roomCode, this)) {
      this.knownPeers.add(id);
      this.joins.emit(id);
    }
    return Promise.resolve();
  }

  leave(): Promise<void> {
    if (this.room === null) return Promise.resolve();
    this.network.leave(this.room, this);
    this.room = null;
    this.knownPeers.clear();
    return Promise.resolve();
  }

  send(to: Target, msg: ProtocolMessage): void {
    if (this.room === null) return;
    // Round-trip through JSON so tests cannot accidentally share mutable
    // state between "peers" the way a real transport never would.
    const wire: unknown = JSON.parse(JSON.stringify(msg));
    this.network.deliver(this.room, this.selfId, to, (m) => m.receiveMessage(wire, this.selfId));
  }

  sendSnapshot(to: Target, data: ArrayBuffer): void {
    if (this.room === null) return;
    const copy = new Uint8Array(data.slice(0));
    this.network.deliver(this.room, this.selfId, to, (m) =>
      m.receiveSnapshot(new Uint8Array(copy), this.selfId),
    );
  }

  onMessage(cb: (msg: ProtocolMessage, from: PeerId) => void): Unsubscribe {
    return this.messages.on(cb);
  }
  onSnapshot(cb: (data: Uint8Array, from: PeerId) => void): Unsubscribe {
    return this.snapshots.on(cb);
  }
  onPeerJoin(cb: (id: PeerId) => void): Unsubscribe {
    return this.joins.on(cb);
  }
  onPeerLeave(cb: (id: PeerId) => void): Unsubscribe {
    return this.leaves.on(cb);
  }
  onError(cb: (err: TransportError) => void): Unsubscribe {
    return this.errors.on(cb);
  }

  // -- called by the network ------------------------------------------------

  acceptPeer(id: PeerId): void {
    if (this.knownPeers.has(id)) return;
    this.knownPeers.add(id);
    this.joins.emit(id);
  }

  dropPeer(id: PeerId): void {
    if (!this.knownPeers.delete(id)) return;
    this.leaves.emit(id);
  }

  private receiveMessage(wire: unknown, from: PeerId): void {
    if (!isProtocolMessage(wire)) return;
    this.messages.emit(wire, from);
  }

  private receiveSnapshot(data: Uint8Array, from: PeerId): void {
    this.snapshots.emit(data, from);
  }
}

/** Builds a connected pair in one call, which most tests want. */
export async function connectedPair(
  room = makeRoomCode(),
): Promise<[MemoryTransport, MemoryTransport, MemoryNetwork]> {
  const network = new MemoryNetwork();
  const a = new MemoryTransport(network, 'peer-a');
  const b = new MemoryTransport(network, 'peer-b');
  await a.join(room);
  await b.join(room);
  return [a, b, network];
}
