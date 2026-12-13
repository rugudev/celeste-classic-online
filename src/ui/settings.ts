/**
 * The handful of things worth remembering between visits.
 *
 * Every access is wrapped: localStorage throws in private browsing on some
 * browsers, and is simply absent in a few embedded contexts. None of this is
 * important enough to stop the game starting.
 */

import { GHOST_COLOURS, GHOST_OPACITIES, type GhostOpacity } from '../ghosts/render.ts';
import { MAX_NAME_LENGTH, sanitiseName } from '../net/protocol.ts';
import { normaliseRoomCode } from '../net/transport.ts';

const KEY = 'celeste-classic-online.settings';

export interface Settings {
  name: string;
  /**
   * Index into GHOST_COLOURS. Assigned rather than chosen: a player never sees
   * their own ghost, so picking a colour is a decision with no feedback. It is
   * remembered so that you look the same to your friends each time.
   */
  colour: number;
  muted: boolean;
  /**
   * The room this player last hosted, or '' if they never have. Remembered so
   * that hosting again reopens the same room: a share link that has already
   * been sent to a friend keeps working across a reload, instead of being
   * silently invalidated by a freshly generated code.
   */
  room: string;
  /** Master volume, 0 to 1, where 1 is the cart's normal loudness. */
  volume: number;
  /** Whether other players are drawn on the mountain at all. */
  showGhosts: boolean;
  /** Whether their names float above them. */
  showNames: boolean;
  /** Whether their dashes flash, puff smoke and leave a crescent. */
  dashEffects: boolean;
  /** How much of each ghost is drawn, as a percentage. */
  ghostOpacity: GhostOpacity;
  /**
   * Whether the room marks what it is hiding: a wall somebody else can still
   * dash through, a floor they have not crumbled, a berry still sitting
   * there for them. On by default, because without it a climber standing on
   * one of those is standing on nothing - but it is also the one thing here
   * that draws what your own climb has already dealt with, so it can go.
   */
  roomHints: boolean;
  /**
   * Whether the race behind the title screen plays. On unless turned off:
   * it is the page's centrepiece, and the system's reduced-motion signal is
   * too often just "desktop animations off" to stop it on its own.
   */
  titleRace: boolean;
}

/** The preferences a player can change in the settings menu. */
export type Preferences = Pick<
  Settings,
  | 'muted'
  | 'volume'
  | 'showGhosts'
  | 'showNames'
  | 'dashEffects'
  | 'ghostOpacity'
  | 'roomHints'
  | 'titleRace'
>;

export const DEFAULT_PREFERENCES: Readonly<Preferences> = {
  muted: false,
  volume: 1,
  showGhosts: true,
  showNames: true,
  dashEffects: true,
  ghostOpacity: 100,
  roomHints: true,
  titleRace: true,
};

function read(): unknown {
  try {
    const raw = localStorage.getItem(KEY);
    return raw === null ? null : JSON.parse(raw);
  } catch {
    return null;
  }
}

function bool(value: unknown, fallback: boolean): boolean {
  return typeof value === 'boolean' ? value : fallback;
}

export function loadSettings(): Settings {
  const stored = read();
  const s = (typeof stored === 'object' && stored !== null ? stored : {}) as Partial<
    Record<keyof Settings, unknown>
  >;
  const d = DEFAULT_PREFERENCES;
  return {
    name: typeof s.name === 'string' ? sanitiseName(s.name) : '',
    colour:
      typeof s.colour === 'number' && s.colour >= 0 && s.colour < GHOST_COLOURS.length
        ? Math.floor(s.colour)
        : suggestColour(),
    muted: bool(s.muted, d.muted),
    room: typeof s.room === 'string' ? (normaliseRoomCode(s.room) ?? '') : '',
    volume:
      typeof s.volume === 'number' && Number.isFinite(s.volume)
        ? Math.min(1, Math.max(0, s.volume))
        : d.volume,
    showGhosts: bool(s.showGhosts, d.showGhosts),
    showNames: bool(s.showNames, d.showNames),
    dashEffects: bool(s.dashEffects, d.dashEffects),
    ghostOpacity: GHOST_OPACITIES.find((o) => o === s.ghostOpacity) ?? d.ghostOpacity,
    roomHints: bool(s.roomHints, d.roomHints),
    titleRace: bool(s.titleRace, d.titleRace),
  };
}

export function saveSettings(settings: Settings): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(settings));
  } catch {
    // Not worth telling anyone about: they just get asked again next time.
  }
}

/**
 * A colour for a new player. Random so that two friends starting fresh are
 * unlikely to turn up as the same ghost; the host does not coordinate these.
 */
export function suggestColour(): number {
  return Math.floor(Math.random() * GHOST_COLOURS.length);
}

/** A friendly default so nobody has to think of a name to start playing. */
export function suggestName(): string {
  const n = Math.floor(Math.random() * 900 + 100);
  return `player${n}`.slice(0, MAX_NAME_LENGTH);
}
