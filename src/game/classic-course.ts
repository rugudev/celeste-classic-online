/**
 * The original 30 rooms, plus the summit and the title screen, as a course.
 *
 * The cart lays its rooms out on one 128x64 map, 8 to a row, and finds them
 * by position: `level_index` is `room.x % 8 + room.y * 8`. Slicing the map in
 * that order gives levels whose numbers are the cart's level indexes, so
 * everything keyed by level (routes, saves, snapshots) keeps its meaning.
 *
 * What the cart hardcodes about particular rooms is written here as data.
 *
 * Ported from Celeste Classic by Maddy Thorson and Noel Berry.
 * See LICENSE-ASSETS (CC BY-NC-SA 4.0).
 */

import { COURSE_FORMAT, type Course, type Level, type LevelProp } from './course.ts';
import { ROOM_TILES } from './constants.ts';
import { Message } from './objects/message.ts';
import type { GameData, MapData } from './types.ts';

/** Rooms per row of the cart's map. */
const ROOMS_PER_ROW = 8;
/** 30 levels to climb, the summit, and room (7,3): the title screen. */
const LEVELS = 32;

/**
 * The classic course's summit: the timer stops here, and `next_room` refuses
 * to advance past it. The game reads `course.summitLevel`; this is for what
 * outside the game is still classic-only (progress display, saved runs).
 */
export const SUMMIT_LEVEL = 30;
/** Room (7,3): the classic course's title screen. */
export const TITLE_LEVEL = 31;
/** Levels with a berry in the classic course: every one below the summit. */
export const LEVEL_COUNT = 30;

// port of: the titles in room_title.draw
const TITLES: Readonly<Record<number, string>> = {
  11: 'old site', // room (3,1)
  [SUMMIT_LEVEL]: 'summit',
};

// port of: the music calls in next_room, keyed by the level they lead to
const MUSIC: Readonly<Record<number, number>> = {
  11: 30, // leaving room (2,1)
  12: 20, // leaving room (3,1)
  21: 30, // leaving room (4,2)
  30: 30, // leaving room (5,3)
};

// port of: message.draw's text
export const MEMORIAL_TEXT = '-- celeste mountain --#this memorial to those# perished on the climb';

/** The cart's map as the classic course. */
export function classicCourse(map: MapData): Course {
  const levels: Level[] = [];
  for (let i = 0; i < LEVELS; i++) {
    const rx = (i % ROOMS_PER_ROW) * ROOM_TILES;
    const ry = Math.floor(i / ROOMS_PER_ROW) * ROOM_TILES;
    const tiles = new Uint8Array(ROOM_TILES * ROOM_TILES);
    const props: LevelProp[] = [];
    for (let y = 0; y < ROOM_TILES; y++) {
      for (let x = 0; x < ROOM_TILES; x++) {
        const mx = rx + x;
        const my = ry + y;
        const inside = mx < map.width && my < map.height;
        const tile = inside ? map.tiles[my * map.width + mx] : 0;
        tiles[y * ROOM_TILES + x] = tile;
        if (tile === Message.tile) props.push({ x, y, text: MEMORIAL_TEXT });
      }
    }
    levels.push({
      tiles,
      width: ROOM_TILES,
      height: ROOM_TILES,
      ...(TITLES[i] === undefined ? {} : { title: TITLES[i] }),
      ...(MUSIC[i] === undefined ? {} : { music: MUSIC[i] }),
      ...(props.length > 0 ? { props } : {}),
    });
  }
  return {
    formatVersion: COURSE_FORMAT,
    id: 'classic',
    title: 'Celeste Classic',
    levels,
    titleLevel: TITLE_LEVEL,
    summitLevel: SUMMIT_LEVEL,
  };
}

/** The cart's map and flags, ready for a World. */
export function classicGame(map: MapData): GameData {
  return { course: classicCourse(map), flags: map.flags };
}
