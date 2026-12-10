/**
 * Everything between a `Transport` and the game: who is in the room, how far
 * their clocks are from ours, and one interpolated ghost per peer.
 *
 * This is where the protocol is actually spoken. Phase 5's race state
 * machines will sit on top of it rather than talking to a transport directly.
 */

import { TICK_MS } from '../engine/loop.ts';
import type { World } from '../game/world.ts';
import { SnapshotBuffer } from '../ghosts/interp.ts';
import {
  createGhost,
  ghostColour,
  resetGhostHair,
  updateGhostHair,
  type Ghost,
} from '../ghosts/render.ts';
import {
  captureSnapshot,
  decodeSnapshot,
  encodeSnapshot,
  isSendTick,
  type Snapshot,
} from '../ghosts/snapshot.ts';
import { ClockSync } from './clock.ts';
import {
  PROTOCOL_VERSION,
  sanitiseName,
  versionMismatchReason,
  type PlayerInfo,
  type ProtocolMessage,
} from './protocol.ts';
import { ALL, Emitter, type PeerId, type Transport, type Unsubscribe } from './transport.ts';

/** How often each peer is pinged, for the lobby display and clock offset. */
const PING_INTERVAL_MS = 1000;

/** Maximum players allowed in a room (including the host). */
export const MAX_PLAYERS = 8;

/**
 * How far a reconstructed send time may drift from arrival before the
 * timeline re-anchors. Generous, because normal clock drift is tiny and the
 * things that really trip this are a tab being suspended or a peer restarting.
 */
const RESYNC_MS = 500;

/**
 * Reconstructs *when* a peer sent each snapshot, from the tick counter inside
 * it rather than from when it turned up.
 *
 * This matters more than it looks. The jitter buffer interpolates between
 * timestamps, so stamping packets with their arrival time would feed network
 * jitter straight into the ghost's speed - it would visibly surge and stall
 * even though the player moved smoothly. The sender's frame number advances
 * at exactly 30 Hz by construction, so deriving time from it gives a perfectly
 * even timeline and leaves jitter to be absorbed by the play-out delay, which
 * is what it is for.
 *
 * The anchor tracks the FASTEST packet seen, for the same reason the clock
 * sync keeps the lowest round-trip: that is the sample least distorted by
 * queueing.
 */
export class PeerTimeline {
  private base = 0;
  private anchored = false;

  /** Our local time at which `frame` was sent. */
  timeFor(frame: number, arrivedAt: number): number {
    const implied = arrivedAt - frame * TICK_MS;
    if (!this.anchored) {
      this.anchored = true;
      this.base = implied;
    } else if (implied < this.base || implied > this.base + RESYNC_MS) {
      // Faster path found, or something jumped (a suspended tab, a restart).
      this.base = implied;
    }
    return this.base + frame * TICK_MS;
  }

  reset(): void {
    this.anchored = false;
  }
}

export interface PeerView {
  id: PeerId;
  name: string;
  colour: number;
  /** Round-trip time in ms, or null before the first reply. */
  ping: number | null;
  isHost: boolean;
  isSelf: boolean;
}

export interface SessionOptions {
  transport: Transport;
  name: string;
  /** Index into GHOST_COLOURS. */
  colour: number;
  /** Whether this peer created the room and so arbitrates the roster. */
  isHost: boolean;
  now?: () => number;
}

export class Session {
  readonly transport: Transport;
  readonly clock = new ClockSync();

  private readonly now: () => number;
  private readonly isHost: boolean;
  private self: PlayerInfo;

  private hostId: PeerId | null = null;
  private readonly players = new Map<PeerId, PlayerInfo>();
  private readonly ghosts = new Map<PeerId, Ghost>();
  private readonly buffers = new Map<PeerId, SnapshotBuffer>();
  private readonly timelines = new Map<PeerId, PeerTimeline>();
  private readonly lastRoom = new Map<PeerId, number>();

  private readonly rosterChanged = new Emitter<[]>();
  private readonly refused = new Emitter<[string]>();
  private readonly hostLeft = new Emitter<[]>();

  private unsubscribes: Unsubscribe[] = [];
  private pingTimer: ReturnType<typeof setInterval> | null = null;
  private running = false;

  constructor(options: SessionOptions) {
    this.transport = options.transport;
    this.isHost = options.isHost;
    this.now = options.now ?? (() => performance.now());
    this.self = {
      id: options.transport.selfId,
      name: sanitiseName(options.name),
      colour: options.colour,
    };
  }

  // -- lifecycle -----------------------------------------------------------

