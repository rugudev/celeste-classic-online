/**
 * The messages peers exchange, and the version gate that keeps mismatched
 * builds from half-working.
 *
 * Reliable control traffic only. Player snapshots travel on their own path as
 * raw bytes (see src/ghosts/snapshot.ts) and never appear here.
 */

import type { PeerId } from './transport.ts';

/**
 * Bumped whenever the shape or meaning of anything below changes. Peers on a
 * different version are refused with an explanation rather than left to fail
 * in some confusing way later.
 *
 * Version 1 introduced the multiplayer lobby.
 * Version 2: `epoch`, so peers agree where the moving platforms are - the
 *   room's objects are otherwise a function of each client's own tick count
 *   and drift apart (issue #8).
 * Version 3: `chat`, so players in a room can message each other live.
 * Version 4: colours are handed out by the host, in order, rather than picked
 *   at random by each player - so `hello` no longer carries one.
 * Version 5: `device`, so the roster can show who is playing on a phone, and
 *   `away`, so a player whose tab is hidden is not mistaken for a stuck one.
 * Version 6: no new messages, but the simulation now uses PICO-8's 16.16
 *   fixed-point maths, so an older peer would race on slightly different
 *   physics and place the moving platforms differently.
 * Version 7: rooms play a course. `welcome` and `lobby` say which, and
 *   `welcome` carries the course itself when it is not one every build has.
 * Version 8: `course`, so a host can switch the room to another course while
 *   everyone is in it.
 */
export const PROTOCOL_VERSION = 8;

/** The longest name we will accept from a peer, in characters. */
export const MAX_NAME_LENGTH = 10;

/** The longest chat message we will send or accept from a peer, in characters. */
export const MAX_CHAT_LENGTH = 160;

/** What a player is playing on, as far as the roster is concerned. */
export type Device = 'desktop' | 'touch';

export function isDevice(v: unknown): v is Device {
  return v === 'desktop' || v === 'touch';
}

export interface PlayerInfo {
  id: PeerId;
  name: string;
  /** Index into GHOST_COLOURS, not a palette index. Assigned by the host. */
  colour: number;
  /** Reported by the player, and changes if they start using touch controls. */
  device: Device;
  /** Their tab is hidden, so their game is paused where it stands. */
  away: boolean;
}

/** A joiner announcing itself. The first thing sent after connecting. */
export interface HelloMessage {
  t: 'hello';
  version: number;
  name: string;
  /**
   * Always 0, and ignored. Protocol 3 builds drop a hello without a numeric
   * colour before they read its version, so without this a newer joiner gets
   * no refusal from an older host - only a timeout that blames the network.
   */
  colour: 0;
  device: Device;
  away: boolean;
}

/**
 * When the room opened, in the current host's own time. A new host converts
 * the old host's epoch to its own clock, so the room keeps its age.
 *
 * Everything in a room that moves on its own is a function of how long the
 * room has been open, so peers need one shared answer to that. A joiner turns
 * it into local time with `ClockSync`, the same offsets the ghosts already
 * use. It is the host's `performance.now()`, so it only means anything
 * relative to the host and must be converted, never compared directly.
 */
export type Epoch = number;

/** Anything that survives a trip through JSON. */
export type JsonValue =
  string | number | boolean | null | JsonValue[] | { [key: string]: JsonValue };

/**
 * Which course a room plays: its id, and a fingerprint of its content, so
 * that two builds whose courses share a name but not their rooms can tell.
 */
export interface CourseRef {
  id: string;
  hash: string;
}

/** The host accepting a joiner, with the current roster. */
export interface WelcomeMessage {
  t: 'welcome';
  hostId: PeerId;
  players: PlayerInfo[];
  epoch: Epoch;
  course?: CourseRef;
  /**
   * The course as JSON (see src/game/course-file.ts), when it is not one that
   * ships with the game. Untrusted: the joiner validates it before playing.
   */
  courseData?: JsonValue;
}

/** The host telling everyone the roster changed. */
export interface LobbyMessage {
  t: 'lobby';
  hostId: PeerId;
  players: PlayerInfo[];
  epoch: Epoch;
  course?: CourseRef;
}

/**
 * The host switching the room to another course: everyone starts it again.
 * Sent before the next `lobby` names it, so the JSON a course needs is here
 * by the time anyone reads the name.
 */
export interface CourseMessage {
  t: 'course';
  course: CourseRef;
  /** As in `welcome`: the course itself, when not every build has it. Untrusted. */
  courseData?: JsonValue;
}

/** The host turning a joiner away, with a reason fit to show a human. */
export interface RefusedMessage {
  t: 'refused';
  reason: string;
  version: number;
}

