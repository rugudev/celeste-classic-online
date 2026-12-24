/**
 * Everything between a `Transport` and the game: who is in the room, how far
 * their clocks are from ours, and one interpolated ghost per peer.
 */

import { TICK_MS } from '../engine/loop.ts';
import { PLATFORM_CYCLE } from '../game/objects/platform.ts';
import type { World } from '../game/world.ts';
import { SnapshotBuffer } from '../ghosts/interp.ts';
import {
  GHOST_COLOURS,
  createGhost,
  ghostColour,
  normaliseColourIndex,
  clearGhostDash,
  resetGhostHair,
  updateGhostDash,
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
  type Epoch,
  sanitiseChat,
  sanitiseName,
  versionMismatchReason,
  type CourseRef,
  type Device,
  type JsonValue,
  type LobbyMessage,
  type PlayerInfo,
  type ProtocolMessage,
  type WelcomeMessage,
} from './protocol.ts';
import { ALL, Emitter, type PeerId, type Transport, type Unsubscribe } from './transport.ts';

/** How often each peer is pinged, for the lobby display and clock offset. */
const PING_INTERVAL_MS = 1000;

/**
 * How long without a snapshot before our last one is sent again. Only a
 * hidden tab goes this quiet: a visible one sends 20 a second.
 */
const QUIET_RESEND_MS = 1000;

/**
 * How long a peer can go without a new frame before we treat them as away
 * even though they never said so. A phone that goes to the background can
 * freeze before its `away` gets out; a running game sends 20 frames a second.
 */
export const SILENT_AWAY_MS = 3000;

/**
 * How long the next in line has to answer as host before we try the one after
 * them: they may have no direct connection to us, or be a frozen tab.
 */
export const HOST_ANSWER_MS = 3000;

/**
 * Two hosts whose rooms opened at least this far apart are running different
 * rooms under one code. Closer than this is only clock-sync error.
 */
const SAME_ROOM_MS = 1000;

/** Client-side chat rate limit: at most 5 messages in any 3-second window. */
const CHAT_WINDOW_MS = 3000;
const CHAT_MAX_BURST = 5;

/** One line in the room chat feed: a player's message, or a note about the room. */
export interface ChatEvent {
  kind: 'chat' | 'system';
  from: PeerId;
  name: string;
  /** Index into GHOST_COLOURS (ignored when `isSelf` is true). */
  colour: number;
  isSelf: boolean;
  text: string;
}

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
  device: Device;
  /** Said they are away, or have sent no new frame for SILENT_AWAY_MS. */
  away: boolean;
  /** Round-trip time in ms, or null before the first reply. */
  ping: number | null;
  /**
   * The room this peer was last seen in, which is how far up the mountain they
   * are. Null for yourself - you know your own level without asking - and for
   * a peer whose first snapshot has not arrived yet.
   */
  level: number | null;
  isHost: boolean;
  isSelf: boolean;
}

export interface SessionOptions {
  transport: Transport;
  name: string;
  /** What this player is on, desktop unless said. Can change, see `setDevice`. */
  device?: Device;
  /** Whether this peer created the room and so starts out as its host. */
  isHost: boolean;
  /** The course a host's room plays. A joiner learns it from the host. */
  course?: RoomCourse;
  now?: () => number;
}

/** The course a room plays, and its JSON when not every build has it. */
export interface RoomCourse {
  readonly ref: CourseRef;
  readonly data?: JsonValue;
}

function sameCourse(a: CourseRef | undefined, b: CourseRef): boolean {
  return a !== undefined && a.id === b.id && a.hash === b.hash;
}

/** A course as messages carry it: named, with its JSON if it has any. */
function courseFields(course: RoomCourse): { course: CourseRef; courseData?: JsonValue } {
  return {
    course: course.ref,
    ...(course.data === undefined ? {} : { courseData: course.data }),
  };
}

/** The other way. The JSON is untrusted: see `resolveRoomCourse`. */
function readCourse(course: CourseRef, data: JsonValue | undefined): RoomCourse {
  return { ref: course, ...(data === undefined ? {} : { data }) };
}

interface PeerState {
  ghost: Ghost;
  buffer: SnapshotBuffer;
  timeline: PeerTimeline;
  lastRoom: number | null;
  /** The newest frame number heard, and our time when it arrived. */
  lastFrame: number | null;
  lastFrameAt: number;
  /** Whether the roster last shown counted them as away. */
  shownAway: boolean;
}

