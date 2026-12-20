/**
 * The original cart, running on Lua 5.4 (wasmoon) with the PICO-8 shim, as
 * the reference the port is compared against. Our own code (MIT).
 *
 * The cart's own code is loaded unchanged apart from the syntax rewrite in
 * `cart-lua.ts`. Its state is read straight from its Lua globals with
 * `__dump` (pico8-shim.lua), so the cart needs no instrumentation.
 */

import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { LuaFactory, type LuaEngine } from 'wasmoon';
import { Rng } from '../../src/engine/p8math.ts';
import type { MapData } from '../../src/game/types.ts';
import { readCartLua, translateCart } from './cart-lua.ts';

const here = dirname(fileURLToPath(import.meta.url));
const SHIM = readFileSync(resolve(here, 'pico8-shim.lua'), 'utf8');

let factory: LuaFactory | null = null;
let cartSource: string | null = null;

/** The translated cart, read once per process. */
function cartLua(): string {
  cartSource ??= translateCart(readCartLua());
  return cartSource;
}

export class CartOracle {
  private readonly lua: LuaEngine;
  private readonly tickFn: (buttons: number) => void;
  private readonly dumpFn: () => string;
  private readonly audioFn: () => string;

  private constructor(lua: LuaEngine) {
    this.lua = lua;
    this.tickFn = lua.global.get('__tick') as (buttons: number) => void;
    this.dumpFn = lua.global.get('__dump') as () => string;
    this.audioFn = lua.global.get('__take_audio') as () => string;
  }

  /**
   * Loads the cart: its top level runs (clouds and particles, drawing from
   * `seed`), but `_init` does not, so the caller decides how the run starts.
   */
  static async create(map: MapData, seed: number): Promise<CartOracle> {
    factory ??= new LuaFactory();
    const lua = await factory.createEngine();
    const rng = new Rng(seed);

    lua.global.set('__rnd', (x: number) => rng.rnd(x));
    lua.global.set('__srand', (x: number) => rng.srand(x));
    // Both sides use the host's libm, so sin/cos cannot differ in the last bit.
    lua.global.set('__host_sin', (r: number) => Math.sin(r));
    lua.global.set('__host_cos', (r: number) => Math.cos(r));
    lua.doStringSync(SHIM);

    // mget/fget read the extracted map, the same data the port uses. The
    // cart never calls mset, so a Lua copy taken once is enough.
    lua.global.set('__map_tiles', Array.from(map.tiles));
    lua.global.set('__map_flags', Array.from(map.flags));
    lua.doStringSync(`
      local tiles, flags, w, h = __map_tiles, __map_flags, ${map.width}, ${map.height}
      function mget(x, y)
        x, y = math.floor(x), math.floor(y)
        if x < 0 or y < 0 or x >= w or y >= h then return 0 end
        return tiles[y * w + x + 1]
      end
      function fget(n, f)
        local bits = flags[n + 1] or 0
        if f == nil then return bits end
        return (bits >> f) & 1 == 1
      end
    `);

    lua.doStringSync(cartLua());

    return new CartOracle(lua);
  }

  /** Runs Lua in the cart's environment, e.g. `_init()` or `load_room(3,0)`. */
  run(code: string): void {
    this.lua.doStringSync(code);
  }

  /** One frame: `_update()` then `_draw()`, with `buttons` held. */
  tick(buttons: number): void {
    this.tickFn(buttons);
  }

  /** Every value of the cart's state, as `path\tkind\tvalue` lines. */
  dump(): string {
    return this.dumpFn();
  }

  /** The sfx and music calls since the last call, one per line. */
  takeAudio(): string[] {
    const s = this.audioFn();
    return s === '' ? [] : s.split('\n');
  }

  close(): void {
    this.lua.global.close();
  }
}