export interface PingMessage {
  t: 'ping';
  /** Echoed back so a reply can be matched to its request. */
  id: number;
  /** The sender's clock when it sent this. */
  t0: number;
}

export interface PongMessage {
  t: 'pong';
  id: number;
  /** Copied from the ping, untouched. */
  t0: number;
  /** The responder's clock when it saw the ping. */
  t1: number;
}

/** A room-wide text message from a peer. */
export interface ChatMessage {
  t: 'chat';
  text: string;
}

/** A clean goodbye, so peers do not have to wait for a timeout. */
export interface ByeMessage {
  t: 'bye';
}

export type ProtocolMessage =
  | HelloMessage
  | WelcomeMessage
  | LobbyMessage
  | CourseMessage
  | RefusedMessage
  | PingMessage
  | PongMessage
  | ChatMessage
  | ByeMessage;

// ---------------------------------------------------------------------------
// Validation
// ---------------------------------------------------------------------------

/**
 * Everything arriving from a peer is untrusted: it crossed a network and came
 * from a build we do not control. These guards are the only place that
 * assumption is turned into a typed message, and anything malformed is
 * dropped rather than allowed to crash a running game.
 */

function isObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function isFiniteNumber(v: unknown): v is number {
  return typeof v === 'number' && Number.isFinite(v);
}

function isPlayerInfo(v: unknown): v is PlayerInfo {
  return (
    isObject(v) &&
    typeof v.id === 'string' &&
    typeof v.name === 'string' &&
    isFiniteNumber(v.colour) &&
    isDevice(v.device) &&
    typeof v.away === 'boolean'
  );
}

function isPlayerList(v: unknown): v is PlayerInfo[] {
  return Array.isArray(v) && v.every(isPlayerInfo);
}

/** Bounded, so a peer cannot make us keep or show an absurd string. */
function isCourseRef(v: unknown): v is CourseRef {
  return (
    isObject(v) &&
    typeof v.id === 'string' &&
    v.id.length <= 64 &&
    typeof v.hash === 'string' &&
    v.hash.length <= 32
  );
}

/**
 * Trims and bounds a name from a peer so it cannot break the lobby layout.
 * Control characters would corrupt both the DOM list and the 3x5 font.
 */
export function sanitiseName(name: string): string {
  // eslint-disable-next-line no-control-regex
  const stripped = name.replace(/[\u0000-\u001f\u007f]/g, '').trim();
  return stripped.slice(0, MAX_NAME_LENGTH);
}

/**
 * Cleans an untrusted chat line before sending or displaying: turns tabs and
 * newlines into single spaces, drops other control bytes, trims and bounds it.
 */
export function sanitiseChat(text: string): string {
  const collapsed = text
    .replace(/[\t\r\n]+/g, ' ')
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f\u007f]/g, '')
    .trim();
  return collapsed.slice(0, MAX_CHAT_LENGTH);
}

export function isProtocolMessage(v: unknown): v is ProtocolMessage {
  if (!isObject(v) || typeof v.t !== 'string') return false;

  switch (v.t) {
    case 'hello':
      // A hello from another version only needs its version to get through, so
      // that the host can refuse it with the reason rather than drop it
      // unanswered. The session reads nothing else until the version matches.
      return (
        isFiniteNumber(v.version) &&
        (v.version !== PROTOCOL_VERSION ||
          (typeof v.name === 'string' && isDevice(v.device) && typeof v.away === 'boolean'))
      );
    case 'welcome':
    case 'lobby':
      return (
        typeof v.hostId === 'string' &&
        isPlayerList(v.players) &&
        (v.course === undefined || isCourseRef(v.course))
      );
    case 'course':
      return isCourseRef(v.course);
    case 'refused':
      return typeof v.reason === 'string' && isFiniteNumber(v.version);
    case 'ping':
      return isFiniteNumber(v.id) && isFiniteNumber(v.t0);
    case 'pong':
      return isFiniteNumber(v.id) && isFiniteNumber(v.t0) && isFiniteNumber(v.t1);
    case 'chat':
      return typeof v.text === 'string';
    case 'bye':
      return true;
    default:
      return false;
  }
}

/** Why a peer on `theirs` cannot play with a peer on PROTOCOL_VERSION. */
export function versionMismatchReason(theirs: number): string | null {
  if (theirs === PROTOCOL_VERSION) return null;
  const direction = theirs < PROTOCOL_VERSION ? 'older' : 'newer';
  return (
    `That player is running an ${direction} version of the game ` +
    `(protocol ${theirs}, this one is ${PROTOCOL_VERSION}). ` +
    'Both of you need to reload to get the same version.'
  );
}
