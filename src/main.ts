/**
 * Boot and screen router.
 *
 * Loads the cart assets, runs the PICO-8 simulation loop at a fixed 30 Hz, and
 * switches between the title overlay, connecting state, live multiplayer free
 * play (Phase 4 lobby), and disconnect/error screens.
 */

import { loadCartAssets, type CartAssets } from './assets.ts';
import { Gfx, createDisplay } from './engine/gfx.ts';
import { Input } from './engine/input.ts';
import { startLoop } from './engine/loop.ts';
import { CART_TYPES } from './game/objects/index.ts';
import { NO_INPUT } from './game/types.ts';
import { World } from './game/world.ts';
import { drawGhosts } from './ghosts/render.ts';
import { BroadcastTransport } from './net/broadcast.ts';
import { Session } from './net/session.ts';
import { makeRoomCode, type Transport, type Unsubscribe } from './net/transport.ts';
import { TrysteroTransport } from './net/trystero.ts';
import {
  Overlay,
  roomCodeFromHash,
  transportModeFromSearch,
  type TransportMode,
} from './ui/overlay.ts';
import { loadSettings, saveSettings, suggestName } from './ui/settings.ts';

function requireEl<T extends Element>(selector: string): T {
  const el = document.querySelector<T>(selector);
  if (!el) throw new Error(`page is missing ${selector}`);
  return el;
}

const canvas = requireEl<HTMLCanvasElement>('#screen');
const hud = requireEl<HTMLElement>('#hud');
const stage = requireEl<HTMLElement>('#stage');

function makeWorld(assets: CartAssets): World {
  return new World(
    {
      tiles: assets.tiles,
      flags: assets.flags,
      width: assets.mapWidth,
      height: assets.mapHeight,
    },
    { ...CART_TYPES, seed: Math.floor(Math.random() * 0x7fffffff) },
  );
}

function makeTransport(mode: TransportMode): Transport {
  return mode === 'broadcast' ? new BroadcastTransport() : new TrysteroTransport();
}

function updateUrlHash(code: string | null): void {
  try {
    const base = `${location.pathname}${location.search}`;
    history.replaceState(null, '', code ? `${base}#room=${code}` : base);
  } catch {
    // Some sandboxed contexts disallow replaceState; the hash is convenience only.
  }
}