export class Session {
  readonly transport: Transport;
  readonly clock = new ClockSync();

  private readonly now: () => number;
  /** Whether we opened the room. Who hosts it now is `hostId`. */
  private readonly createdRoom: boolean;
  private self: PlayerInfo;

  private hostId: PeerId | null = null;
  /** When the room opened, on `epochClock`'s clock; see `Epoch`. Null until known. */
  private epoch: Epoch | null = null;
  /** Whose clock `epoch` is on: the host's, or ours once the host has left. */
  private epochClock: PeerId | null = null;
  /**
   * Everyone in the order the host admitted them, which every peer hears from
   * the host and so agrees on. The first still here is the next host. A host
   * keeps the departed in it, to recognise an earlier host who reconnects.
   */
  private seniority: PeerId[] = [];
  /** When we began waiting for the next host to answer, or null if not waiting. */
  private awaitingHostSince: number | null = null;
  /** Those who did not answer as host in time during this election. */
  private readonly passedOver = new Set<PeerId>();
  /** The last host known to be acting as one, to tell the chat when it changes. */
  private confirmedHost: PeerId | null = null;
  /** Other hosts whose claim we rejected, and who have yet to hear ours. */
  private readonly rivals = new Set<PeerId>();
  private readonly players = new Map<PeerId, PlayerInfo>();
  private readonly peers = new Map<PeerId, PeerState>();

  private readonly rosterChanged = new Emitter<[]>();
  private readonly refused = new Emitter<[string]>();
  private readonly joined = new Emitter<[]>();
  /** With who picked the course, or null when we followed another room to it. */
  private readonly courseChanged = new Emitter<[by: PeerId | null]>();
  /**
   * The course this room plays. Every peer keeps it, the JSON included, so
   * that whoever hosts next can hand it to newcomers.
   */
  private roomCourse: RoomCourse | null;
  private readonly chatReceived = new Emitter<[ChatEvent]>();
  private readonly sentChatAt: number[] = [];

  /**
   * Whether a host has been confirmed to be in this room. A host is in its own
   * room by construction; a joiner only knows once the host has answered.
   */
  private hasJoined = false;

  /** Set when a host has turned us away, so that we stop asking. */
  private wasRefused = false;

  /**
   * The last snapshot we sent, and when. A hidden tab stops simulating, so it
   * stops sending; this is how others, newcomers above all, still learn where
   * it is paused (issue #22).
   */
  private lastSnapshot: ArrayBuffer | null = null;
  private lastSnapshotAt = 0;

  private unsubscribes: Unsubscribe[] = [];
  private pingTimer: ReturnType<typeof setInterval> | null = null;
  private running = false;

  constructor(options: SessionOptions) {
    this.transport = options.transport;
    this.createdRoom = options.isHost;
    this.roomCourse = options.course ?? null;
    this.now = options.now ?? (() => performance.now());
    this.self = {
      id: options.transport.selfId,
      name: sanitiseName(options.name),
      // A host takes the first colour; a joiner's is a placeholder until the
      // host's roster says which one it was given.
      colour: 0,
      device: options.device ?? 'desktop',
      away: false,
    };
  }

  // -- lifecycle -----------------------------------------------------------

  start(): void {
    if (this.running) return;
    this.running = true;

    this.self = { ...this.self, id: this.transport.selfId };
    this.players.set(this.self.id, this.self);
    this.seniority = [this.self.id];
    if (this.createdRoom) {
      this.hostId = this.self.id;
      this.confirmedHost = this.self.id;
      this.epoch = this.now();
      this.epochClock = this.self.id;
    }

    this.unsubscribes = [
      this.transport.onMessage((msg, from) => this.handle(msg, from)),
      this.transport.onSnapshot((data, from) => this.handleSnapshot(data, from)),
      this.transport.onPeerJoin((id) => this.handlePeerJoin(id)),
      this.transport.onPeerLeave((id) => this.handlePeerLeave(id)),
    ];

    // A joiner announces itself; the host answers. Peers already in the room
    // will also see this and learn about us from the host's lobby broadcast.
    // `pingEveryone` sends that greeting, and keeps sending it until answered.
    this.pingEveryone();
    if (!this.running) return; // A synchronous refusal may have closed the session.

    this.pingTimer = setInterval(() => this.pingEveryone(), PING_INTERVAL_MS);
    (this.pingTimer as { unref?: () => void }).unref?.();

    this.rosterChanged.emit();
    // Creating a room and being in it are the same act, so a host has joined
    // the moment it starts. Listeners are attached before `start`, so this is
    // not missed.
    if (this.createdRoom) this.markJoined();
  }

