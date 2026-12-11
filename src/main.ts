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
  inviteFromHash,
  transportModeFromSearch,
  type ErrorDetail,
  type TransportMode,
} from './ui/overlay.ts';
import { HeightBar, type PeerClimber } from './ui/height-bar.ts';
import { bestLevel, clearRuns, loadRuns, saveRun } from './ui/runs.ts';
import { loadSettings, saveSettings, suggestName } from './ui/settings.ts';
import { TouchControls } from './ui/touch.ts';

/** Everyone but us, as the climb gauge wants them. */
function climbers(session: Session): PeerClimber[] {
  return session.roster().filter((peer) => !peer.isSelf);
}

function requireEl<T extends Element>(selector: string): T {
  const el = document.querySelector<T>(selector);
  if (!el) throw new Error(`page is missing ${selector}`);
  return el;
}

const canvas = requireEl<HTMLCanvasElement>('#screen');
const hud = requireEl<HTMLElement>('#hud');
const topbar = requireEl<HTMLElement>('#topbar');
const stage = requireEl<HTMLElement>('#stage');
const touchRoot = requireEl<HTMLElement>('#touch');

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

/**
 * How long a joiner waits to hear from a host before giving up.
 *
 * A connected transport proves only that the signalling relays answered, not
 * that anybody is in the room, and peer discovery plus ICE can take a few
 * seconds on a cold connect. So silence is ambiguous for a while - but only
 * for a while, and then it means the room is empty.
 */
