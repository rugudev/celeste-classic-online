/**
 * A transport built on `BroadcastChannel`, for running several tabs of the
 * game on one machine with no network at all.
 *
 * BroadcastChannel is a bus, not a connection: there is no peer list, no
 * join or leave event, and no delivery guarantee beyond "other contexts on
 * this origin will probably see it". So presence has to be built on top:
 *
 *   - a joiner announces itself, and everyone already present answers
 *   - everyone heartbeats, and a peer that goes quiet is dropped
 *
 * The heartbeat is not belt-and-braces. `beforeunload` does not reliably
 * fire when a tab is closed, crashes, or is discarded on mobile, so a
 * goodbye message alone would leave ghosts of departed players on screen.
 */

import { ALL, BaseTransport, TransportError, type PeerId, type Target } from './transport.ts';
import type { ProtocolMessage } from './protocol.ts';

const CHANNEL_PREFIX = 'celeste-classic-online';

export interface BroadcastOptions {
  /** How often presence is reasserted. */
  heartbeatMs?: number;
  /** How long a peer may go unheard before it is dropped. */
  timeoutMs?: number;
}

type Envelope =
  | { k: 'hello'; from: PeerId }
  | { k: 'here'; from: PeerId; to: PeerId }
  | { k: 'beat'; from: PeerId }
  | { k: 'gone'; from: PeerId }
  | { k: 'msg'; from: PeerId; to: Target; payload: unknown }
  | { k: 'snap'; from: PeerId; to: Target; payload: Uint8Array };

function randomId(): PeerId {
  // crypto.randomUUID is available in browsers and in Node 19+.
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) {
    return `bc-${crypto.randomUUID().slice(0, 8)}`;
  }
  return `bc-${Math.random().toString(36).slice(2, 10)}`;
}

export class BroadcastTransport extends BaseTransport {
  readonly selfId: PeerId;

  private channel: BroadcastChannel | null = null;
  private readonly heartbeatMs: number;
  private readonly timeoutMs: number;
  /** peer id -> the last time we heard anything from them. */
  private readonly lastSeen = new Map<PeerId, number>();
  private timer: ReturnType<typeof setInterval> | null = null;

  constructor(options: BroadcastOptions = {}) {
    super();
    this.selfId = randomId();
    this.heartbeatMs = options.heartbeatMs ?? 1000;
    this.timeoutMs = options.timeoutMs ?? 4000;
  }

  get connected(): boolean {
    return this.channel !== null;
  }

  join(roomCode: string): Promise<void> {
    if (this.channel) {
      return Promise.reject(new TransportError('join-failed', 'already joined a room'));
    }
    if (typeof BroadcastChannel === 'undefined') {
      return Promise.reject(
        new TransportError('unsupported', 'this browser has no BroadcastChannel'),
      );
    }

    this.channel = new BroadcastChannel(`${CHANNEL_PREFIX}:${roomCode}`);
    this.channel.onmessage = (event: MessageEvent) => this.receive(event.data);
    this.post({ k: 'hello', from: this.selfId });

    this.timer = setInterval(() => this.tick(), this.heartbeatMs);
    // Do not hold a Node process (or a test runner) open just for this.
    (this.timer as { unref?: () => void }).unref?.();

    return Promise.resolve();
  }

  leave(): Promise<void> {
    if (!this.channel) return Promise.resolve();
    this.post({ k: 'gone', from: this.selfId });
    if (this.timer !== null) clearInterval(this.timer);
    this.timer = null;
    this.channel.onmessage = null;
    this.channel.close();
    this.channel = null;
    this.lastSeen.clear();
    this.knownPeers.clear();
    return Promise.resolve();
  }

  send(to: Target, msg: ProtocolMessage): void {
    this.post({ k: 'msg', from: this.selfId, to, payload: msg });
  }

  sendSnapshot(to: Target, data: ArrayBuffer): void {
    this.post({ k: 'snap', from: this.selfId, to, payload: new Uint8Array(data.slice(0)) });
  }

  /** Drops peers that have gone quiet, and reasserts our own presence. */
  private tick(): void {
    const now = Date.now();
    for (const [id, seen] of [...this.lastSeen]) {
      if (now - seen > this.timeoutMs) {
        this.lastSeen.delete(id);
        this.removePeer(id);
      }
    }
    this.post({ k: 'beat', from: this.selfId });
  }

  private post(envelope: Envelope): void {
    if (!this.channel) return;
    try {
      this.channel.postMessage(envelope);
    } catch (cause) {
      this.errors.emit(new TransportError('internal', 'could not post a message', { cause }));
    }
  }

  private touch(id: PeerId): void {
    if (id === this.selfId) return;
    this.lastSeen.set(id, Date.now());
    this.addPeer(id);
  }

  private receive(raw: unknown): void {
    // BroadcastChannel never echoes to the sender, but a stray message from
    // an older build might still be malformed.
    if (!raw || typeof raw !== 'object') return;
    const envelope = raw as Partial<Envelope>;
    if (typeof envelope.from !== 'string' || envelope.from === this.selfId) return;

    switch (envelope.k) {
      case 'hello':
        // Someone new: note them, and tell them we are here. Without this
        // reply a joiner would stay invisible to the peer it just met until
        // that peer's next heartbeat.
        this.touch(envelope.from);
        this.post({ k: 'here', from: this.selfId, to: envelope.from });
        break;

      case 'here':
        if (envelope.to === this.selfId) this.touch(envelope.from);
        break;

      case 'beat':
        this.touch(envelope.from);
        break;

      case 'gone':
        this.lastSeen.delete(envelope.from);
        this.removePeer(envelope.from);
        break;

      case 'msg':
      case 'snap': {
        if (envelope.to !== ALL && envelope.to !== this.selfId) return;
        this.touch(envelope.from);
        if (envelope.k === 'msg') this.emitMessage(envelope.payload, envelope.from);
        else this.emitSnapshot(envelope.payload, envelope.from);
        break;
      }
    }
  }
}