async function boot(): Promise<void> {
  const assets = await loadCartAssets();
  const gfx = new Gfx(assets);
  const { ctx } = createDisplay(canvas, stage);

  const input = new Input();
  input.attach(window);

  let world = makeWorld(assets);
  let session: Session | null = null;
  let transport: Transport | null = null;
  let sessionUnsubs: Unsubscribe[] = [];
  let attemptId = 0;
  let tickCount = 0;
  let showGhosts = true;
  let showNames = true;

  const settings = loadSettings();
  if (!settings.name) {
    settings.name = suggestName();
    saveSettings(settings);
  }

  function tearDownSession(): void {
    attemptId++;
    for (const off of sessionUnsubs) off();
    sessionUnsubs = [];

    const oldSession = session;
    const oldTransport = transport;
    session = null;
    transport = null;

    oldSession?.stop();
    if (oldTransport) void oldTransport.leave();
  }

  async function enterRoom(
    code: string,
    rawName: string,
    colour: number,
    mode: TransportMode,
    isHost: boolean,
  ): Promise<void> {
    tearDownSession();
    const myAttempt = attemptId;

    const name = rawName.trim() || suggestName();
    saveSettings({ name, colour });
    overlay.setIdentity(name, colour);

    overlay.show('connecting', isHost ? `creating room ${code}...` : `joining room ${code}...`);

    const nextTransport = makeTransport(mode);
    transport = nextTransport;

    try {
      await nextTransport.join(code);
    } catch (err: unknown) {
      if (myAttempt !== attemptId) return;
      tearDownSession();
      const message = err instanceof Error ? err.message : String(err);
      overlay.show('error', message);
      return;
    }

    // User cancelled while we were still connecting.
    if (myAttempt !== attemptId) {
      void nextTransport.leave();
      return;
    }

    const nextSession = new Session({
      transport: nextTransport,
      name,
      colour,
      isHost,
    });
    session = nextSession;

    sessionUnsubs = [
      nextSession.onRosterChange(() => {
        if (session === nextSession) overlay.setRoster(nextSession.roster());
      }),
      nextSession.onRefused((reason) => {
        if (session !== nextSession) return;
        tearDownSession();
        updateUrlHash(null);
        world.titleScreen();
        overlay.show('error', reason);
      }),
      nextSession.onHostLeft(() => {
        if (session !== nextSession) return;
        tearDownSession();
        updateUrlHash(null);
        world.titleScreen();
        overlay.show('error', 'The host left the room.');
      }),
      nextTransport.onError((err) => {
        if (transport !== nextTransport) return;
        if (err.code === 'internal') {
          console.warn('transport notice:', err);
          return;
        }
        if (err.code === 'peer-connect-failed') {
          overlay.setNotice(err.message);
          return;
        }
        tearDownSession();
        updateUrlHash(null);
        world.titleScreen();
        overlay.show('error', err.message);
      }),
    ];

    world = makeWorld(assets);
    world.beginGame();
    tickCount = 0;
    input.reset();

    nextSession.start();
    updateUrlHash(code);
    overlay.show('playing');
    overlay.setRoom(code, mode);
    overlay.setRoster(nextSession.roster());
  }

  function leaveToTitle(): void {
    tearDownSession();
    updateUrlHash(null);
    input.reset();
    world.titleScreen();
    overlay.show('title');
  }

  const overlay = new Overlay(stage, hud, {
    onHost: (name, colour, mode) => {
      void enterRoom(makeRoomCode(), name, colour, mode, true);
    },
    onJoin: (code, name, colour, mode) => {
      void enterRoom(code, name, colour, mode, false);
    },
    onLeave: () => leaveToTitle(),
    onIdentityChange: (name, colour) => {
      saveSettings({ name, colour });
      session?.setIdentity(name, colour);
    },
  });

  overlay.setIdentity(settings.name, settings.colour);
  overlay.setMode(transportModeFromSearch());

  const initialCode = roomCodeFromHash();
  if (initialCode) overlay.setCode(initialCode);

  window.addEventListener('hashchange', () => {
    if (overlay.current !== 'title') return;
    const code = roomCodeFromHash();
    if (code) overlay.setCode(code);
  });

  window.addEventListener('pagehide', () => {
    tearDownSession();
  });

  window.addEventListener('keydown', (e) => {
    if (overlay.current !== 'playing') return;
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const target = e.target as { tagName?: string; isContentEditable?: boolean } | null;
    if (target?.isContentEditable) return;
    const tag = target?.tagName?.toUpperCase();
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;

    const key = e.key.toLowerCase();
    if (key === 'g') {
      showGhosts = !showGhosts;
    } else if (key === 't') {
      showNames = !showNames;
    } else {
      return;
    }
    e.preventDefault();
  });

  startLoop({
    update: () => {
      if (overlay.current === 'playing') {
        input.update();
        world.update(input);
        session?.tick(world, tickCount);
        tickCount++;
      } else {
        world.update(NO_INPUT);
      }
    },

    render: () => {
      const now = performance.now();
      session?.sample(now);

      world.draw(gfx);
      if (overlay.current === 'playing' && showGhosts && session) {
        drawGhosts(gfx, session.visibleGhosts(), world.levelIndex(), { showName: showNames });
      }
      gfx.present(ctx);
    },
  });
}

boot().catch((err: unknown) => {
  const message = err instanceof Error ? err.message : String(err);
  hud.textContent = `failed to start: ${message}`;
  console.error(err);
});
