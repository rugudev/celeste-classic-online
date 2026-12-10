/**
 * Boot: loads the cart assets, builds a World, and runs it at a fixed 30 Hz
 * while rendering every animation frame.
 *
 * Phase 4 puts the lobby UI in front of this; for now it goes straight into
 * the game, starting on the cart's own title screen.
 */

import { loadCartAssets } from './assets.ts';
import { Gfx, createDisplay } from './engine/gfx.ts';
import { Input } from './engine/input.ts';
import { startLoop } from './engine/loop.ts';
import { CART_TYPES } from './game/objects/index.ts';
import { World } from './game/world.ts';

function requireEl<T extends Element>(selector: string): T {
  const el = document.querySelector<T>(selector);
  if (!el) throw new Error(`page is missing ${selector}`);
  return el;
}

const canvas = requireEl<HTMLCanvasElement>('#screen');
const hud = requireEl<HTMLElement>('#hud');
const stage = requireEl<HTMLElement>('#stage');

async function boot(): Promise<void> {
  const assets = await loadCartAssets();
  const gfx = new Gfx(assets);
  const { ctx } = createDisplay(canvas, stage);

  const input = new Input();
  input.attach(window);

  const world = new World(
    {
      tiles: assets.tiles,
      flags: assets.flags,
      width: assets.mapWidth,
      height: assets.mapHeight,
    },
    { ...CART_TYPES, seed: Math.floor(Math.random() * 0x7fffffff) },
  );

  hud.innerHTML =
    '<b>arrows</b> move · <b>Z / C</b> jump · <b>X / V</b> dash\n' + 'press jump or dash to start';

  startLoop({
    update: () => {
      input.update();
      world.update(input);
    },
    render: () => {
      world.draw(gfx);
      gfx.present(ctx);
    },
  });
}

boot().catch((err: unknown) => {
  const message = err instanceof Error ? err.message : String(err);
  hud.innerHTML = `<b>failed to start</b>\n${message}`;
  console.error(err);
});
