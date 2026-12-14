/**
 * Boot and screen router.
 *
 * Loads the cart assets, runs the PICO-8 simulation loop at a fixed 30 Hz, and
 * switches between the title overlay, connecting state, live multiplayer free
 * play (Phase 4 lobby), and disconnect/error screens.
 */

import { loadCartAssets } from './assets.ts';
import { Pico8Audio } from './engine/audio.ts';
import { Gfx, SCREEN_W, createDisplay } from './engine/gfx.ts';
import { BackdropCanvas, type Box } from './ui/backdrop.ts';
import { Input, isEditableTarget } from './engine/input.ts';
import { startLoop } from './engine/loop.ts';
import { SUMMIT_LEVEL } from './game/constants.ts';
import { CART_TYPES } from './game/objects/index.ts';
import { NO_INPUT, type MapData } from './game/types.ts';
import { World } from './game/world.ts';
import { GHOST_COLOURS, drawGhosts, ghostOpacityStencil } from './ghosts/render.ts';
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
import { Attract, RACER_COLOURS } from './ui/attract.ts';
import { parseLevelList, RouteRecorder } from './ui/recorder.ts';
import { loadRoutes, preferRoutes } from './ui/routes.ts';
import { HeightBar, type PeerClimber } from './ui/height-bar.ts';
import { bestLevel, loadRuns, saveRun } from './ui/runs.ts';
import { loadSettings, saveSettings, suggestName, type Preferences } from './ui/settings.ts';
import { SettingsMenu, type MenuContext } from './ui/settings-menu.ts';
import { TouchControls } from './ui/touch.ts';
import { buildTutorialMap, LESSON_COUNT, TUTORIAL_TYPES } from './tutorial/index.ts';

/** Everyone but us, as the climb gauge wants them. */
function climbers(session: Session): PeerClimber[] {
  return session.roster().filter((peer) => !peer.isSelf);
}

/**
 * The title race's other climbers, so the gauge shows the whole pack and not
 * just the one the screen follows. Nameless: they are nobody in particular.
 */
