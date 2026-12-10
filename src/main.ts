/**
 * Boot: loads the cart assets, builds a World, and runs it at a fixed 30 Hz
 * while rendering every animation frame.
 *
 * Phase 3 adds the ghost pipeline, driven locally: record your own run, then
 * race it. The recording is fed back through the same snapshot buffer a real
 * peer will use in Phase 4, optionally over a deliberately bad simulated
 * link, so smoothness can be judged before any networking exists.
 */

import { loadCartAssets } from './assets.ts';
import { Gfx, createDisplay } from './engine/gfx.ts';
import { Input } from './engine/input.ts';
import { startLoop } from './engine/loop.ts';
import { CART_TYPES } from './game/objects/index.ts';
import { World } from './game/world.ts';
import { SnapshotBuffer } from './ghosts/interp.ts';
import {
  createGhost,
  drawGhosts,
  ghostColour,
  resetGhostHair,
  updateGhostHair,
} from './ghosts/render.ts';
import { BAD_LINK, GhostRecorder, PERFECT_LINK, ReplaySender } from './ghosts/replay.ts';

function requireEl<T extends Element>(selector: string): T {
  const el = document.querySelector<T>(selector);
  if (!el) throw new Error(`page is missing ${selector}`);
  return el;
}

const canvas = requireEl<HTMLCanvasElement>('#screen');
const hud = requireEl<HTMLElement>('#hud');
const stage = requireEl<HTMLElement>('#stage');

const LINKS = [
  { name: 'perfect', link: PERFECT_LINK },
  { name: 'bad (80ms +-60, 15% loss)', link: BAD_LINK },
] as const;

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

  const recorder = new GhostRecorder();
  const buffer = new SnapshotBuffer();
  const ghost = createGhost('replay', 'you', ghostColour(0));
  let sender: ReplaySender | null = null;
  let linkIndex = 0;
  let showGhost = true;
  let showNames = true;

  function startPlayback(): void {
    const run = recorder.take();
    if (run.length === 0) return;
    sender = new ReplaySender(run, buffer, { link: LINKS[linkIndex].link });
    sender.start(performance.now());
  }

  window.addEventListener('keydown', (e) => {
    const key = e.key.toLowerCase();
    if (key === 'r') {
      if (recorder.recording) {
        recorder.stop();
        startPlayback();
      } else {
        sender?.stop();
        sender = null;
        buffer.clear();
        ghost.state = null;
        recorder.start();
      }
    } else if (key === 'g') {
      showGhost = !showGhost;
    } else if (key === 'n') {
      linkIndex = (linkIndex + 1) % LINKS.length;
      if (sender) sender.link = { ...LINKS[linkIndex].link };
    } else if (key === 't') {
      showNames = !showNames;
    } else {
      return;
    }
    e.preventDefault();
  });

  startLoop({
    update: () => {
      input.update();
      world.update(input);
      recorder.capture(world);
      // Hair is an easing filter, so it advances per tick, never per frame.
      updateGhostHair(ghost);
    },

    render: () => {
      const now = performance.now();
      sender?.update(now);

      const previous = ghost.state;
      ghost.state = showGhost ? buffer.sample(now) : null;
      // A cut rather than a slide also means the hair must not trail across
      // the screen behind it.
      if (ghost.state && previous) {
        const jumped =
          previous.room !== ghost.state.room ||
          Math.abs(previous.x - ghost.state.x) > 24 ||
          Math.abs(previous.y - ghost.state.y) > 24;
        if (jumped) resetGhostHair(ghost);
      } else if (ghost.state && !previous) {
        resetGhostHair(ghost);
      }

      world.draw(gfx);
      if (showGhost) drawGhosts(gfx, [ghost], world.levelIndex(), { showName: showNames });
      gfx.present(ctx);

      hud.innerHTML = describe();
    },
  });

  function describe(): string {
    const controls =
      '<b>arrows</b> move · <b>Z/C</b> jump · <b>X/V</b> dash\n' +
      '<b>R</b> record / race it · <b>G</b> ghost · <b>N</b> link · <b>T</b> name tags';

    if (recorder.recording) {
      return `${controls}\n<b>recording</b> ${(recorder.durationMs / 1000).toFixed(1)}s — press R to race it`;
    }
    if (!sender) {
      return `${controls}\nno ghost yet — press R, play a bit, press R again`;
    }
    const { sent, dropped, late } = sender.stats;
    const lossPct = sent > 0 ? ((dropped / sent) * 100).toFixed(0) : '0';
    return (
      `${controls}\n` +
      `ghost ${showGhost ? 'on' : 'off'} · link ${LINKS[linkIndex].name}\n` +
      `sent ${sent} · lost ${dropped} (${lossPct}%) · late ${late} · buffered ${buffer.size}`
    );
  }
}

boot().catch((err: unknown) => {
  const message = err instanceof Error ? err.message : String(err);
  hud.innerHTML = `<b>failed to start</b>\n${message}`;
  console.error(err);
});
