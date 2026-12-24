/**
 * The handful of things worth remembering between visits.
 *
 * Every access is wrapped: localStorage throws in private browsing on some
 * browsers, and is simply absent in a few embedded contexts. None of this is
 * important enough to stop the game starting.
 */

import { DEFAULT_KEYS, parseKeys, type KeyBindings } from './keys.ts';
import { readStored, writeStored } from './storage.ts';
import { MAX_NAME_LENGTH, sanitiseName } from '../net/protocol.ts';
import { normaliseRoomCode } from '../net/transport.ts';

const KEY = 'celeste-classic-online.settings';

export interface Settings {
  name: string;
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
  /**
   * Whether the room marks what it is hiding: a wall somebody else can still
   * dash through, a floor they have not crumbled, a berry still sitting
   * there for them. On by default, because without it a climber standing on
   * one of those is standing on nothing - but it is also the one thing here
   * that draws what your own climb has already dealt with, so it can go.
   */
  roomHints: boolean;
  /** Whether the page's animations play, or null to follow the system (motion.ts). */
  animations: boolean | null;
  /** The keyboard controls. */
  keys: KeyBindings;
  /** The course last chosen for solo play and hosting, by id. */
  course: string;
}

/** The preferences a player can change in the settings menu. */
export type Preferences = Pick<
  Settings,
  | 'muted'
  | 'volume'
  | 'showGhosts'
  | 'showNames'
  | 'dashEffects'
  | 'roomHints'
  | 'animations'
  | 'keys'
>;

export const DEFAULT_PREFERENCES: Readonly<Preferences> = {
  muted: false,
  volume: 1,
  showGhosts: true,
  showNames: true,
  dashEffects: true,
  roomHints: true,
  animations: null,
  keys: DEFAULT_KEYS,
};

export function isSilent({ muted, volume }: Pick<Preferences, 'muted' | 'volume'>): boolean {
  return muted || volume === 0;
}

export function toggleSound(prefs: Readonly<Preferences>): Partial<Preferences> {
  return prefs.volume === 0 ? { muted: false, volume: 1 } : { muted: !prefs.muted };
}

function bool(value: unknown, fallback: boolean): boolean {
  return typeof value === 'boolean' ? value : fallback;
}

export function loadSettings(): Settings {
  const stored = readStored(KEY);
  const s = (typeof stored === 'object' && stored !== null ? stored : {}) as Partial<
    Record<keyof Settings, unknown>
  >;
  const d = DEFAULT_PREFERENCES;
  return {
    name: typeof s.name === 'string' ? sanitiseName(s.name) : '',
    muted: bool(s.muted, d.muted),
    room: typeof s.room === 'string' ? (normaliseRoomCode(s.room) ?? '') : '',
    volume:
      typeof s.volume === 'number' && Number.isFinite(s.volume)
        ? Math.min(1, Math.max(0, s.volume))
        : d.volume,
    showGhosts: bool(s.showGhosts, d.showGhosts),
    showNames: bool(s.showNames, d.showNames),
    dashEffects: bool(s.dashEffects, d.dashEffects),
    roomHints: bool(s.roomHints, d.roomHints),
    animations: typeof s.animations === 'boolean' ? s.animations : d.animations,
    keys: parseKeys(s.keys),
    course: typeof s.course === 'string' ? s.course : 'classic',
  };
}

export function saveSettings(settings: Settings): void {
  writeStored(KEY, settings);
}

/** A friendly default so nobody has to think of a name to start playing. */
export function suggestName(): string {
  const n = Math.floor(Math.random() * 900 + 100);
  return `player${n}`.slice(0, MAX_NAME_LENGTH);
}
