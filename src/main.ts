/**
 * Phase 1 boot: wires the engine to the browser and drives the test scene.
 *
 * Simulation state lives here and is advanced only in `update`, once per
 * 30 Hz tick. Drawing lives in src/scenes/phase1.ts and only reads state.
 * Phase 2 replaces the scene with the ported game.
 */

import { loadCartAssets } from './assets.ts';
import { Gfx, createDisplay, SCREEN_W } from './engine/gfx.ts';
import {
  Input,
  BTN_LEFT,
  BTN_RIGHT,
  BTN_UP,
  BTN_DOWN,
  BTN_JUMP,
  BTN_DASH,
} from './engine/input.ts';
import { startLoop, TICK_HZ } from './engine/loop.ts';
import { mid, Rng } from './engine/p8math.ts';
import { PAGES, drawScene, type Page, type SceneState } from './scenes/phase1.ts';

function requireEl<T extends Element>(selector: string): T {
  const el = document.querySelector<T>(selector);
  if (!el) throw new Error(`page is missing ${selector}`);
  return el;
}

const canvas = requireEl<HTMLCanvasElement>('#screen');
const hud = requireEl<HTMLElement>('#hud');
const stage = requireEl<HTMLElement>('#stage');

const BUTTONS: ReadonlyArray<readonly [number, string]> = [
  [BTN_LEFT, 'left'],
  [BTN_RIGHT, 'right'],
  [BTN_UP, 'up'],
  [BTN_DOWN, 'down'],
  [BTN_JUMP, 'jump'],
  [BTN_DASH, 'dash'],
];

async function boot(): Promise<void> {
  const assets = await loadCartAssets();
  const gfx = new Gfx(assets);
  const { ctx } = createDisplay(canvas, stage);
  const input = new Input();
  input.attach(window);
  const rng = new Rng(1);

  let page: Page = 'map';
  let frames = 0;
  let shake = 0;
  let shakeX = 0;
  let shakeY = 0;
  const log: string[] = [];

  // Hair chain for the palette page: five blobs that trail the sprite.
  const hair = Array.from({ length: 5 }, (_, i) => ({
    x: 64,
    y: 64,
    size: Math.max(1, Math.min(2, 3 - i)),
  }));
  let heroX = 60;
  let heroY = 60;
  let heroFlip = false;
  let djump = 1;

  window.addEventListener('keydown', (e) => {
    const n = Number.parseInt(e.key, 10);
    if (Number.isInteger(n) && n >= 1 && n <= PAGES.length) {
      page = PAGES[n - 1];
      log.length = 0;
      e.preventDefault();
    }
  });

  function update(): void {
    input.update();
    frames++;

    for (const [button, name] of BUTTONS) {
      if (input.btnp(button)) {
        log.push(`${frames} ${name} @${input.heldFrames(button)}`);
      }
    }
    while (log.length > 8) log.shift();

    const dx = (input.btn(BTN_RIGHT) ? 1 : 0) - (input.btn(BTN_LEFT) ? 1 : 0);
    const dy = (input.btn(BTN_DOWN) ? 1 : 0) - (input.btn(BTN_UP) ? 1 : 0);
    if (dx !== 0) heroFlip = dx < 0;
    heroX = mid(0, heroX + dx * 2, SCREEN_W - 8);
    heroY = mid(10, heroY + dy * 2, SCREEN_W - 20);
    if (input.btnp(BTN_JUMP)) djump = (djump + 1) % 3;
    if (input.btnp(BTN_DASH)) shake = 8;

    // port of: draw_hair - each blob eases towards the one in front of it.
    let lastX = heroX + 4 - (heroFlip ? -1 : 1) * 2;
    let lastY = heroY + (input.btn(BTN_DOWN) ? 4 : 3);
    for (const h of hair) {
      h.x += (lastX - h.x) / 1.5;
      h.y += (lastY + 0.5 - h.y) / 1.5;
      lastX = h.x;
      lastY = h.y;
    }

    // The cart shakes the screen by nudging the camera; same idea here.
    if (shake > 0) {
      shake--;
      shakeX = -2 + rng.rnd(5);
      shakeY = -2 + rng.rnd(5);
    } else {
      shakeX = 0;
      shakeY = 0;
    }
  }

  function render(): void {
    const state: SceneState = {
      page,
      frames,
      shakeX,
      shakeY,
      hair,
      heroX,
      heroY,
      heroFlip,
      djump,
      bits: input.btnBits(),
      log,
      buttons: BUTTONS.map(([button, name]) => ({
        name,
        down: input.btn(button),
        heldFrames: input.heldFrames(button),
        pressed: input.btnp(button),
      })),
    };

    drawScene(gfx, state);
    gfx.present(ctx);

    hud.innerHTML =
      `<b>${PAGES.indexOf(page) + 1}. ${page}</b>   ` +
      PAGES.map((p, i) => (p === page ? `[${i + 1}]` : `${i + 1}`)).join(' ') +
      `\narrows + Z/C jump + X/V dash · ${TICK_HZ} Hz · tick ${frames}`;
  }

  startLoop({ update, render });
}

boot().catch((err: unknown) => {
  const message = err instanceof Error ? err.message : String(err);
  hud.innerHTML = `<b>failed to start</b>\n${message}`;
  console.error(err);
});
