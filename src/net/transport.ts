/**
 * The seam between the game and whatever is moving bytes around.
 *
 * Nothing above this file knows about WebRTC, BroadcastChannel or Trystero.
 * That is what lets the whole protocol, session and lobby be tested in
 * process, and it means swapping the signalling strategy later is a change
 * to exactly one implementation file.
 */

import { isProtocolMessage, type ProtocolMessage } from './protocol.ts';

/**
 * Identifies one *tab*, not one person.
 *
 * Deliberately per-connection: Trystero gives every browser tab its own
 * `peerId` but shares a `userId` across tabs in the same profile, and our
 * model is one player per tab. Using peer ids also makes two-tab local
 * testing behave like two real players.
 */
export type PeerId = string;

/** Sending to every connected peer. */
export const ALL = 'all';
export type Target = PeerId | typeof ALL;

export type Unsubscribe = () => void;

export type TransportErrorCode =
  'join-failed' | 'peer-connect-failed' | 'relay-failed' | 'room-full' | 'unsupported' | 'internal';

export class TransportError extends Error {
  readonly code: TransportErrorCode;

  constructor(code: TransportErrorCode, message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = 'TransportError';
    this.code = code;
  }
}

export interface Transport {
  /** This peer's own id. Only meaningful once `join` has resolved. */
  readonly selfId: PeerId;
  /** Everyone currently connected, excluding ourselves. */
  readonly peers: readonly PeerId[];
  /** True between a resolved `join` and a `leave`. */
  readonly connected: boolean;

  join(roomCode: string): Promise<void>;
  leave(): Promise<void>;

  /** Reliable, ordered, low-rate: handshakes, lobby, race control. */
  send(to: Target, msg: ProtocolMessage): void;

  /**
   * The high-rate path: player snapshots at 20 Hz.
   *
   * Kept separate from `send` because it is different traffic with different
   * tolerances, and because it maps onto its own channel underneath. Note
   * that no browser transport we can reach offers an unreliable channel, so
   * this is still delivered reliably and in order - a dropped packet becomes
   * a delay rather than a gap.
   */
  sendSnapshot(to: Target, data: ArrayBuffer): void;

  onMessage(cb: (msg: ProtocolMessage, from: PeerId) => void): Unsubscribe;
  onSnapshot(cb: (data: Uint8Array, from: PeerId) => void): Unsubscribe;
  onPeerJoin(cb: (id: PeerId) => void): Unsubscribe;
  onPeerLeave(cb: (id: PeerId) => void): Unsubscribe;
  onError(cb: (err: TransportError) => void): Unsubscribe;
}

/**
 * A tiny multi-listener helper. Every `on*` above returns an unsubscribe, and
 * a listener that throws must not stop the others from being called.
 */
export class Emitter<Args extends unknown[]> {
  private listeners = new Set<(...args: Args) => void>();

  on(cb: (...args: Args) => void): Unsubscribe {
    this.listeners.add(cb);
    return () => {
      this.listeners.delete(cb);
    };
  }

  emit(...args: Args): void {
    for (const cb of [...this.listeners]) {
      try {
        cb(...args);
      } catch (err) {
        console.error('transport listener threw', err);
      }
    }
  }
}

/** Shared listener, peer-set and validation plumbing for every `Transport`. */
export abstract class BaseTransport implements Transport {
  abstract readonly selfId: PeerId;
  abstract readonly connected: boolean;

  protected readonly knownPeers = new Set<PeerId>();
  protected readonly messages = new Emitter<[ProtocolMessage, PeerId]>();
  protected readonly snapshots = new Emitter<[Uint8Array, PeerId]>();
  protected readonly joins = new Emitter<[PeerId]>();
  protected readonly leaves = new Emitter<[PeerId]>();
  protected readonly errors = new Emitter<[TransportError]>();

  get peers(): readonly PeerId[] {
    return [...this.knownPeers];
  }

  abstract join(roomCode: string): Promise<void>;
  abstract leave(): Promise<void>;
  abstract send(to: Target, msg: ProtocolMessage): void;
  abstract sendSnapshot(to: Target, data: ArrayBuffer): void;

  protected addPeer(id: PeerId): void {
    if (this.knownPeers.has(id)) return;
    this.knownPeers.add(id);
    this.joins.emit(id);
  }

  protected removePeer(id: PeerId): void {
    if (!this.knownPeers.delete(id)) return;
    this.leaves.emit(id);
  }

  protected emitMessage(raw: unknown, from: PeerId): void {
    if (!isProtocolMessage(raw)) return;
    this.messages.emit(raw, from);
  }

  protected emitSnapshot(raw: unknown, from: PeerId): void {
    if (!(raw instanceof Uint8Array)) return;
    this.snapshots.emit(raw, from);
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
}

/** Characters that cannot be confused with each other when read aloud. */
const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
export const CODE_LENGTH = 5;

/** Generates a short, shareable room code. */
export function makeRoomCode(random: () => number = Math.random): string {
  let code = '';
  for (let i = 0; i < CODE_LENGTH; i++) {
    code += CODE_ALPHABET[Math.floor(random() * CODE_ALPHABET.length)];
  }
  return code;
}

/**
 * Accepts what someone typed or pasted and returns the canonical code, or
 * null if it is not one. Tolerates lower case, spaces and punctuation.
 *
 * Characters the alphabet deliberately omits (I, O, 0, 1) are rejected
 * rather than guessed at. Silently rewriting them would send someone to a
 * different room than the one they were given, which is worse than being
 * told the code looks wrong.
 */
export function normaliseRoomCode(input: string): string | null {
  const cleaned = input.toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (cleaned.length !== CODE_LENGTH) return null;
  for (const ch of cleaned) if (!CODE_ALPHABET.includes(ch)) return null;
  return cleaned;
}
