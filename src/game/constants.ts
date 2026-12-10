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

/** Rooms are 16x16 tiles; the map is 8x4 rooms. */
export const ROOM_TILES = 16;
export const ROOMS_X = 8;
export const ROOMS_Y = 4;

/** Sprite flag bits the game logic reads. */
export const FLAG_SOLID = 0;
export const FLAG_ICE = 4;

/** Sprite flag masks used as `map()` layers. */
export const LAYER_MAIN = 2;
export const LAYER_BG = 4;
export const LAYER_FG = 8;

/** The timer stops here, and `next_room` refuses to advance past it. */
export const SUMMIT_LEVEL = 30;
/** Room (7,3): the title screen. */
export const TITLE_LEVEL = 31;
/** `got_fruit` holds one entry per level, 1-based. */
export const LEVEL_COUNT = 30;

/** Tiles that `load_room` special-cases into moving platforms. */
export const TILE_PLATFORM_LEFT = 11;
export const TILE_PLATFORM_RIGHT = 12;

/** Spike tiles, by the surface they grow from. `spikes_at` is directional. */
export const TILE_SPIKE_FLOOR = 17;
export const TILE_SPIKE_CEILING = 27;
export const TILE_SPIKE_LEFT_WALL = 43;
export const TILE_SPIKE_RIGHT_WALL = 59;
