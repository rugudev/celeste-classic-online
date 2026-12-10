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
 * Version 1: Phase 4. Phase 5 adds the race messages and bumps this.
 */
export const PROTOCOL_VERSION = 1;

/** The longest name we will accept from a peer, in characters. */
export const MAX_NAME_LENGTH = 10;

export interface PlayerInfo {
  id: PeerId;
  name: string;
  /** Index into GHOST_COLOURS, not a palette index. */
  colour: number;
}

/** A joiner announcing itself. The first thing sent after connecting. */
export interface HelloMessage {
  t: 'hello';
  version: number;
  name: string;
  colour: number;
}

/** The host accepting a joiner, with the current roster. */
export interface WelcomeMessage {
  t: 'welcome';
  hostId: PeerId;
  players: PlayerInfo[];
}

/** The host telling everyone the roster changed. */
export interface LobbyMessage {
  t: 'lobby';
  hostId: PeerId;
  players: PlayerInfo[];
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

/** A clean goodbye, so peers do not have to wait for a timeout. */
export interface ByeMessage {
  t: 'bye';
}

export type ProtocolMessage =
  | HelloMessage
  | WelcomeMessage
  | LobbyMessage
  | RefusedMessage
  | PingMessage
  | PongMessage
  | ByeMessage;

export type MessageKind = ProtocolMessage['t'];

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
    isFiniteNumber(v.colour)
  );
}

function isPlayerList(v: unknown): v is PlayerInfo[] {
  return Array.isArray(v) && v.every(isPlayerInfo);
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

export function isProtocolMessage(v: unknown): v is ProtocolMessage {
  if (!isObject(v) || typeof v.t !== 'string') return false;

  switch (v.t) {
    case 'hello':
      return isFiniteNumber(v.version) && typeof v.name === 'string' && isFiniteNumber(v.colour);
    case 'welcome':
    case 'lobby':
      return typeof v.hostId === 'string' && isPlayerList(v.players);
    case 'refused':
      return typeof v.reason === 'string' && isFiniteNumber(v.version);
    case 'ping':
      return isFiniteNumber(v.id) && isFiniteNumber(v.t0);
    case 'pong':
      return isFiniteNumber(v.id) && isFiniteNumber(v.t0) && isFiniteNumber(v.t1);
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