const JOIN_TIMEOUT_MS = 10_000;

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
  let joinTimer: ReturnType<typeof setTimeout> | null = null;
  let attemptId = 0;
  let tickCount = 0;
  let showGhosts = true;
  let showNames = true;

  /** The solo run in progress, if any. Null in multiplayer and on the title. */
  let soloRun: { startedAt: number; maxLevel: number } | null = null;

  /**
   * Whether the room we are in (or last entered) is one we hosted. A host's
   * room stops existing when they leave, so keeping its code in the URL would
   * invite them to join themselves, while a joiner's target is probably still
   * up and is exactly what they need to retry.
   */
  let hosting = false;

  const heightBar = new HeightBar(stage, canvas);
  let bestEverLevel = bestLevel(loadRuns());

  function clearJoinTimer(): void {
    if (joinTimer !== null) clearTimeout(joinTimer);
    joinTimer = null;
  }

  function tearDownSession(): void {
    attemptId++;
    clearJoinTimer();
    for (const off of sessionUnsubs) off();
    sessionUnsubs = [];

    const oldSession = session;
    const oldTransport = transport;
    session = null;
    transport = null;

    oldSession?.stop();
    if (oldTransport) void oldTransport.leave();
  }

  function beginClimb(): void {
    world = makeWorld(assets, audio);
    world.beginGame();
    tickCount = 0;
    touch.reset();
    input.reset();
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

  function exitPlay(): void {
    finishSoloRun();
    tearDownSession();
    if (hosting) {
      updateUrlHash(null);
      hosting = false;
    }
    touch.reset();
    input.reset();
    world.titleScreen();
  }

  function failToError(detail: ErrorDetail): void {
    exitPlay();
    overlay.showError(detail);
  }

  /**
   * Back to the title, keeping the room in the URL. The code is the one thing
   * needed to try again, and wiping it turned every failure into retyping it.
   */
  function leaveToTitle(): void {
    exitPlay();
    overlay.show('title');
  }

  function startSolo(): void {
    tearDownSession();
    hosting = false;
    updateUrlHash(null);

    beginClimb();
    soloRun = { startedAt: Date.now(), maxLevel: 0 };

    overlay.show('solo');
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
    hosting = isHost;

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
      const message = err instanceof Error ? err.message : String(err);
      failToError({ title: "can't join", message, retryCode: isHost ? undefined : code });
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

    /** Starts the mountain, once we know there is a room to climb it in. */
    const beginRoom = (): void => {
      clearJoinTimer();
      beginClimb();
      soloRun = null;

      updateUrlHash(code);
      overlay.show('playing');
      overlay.setRoom(code, mode);
      overlay.setRoster(nextSession.roster());
    };

    // Whether anyone at all was found in the room. It separates "nobody is
    // there" from "somebody is there but we cannot reach them", which are the
    // same silence from here but very different things to be told.
    let sawPeer = false;

    sessionUnsubs = [
      nextSession.onRosterChange(() => {
        // Not while connecting: a roster of one behind the "joining..." panel
        // suggests a room we have not actually been let into yet.
        if (session === nextSession && overlay.inGame) overlay.setRoster(nextSession.roster());
      }),
      nextSession.onJoined(() => {
        if (session === nextSession) beginRoom();
      }),
      nextSession.onRefused((reason) => {
        // No retry offered: a mismatched version will refuse us again, and the
        // code is left in the join field either way.
        if (session === nextSession) failToError({ title: "can't join", message: reason });
      }),
      nextSession.onHostLeft(() => {
        if (session !== nextSession) return;
        failToError({
          title: 'disconnected',
          message: 'The host left the room.',
          retryCode: code,
        });
      }),
      nextTransport.onPeerJoin(() => {
        sawPeer = true;
      }),
      nextTransport.onError((err) => {
        if (transport !== nextTransport) return;
        if (err.code === 'internal') {
          console.warn('transport notice:', err);
          return;
        }
        if (err.code === 'peer-connect-failed') {
          // Never fatal: one unreachable peer is not the end of the room, and
          // while connecting the join deadline is the better judge of whether
          // anyone can be reached at all.
          overlay.setNotice(err.message);
          return;
        }
        failToError({
          title: nextSession.isJoined ? 'disconnected' : "can't join",
          message: err.message,
          retryCode: isHost ? undefined : code,
        });
      }),
    ];

    nextSession.start();

    // A host is in its own room already. A joiner waits to be answered, and
    // is never dropped into the game on the strength of a connected transport
    // alone - that is how a wrong code used to end in climbing alone.
    if (nextSession.isJoined) return;

    joinTimer = setTimeout(() => {
      joinTimer = null;
      if (session !== nextSession || nextSession.isJoined) return;
      failToError({
        title: "can't join",
        message: sawPeer
          ? `Couldn't reach the host in room ${code}. Your networks may not let you connect directly.`
          : `No one is in room ${code}. The code may be wrong, or the host may have closed their tab.`,
        retryCode: code,
      });
    }, JOIN_TIMEOUT_MS);
  }

  function toggleMute(): void {
    audio.setMuted(!audio.muted);
    settings.muted = audio.muted;
    saveSettings(settings);
    overlay.setMuted(audio.muted);
  }

  function toggleGhosts(): void {
    showGhosts = !showGhosts;
    overlay.setToggles({ ghosts: showGhosts, names: showNames });
  }

  function toggleNames(): void {
    showNames = !showNames;
    overlay.setToggles({ ghosts: showGhosts, names: showNames });
  }

  const overlay = new Overlay(stage, topbar, hud, {
    onSolo: () => startSolo(),
    onHost: (name) => {
      // Reuse the last room: a host who reloads would otherwise come back
      // under a new code, silently killing every link they had already sent.
      // Doing it silently is the point: whether this room is new or
      // the same one as last time is our business, not something to label a
      // button with. The code shows up in the room, next to the share link.
      const code = settings.room || makeRoomCode();
      settings.room = code;
      saveSettings(settings);
      void enterRoom(code, name, settings.colour, transportMode, true);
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
    onToggleMute: () => toggleMute(),
    onToggleGhosts: () => toggleGhosts(),
    onToggleNames: () => toggleNames(),
  });

  const touch = new TouchControls(
    touchRoot,
    (button, down) => input.setHeld(button, down),
    () => overlay.setTouchMode(true),
  );
  if (touch.isEnabled) overlay.setTouchMode(true);

  overlay.setName(settings.name);
  overlay.setMuted(audio.muted);
  overlay.setToggles({ ghosts: showGhosts, names: showNames });
  overlay.setRuns(loadRuns());

  const invite = inviteFromHash();
  if (invite) overlay.setInvite(invite);

  window.addEventListener('hashchange', () => {
    const next = inviteFromHash();
    if (next) overlay.setInvite(next);
  });

  window.addEventListener('pagehide', () => {
    tearDownSession();
  });

  window.addEventListener('keydown', (e) => {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (isEditableTarget(e.target)) return;

    const key = e.key.toLowerCase();

    if (key === 'm') {
      toggleMute();
      e.preventDefault();
      return;
    }

    if (!overlay.inGame) return;

    if (key === 'g') {
      toggleGhosts();
    } else if (key === 't') {
      toggleNames();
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
      touch.setVisible(overlay.inGame);
      if (overlay.inGame) {
        heightBar.set(world.levelIndex(), bestEverLevel, session ? climbers(session) : []);
      }
      overlay.setHeldButtons(overlay.inGame ? input.btnBits() : 0);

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
