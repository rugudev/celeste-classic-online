/**
 * The real transport: WebRTC peer-to-peer via Trystero.
 *
 * This file is kept deliberately thin. It is the one implementation that
 * cannot be exercised in a test here - opening a real peer connection needs
 * two machines and a network - so everything above it (protocol, session,
 * clock, buffering) is written against the `Transport` interface and tested
 * against the in-process and BroadcastChannel implementations instead.
 *
 * Written against Trystero 0.27.0, which is a near-total rewrite of earlier
 * versions. The version is pinned exactly in package.json for that reason:
 * `selfId`, the `makeAction` tuple return, the `trystero/<strategy>` subpath
 * imports and `relayUrls` all existed once and no longer do.
 */

import { joinRoom, type Room, type RoomError } from 'trystero';
import { isProtocolMessage, type ProtocolMessage } from './protocol.ts';
import {
  ALL,
  Emitter,
  TransportError,
  type PeerId,
  type Target,
  type Transport,
  type TransportErrorCode,
  type Unsubscribe,
} from './transport.ts';

/**
 * Namespaces our rooms on the public relay network.
 *
 * Trystero's default relays share one global `(appId, roomId)` namespace, so
 * a generic id can drop you into a stranger's room. Before release this
 * should become a domain you control - see Phase 8.
 */
export const APP_ID = 'celeste-online.p2p/racing-v1';

/** Action names are limited to 32 bytes; these are the two channels we use. */
const ACTION_MESSAGE = 'ce-msg';
const ACTION_SNAPSHOT = 'ce-snap';

/** Maps Trystero's error codes onto ours, keeping the ones we can explain. */
function mapErrorCode(code: RoomError['code']): TransportErrorCode {
  switch (code) {
    case 'peer-connect-failed':
      return 'peer-connect-failed';
    case 'relay-failed':
      return 'relay-failed';
    case 'room-full':
      return 'room-full';
    default:
      return 'internal';
  }
}

function describe(error: RoomError): string {
  switch (error.code) {
    case 'peer-connect-failed':
      return error.turnConfigured
        ? 'Could not connect to that player.'
        : 'Could not connect to that player. One of you is probably behind a ' +
            'network that blocks direct connections, which this game cannot work around.';
    case 'relay-failed':
      return 'Could not reach any signalling relay. Check your connection and try again.';
    case 'room-full':
      return 'That room is full.';
    default:
      return error.message;
  }
}

export interface TrysteroOptions {
  appId?: string;
  /** Extra ICE servers. The defaults are public STUN, which is what we want. */
  rtcConfig?: RTCConfiguration;
}

export class TrysteroTransport implements Transport {
  private room: Room | null = null;
  private id: PeerId = '';
  private readonly knownPeers = new Set<PeerId>();
  private readonly appId: string;
  private readonly rtcConfig: RTCConfiguration | undefined;

  private sendMessage: ((data: unknown, options?: { target?: string }) => Promise<void>) | null =
    null;
  private sendBytes: ((data: ArrayBuffer, options?: { target?: string }) => Promise<void>) | null =
    null;

  private readonly messages = new Emitter<[ProtocolMessage, PeerId]>();
  private readonly snapshots = new Emitter<[Uint8Array, PeerId]>();
  private readonly joins = new Emitter<[PeerId]>();
  private readonly leaves = new Emitter<[PeerId]>();
  private readonly errors = new Emitter<[TransportError]>();

  constructor(options: TrysteroOptions = {}) {
    this.appId = options.appId ?? APP_ID;
    this.rtcConfig = options.rtcConfig;
  }

  get selfId(): PeerId {
    return this.id;
  }

  get peers(): readonly PeerId[] {
    return [...this.knownPeers];
  }

  get connected(): boolean {
    return this.room !== null;
  }

  async join(roomCode: string): Promise<void> {
    // Trystero throws rather than returning the existing room, so guard.
    if (this.room) throw new TransportError('join-failed', 'already joined a room');

    let room: Room;
    try {
      room = joinRoom(
        {
          appId: this.appId,
          // One player per tab: ephemeral identity avoids two tabs in the same
          // browser profile colliding on a shared userId.
          identity: 'none',
          // Bundle gathered ICE candidates into the offer/answer SDP instead of
          // trickling each candidate as a separate Nostr event (public relays
          // rate-limit rapid bursts, leaving peers with candidate-less SDPs).
          trickleIce: false,
          ...(this.rtcConfig ? { rtcConfig: this.rtcConfig } : {}),
        },
        roomCode,
      );
    } catch (cause) {
      throw new TransportError('join-failed', 'could not join that room', { cause });
    }

    this.room = room;

    room.onError((error) => {
      this.errors.emit(
        new TransportError(mapErrorCode(error.code), describe(error), { cause: error }),
      );
    });

    // Identify peers by peerId, not userId: two tabs of the same browser
    // profile share a userId, and our model is one player per tab.
    room.onPeerJoin(({ peerId }) => {
      if (this.knownPeers.has(peerId)) return;
      this.knownPeers.add(peerId);
      this.joins.emit(peerId);
    });

    room.onPeerLeave(({ peerId }) => {
      if (!this.knownPeers.delete(peerId)) return;
      this.leaves.emit(peerId);
    });

    const messageAction = room.makeAction(ACTION_MESSAGE);
    const snapshotAction = room.makeAction(ACTION_SNAPSHOT);

    messageAction.onMessage((data, { peerId }) => {
      // Untrusted: it crossed a network from a build we do not control.
      if (!isProtocolMessage(data)) return;
      this.messages.emit(data, peerId);
    });

    snapshotAction.onMessage((data, { peerId }) => {
      // Trystero hands binary back as a Uint8Array regardless of what was sent.
      if (!(data instanceof Uint8Array)) return;
      this.snapshots.emit(data, peerId);
    });

    this.sendMessage = messageAction.send as (
      data: unknown,
      options?: { target?: string },
    ) => Promise<void>;
    this.sendBytes = snapshotAction.send as (
      data: ArrayBuffer,
      options?: { target?: string },
    ) => Promise<void>;

    try {
      await room.ready;
      this.id = (await room.getSelf()).peerId;
    } catch (cause) {
      await this.leave();
      throw new TransportError('join-failed', 'could not join that room', { cause });
    }
  }

  async leave(): Promise<void> {
    const room = this.room;
    if (!room) return;
    this.room = null;
    this.sendMessage = null;
    this.sendBytes = null;
    this.knownPeers.clear();
    try {
      await room.leave();
    } catch {
      // Leaving is best-effort; nothing useful to do if it fails.
    }
  }

  send(to: Target, msg: ProtocolMessage): void {
    if (!this.sendMessage) return;
    this.dispatch(this.sendMessage(msg, to === ALL ? undefined : { target: to }));
  }

  sendSnapshot(to: Target, data: ArrayBuffer): void {
    if (!this.sendBytes) return;
    this.dispatch(this.sendBytes(data, to === ALL ? undefined : { target: to }));
  }

  /**
   * Trystero's `send` rejects if a target has gone away, which is routine in
   * a game people leave mid-round. Surface it rather than letting it become
   * an unhandled rejection, but do not treat it as fatal.
   */
  private dispatch(sending: Promise<void>): void {
    sending.catch((cause: unknown) => {
      this.errors.emit(new TransportError('internal', 'a message could not be sent', { cause }));
    });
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