function attractClimbers(attract: Attract): PeerClimber[] {
  return attract.racers.map((racer, i) => ({
    id: `racer${i}`,
    name: '',
    // The gauge takes an index into GHOST_COLOURS, while RACER_COLOURS holds the
    // colours themselves, so look each one up rather than trusting them to line up.
    colour: Math.max(0, GHOST_COLOURS.indexOf(RACER_COLOURS[i])),
    // Their plain level, not `inPlay`: a racer is out of play through every
    // room's spawn, and blinking the pack off the gauge every few seconds reads
    // far worse than showing where they are about to land.
    level: racer.level,
  }));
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
const workspace = requireEl<HTMLElement>('#workspace');
const gameArea = requireEl<HTMLElement>('#game-area');
const canvasCol = requireEl<HTMLElement>('#canvas-col');
const touchRoot = requireEl<HTMLElement>('#touch');

function makeWorld(map: MapData, audio: Pico8Audio): World {
  return new World(map, { ...CART_TYPES, seed: Math.floor(Math.random() * 0x7fffffff), audio });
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

/** From this window width landing and gameplay lay out in two columns (style.css). */
const WIDE_LANDING = 1100;
/** Desktop gameplay layout metrics (must match style.css). */
const CONSOLE_WIDTH = 368;
const CONSOLE_GAP = 28;
const MOUNTAIN_GAP = 24;
const STAGE_PAD_X = 48;
/** Reserve room for at least the 112px mountain gauge beside the wide game screen. */
const MOUNTAIN_MIN_RESERVE = 136;
/** Room below the wide game screen for the keycap controls hint and padding. */
const GAME_CHROME_H = 56;

function updateUrlHash(code: string | null): void {
  try {
    const base = `${location.pathname}${location.search}`;
    history.replaceState(null, '', code ? `${base}#room=${code}` : base);
  } catch {
    // Some sandboxed contexts disallow replaceState; the hash is convenience only.
  }
}

async function boot(): Promise<void> {
  const assetBase = `${import.meta.env.BASE_URL}assets/`;
  const [assets, recordedRoutes, searchedRoutes] = await Promise.all([
    loadCartAssets(),
    loadRoutes(`${assetBase}routes.json`),
    loadRoutes(`${assetBase}routes-searched.json`),
  ]);
  // People's play, with the search's routes only where nobody has recorded
  // a room yet. `?race=searched` shows the search's instead, to compare.
  const routes =
    new URLSearchParams(location.search).get('race') === 'searched'
      ? preferRoutes(searchedRoutes, recordedRoutes)
      : preferRoutes(recordedRoutes, searchedRoutes);
  const gfx = new Gfx(assets);
  // On a wide window both landing and gameplay lay out in two columns. The
  // canvas yields an integer scale step if it would otherwise crowd its
  // companion card or the mountain beside it.
  let landingWide = false;
  let gameWide = false;
  /** Last published `--content-left`, so the topbar is only restyled on change. */
  let contentLeft = -1;
  /** Last published `--slot-right`, for the same reason. */
  let slotRight = -1;
  const { ctx, resize } = createDisplay(canvas, stage, () => {
    if (!landingWide && !gameWide) return null;
    // One rule for both wide screens, and the console's column always counted:
    // landing has no console yet and a collapsed one leaves a handle in its
    // place, so the canvas is this size throughout and never resizes.
    return Math.min(
      stage.clientWidth - STAGE_PAD_X - (CONSOLE_WIDTH + CONSOLE_GAP) - MOUNTAIN_MIN_RESERVE,
      stage.clientHeight - GAME_CHROME_H,
    );
  });
  const backdrop = new BackdropCanvas(stage);

  const input = new Input();
  input.attach(window);

  // Decided once at boot: players are never offered the local-tabs transport.
  const transportMode = transportModeFromSearch();

  const settings = loadSettings();
  if (!settings.name) settings.name = suggestName();
  // Write back unconditionally: `loadSettings` fills in anything missing - the
  // auto-assigned colour in particular - and it should stay put from now on.
  saveSettings(settings);

  // Set once the overlay exists: the audio is built before it, and can report
  // a change the moment it is attached.
  let showSoundState: (() => void) | null = null;
  const audio = new Pico8Audio(assets.audio, {
    muted: settings.muted,
    volume: settings.volume,
    onStateChange: () => showSoundState?.(),
  });
  // Tries straight away, and waits for a gesture if the browser says no.
  audio.attach(window);

  const cartMap: MapData = {
    tiles: assets.tiles,
    flags: assets.flags,
    width: assets.mapWidth,
    height: assets.mapHeight,
  };
  let world = makeWorld(cartMap, audio);
  /** The tutorial's rooms: the cart's tiles, a course of our own. */
  const tutorialMap = buildTutorialMap(assets.flags);
  /** Whether `world` is the tutorial rather than the mountain. */
  let inTutorial = false;
  /**
   * The race that plays itself behind the title screens. Without routes the
   * cart's own title screen shows there instead, as it always did.
   */
  const attract = Attract.hasRoutes(routes) ? new Attract(cartMap, routes) : null;

  /**
   * Development only: `?record=21` plays rooms to record routes for the
   * title screen's race (see `recorder.ts`). Never reachable in a build.
   */
  const recordList = import.meta.env.DEV
    ? parseLevelList(new URLSearchParams(location.search).get('record') ?? '')
    : [];
  let recorder = recordList.length > 0 ? new RouteRecorder(cartMap, recordList) : null;
  // It plays unless turned off in the settings menu.
  attract?.holdStill(!settings.titleRace);
  attract?.showHints(settings.roomHints);
  let session: Session | null = null;
  let transport: Transport | null = null;
  let sessionUnsubs: Unsubscribe[] = [];
  let joinTimer: ReturnType<typeof setTimeout> | null = null;
  let attemptId = 0;
  let tickCount = 0;
  /** The solo run in progress, if any. Null in multiplayer and on the title. */
  let soloRun: { startedAt: number; maxLevel: number } | null = null;

  /**
   * Whether the room we are in (or last entered) is one we hosted. A host's
   * room stops existing when they leave, so keeping its code in the URL would
   * invite them to join themselves, while a joiner's target is probably still
   * up and is exactly what they need to retry.
   */
  let hosting = false;

  const heightBar = new HeightBar(stage, canvas, gameArea);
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

  function resetControls(): void {
    touch.reset();
    input.reset();
  }

  function beginClimb(): void {
    inTutorial = false;
    overlay.setLesson(null);
    world = makeWorld(cartMap, audio);
    world.beginGame();
    tickCount = 0;
    resetControls();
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
    overlay.setBestAltitude(bestEverLevel);
  }

  function exitPlay(): void {
    if (recorder) finishRecording();
    finishSoloRun();
    tearDownSession();
    if (hosting) {
      updateUrlHash(null);
      hosting = false;
    }
    menu.close();
    resetControls();
    if (inTutorial) {
      // The tutorial's map has no title screen of its own: back to the cart.
      inTutorial = false;
      overlay.setLesson(null);
      world = makeWorld(cartMap, audio);
    } else {
      world.titleScreen();
    }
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

  /** The course that teaches the climb, one skill a room. Solo, never filed. */
  function startTutorial(): void {
    tearDownSession();
    hosting = false;
    updateUrlHash(null);

    world = new World(tutorialMap, {
      ...TUTORIAL_TYPES,
      seed: Math.floor(Math.random() * 0x7fffffff),
      audio,
    });
    world.beginGame();
    inTutorial = true;
    tickCount = 0;
    resetControls();
    overlay.setLesson(1, LESSON_COUNT);
    overlay.show('solo');
  }

  /** Called once the last lesson's room has been left through the top. */
  function finishTutorial(): void {
    const deaths = world.deaths;
    exitPlay();
    overlay.showLearned(deaths);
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
      nextSession.onChat((event) => {
        if (session === nextSession && overlay.inGame) overlay.addChat(event);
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
        });
      }),
      nextTransport.onPeerJoin(() => {
        sawPeer = true;
      }),
      nextTransport.onError((err) => {
        if (transport !== nextTransport) return;
        // Neither of these is fatal, so neither is worth a line of UI. A failed
        // peer connection is routinely wrong as well as harmless: a peer that
        // fails one attempt often connects on the next, and the notice has no
        // way to take itself back, so it sits there beside a player who is
        // plainly in the room, chatting. While connecting, the join deadline is
        // the better judge of whether anyone can be reached at all.
        if (err.code === 'internal' || err.code === 'peer-connect-failed') {
          console.warn('transport notice:', err);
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

  /** Applies, saves and shows a change to the player's preferences. */
  function applyPreferences(patch: Partial<Preferences>): void {
    Object.assign(settings, patch);
    if (patch.muted !== undefined) {
      audio.setMuted(settings.muted);
      overlay.setMuted(settings.muted);
    }
    if (patch.volume !== undefined) audio.setVolume(settings.volume);
    if (patch.titleRace !== undefined) attract?.holdStill(!settings.titleRace);
    if (patch.roomHints !== undefined) attract?.showHints(settings.roomHints);
    saveSettings(settings);
    menu.sync(settings);
    overlay.syncPreferences(settings);
  }

  function toggleMute(): void {
    applyPreferences({ muted: !settings.muted });
  }

  /** Where the menu can be opened from: wherever there is a game or a menu. */
  function menuContext(): MenuContext | null {
    switch (overlay.current) {
      case 'title':
      case 'invite':
        return 'title';
      case 'solo':
        return 'solo';
      case 'playing':
        return 'room';
      default:
        return null;
    }
  }

  /**
   * Keys and touches held when the menu opens or closes are dropped, so that
   * nothing pressed to work the menu carries on into the game, or back again.
   */
  function openSettings(): void {
    const context = menuContext();
    if (!context) return;
    resetControls();
    menu.open(settings, context);
  }

  function closeSettings(): void {
    if (!menu.isOpen) return;
    menu.close();
    resetControls();
  }

  const overlay = new Overlay(
    stage,
    workspace,
    canvasCol,
    topbar,
    hud,
    {
      onSolo: () => startSolo(),
      onTutorial: () => startTutorial(),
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
      onNameChange: (name) => {
        settings.name = name;
        saveSettings(settings);
        session?.setIdentity(name, settings.colour);
      },
      onToggleMute: () => toggleMute(),
      onOpenSettings: () => (menu.isOpen ? closeSettings() : openSettings()),
      onPreferencesChange: (patch) => applyPreferences(patch),
      onLayoutChange: () => layoutStage(),
      onSendChat: (text) => session?.sendChat(text) ?? false,
      onChatFocus: () => resetControls(),
    },
    assets.sprites,
  );

  const menu = new SettingsMenu(stage, {
    onChange: (patch) => applyPreferences(patch),
    onClose: () => closeSettings(),
  });

  const touch = new TouchControls(
    touchRoot,
    (button, down) => input.setHeld(button, down),
    () => overlay.setTouchMode(true),
  );

  overlay.setName(settings.name);
  overlay.setMuted(audio.muted);
  showSoundState = (): void => {
    overlay.setMuted(audio.muted);
    overlay.setSoundBlocked(audio.blocked);
  };
  showSoundState();
  overlay.syncPreferences(settings);
  overlay.setBestAltitude(bestEverLevel);

  /** Saves whatever has been recorded, and stops recording. */
  function finishRecording(): void {
    const done = recorder;
    if (!done) return;
    recorder = null;
    if (done.recorded === 0) return;
    const blob = new Blob([`${JSON.stringify(done.toFile())}\n`], { type: 'application/json' });
    const link = document.createElement('a');
    link.href = URL.createObjectURL(blob);
    link.download = 'routes-recorded.json';
    link.click();
    URL.revokeObjectURL(link.href);
  }

  function recordingNotice(event: string): void {
    if (!recorder) return;
    const { at, of } = recorder.position;
    const where = `recording room ${recorder.level} (${at} of ${of})`;
    if (event === 'kept') overlay.setNotice(`kept! now ${where}`);
    else if (event === 'restarted' || event === 'start')
      overlay.setNotice(`${where}: reach the top; dying starts it over`);
  }

  if (recorder) {
    world = recorder.world;
    overlay.show('solo');
    recordingNotice('start');
  }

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

    // Escape closes whichever overlay is up (settings modal or narrow chat
    // sheet). On wide desktop multiplayer, settings live beside the canvas so
    // Esc flips the console tab instead of blocking the live climb; in solo it
    // opens the pause/settings modal.
    if (e.key === 'Escape') {
      if (menu.isOpen) {
        closeSettings();
      } else if (overlay.isChatSheetOpen) {
        overlay.closeChatSheet();
        resetControls();
      } else if (!isEditableTarget(e.target)) {
        if (overlay.consoleVisible && overlay.current === 'playing') {
          overlay.toggleConsoleSettingsTab();
        } else {
          openSettings();
        }
      }
      e.preventDefault();
      return;
    }

    if (isEditableTarget(e.target)) return;

    const key = e.key.toLowerCase();
    if (key === 'm') {
      toggleMute();
      e.preventDefault();
      return;
    }

    if ((key === 't' || e.key === '/') && !menu.isOpen && overlay.current === 'playing') {
      resetControls();
      overlay.openChatInput();
      e.preventDefault();
    }
  });

  /**
   * Keeps landing and gameplay layouts in step with the window and screen:
   * integer canvas sizing, the desktop left console, anchored mountain gauge,
   * and the pixel-grid backdrop (mountain on landing, quiet stars in game).
   * Run every frame; it measures, and only resizes or repaints on change.
   */
  const layoutStage = (): void => {
    const wideLand = overlay.landing && stage.clientWidth >= WIDE_LANDING;
    const widePlay = overlay.inGame && !overlay.isTouchMode && stage.clientWidth >= WIDE_LANDING;
    overlay.setWideGame(widePlay || wideLand);

    stage.classList.toggle('in-game', overlay.inGame);
    stage.classList.toggle('wide-game', widePlay);
    stage.classList.toggle('wide-landing', wideLand);

    if (wideLand !== landingWide || widePlay !== gameWide) {
      landingWide = wideLand;
      gameWide = widePlay;
      resize();
    }

    const origin = stage.getBoundingClientRect();
    const box = (rect: DOMRect): Box => ({
      left: rect.left - origin.left,
      top: rect.top - origin.top,
      width: rect.width,
      height: rect.height,
    });
    const screenBox = box(canvas.getBoundingClientRect());

    // The topbar's name starts where the screen's leading box starts: the card
    // on landing, the console or the canvas in a game. Measured rather than
    // written as a rule, because most of those are centred and their edge
    // depends on the race's width and the console's presence.
    const lead = overlay.card ?? overlay.consoleBox;
    const leadLeft = Math.round(
      lead ? lead.getBoundingClientRect().left : screenBox.left + origin.left,
    );
    if (leadLeft !== contentLeft) {
      contentLeft = leadLeft;
      topbar.style.setProperty('--content-left', `${leadLeft}px`);
    }

    if (widePlay || wideLand) {
      stage.style.setProperty('--game-size', canvas.style.width);
      const mountainRoom = Math.max(
        0,
        stage.clientWidth -
          STAGE_PAD_X -
          (CONSOLE_WIDTH + CONSOLE_GAP) -
          screenBox.width -
          MOUNTAIN_GAP,
      );
      heightBar.setAnchored(true, mountainRoom);
    } else {
      heightBar.setAnchored(false);
    }

    if (wideLand) {
      // The card fills the column held open for the console, right edge to right
      // edge, so it covers none of the race and the two swap without the race or
      // the gauge moving. Published as a distance from the stage's right edge,
      // which is what the overlay's padding needs.
      const slotEdge = workspace.getBoundingClientRect().left - origin.left + CONSOLE_WIDTH;
      const fromRight = Math.round(origin.width - slotEdge);
      if (fromRight !== slotRight) {
        slotRight = fromRight;
        stage.style.setProperty('--slot-right', `${fromRight}px`);
      }
    }

    if (wideLand && overlay.card) {
      backdrop.show({
        width: origin.width,
        height: origin.height,
        scale: screenBox.width / SCREEN_W,
        race: screenBox,
        card: box(overlay.card.getBoundingClientRect()),
      });
    } else if (overlay.inGame) {
      backdrop.showSky({
        width: origin.width,
        height: origin.height,
        scale: Math.max(1, screenBox.width / SCREEN_W),
        originX: screenBox.left,
        originY: screenBox.top,
      });
    } else {
      backdrop.show(null);
    }
  };

  startLoop({
    update: () => {
      if (overlay.inGame) {
        // Solo pauses behind the menu. A room cannot: everyone else is still
        // racing, so the climb runs on, just without anyone at the controls.
        if (menu.isOpen && !session) return;
        if (recorder) {
          input.update();
          const event = recorder.tick(input.btnBits());
          if (event === 'finished') {
            const count = recorder.recorded;
            finishRecording();
            overlay.setNotice(
              `recorded ${count} rooms: routes-recorded.json downloaded. ` +
                'run: npm run routes -- --import <that file>',
            );
          } else {
            world = recorder.world;
            recordingNotice(event);
          }
          return;
        }
        if (menu.isOpen) {
          world.update(NO_INPUT);
        } else {
          input.update();
          world.update(input);
        }
        session?.tick(world, tickCount);
        // One clock for the room's moving platforms, so a peer's ghost is not
        // drawn riding a cloud that sits elsewhere in your world - issue #8.
        const phase = session?.platformPhase() ?? null;
        if (phase !== null) world.syncPlatforms(phase);
        tickCount++;

        if (inTutorial) {
          // Leaving the last lesson lands in the empty room after it.
          const level = world.levelIndex();
          if (level >= LESSON_COUNT) finishTutorial();
          else overlay.setLesson(level + 1, LESSON_COUNT);
        }

        if (soloRun) {
          const level = world.levelIndex();
          // Level 31 is the cart's own title screen, which is not progress.
          if (level <= SUMMIT_LEVEL && level > soloRun.maxLevel) {
            soloRun.maxLevel = level;
            overlay.setBestAltitude(Math.max(bestEverLevel, soloRun.maxLevel));
          }
          // The cart's clock stops at the summit, so file the run on arrival.
          if (level === SUMMIT_LEVEL) finishSoloRun();
        }
      } else {
        world.update(NO_INPUT);
        attract?.tick();
      }
    },

    render: () => {
      layoutStage();
      const now = performance.now();
      session?.sample(now);

      // The gauge is on the landing page too, climbing with the title race, so
      // starting a climb does not make it appear and shove the screen sideways.
      // Only on the wide landing row: narrow landing has nowhere to anchor it, and
      // the floating gauge would sit over the card.
      // Not in the tutorial: its rooms are not the mountain's, and have no altitude.
      heightBar.setVisible((overlay.inGame && !inTutorial) || (landingWide && attract !== null));
      touch.setVisible(overlay.inGame);
      if (overlay.inGame) {
        heightBar.set(world.levelIndex(), bestEverLevel, session ? climbers(session) : []);
      } else if (landingWide && attract) {
        // No best-ever line: the landing page is an invitation, not a record of
        // climbs already made, and the dashes read as part of the mountain.
        heightBar.set(attract.world.levelIndex(), 0, attractClimbers(attract));
      }
      overlay.setHeldButtons(overlay.inGame ? input.btnBits() : 0);

      if (!overlay.inGame && attract) attract.draw(gfx);
      else world.draw(gfx);
      if (overlay.inGame && !world.isFrozen && session && settings.showGhosts) {
        drawGhosts(gfx, session.visibleGhosts(), world.levelIndex(), {
          dither: ghostOpacityStencil(settings.ghostOpacity),
          showName: settings.showNames,
          dashEffects: settings.dashEffects,
          blocked: (x, y, w, h) => world.blockedAt(x, y, w, h),
          // Left out rather than switched off inside: with no `hidden` the
          // room is never asked what it is hiding in the first place.
          ...(settings.roomHints
            ? { hidden: (x: number, y: number, w: number, h: number) => world.hiddenAt(x, y, w, h) }
            : {}),
        });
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