  start(): void {
    if (this.running) return;
    this.running = true;

    this.self = { ...this.self, id: this.transport.selfId };
    this.players.set(this.self.id, this.self);
    if (this.isHost) this.hostId = this.self.id;

    this.unsubscribes = [
      this.transport.onMessage((msg, from) => this.handle(msg, from)),
      this.transport.onSnapshot((data, from) => this.handleSnapshot(data, from)),
      this.transport.onPeerJoin((id) => this.handlePeerJoin(id)),
      this.transport.onPeerLeave((id) => this.handlePeerLeave(id)),
    ];

    // A joiner announces itself; the host answers. Peers already in the room
    // will also see this and learn about us from the host's lobby broadcast.
    if (!this.isHost) this.sayHello(ALL);
    this.pingEveryone();

    this.pingTimer = setInterval(() => this.pingEveryone(), PING_INTERVAL_MS);
    (this.pingTimer as { unref?: () => void }).unref?.();

    this.rosterChanged.emit();
  }

  stop(): void {
    if (!this.running) return;
    this.running = false;
    if (this.transport.connected) this.transport.send(ALL, { t: 'bye' });
    for (const off of this.unsubscribes) off();
    this.unsubscribes = [];
    if (this.pingTimer !== null) clearInterval(this.pingTimer);
    this.pingTimer = null;
    this.hostId = null;
    this.players.clear();
    this.ghosts.clear();
    this.buffers.clear();
    this.timelines.clear();
    this.lastRoom.clear();
    this.clock.clear();
  }

  // -- the frame -----------------------------------------------------------

  /**
   * Call once per simulation tick. Sends our own snapshot on the 20 Hz
   * cadence and advances every ghost's hair, which must happen at a fixed
   * rate rather than per rendered frame.
   */
  tick(world: World, frame: number): void {
    if (!this.running) return;

    if (isSendTick(frame) && this.transport.connected) {
      const snap = captureSnapshot(world, frame);
      this.transport.sendSnapshot(ALL, encodeSnapshot(snap));
    }

    for (const ghost of this.ghosts.values()) updateGhostHair(ghost);
  }

  /**
   * Call once per rendered frame, before drawing. Samples each peer's buffer
   * into its ghost.
   */
  sample(now: number = this.now()): void {
    for (const [id, ghost] of this.ghosts) {
      const buffer = this.buffers.get(id);
      if (!buffer) continue;
      const previous = ghost.state;
      ghost.state = buffer.sample(now);
      if (ghost.state && previous) {
        const jumped =
          previous.room !== ghost.state.room ||
          Math.abs(previous.x - ghost.state.x) > 24 ||
          Math.abs(previous.y - ghost.state.y) > 24;
        // A cut (room change or respawn), not a slide - so hair must not trail.
        if (jumped) resetGhostHair(ghost);
      } else if (ghost.state && !previous) {
        resetGhostHair(ghost);
      }
    }
  }

  /** The ghosts to draw, in a stable order. */
  visibleGhosts(): Ghost[] {
    return [...this.ghosts.values()];
  }

  /** The lobby list, self first, then everyone else by join order. */
  roster(): PeerView[] {
    const views: PeerView[] = [];
    for (const player of this.players.values()) {
      views.push({
        id: player.id,
        name: player.name,
        colour: player.colour,
        ping: player.id === this.self.id ? 0 : this.clock.rttTo(player.id),
        isHost: player.id === this.hostId,
        isSelf: player.id === this.self.id,
      });
    }
    views.sort((a, b) => Number(b.isSelf) - Number(a.isSelf));
    return views;
  }

  get host(): PeerId | null {
    return this.hostId;
  }

  get selfInfo(): PlayerInfo {
    return this.self;
  }

  setIdentity(name: string, colour: number): void {
    this.self = { ...this.self, name: sanitiseName(name), colour };
    this.players.set(this.self.id, this.self);
    if (this.isHost) this.broadcastLobby();
    else this.sayHello(ALL);
    this.rosterChanged.emit();
  }

  onRosterChange(cb: () => void): Unsubscribe {
    return this.rosterChanged.on(cb);
  }

  /** The host turned us away - version mismatch, or a full room. */
  onRefused(cb: (reason: string) => void): Unsubscribe {
    return this.refused.on(cb);
  }

  onHostLeft(cb: () => void): Unsubscribe {
    return this.hostLeft.on(cb);
  }

  // -- protocol ------------------------------------------------------------

  private sayHello(to: PeerId | typeof ALL): void {
    this.transport.send(to, {
      t: 'hello',
      version: PROTOCOL_VERSION,
      name: this.self.name,
      colour: this.self.colour,
    });
  }

  private broadcastLobby(): void {
    if (!this.isHost || this.hostId === null) return;
    this.transport.send(ALL, {
      t: 'lobby',
      hostId: this.hostId,
      players: [...this.players.values()],
    });
  }

