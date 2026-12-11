/**
 * The handful of things worth remembering between visits.
 *
 * Every access is wrapped: localStorage throws in private browsing on some
 * browsers, and is simply absent in a few embedded contexts. None of this is
 * important enough to stop the game starting.
 */

import { GHOST_COLOURS } from '../ghosts/render.ts';
import { MAX_NAME_LENGTH, sanitiseName } from '../net/protocol.ts';
import { normaliseRoomCode } from '../net/transport.ts';

const KEY = 'celeste-online.settings';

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
}

const DEFAULTS: Settings = { name: '', colour: 0, muted: false, room: '' };

function read(): unknown {
  try {
    const raw = localStorage.getItem(KEY);
    return raw === null ? null : JSON.parse(raw);
  } catch {
    return null;
  }
}

export function loadSettings(): Settings {
  const stored = read();
  if (typeof stored !== 'object' || stored === null) return { ...DEFAULTS };
  const { name, colour, muted, room } = stored as Partial<Settings>;
  return {
    name: typeof name === 'string' ? sanitiseName(name) : DEFAULTS.name,
    colour:
      typeof colour === 'number' && colour >= 0 && colour < GHOST_COLOURS.length
        ? Math.floor(colour)
        : suggestColour(),
    muted: typeof muted === 'boolean' ? muted : DEFAULTS.muted,
    room: typeof room === 'string' ? (normaliseRoomCode(room) ?? DEFAULTS.room) : DEFAULTS.room,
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
