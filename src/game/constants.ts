/**
 * Constants from the cart. Names follow the Lua where it names them, and
 * describe the tile where it uses a bare number.
 *
 * Ported from Celeste Classic by Maddy Thorson and Noel Berry.
 * See LICENSE-ASSETS (CC BY-NC-SA 4.0).
 */

// port of: k_left .. k_dash
export const K_LEFT = 0;
export const K_RIGHT = 1;
export const K_UP = 2;
export const K_DOWN = 3;
export const K_JUMP = 4;
export const K_DASH = 5;

/** Rooms are 16x16 tiles. */
export const ROOM_TILES = 16;

/** Sprite flag bits the game logic reads. */
export const FLAG_SOLID = 0;
export const FLAG_ICE = 4;

/** Sprite flag masks used as `map()` layers. */
export const LAYER_MAIN = 2;
export const LAYER_BG = 4;
export const LAYER_FG = 8;

/** Tiles that `load_room` special-cases into moving platforms. */
export const TILE_PLATFORM_LEFT = 11;
export const TILE_PLATFORM_RIGHT = 12;

/** Spike tiles, by the surface they grow from. `spikes_at` is directional. */
export const TILE_SPIKE_FLOOR = 17;
export const TILE_SPIKE_CEILING = 27;
export const TILE_SPIKE_LEFT_WALL = 43;
export const TILE_SPIKE_RIGHT_WALL = 59;

/**
 * Not from the cart: our own springs, by the surface they are on. Their
 * numbers are past the cart's sprites, where no tile has flags, so nothing
 * but their objects draws them. A course with one is format 3.
 */
export const TILE_SPRING_LEFT_WALL = 128;
export const TILE_SPRING_CEILING = 129;
export const TILE_SPRING_RIGHT_WALL = 130;
/** Not from the cart either: a saw. A course with one is format 4. */
export const TILE_SAW = 131;
