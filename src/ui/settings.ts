/**
 * The handful of things worth remembering between visits.
 *
 * Every access is wrapped: localStorage throws in private browsing on some
 * browsers, and is simply absent in a few embedded contexts. None of this is
 * important enough to stop the game starting.
 */

import { GHOST_COLOURS } from '../ghosts/render.ts';
import { MAX_NAME_LENGTH, sanitiseName } from '../net/protocol.ts';

const KEY = 'celeste-online.settings';

export interface Settings {
  name: string;
  /** Index into GHOST_COLOURS. */
  colour: number;
  muted: boolean;
}

const DEFAULTS: Settings = { name: '', colour: 0, muted: false };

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
  const { name, colour, muted } = stored as Partial<Settings>;
  return {
    name: typeof name === 'string' ? sanitiseName(name) : DEFAULTS.name,
    colour:
      typeof colour === 'number' && colour >= 0 && colour < GHOST_COLOURS.length
        ? Math.floor(colour)
        : DEFAULTS.colour,
    muted: typeof muted === 'boolean' ? muted : DEFAULTS.muted,
  };
}

export function saveSettings(settings: Settings): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(settings));
  } catch {
    // Not worth telling anyone about: they just get asked again next time.
  }
}

/** A friendly default so nobody has to think of a name to start playing. */
export function suggestName(): string {
  const n = Math.floor(Math.random() * 900 + 100);
  return `player${n}`.slice(0, MAX_NAME_LENGTH);
}