  private handlePeerJoin(id: PeerId): void {
    // The host waits to be greeted; a joiner greets whoever shows up, so that
    // a late-arriving host still learns about it.
    if (!this.isHost) this.sayHello(id);
    this.ping(id);
  }

  private handlePeerLeave(id: PeerId): void {
    this.removePeer(id);
    if (id === this.hostId) {
      this.hostId = null;
      this.hostLeft.emit();
    } else if (this.isHost) {
      this.broadcastLobby();
    }
    this.rosterChanged.emit();
  }

  private removePeer(id: PeerId): void {
    this.players.delete(id);
    this.ghosts.delete(id);
    this.buffers.delete(id);
    this.timelines.delete(id);
    this.lastRoom.delete(id);
    this.clock.forget(id);
  }

  private handle(msg: ProtocolMessage, from: PeerId): void {
    switch (msg.t) {
      case 'hello': {
        if (!this.isHost) return; // only the host arbitrates the roster
        const mismatch = versionMismatchReason(msg.version);
        if (mismatch) {
          this.transport.send(from, {
            t: 'refused',
            reason: mismatch,
            version: PROTOCOL_VERSION,
          });
          return;
        }
        if (!this.players.has(from) && this.players.size >= MAX_PLAYERS) {
          this.transport.send(from, {
            t: 'refused',
            reason: 'That room is full.',
            version: PROTOCOL_VERSION,
          });
          return;
        }
        this.players.set(from, {
          id: from,
          name: sanitiseName(msg.name),
          colour: msg.colour,
        });
        this.ensurePeer(from);
        this.transport.send(from, {
          t: 'welcome',
          hostId: this.hostId ?? this.self.id,
          players: [...this.players.values()],
        });
        this.broadcastLobby();
        this.rosterChanged.emit();
        break;
      }

      case 'welcome':
      case 'lobby': {
        if (this.isHost) return; // our own roster is the authority
        this.hostId = msg.hostId;
        this.applyRoster(msg.players);
        this.rosterChanged.emit();
        break;
      }

      case 'refused':
        this.refused.emit(msg.reason);
        break;

      case 'ping':
        this.transport.send(from, this.clock.createPong(msg, this.now()));
        break;

      case 'pong':
        this.clock.acceptPong(from, msg, this.now());
        this.rosterChanged.emit();
        break;

      case 'bye':
        this.handlePeerLeave(from);
        break;
    }
  }

  private applyRoster(players: PlayerInfo[]): void {
    const seen = new Set<PeerId>();
    for (const player of players) {
      seen.add(player.id);
      if (player.id === this.self.id) continue;
      this.players.set(player.id, { ...player, name: sanitiseName(player.name) });
      this.ensurePeer(player.id);
    }
    // Keep ourselves even if the host's copy of the roster lags behind.
    this.players.set(this.self.id, this.self);
    for (const id of [...this.players.keys()]) {
      if (id !== this.self.id && !seen.has(id)) this.removePeer(id);
    }
  }

  /** Makes sure a peer has a ghost, a buffer and a timeline. */
  private ensurePeer(id: PeerId): void {
    if (this.ghosts.has(id)) {
      const player = this.players.get(id);
      const ghost = this.ghosts.get(id);
      if (player && ghost) {
        ghost.name = player.name;
        ghost.colour = ghostColour(player.colour);
      }
      return;
    }
    const player = this.players.get(id);
    this.ghosts.set(id, createGhost(id, player?.name ?? '', ghostColour(player?.colour ?? 0)));
    this.buffers.set(id, new SnapshotBuffer());
    this.timelines.set(id, new PeerTimeline());
  }

  private handleSnapshot(data: Uint8Array, from: PeerId): void {
    // Only peers we have accepted get a ghost; this also drops traffic that
    // arrives before (or after) a handshake.
    const buffer = this.buffers.get(from);
    const timeline = this.timelines.get(from);
    if (!buffer || !timeline) return;

    let snap: Snapshot;
    try {
      // The view is often a window onto a larger, pooled buffer, so copy the
      // bytes out rather than handing the decoder the whole thing.
      const bytes = new Uint8Array(data.byteLength);
      bytes.set(data);
      snap = decodeSnapshot(bytes.buffer);
    } catch {
      return; // malformed: drop it, do not take down the game
    }

    const previousRoom = this.lastRoom.get(from);
    if (previousRoom !== undefined && previousRoom !== snap.room) timeline.reset();
    this.lastRoom.set(from, snap.room);

    buffer.push(snap, timeline.timeFor(snap.frame, this.now()));
  }

  private pingEveryone(): void {
    if (!this.transport.connected) return;
    for (const id of this.transport.peers) this.ping(id);
  }

  private ping(id: PeerId): void {
    this.transport.send(id, this.clock.createPing(id, this.now()));
  }
}