  stop(): void {
    if (!this.running) return;
    this.running = false;
    // Stop listening first: a roster without us would have us greet the host again.
    for (const off of this.unsubscribes) off();
    this.unsubscribes = [];
    if (this.transport.connected) this.transport.send(ALL, { t: 'bye' });
    if (this.pingTimer !== null) clearInterval(this.pingTimer);
    this.pingTimer = null;
    this.hostId = null;
    this.epoch = null;
    this.epochClock = null;
    this.seniority = [];
    this.awaitingHostSince = null;
    this.passedOver.clear();
    this.rivals.clear();
    this.confirmedHost = null;
    this.hasJoined = false;
    this.wasRefused = false;
    this.players.clear();
    this.peers.clear();
    this.clock.clear();
    this.sentChatAt.length = 0;
    this.lastSnapshot = null;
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
      this.lastSnapshot = encodeSnapshot(snap);
      this.lastSnapshotAt = this.now();
      this.transport.sendSnapshot(ALL, this.lastSnapshot);
    }

    for (const peer of this.peers.values()) {
      updateGhostHair(peer.ghost);
      updateGhostDash(peer.ghost);
    }
  }

  /**
   * Call once per rendered frame, before drawing. Samples each peer's buffer
   * into its ghost.
   */
  sample(now: number = this.now()): void {
    for (const { ghost, buffer } of this.peers.values()) {
      const previous = ghost.state;
      ghost.state = buffer.sample(now);
      if (!ghost.state) continue;
      const jumped =
        !previous ||
        previous.room !== ghost.state.room ||
        previous.dead !== ghost.state.dead ||
        Math.abs(previous.x - ghost.state.x) > 24 ||
        Math.abs(previous.y - ghost.state.y) > 24;
      // A cut (first frame, room change or respawn), not a slide - so hair
      // must not trail, and a dash from the old room must not be drawn here.
      if (jumped) {
        resetGhostHair(ghost);
        clearGhostDash(ghost);
      }
    }
  }

  /** The ghosts to draw, in a stable order. */
  visibleGhosts(): Ghost[] {
    return Array.from(this.peers.values(), (p) => p.ghost);
  }

  /** The lobby list, self first, then everyone else by join order. */
  roster(): PeerView[] {
    const views: PeerView[] = [];
    for (const player of this.players.values()) {
      views.push({
        id: player.id,
        name: player.name,
        colour: player.colour,
        device: player.device,
        away: this.isAway(player.id),
        ping: player.id === this.self.id ? 0 : this.clock.rttTo(player.id),
        level: this.peers.get(player.id)?.lastRoom ?? null,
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

  private get isHost(): boolean {
    return this.hostId !== null && this.hostId === this.self.id;
  }

  setIdentity(name: string): void {
    this.updateSelf({ name: sanitiseName(name) });
  }

  /** A player who starts using touch controls mid-game shows up as one. */
  setDevice(device: Device): void {
    if (device === this.self.device) return;
    this.updateSelf({ device });
  }

  /** Call when our tab is hidden or shown: a hidden tab's game is paused. */
  setAway(away: boolean): void {
    if (away === this.self.away) return;
    this.updateSelf({ away });
  }

  private updateSelf(patch: Partial<Pick<PlayerInfo, 'name' | 'device' | 'away'>>): void {
    this.self = { ...this.self, ...patch };
    if (!this.running) return;
    this.players.set(this.self.id, this.self);
    if (this.isHost) this.broadcastLobby();
    else this.sayHello(ALL);
    this.rosterChanged.emit();
  }

  onRosterChange(cb: () => void): Unsubscribe {
    return this.rosterChanged.on(cb);
  }

  /** The host refused our join request. */
  onRefused(cb: (reason: string) => void): Unsubscribe {
    return this.refused.on(cb);
  }

  /**
   * The room is real: a host is in it and has accepted us. Fires once, and is
   * the only honest moment at which a joiner may start playing - a connected
   * transport says nothing about whether anybody is there.
   */
  onJoined(cb: () => void): Unsubscribe {
    return this.joined.on(cb);
  }

  /** The course this room plays, once the host has said. */
  get course(): RoomCourse | null {
    return this.roomCourse;
  }

  /**
   * The room started playing another course after we joined: its host picked
   * one (`by` is the host, maybe us), or we stepped down to a host whose room
   * was playing something else (`by` is null). Everyone starts it again.
   */
  onCourseChange(cb: (by: PeerId | null) => void): Unsubscribe {
    return this.courseChanged.on(cb);
  }

  /**
   * The host switches the room to another course. Everyone, the host
   * included, hears of it through `onCourseChange`. Returns false for anyone
   * but the host, and for the course the room already plays.
   */
  setCourse(course: RoomCourse): boolean {
    if (!this.running || !this.isHost || sameCourse(this.roomCourse?.ref, course.ref)) {
      return false;
    }
    this.roomCourse = course;
    if (this.transport.connected)
      this.transport.send(ALL, { t: 'course', ...courseFields(course) });
    this.switchedCourse(this.self.id);
    return true;
  }

  /** Fires for player chat lines (including our own) and notes on who joined, left or now hosts. */
  onChat(cb: (event: ChatEvent) => void): Unsubscribe {
    return this.chatReceived.on(cb);
  }

  /**
   * Sends a chat message to everyone in the room and emits it locally.
   * Returns false when empty, not yet joined, or rate-limited.
   */
  sendChat(rawText: string): boolean {
    if (!this.running || !this.hasJoined || !this.transport.connected) return false;
    const text = sanitiseChat(rawText);
    if (!text) return false;

    const now = this.now();
    while (this.sentChatAt.length > 0 && now - this.sentChatAt[0] >= CHAT_WINDOW_MS) {
      this.sentChatAt.shift();
    }
    if (this.sentChatAt.length >= CHAT_MAX_BURST) return false;
    this.sentChatAt.push(now);

    this.transport.send(ALL, { t: 'chat', text });
    this.chatReceived.emit({
      kind: 'chat',
      from: this.self.id,
      name: this.self.name,
      colour: this.self.colour,
      isSelf: true,
      text,
    });
    return true;
  }

  /** Whether `onJoined` has already fired. */
  get isJoined(): boolean {
    return this.hasJoined;
  }

  private markJoined(): void {
    if (this.hasJoined) return;
    this.hasJoined = true;
    this.joined.emit();
  }

  // -- protocol ------------------------------------------------------------

  private sayHello(to: PeerId | typeof ALL): void {
    this.transport.send(to, {
      t: 'hello',
      version: PROTOCOL_VERSION,
      name: this.self.name,
      colour: 0,
      device: this.self.device,
      away: this.self.away,
    });
  }

  /**
   * Where the room's moving platforms should be, as a count of steps.
   *
   * Everyone in a room runs their own `World`, and a platform's position is a
   * function of how many times that world has stepped - so two peers who
   * entered a room at different moments, or dashed a different number of
   * times, draw the same platform in different places (issue #8). Counting
   * from the host's epoch instead gives one answer everyone can derive
   * locally, with nothing sent per frame.
   *
   * Null until there is an epoch and an offset to read it with: syncing to a
   * guessed offset and then correcting it would show up as a platform jumping.
   *
   * `cycle` is how many steps bring the platforms of the room being played
   * back round: `platformCycle` of its width.
   */
  platformPhase(cycle: number = PLATFORM_CYCLE, now: number = this.now()): number | null {
    const ticks = this.roomClock(now);
    return ticks === null ? null : ((ticks % cycle) + cycle) % cycle;
  }

  /** The same clock without the wrap, for rails: ticks since the room opened, or null. */
  roomClock(now: number = this.now()): number | null {
    const openedAt = this.openedAt();
    return openedAt === null ? null : Math.floor((now - openedAt) / TICK_MS);
  }

  /** When the room opened on our own clock, or null if we cannot tell yet. */
  private openedAt(): number | null {
    if (this.epoch === null || this.epochClock === null) return null;
    return this.toOwnTime(this.epochClock, this.epoch);
  }

  private toOwnTime(peer: PeerId, time: number): number | null {
    if (peer === this.self.id) return time;
    return this.clock.sampleCount(peer) === 0 ? null : this.clock.toLocalTime(peer, time);
  }

  private broadcastLobby(to: PeerId | typeof ALL = ALL): void {
    if (!this.isHost) return;
    this.transport.send(to, {
      t: 'lobby',
      hostId: this.self.id,
      players: [...this.players.values()],
      epoch: this.epoch ?? this.now(),
      ...(this.roomCourse ? { course: this.roomCourse.ref } : {}),
    });
  }

  /**
   * Everyone starts the new course from its first room, so where they were
   * on the old one is no use: their ghosts wait for a frame from the new one.
   */
  private switchedCourse(by: PeerId | null): void {
    for (const peer of this.peers.values()) {
      peer.buffer = new SnapshotBuffer();
      peer.timeline.reset();
      peer.lastRoom = null;
      peer.ghost.state = null;
    }
    this.rosterChanged.emit();
    this.courseChanged.emit(by);
  }

  /**
   * Takes the room's course from a roster. Only a welcome carries the JSON;
   * a lobby naming a course we hold already keeps the JSON we have.
   */
  private takeCourse(msg: WelcomeMessage | LobbyMessage): boolean {
    if (!msg.course) return false;
    const before = this.roomCourse;
    const changed = !sameCourse(before?.ref, msg.course);
    if (msg.t === 'welcome') this.roomCourse = readCourse(msg.course, msg.courseData);
    else if (changed) this.roomCourse = { ref: msg.course };
    return changed;
  }

  // -- host migration ------------------------------------------------------

  /**
   * Picks the next host after the last one left. Nobody votes: everyone holds
   * the same admission order, so everyone picks the same player.
   */
  private electHost(): void {
    const next = this.seniority.find(
      (id) => id === this.self.id || (this.players.has(id) && !this.passedOver.has(id)),
    );
    if (next === undefined || next === this.self.id) {
      this.becomeHost();
      return;
    }
    this.hostId = next;
    this.awaitingHostSince = this.now();
    // Answered once they are hosting; `pingEveryone` repeats it until then.
    this.sayHello(next);
  }

  private becomeHost(): void {
    this.hostId = this.self.id;
    this.awaitingHostSince = null;
    this.passedOver.clear();
    // Without an offset to the old host there is no epoch to carry over.
    this.epoch = this.openedAt() ?? this.now();
    this.epochClock = this.self.id;
    // A host must be connected to everyone it lists, or it would never hear
    // them leave. Anyone still connecting greets us when they get through.
    const connected = new Set(this.transport.peers);
    for (const [id, player] of [...this.players]) {
      if (id === this.self.id || connected.has(id)) continue;
      this.removePeer(id);
      this.announce(player, 'left');
    }
    this.sortPlayers();
    this.broadcastLobby();
    this.confirmHost();
  }

  /** Notes who is now acting as host, and says so in the chat if that changed. */
  private confirmHost(quiet = false): void {
    const id = this.hostId;
    if (id === null || id === this.confirmedHost) return;
    const isFirst = this.confirmedHost === null;
    this.confirmedHost = id;
    const player = this.players.get(id);
    if (quiet || isFirst || !player) return;
    const isSelf = id === this.self.id;
    this.systemNote(
      player,
      isSelf ? 'you are now the host' : `${player.name || 'unnamed'} is now the host`,
    );
  }

  /**
   * Whether to follow `rival`, who says they are hosting, over our current
   * host (who may be us). Two hosts can appear when a connection drops, or
   * when a host reloads and reopens a room that carried on without them.
   * The longer-open room wins; within one room, whoever was admitted earlier.
   * Age comes first because a reloaded host may have admitted the real one,
   * and would then count itself the senior of the two.
   * When in doubt we stay put: a host repeats its claim every second.
   */
  private outranksHost(rival: PeerId, epoch: Epoch): boolean {
    if (this.hostId === null || this.awaitingHostSince !== null) return true;
    const lead = this.roomAgeLead(rival, epoch);
    if (lead === null) return false;
    if (Math.abs(lead) > SAME_ROOM_MS) return lead > 0;
    const rivalRank = this.seniority.indexOf(rival);
    const hostRank = this.seniority.indexOf(this.hostId);
    return rivalRank >= 0 && hostRank >= 0 && rivalRank < hostRank;
  }

  /** How much longer than ours a rival's room has been open, if we can tell. */
  private roomAgeLead(rival: PeerId, epoch: Epoch): number | null {
    const ours = this.openedAt();
    const theirs = this.toOwnTime(rival, epoch);
    return ours === null || theirs === null ? null : ours - theirs;
  }

  private handleRoster(msg: WelcomeMessage | LobbyMessage, from: PeerId): void {
    if (msg.hostId === this.self.id) return; // our own roster is the authority
    // Our host may name another as it steps down; others speak for themselves.
    if (from !== this.hostId && (from !== msg.hostId || !this.outranksHost(from, msg.epoch))) {
      // Answered from `pingEveryone`, not here, so two hosts cannot volley.
      if (this.isHost && from === msg.hostId) this.rivals.add(from);
      return;
    }
    const listed = msg.players.some((player) => player.id === this.self.id);
    // Until a host lists us, it has not checked our version.
    if (!this.hasJoined && !listed) return;

    const steppingDown = this.isHost;
    // A reloaded host coming back has only just arrived: no change to report.
    const isOtherRoom =
      steppingDown && Math.abs(this.roomAgeLead(from, msg.epoch) ?? 0) > SAME_ROOM_MS;
    const followers = steppingDown ? [...this.peers.keys()] : [];
    const wasJoined = this.hasJoined;
    const courseChanged = this.takeCourse(msg);
    this.hostId = msg.hostId;
    this.epoch = msg.epoch;
    this.epochClock = msg.hostId;
    this.awaitingHostSince = null;
    this.passedOver.clear();
    // Stepping down is joining their room: its players are not newcomers.
    this.applyRoster(msg.players, this.hasJoined && !steppingDown);
    this.confirmHost(isOtherRoom);
    for (const id of followers) {
      if (id === msg.hostId) continue;
      // A course they may not have goes ahead of the lobby that names it.
      if (courseChanged && this.roomCourse) {
        this.transport.send(id, { t: 'course', ...courseFields(this.roomCourse) });
      }
      const { hostId, players, epoch, course } = msg;
      this.transport.send(id, {
        t: 'lobby',
        hostId,
        players,
        epoch,
        ...(course ? { course } : {}),
      });
    }
    if (!listed || from !== msg.hostId) this.sayHello(msg.hostId);
    this.rosterChanged.emit();
    this.markJoined();
    if (wasJoined && courseChanged) this.switchedCourse(null);
  }

  /** Keeps the roster in admission order, whoever is hosting. */
  private sortPlayers(): void {
    const sorted = [...this.players.values()].sort(
      (a, b) => this.seniority.indexOf(a.id) - this.seniority.indexOf(b.id),
    );
    this.players.clear();
    for (const player of sorted) this.players.set(player.id, player);
  }

  private handlePeerJoin(id: PeerId): void {
    // The host waits to be greeted; a joiner greets whoever shows up, so that
    // a late-arriving host still learns about it.
    if (!this.isHost) this.sayHello(id);
    this.ping(id);
  }

  private handlePeerLeave(id: PeerId): void {
    const departed = this.players.get(id);
    const wasKnown = departed !== undefined;
    const wasHost = id === this.hostId;
    if (id === this.epochClock) {
      // Before `removePeer` forgets their clock, move the epoch onto ours, so
      // that the platforms carry on from where they are.
      this.epoch = this.openedAt();
      this.epochClock = this.self.id;
    }
    this.removePeer(id);
    if (departed && this.hasJoined) this.announce(departed, 'left');
    if (wasHost) this.electHost();
    else if (wasKnown) this.broadcastLobby();
    if (wasKnown || wasHost) this.rosterChanged.emit();
  }

  private removePeer(id: PeerId): void {
    this.players.delete(id);
    this.peers.delete(id);
    this.clock.forget(id);
  }

  private refuse(to: PeerId, reason: string): void {
    this.transport.send(to, { t: 'refused', reason, version: PROTOCOL_VERSION });
  }

  private handle(msg: ProtocolMessage, from: PeerId): void {
    switch (msg.t) {
      case 'hello': {
        if (!this.isHost) return; // only the host arbitrates the roster
        const mismatch = versionMismatchReason(msg.version);
        if (mismatch) {
          this.refuse(from, mismatch);
          return;
        }
        // A repeated hello (a rename, or a lost reply) keeps the colour given.
        const colour = this.players.get(from)?.colour ?? this.nextColour();
        const added = this.upsertPlayer({
          id: from,
          name: msg.name,
          colour,
          device: msg.device,
          away: msg.away,
        });
        if (!this.seniority.includes(from)) this.seniority.push(from);
        this.transport.send(from, {
          t: 'welcome',
          hostId: this.self.id,
          players: [...this.players.values()],
          epoch: this.epoch ?? this.now(),
          ...(this.roomCourse ? courseFields(this.roomCourse) : {}),
        });
        // After the welcome, so the newcomer knows us when it arrives.
        if (added) this.sendLastSnapshot(from);
        this.broadcastLobby();
        this.rosterChanged.emit();
        if (added) this.announce(added, 'joined');
        break;
      }

      case 'welcome':
      case 'lobby':
        this.handleRoster(msg, from);
        break;

      case 'course': {
        // Only our host picks the course, and only for a room we are in.
        if (!this.hasJoined || from !== this.hostId || this.isHost) return;
        if (sameCourse(this.roomCourse?.ref, msg.course)) return;
        this.roomCourse = readCourse(msg.course, msg.courseData);
        this.switchedCourse(from);
        break;
      }

      case 'refused':
        // Once in, only a second host on another version would refuse us.
        if (this.hasJoined) return;
        // Asking again would only be refused again, once per second.
        this.wasRefused = true;
        this.refused.emit(msg.reason);
        break;

      case 'ping':
        this.transport.send(from, this.clock.createPong(msg, this.now()));
        break;

      case 'pong':
        this.clock.acceptPong(from, msg, this.now());
        this.rosterChanged.emit();
        break;

      case 'chat': {
        if (!this.hasJoined) return;
        const sender = this.players.get(from);
        if (!sender || from === this.self.id) return;
        const text = sanitiseChat(msg.text);
        if (!text) return;
        this.chatReceived.emit({
          kind: 'chat',
          from,
          name: sender.name,
          colour: sender.colour,
          isSelf: false,
          text,
        });
        break;
      }

      case 'bye':
        this.handlePeerLeave(from);
        break;
    }
  }

  private applyRoster(players: PlayerInfo[], announce: boolean): void {
    const seen = new Set<PeerId>();
    for (const player of players) {
      seen.add(player.id);
      if (player.id === this.self.id) {
        this.self = { ...this.self, colour: normaliseColourIndex(player.colour) };
        continue;
      }
      const added = this.upsertPlayer(player);
      if (added) this.sendLastSnapshot(added.id);
      if (announce && added) this.announce(added, 'joined');
    }
    // Keep ourselves even if the host's copy of the roster lags behind.
    this.players.set(this.self.id, this.self);
    for (const id of [...this.players.keys()]) {
      if (id !== this.self.id && !seen.has(id)) {
        const departed = this.players.get(id);
        this.removePeer(id);
        if (announce && departed) this.announce(departed, 'left');
      }
    }
    this.seniority = [...seen];
    if (!seen.has(this.self.id)) this.seniority.push(this.self.id);
    this.sortPlayers();
  }

  private announce(player: PlayerInfo, event: 'joined' | 'left'): void {
    this.systemNote(player, `${player.name || 'unnamed'} ${event} the climb`);
  }

  private systemNote({ id, name, colour }: PlayerInfo, text: string): void {
    this.chatReceived.emit({
      kind: 'system',
      from: id,
      name,
      colour,
      isSelf: id === this.self.id,
      text,
    });
  }

  /**
   * The colour for the next player to join: the first in GHOST_COLOURS that
   * nobody in the room is wearing. Ordered rather than random so that two
   * players only share a colour once every colour is taken - and then the
   * least-worn one, earliest first, is handed out again.
   */
  private nextColour(): number {
    const worn = new Array<number>(GHOST_COLOURS.length).fill(0);
    for (const player of this.players.values()) worn[normaliseColourIndex(player.colour)]++;
    return worn.indexOf(Math.min(...worn));
  }

  /** Return only newcomers so repeated greetings and rosters stay quiet. */
  private upsertPlayer(player: PlayerInfo): PlayerInfo | null {
    const isNew = !this.players.has(player.id);
    const info = {
      id: player.id,
      name: sanitiseName(player.name),
      colour: normaliseColourIndex(player.colour),
      device: player.device,
      away: player.away,
    };
    this.players.set(info.id, info);
    this.ensurePeer(info);
    return isNew ? info : null;
  }

  /** Makes sure a peer has a ghost, a buffer and a timeline. */
  private ensurePeer(player: PlayerInfo): void {
    const existing = this.peers.get(player.id);
    if (existing) {
      existing.ghost.name = player.name;
      existing.ghost.colour = ghostColour(player.colour);
      return;
    }
    this.peers.set(player.id, {
      ghost: createGhost(player.id, player.name, ghostColour(player.colour)),
      buffer: new SnapshotBuffer(),
      timeline: new PeerTimeline(),
      lastRoom: null,
      lastFrame: null,
      lastFrameAt: 0,
      shownAway: false,
    });
  }

  private handleSnapshot(data: Uint8Array, from: PeerId): void {
    // Only peers we have accepted get a ghost; this also drops traffic that
    // arrives before (or after) a handshake.
    const peer = this.peers.get(from);
    if (!peer) return;

    let snap: Snapshot;
    try {
      snap = decodeSnapshot(data);
    } catch {
      return; // malformed: drop it, do not take down the game
    }

    if (peer.lastRoom !== null && peer.lastRoom !== snap.room) peer.timeline.reset();
    peer.lastRoom = snap.room;
    // A repeat of the last frame, as a hidden tab sends (#22), is not a sign
    // of life: only a new frame says their game is running.
    if (snap.frame !== peer.lastFrame) {
      peer.lastFrame = snap.frame;
      peer.lastFrameAt = this.now();
    }

    peer.buffer.push(snap, peer.timeline.timeFor(snap.frame, this.now()));
  }

  private pingEveryone(): void {
    if (!this.transport.connected) return;
    // Keep greeting until somebody claims to be hosting. A single hello can be
    // lost - a peer's channel opens a moment before its session starts
    // listening - and a joiner that gave up after one would wait out the whole
    // join deadline and be told the room was empty when it was not.
    if (!this.isHost && !this.hasJoined && !this.wasRefused) this.sayHello(ALL);
    if (this.awaitingHostSince !== null && this.hostId !== null) {
      if (this.now() - this.awaitingHostSince >= HOST_ANSWER_MS) {
        this.passedOver.add(this.hostId);
        this.electHost();
        this.rosterChanged.emit();
      } else {
        this.sayHello(this.hostId);
      }
    }
    for (const id of this.transport.peers) {
      // Repeating who is hosting lets two hosts find each other and settle on
      // one. Strangers get a greeting instead, which checks their version.
      if (this.isHost) {
        if (this.players.has(id) || this.rivals.has(id)) this.broadcastLobby(id);
        else this.sayHello(id);
      }
      this.ping(id);
    }
    this.rivals.clear();
    // A peer that has gone quiet sends nothing to redraw the roster for, so
    // look here, once a second, for anyone who has slipped away or come back.
    let awayChanged = false;
    for (const [id, peer] of this.peers) {
      const away = this.isAway(id);
      if (away !== peer.shownAway) {
        peer.shownAway = away;
        awayChanged = true;
      }
    }
    if (awayChanged) this.rosterChanged.emit();
    // The timer behind this still runs in a hidden tab, about once a second.
    // It catches a newcomer that dropped our direct send because it had not
    // heard of us yet; a repeat is harmless, the buffer ignores a known frame.
    if (this.lastSnapshot && this.now() - this.lastSnapshotAt >= QUIET_RESEND_MS) {
      this.lastSnapshotAt = this.now();
      this.transport.sendSnapshot(ALL, this.lastSnapshot);
    }
  }

  /**
   * Whether a player is away: by their own word, or - for a peer - because no
   * new frame has come from them for a while. Someone we have no frame from
   * yet has only just arrived, not gone quiet.
   */
  private isAway(id: PeerId, now: number = this.now()): boolean {
    const player = this.players.get(id);
    if (!player) return false;
    if (player.away) return true;
    if (id === this.self.id) return false;
    const peer = this.peers.get(id);
    return !!peer && peer.lastFrame !== null && now - peer.lastFrameAt > SILENT_AWAY_MS;
  }

  /** Tells a player who has just appeared where we are, even if we are paused. */
  private sendLastSnapshot(to: PeerId): void {
    if (this.lastSnapshot) this.transport.sendSnapshot(to, this.lastSnapshot);
  }

  private ping(id: PeerId): void {
    this.transport.send(id, this.clock.createPing(id, this.now()));
  }
}
