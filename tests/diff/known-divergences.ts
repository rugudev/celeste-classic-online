/**
 * Every deliberate difference between the port's state and the cart's, with
 * the reason it is allowed. Anything not listed here is a failure, so a new
 * difference cannot slip in unnoticed. Our own code (MIT).
 *
 * Paths are in the cart's terms. Object rules name a type (or `*` for any)
 * and a field path below the object: `spd.x`, `hair[2].y`.
 */

export interface FieldRule {
  /** The cart's type name, e.g. `fall_floor`, several as `a|b`, or `*` for every type. */
  readonly type: string;
  /** Matched against the whole field path below the object. */
  readonly field: RegExp;
  readonly why: string;
}

export interface GlobalRule {
  /** Matched against the whole path. */
  readonly path: RegExp;
  readonly why: string;
}

/** Object fields only the port has. They are not the cart's state, so they are not compared. */
export const PORT_ONLY: readonly FieldRule[] = [
  {
    type: '*',
    field: /^destroyed$/,
    why: 'Marks a deleted object so JS loops over a snapshot can skip it; the cart just drops it from the table.',
  },
  {
    type: '*',
    field: /^(draws_early|is_player)$/,
    why: 'Constant type markers; the cart compares o.type instead.',
  },
  {
    type: 'platform',
    field: /^spawn_x$/,
    why: 'Where the platform spawned, for syncPlatforms (multiplayer catch-up). Never read by cart logic.',
  },
  {
    type: 'big_chest',
    field: /^draw_state$/,
    why: 'The state as of updateLate, so draw can run at any refresh rate without changing anything.',
  },
  {
    type: 'flag',
    field: /^draw_panel$/,
    why: 'The show flag as of updateLate, for the same reason as big_chest.draw_state.',
  },
  {
    type: 'orb',
    field: /^collected$/,
    why: 'Set when collected; the port deletes the orb a phase later (see PORT_OBJECT_DROPPED).',
  },
  {
    type: 'message',
    field: /^text$/,
    why: 'The port reads the text from the level in init; the cart assigns it in message.draw, so it has none until its first draw. Once it has, both are compared.',
  },
  {
    type: 'message',
    field: /^showing$/,
    why: 'Whether the player was next to the message in updateLate, for the same reason as big_chest.draw_state.',
  },
];

/** Object fields only the cart has. */
export const CART_ONLY: readonly FieldRule[] = [
  {
    type: 'message',
    field: /^off\.[xy]$/,
    why: "message.draw's cursor for laying out the text; drawing only, rebuilt every frame from 8,96.",
  },
  {
    type: 'fall_floor',
    field: /^solid$/,
    why: 'fall_floor.init sets this.solid=true, but nothing in the cart ever reads it (collision uses `solids`).',
  },
];

/**
 * Object fields the cart leaves nil (or never sets) where the port starts
 * them at 0 or false. Each is written by the cart before it is ever read, or
 * a nil read would fault in PICO-8 too.
 */
export const NIL_IS_DEFAULT: readonly FieldRule[] = [
  {
    type: 'room_title|platform|lifeup|orb',
    field: /^spr$/,
    why: 'These types have no tile, so init_object sets spr to nil and their own draw never uses it. 0 means "nothing" in the port.',
  },
  {
    type: 'spring',
    field: /^delay$/,
    why: 'Only read after break_spring sets it.',
  },
  {
    type: 'fall_floor',
    field: /^delay$/,
    why: 'Only read after break_fall_floor sets it.',
  },
  {
    type: 'message',
    field: /^(index|last)$/,
    why: 'The cart sets both in its first _draw (to 0 unless the player is already next to it).',
  },
  {
    type: 'big_chest',
    field: /^timer$/,
    why: 'Only read after the chest is opened, which sets it.',
  },
];

/** Globals where the cart's nil and the port's zero value mean the same thing. */
export const GLOBAL_NIL_IS_DEFAULT: readonly GlobalRule[] = [
  {
    path: /^(seconds|minutes)$/,
    why: 'The cart leaves these nil until begin_game; the port starts them at 0. The title screen never reads them.',
  },
  {
    path: /^new_bg$/,
    why: 'The cart only ever tests new_bg~=nil; the port keeps it as a boolean that starts false.',
  },
];

/**
 * Dead particles: the cart deletes one when t reaches 0 at the end of
 * _draw; the port deletes it a tick later, at t<0, which draws the same ten
 * frames (see World.updateLate). The port's list is compared with its t<=0
 * entries removed, which is exactly the cart's list.
 */
export const DEAD_PARTICLE_RULE = 'port dead particles with t<=0 are dropped before comparing';

/**
 * Port objects left out before comparing, because the cart has already
 * deleted them.
 *
 * The orb: the cart destroys it inside _draw and still draws it on that
 * frame, and the 10-frame freeze it sets holds that image. The port keeps it
 * in the list, not collideable, until the first tick after the freeze, which
 * draws exactly the same frames (see Orb.updateLate).
 */
export function PORT_OBJECT_DROPPED(type: string, o: object): boolean {
  return type === 'orb' && (o as { collected?: boolean }).collected === true;
}
