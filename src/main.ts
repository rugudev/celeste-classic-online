/**
 * Boot and screen router.
 *
 * Loads the cart assets, runs the PICO-8 simulation loop at a fixed 30 Hz, and
 * switches between the title overlay, connecting state, live multiplayer free
 * play (Phase 4 lobby), and disconnect/error screens.
 */

import { loadCartAssets, type CartAssets } from './assets.ts';
import { Pico8Audio } from './engine/audio.ts';
import { Gfx, createDisplay } from './engine/gfx.ts';
import { Input, isEditableTarget } from './engine/input.ts';
import { startLoop } from './engine/loop.ts';
import { SUMMIT_LEVEL } from './game/constants.ts';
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
import { HeightBar } from './ui/height-bar.ts';
import { bestLevel, clearRuns, loadRuns, saveRun } from './ui/runs.ts';
import { loadSettings, saveSettings, suggestName } from './ui/settings.ts';

function requireEl<T extends Element>(selector: string): T {
  const el = document.querySelector<T>(selector);
  if (!el) throw new Error(`page is missing ${selector}`);
  return el;
}

const canvas = requireEl<HTMLCanvasElement>('#screen');
const hud = requireEl<HTMLElement>('#hud');
const stage = requireEl<HTMLElement>('#stage');

function makeWorld(assets: CartAssets, audio: Pico8Audio): World {
  return new World(
    {
      tiles: assets.tiles,
      flags: assets.flags,
      width: assets.mapWidth,
      height: assets.mapHeight,
    },
    { ...CART_TYPES, seed: Math.floor(Math.random() * 0x7fffffff), audio },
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

  // Decided once at boot: players are never offered the local-tabs transport.
  const transportMode = transportModeFromSearch();

  const settings = loadSettings();
  if (!settings.name) settings.name = suggestName();
  // Write back unconditionally: `loadSettings` fills in anything missing - the
  // auto-assigned colour in particular - and it should stay put from now on.
  saveSettings(settings);

  const audio = new Pico8Audio(assets.audio, { muted: settings.muted });
  // Browsers block audio until the page has been interacted with.
  audio.attach(window);

  let world = makeWorld(assets, audio);
  let session: Session | null = null;
  let transport: Transport | null = null;
  let sessionUnsubs: Unsubscribe[] = [];
  let attemptId = 0;
  let tickCount = 0;
  let showGhosts = true;
  let showNames = true;

  /** The solo run in progress, if any. Null in multiplayer and on the title. */
  let soloRun: { startedAt: number; maxLevel: number } | null = null;

  const heightBar = new HeightBar(stage);
  let bestEverLevel = bestLevel(loadRuns());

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

  /**
   * Files the run in progress. Called when the summit is reached and again on
   * the way out, whichever comes first; the second call is a no-op because
   * `soloRun` is cleared here.
   */
  function finishSoloRun(): void {
    const run = soloRun;
    if (!run) return;
    soloRun = null;

    const completed = world.levelIndex() === SUMMIT_LEVEL;
    const level = completed ? SUMMIT_LEVEL : run.maxLevel;
    const seconds = world.minutes * 60 + world.seconds;

    // Quitting straight back out is not a run worth remembering.
    if (!completed && level === 0 && world.deaths === 0 && seconds === 0) return;

    const runs = saveRun({
      startedAt: run.startedAt,
      seconds,
      deaths: world.deaths,
      berries: world.fruitCount(),
      level,
      completed,
    });
    bestEverLevel = bestLevel(runs);
    overlay.setRuns(runs);
  }

  function failToError(message: string): void {
    finishSoloRun();
    tearDownSession();
    updateUrlHash(null);
    input.reset();
    world.titleScreen();
    overlay.show('error', message);
  }

  function leaveToTitle(): void {
    finishSoloRun();
    tearDownSession();
    updateUrlHash(null);
    input.reset();
    world.titleScreen();
    overlay.show('title');
  }

  function startSolo(): void {
    tearDownSession();
    updateUrlHash(null);

    world = makeWorld(assets, audio);
    world.beginGame();
    tickCount = 0;
    input.reset();
    soloRun = { startedAt: Date.now(), maxLevel: 0 };

    overlay.show('solo');
    overlay.setSolo();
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
    settings.name = name;
    saveSettings(settings);
    overlay.setName(name);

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
        if (session === nextSession) failToError(reason);
      }),
      nextSession.onHostLeft(() => {
        if (session === nextSession) failToError('The host left the room.');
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
        failToError(err.message);
      }),
    ];

    world = makeWorld(assets, audio);
    world.beginGame();
    tickCount = 0;
    input.reset();
    soloRun = null;

    nextSession.start();
    updateUrlHash(code);
    overlay.show('playing');
    overlay.setRoom(code, mode);
    overlay.setRoster(nextSession.roster());
  }

  const overlay = new Overlay(stage, hud, {
    onSolo: () => startSolo(),
    onHost: (name) => {
      void enterRoom(makeRoomCode(), name, settings.colour, transportMode, true);
    },
    onJoin: (code, name) => {
      void enterRoom(code, name, settings.colour, transportMode, false);
    },
    onLeave: () => leaveToTitle(),
    onClearRuns: () => {
      clearRuns();
      bestEverLevel = 0;
      overlay.setRuns([]);
    },
    onNameChange: (name) => {
      settings.name = name;
      saveSettings(settings);
      session?.setIdentity(name, settings.colour);
    },
  });

  overlay.setName(settings.name);
  overlay.setMuted(audio.muted);
  overlay.setRuns(loadRuns());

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
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (isEditableTarget(e.target)) return;

    const key = e.key.toLowerCase();

    if (key === 'm') {
      audio.setMuted(!audio.muted);
      settings.muted = audio.muted;
      saveSettings(settings);
      overlay.setMuted(audio.muted);
      e.preventDefault();
      return;
    }

    if (!overlay.inGame) return;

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
      if (overlay.inGame) {
        input.update();
        world.update(input);
        session?.tick(world, tickCount);
        tickCount++;

        if (soloRun) {
          const level = world.levelIndex();
          // Level 31 is the cart's own title screen, which is not progress.
          if (level <= SUMMIT_LEVEL) soloRun.maxLevel = Math.max(soloRun.maxLevel, level);
          // The cart's clock stops at the summit, so file the run on arrival.
          if (level === SUMMIT_LEVEL) finishSoloRun();
        }
      } else {
        world.update(NO_INPUT);
      }
    },

    render: () => {
      const now = performance.now();
      session?.sample(now);

      heightBar.setVisible(overlay.inGame);
      if (overlay.inGame) heightBar.set(world.levelIndex(), bestEverLevel);

      world.draw(gfx);
      if (overlay.inGame && !world.isFrozen && showGhosts && session) {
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
