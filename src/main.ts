/**
 * Boot and screen router.
 *
 * Loads the cart assets, runs the PICO-8 simulation loop at a fixed 30 Hz, and
 * switches between the title overlay, connecting state, live multiplayer free
 * play, and disconnect/error screens.
 */

import { loadCartAssets } from './assets.ts';
import { Pico8Audio } from './engine/audio.ts';
import { Gfx } from './engine/gfx.ts';
import { cssColour } from './engine/palette.ts';
import { createLayout } from './ui/layout.ts';
import { Input, isEditableTarget } from './engine/input.ts';
import { startLoop } from './engine/loop.ts';
import { strawberryCount } from './game/strawberries.ts';
import { hairColour } from './game/hair.ts';
import { platformCycle } from './game/objects/platform.ts';
import type { Player } from './game/objects/player.ts';
import { CART_TYPES } from './game/objects/index.ts';
import { classicGame } from './game/classic-course.ts';
import { loadPlayableCourses, saveReceived } from './editor/saved.ts';
import {
  courseEntry,
  loadBundledCourses,
  orderCourses,
  resolveRoomCourse,
  sameContent,
  roomCourse,
  type CourseEntry,
} from './courses.ts';
import { NO_INPUT, type GameData } from './game/types.ts';
import { World } from './game/world.ts';
import { GHOST_COLOURS, drawGhostArrows, drawGhosts, ghostTerrain } from './ghosts/render.ts';
import { RoomConnection } from './net/connection.ts';
import type { Device } from './net/protocol.ts';
import type { PeerView, Session } from './net/session.ts';
import { makeRoomCode } from './net/transport.ts';
import { TrysteroTransport } from './net/trystero.ts';
import { inviteFromHash } from './ui/landing.ts';
import { Overlay } from './ui/overlay.ts';
import { Attract, RACER_COLOURS } from './ui/attract.ts';
import { Changeover, copyCircle } from './ui/changeover.ts';
import { coursePicture } from './ui/course-picture.ts';
import { downloadJson } from './ui/dom.ts';
import type { CourseCard } from './ui/course-card.ts';
import { CourseSheet } from './ui/course-sheet.ts';
import { RecordsSheet } from './ui/records-sheet.ts';
import { parseLevelList, RouteRecorder } from './ui/recorder.ts';
import { decodeRoutes, loadRoutes, preferRoutes } from './ui/routes.ts';
import { buttonMap, loadKeyLayout, shortcutFor } from './ui/keys.ts';
import { MenuKeys, type MenuPlace } from './ui/menu-keys.ts';
import { PauseMenu } from './ui/pause-menu.ts';
import type { PeerClimber } from './ui/height-bar.ts';
import { formatTime, loadProgress, recordFinish } from './ui/bests.ts';
import { clockTicks, loadBestLevel, saveBestLevel, SoloRun } from './ui/runs.ts';
import { loadSplits, recordSplits } from './ui/splits.ts';
import {
  loadSettings,
  saveSettings,
  toggleSound,
  isSilent,
  suggestName,
  type Preferences,
} from './ui/settings.ts';
import { motion } from './ui/motion.ts';
import { SettingsMenu } from './ui/settings-menu.ts';
import { SettingsPreviewBank } from './ui/settings-preview.ts';
import { TouchControls } from './ui/touch.ts';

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

/** Whether we host the room these players are in. */
function isHosting(players: readonly PeerView[]): boolean {
  return players.some((p) => p.isSelf && p.isHost);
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

function makeWorld(game: GameData, audio: Pico8Audio): World {
  return new World(game, { ...CART_TYPES, seed: Math.floor(Math.random() * 0x7fffffff), audio });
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
  const settings = loadSettings();
  motion.choose(settings.animations);
  const assetBase = `${import.meta.env.BASE_URL}assets/`;
  const [assets, recordedRoutes, searchedRoutes] = await Promise.all([
    loadCartAssets(),
    loadRoutes(`${assetBase}routes.json`),
    loadRoutes(`${assetBase}routes-searched.json`),
    loadKeyLayout(),
  ]);
  // People's play, with the search's routes only where nobody has recorded
  // a room yet. `?race=searched` shows the search's instead, to compare.
  const routes =
    new URLSearchParams(location.search).get('race') === 'searched'
      ? preferRoutes(searchedRoutes, recordedRoutes)
      : preferRoutes(recordedRoutes, searchedRoutes);
  const gfx = new Gfx(assets);
  /** The title race's own screen: going into a climb and back, both are drawn. */
  const raceGfx = new Gfx(assets);
  const { ctx, heightBar, clock, bestNotice, layoutStage } = createLayout(
    stage,
    canvas,
    gameArea,
    workspace,
    topbar,
    assets.sprites,
  );
  const input = new Input(buttonMap(settings.keys));
  input.attach(window);

  if (!settings.name) settings.name = suggestName();
  // Write back unconditionally: `loadSettings` fills in anything missing - the
  // suggested name in particular - and it should stay put from now on.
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

  const classic = classicGame({
    tiles: assets.tiles,
    flags: assets.flags,
    width: assets.mapWidth,
    height: assets.mapHeight,
  });
  const classicEntry = courseEntry(classic.course, classic.flags, true, routes);
  const bundled = await loadBundledCourses(`${import.meta.env.BASE_URL}courses/`, assets.flags);
  // Made in the editor or saved from a room, in this browser: sent to whoever joins a room on one.
  let made = loadPlayableCourses().map(({ course, routes: clears }) =>
    courseEntry(course, assets.flags, false, decodeRoutes(clears)),
  );
  /**
   * Every course this build can play, in the order they are offered: those
   * COURSE_ORDER names (courses.ts), then classic, the shipped ones and your own.
   */
  let courses: readonly CourseEntry[] = orderCourses([classicEntry, ...bundled, ...made]);
  /** The course picked for solo play and hosting. */
  const selectedCourse = (): CourseEntry =>
    courses.find((c) => c.game.course.id === settings.course) ?? classicEntry;
  /** The course of the climb on screen: the one picked, or the room's. */
  let playing = selectedCourse();
  /** The same course among `courses`, whose best times it counts for: none if a host sent one you do not have. */
  let kept: CourseEntry | undefined = playing;
  let world = makeWorld(playing.game, audio);
  /**
   * The race that plays itself behind the title screens, on the course
   * picked: on its recorded routes, or with only you in its first room if
   * it came without any. It shares the room-hint preference with live play.
   */
  let attract = titleRace();

  /**
   * Development only: `?record=21` plays rooms to record routes for the
   * title screen's race (see `recorder.ts`). Never reachable in a build.
   */
  const recordList = import.meta.env.DEV
    ? parseLevelList(new URLSearchParams(location.search).get('record') ?? '')
    : [];
  let recorder = recordList.length > 0 ? new RouteRecorder(classic, recordList) : null;
  let session: Session | null = null;
  /** What to tell the room we're playing on, for the device icon in the roster. */
  function deviceNow(): Device {
    return overlay.isTouchMode ? 'touch' : 'desktop';
  }
  let connection: RoomConnection | null = null;
  let tickCount = 0;
  /** The solo run in progress, if any. Null in multiplayer and on the title. */
  let soloRun: SoloRun | null = null;

  /** Whether this climb has reached the summit, so its finish is filed once. */
  let climbFinished = false;
  /** When this climb reached each room after the first, in the game clock's ticks. */
  let splits: number[] = [];

  let bestEverLevel = loadBestLevel(playing.game.course);

  /** Shows the best altitude on the course being played. */
  function showBestAltitude(level: number): void {
    overlay.side.climb.setHighest(level, playing.game.course.summitLevel);
  }

  function titleRace(entry = playing): Attract {
    const race = new Attract(entry.game, entry.routes);
    race.showHints(settings.roomHints);
    return race;
  }

  /** Makes `entry` the course on screen, with your best on it. */
  function setPlaying(entry: CourseEntry): void {
    playing = entry;
    kept = courses.includes(entry)
      ? entry
      : made.find((c) => sameContent(c.game.course, entry.game.course));
    bestEverLevel = loadBestLevel(entry.game.course);
    showBestAltitude(bestEverLevel);
  }

  function tearDownSession(): void {
    connection?.close();
    connection = null;
    session = null;
  }

  function resetControls(): void {
    touch.reset();
    input.reset();
  }

  function beginClimb(entry: CourseEntry): void {
    if (entry !== playing) setPlaying(entry);
    world = makeWorld(entry.game, audio);
    world.beginGame();
    climbFinished = false;
    splits = [];
    bestNotice.hide();
    tickCount = 0;
    resetControls();
  }

  /**
   * Files the run in progress. Called when the summit is reached and again on
   * the way out, whichever comes first; the second call is a no-op because
   * `soloRun` is cleared here.
   */
  function finishSoloRun(): void {
    if (!soloRun) return;
    soloRun.finish(world);
    bestEverLevel = Math.max(bestEverLevel, soloRun.level, loadBestLevel(playing.game.course));
    soloRun = null;
    showBestAltitude(bestEverLevel);
  }

  /** Times the climb's arrival in a new room. */
  function noteSplit(): void {
    const level = world.levelIndex();
    if (level !== splits.length + 1 || level > world.course.summitLevel) return;
    const ticks = clockTicks(world);
    splits.push(ticks);
    if (!soloRun) return;
    overlay.side.climb.arrive(level, ticks);
    // At once, not on leaving: closing the tab would lose them.
    recordSplits(playing.game.course, splits);
    saveBestLevel(playing.game.course, level);
  }

  /**
   * Files a finish on reaching the summit, alone or in a room. On a course the
   * host sent, only once you have saved it, and as the copy you saved: until
   * then it is not in the picker, and its id may be one of yours.
   */
  function noteFinish(): void {
    const { summitLevel } = world.course;
    if (climbFinished || summitLevel === 0 || world.levelIndex() !== summitLevel) return;
    climbFinished = true;
    if (!kept) return;
    const { course } = kept.game;
    const ticks = clockTicks(world);
    const berries = world.fruitCount();
    recordSplits(course, splits);
    if (recordFinish(course, ticks, berries))
      bestNotice.show({
        time: formatTime({ ticks }),
        berries,
        strawberries: strawberryCount(course),
        deaths: world.deaths,
      });
    bestEverLevel = summitLevel;
    showBestAltitude(bestEverLevel);
    overlay.side.climb.setProgress(loadProgress(course));
    overlay.cards.setCourses(courseCards(), selectedCourse().game.course.id);
  }

  function exitPlay(): void {
    changeover.cancel();
    if (recorder) finishRecording();
    finishSoloRun();
    // Keep the code while the room carries on without us, so we can go back.
    if (connection?.endsWithUs) updateUrlHash(null);
    tearDownSession();
    closeSettings();
    closeCourseSheet();
    closePause();
    bestNotice.hide();
    resetControls();
    world.titleScreen();
  }

  /**
   * Back to the title, keeping the room in the URL when returning from a game
   * or error (so retrying doesn't require retyping). Dismissing an invite clears
   * the hash so reloading stays on the landing page.
   */
  function leaveToTitle(): void {
    const fromInvite = overlay.current === 'invite';
    const fromClimb = overlay.inGame;
    exitPlay();
    if (fromInvite) updateUrlHash(null);
    if (fromClimb) changeover.end(() => showLaidOut('title'));
    else overlay.show('title');
  }

  /**
   * The course for solo play and hosting, picked on the title card. The title
   * race moves to it, so it shows what you chose.
   */
  function chooseCourse(id: string): void {
    settings.course = id;
    saveSettings(settings);
    setPlaying(selectedCourse());
    attract = titleRace();
  }

  function startSolo(): void {
    tearDownSession();
    updateUrlHash(null);

    if (overlay.current !== 'title') {
      beginSoloRun();
      overlay.show('solo');
      return;
    }
    // The climb begins, and its clock with it, once the cartridge is in.
    changeover.plug(() => {
      beginSoloRun();
      showLaidOut('solo');
    });
  }

  /** Puts a screen up with the page already laid out for it, for `changeover` to measure. */
  function showLaidOut(screen: 'title' | 'solo' | 'playing'): void {
    overlay.show(screen);
    touch.setVisible(overlay.inGame);
    layoutStage(overlay, changeover.shelfFalling);
  }

  /** A climb of the course picked, timed as a run. */
  function beginSoloRun(): void {
    beginClimb(selectedCourse());
    soloRun = new SoloRun(playing.game.course);
    const { course } = playing.game;
    overlay.side.setSoloCourse(course.title);
    overlay.side.climb.begin(course.summitLevel, loadProgress(course), loadSplits(course));
  }

  /** A solo climber switching course: the run so far is filed, and a new one starts. */
  function switchSoloCourse(id: string): void {
    finishSoloRun();
    chooseCourse(id);
    // The title card shows the course picked here too.
    overlay.cards.setCourses(courseCards(), id);
    beginSoloRun();
  }

  /** Offers to save the room's course: not a built-in one, nor to the host of their own. */
  function showSave(players: readonly PeerView[]): void {
    const state = playing.shared ? 'none' : !kept ? 'offer' : isHosting(players) ? 'none' : 'saved';
    overlay.side.setSave(state);
  }

  /**
   * Keeps the room's course among your own, to play, host or edit. It is the
   * one picked when you are back at the title screen.
   */
  function saveRoomCourse(): void {
    if (!session || playing.shared || kept) return;
    const sent = playing.game.course;
    const course = saveReceived(sent);
    if (!course) {
      overlay.setNotice(
        'It could not be saved: this browser’s storage is full or turned off. Delete a course in the editor, then try again.',
      );
      return;
    }
    kept = courseEntry(course, assets.flags, false);
    // First of yours, as the editor's latest is after a reload.
    made = [kept, ...made];
    courses = orderCourses([classicEntry, ...bundled, ...made]);
    settings.course = course.id;
    saveSettings(settings);
    attract = titleRace(kept);
    overlay.cards.setCourses(courseCards(), course.id);
    overlay.setNotice(course.title === sent.title ? '' : `saved beside yours, as ${course.title}`);
    showSave(session.roster());
  }

  function enterRoom(code: string, rawName: string, isHost: boolean): void {
    tearDownSession();
    const name = rawName.trim() || suggestName();
    settings.name = name;
    saveSettings(settings);
    overlay.cards.setName(name);

    overlay.show('connecting', isHost ? `creating room ${code}...` : `joining room ${code}...`);

    connection = new RoomConnection({
      transport: new TrysteroTransport(),
      name,
      device: deviceNow(),
      isHost,
      // A host's room plays the course picked; a joiner plays the host's.
      ...(isHost ? { course: roomCourse(selectedCourse()) } : {}),
    });
    /** The room's course, or null after leaving with the reason shown. */
    const roomEntry = (room: Session): CourseEntry | null => {
      const found = resolveRoomCourse(courses, room.course, assets.flags);
      if (typeof found !== 'string') return found;
      exitPlay();
      overlay.showError({ title: "can't join", message: found, retryCode: code });
      return null;
    };
    void connection.start(code, {
      joined(room) {
        const entry = roomEntry(room);
        if (!entry) return;
        session = room;
        // The host picked another course, or we stepped down to a host whose
        // room plays something else: everyone starts over on it.
        room.onCourseChange((by) => {
          const next = roomEntry(room);
          if (!next) return;
          closeCourseSheet();
          beginClimb(next);
          overlay.side.setCourse(next.game.course.title);
          overlay.setNotice('');
          showSave(room.roster());
          const host = by === null ? undefined : room.roster().find((p) => p.id === by);
          if (host) {
            overlay.side.chat.addChat({
              kind: 'system',
              from: host.id,
              name: host.name,
              colour: host.colour,
              isSelf: host.isSelf,
              text: `${host.isSelf ? 'you' : host.name || 'unnamed'} switched the course to ${next.game.course.title}`,
            });
          }
        });
        // Touch controls may have come on while we were still connecting.
        room.setDevice(deviceNow());
        room.setAway(document.hidden);
        beginClimb(entry);
        overlay.side.setCourse(entry.game.course.title);
        updateUrlHash(code);
        changeover.start(() => showLaidOut('playing'));
        overlay.side.setRoom(code);
        overlay.side.setRoster(room.roster());
        showSave(room.roster());
      },
      failed(detail) {
        exitPlay();
        overlay.showError(detail);
      },
      roster: (players) => {
        overlay.side.setRoster(players);
        // Before the room is joined, `playing` is not its course yet.
        if (session) showSave(players);
        // Hosting can pass to someone else while the sheet is open.
        if (!isHosting(players)) closeCourseSheet();
        pauseMenu.setHosting(isHosting(players));
      },
      chat: (event) => overlay.side.chat.addChat(event),
    });
  }

  /** Applies, saves and shows a change to the player's preferences. */
  function applyPreferences(patch: Partial<Preferences>): void {
    Object.assign(settings, patch);
    if (patch.volume !== undefined) audio.setVolume(settings.volume);
    if (patch.muted !== undefined) audio.setMuted(settings.muted);
    else if (patch.volume !== undefined) showSoundState?.();
    if (patch.keys !== undefined) input.setBindings(buttonMap(settings.keys));
    if (patch.animations !== undefined) motion.choose(settings.animations);
    if (patch.roomHints !== undefined) attract.showHints(settings.roomHints);
    saveSettings(settings);
    menu.sync(settings);
    overlay.syncPreferences(settings);
  }

  function toggleMute(): void {
    applyPreferences(toggleSound(settings));
  }

  function openSettings(): void {
    if ((!overlay.landing && !overlay.inGame) || changeover.plugging) return;
    closeCourseSheet();
    closePause();
    resetControls();
    menu.open(settings, overlay.landing ? 'landing' : overlay.current === 'solo' ? 'solo' : 'room');
  }

  function closeSettings(): void {
    settingsFromPause = false;
    if (!menu.isOpen) return;
    menu.close();
    focusGame();
    resetControls();
  }

  /** Whether the settings were opened from the pause menu, which closing them goes back to. */
  let settingsFromPause = false;

  /** The player is done with the settings. */
  function leaveSettings(): void {
    const back = settingsFromPause;
    closeSettings();
    if (!back) return;
    openPause();
    pauseMenu.focusSettings();
  }

  function openPause(): void {
    if (!overlay.inGame) return;
    closeSettings();
    closeCourseSheet();
    resetControls();
    if (session) pauseMenu.openRoom(isHosting(session.roster()));
    else pauseMenu.openSolo(courses.length > 1);
  }

  function closePause(): void {
    if (!pauseMenu.isOpen) return;
    pauseMenu.close();
    focusGame();
    resetControls();
  }

  /**
   * Takes the focus off whichever button opened a menu, once it closes over a
   * climb: Space or Enter, bound to jump, would press the button again instead.
   */
  function focusGame(): void {
    if (overlay.inGame && document.activeElement instanceof HTMLElement) {
      document.activeElement.blur();
    }
  }

  const settingsPreviews = new SettingsPreviewBank(assets, classic);

  const overlay = new Overlay(
    stage,
    workspace,
    canvasCol,
    topbar,
    hud,
    {
      onSolo: () => startSolo(),
      onSwitchCourse: () => openCourseSheet(),
      onSaveCourse: () => saveRoomCourse(),
      onPickCourse: (id) => chooseCourse(id),
      onHost: (name) => {
        // Reuse the last room: a host who reloads would otherwise come back
        // under a new code, silently killing every link they had already sent.
        // Doing it silently is the point: whether this room is new or
        // the same one as last time is our business, not something to label a
        // button with. The code shows up in the room, next to the share link.
        const code = settings.room || makeRoomCode();
        settings.room = code;
        saveSettings(settings);
        enterRoom(code, name, true);
      },
      onJoin: (code, name) => {
        enterRoom(code, name, false);
      },
      onLeave: () => leaveToTitle(),
      onNameChange: (name) => {
        settings.name = name;
        saveSettings(settings);
        session?.setIdentity(name);
      },
      onToggleMute: () => toggleMute(),
      onOpenSettings: () => (menu.isOpen ? leaveSettings() : openSettings()),
      onOpenPause: () => openPause(),
      onOpenRecords: (course) => openRecords(course),
      onTitleHome: () => {
        closeSettings();
        records.close();
      },
      onSendChat: (text) => session?.sendChat(text) ?? false,
      onChatFocus: () => resetControls(),
    },
    assets.sprites,
  );

  const menu = new SettingsMenu(
    stage,
    {
      onChange: (patch) => applyPreferences(patch),
      onClose: () => leaveSettings(),
    },
    settingsPreviews,
  );

  const pauseMenu = new PauseMenu(stage, {
    onResume: () => closePause(),
    onRestart: () => {
      closePause();
      finishSoloRun();
      beginSoloRun();
    },
    onChangeCourse: () => openCourseSheet(true),
    onSettings: () => {
      openSettings();
      settingsFromPause = true;
    },
    onLeave: () => leaveToTitle(),
  });

  const touch = new TouchControls(
    touchRoot,
    (button, down) => input.setHeld(button, down),
    () => {
      overlay.setTouchMode(true);
      session?.setDevice('touch');
    },
  );

  const changeover = new Changeover({
    stage,
    screen: canvas,
    card: overlay.cards.panel,
    shelf: overlay.cards.shelf.root,
    panel: overlay.side.gameConsole,
  });

  overlay.cards.setName(settings.name);
  showSoundState = (): void => {
    overlay.controls.setSound(isSilent(settings), audio.blocked);
  };
  showSoundState();
  overlay.syncPreferences(settings);
  showBestAltitude(bestEverLevel);
  /** Every course for the pickers, with your progress on each as it is now. */
  function courseCards(): CourseCard[] {
    return courses.map((entry) => ({
      id: entry.game.course.id,
      title: entry.game.course.title,
      author: entry.game.course.author ?? '',
      rooms: entry.game.course.summitLevel + 1,
      progress: loadProgress(entry.game.course),
      custom: !entry.shared,
      picture: coursePicture(entry.game, assets.sprites),
    }));
  }
  overlay.cards.setCourses(courseCards(), selectedCourse().game.course.id);

  /** The sheet for switching course mid-climb: a room's host's, or a solo climber's. */
  const courseSheet = new CourseSheet(stage, {
    onSwitch: (id) => {
      coursesFromPause = false;
      resetControls();
      const entry = courses.find((c) => c.game.course.id === id);
      if (!entry) return;
      // Everyone hears of it through the session, the host included.
      if (session) session.setCourse(roomCourse(entry));
      else if (overlay.current === 'solo') switchSoloCourse(id);
    },
    onClose: () => leaveCourseSheet(),
  });

  /** Your records, over the title screen. */
  const records = new RecordsSheet(stage, () => records.close());

  function openRecords(course?: string): void {
    if (overlay.current === 'title' && !changeover.plugging) records.open(courseCards(), course);
  }

  /** Whether the courses were opened from the pause menu, which cancelling them goes back to. */
  let coursesFromPause = false;

  function openCourseSheet(fromPause = false): void {
    const solo = overlay.current === 'solo' && !session;
    const hosting = !!session && isHosting(session.roster());
    if (!solo && !hosting) return;
    closeSettings();
    closePause();
    resetControls();
    coursesFromPause = fromPause;
    courseSheet.open(
      courseCards(),
      playing.game.course.id,
      solo
        ? 'switching starts your climb again at the first room'
        : 'switching starts everyone again at the first room',
    );
  }

  /** The player is done with the courses, without switching. */
  function leaveCourseSheet(): void {
    const back = coursesFromPause;
    closeCourseSheet();
    if (!back) return;
    openPause();
    pauseMenu.focusChangeCourse();
  }

  function closeCourseSheet(): void {
    coursesFromPause = false;
    if (!courseSheet.isOpen) return;
    courseSheet.close();
    focusGame();
    resetControls();
  }

  /** The menu the keyboard moves through now, or null while it plays the climb. */
  function menuPlace(): MenuPlace | null {
    if (records.isOpen) return { id: 'records', root: records.panel };
    if (courseSheet.isOpen) return { id: 'course sheet', root: courseSheet.panel };
    if (menu.isOpen) return { id: 'settings', root: menu.panel };
    if (pauseMenu.isOpen) return { id: 'pause', root: pauseMenu.panel };
    return overlay.cards.menuPlace;
  }

  const menuKeys = new MenuKeys({
    place: menuPlace,
    busy: () => changeover.plugging,
    choosingKey: () => menu.choosingKey,
    keys: () => settings.keys,
    sideways: (by) => {
      if (overlay.current === 'title' && !records.isOpen && !menu.isOpen) {
        overlay.cards.stepCourse(by);
      }
    },
    pressed: (control) => {
      // The arrows only look round the squares, so pressing one settles it.
      if (!control.matches('.course-square')) return;
      if (courseSheet.isOpen) courseSheet.focusSwitch();
      else overlay.cards.stepBack();
    },
  });

  /** Saves whatever has been recorded, and stops recording. */
  function finishRecording(): void {
    const done = recorder;
    if (!done) return;
    recorder = null;
    if (done.recorded === 0) return;
    downloadJson(`${JSON.stringify(done.toFile())}\n`, 'routes-recorded.json');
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
    if (overlay.landing) closeSettings();
    if (next) {
      records.close();
      overlay.setInvite(next);
    } else if (overlay.current === 'invite') overlay.show('title');
  });

  window.addEventListener('pagehide', () => {
    tearDownSession();
  });

  // A hidden tab stops simulating (see loop.ts), so tell the room we are paused
  // rather than leave our ghost hanging where we left it. This still fires,
  // and its message still goes out, as the tab is hidden.
  document.addEventListener('visibilitychange', () => {
    session?.setAway(document.hidden);
  });

  window.addEventListener('keydown', (e) => {
    if (e.ctrlKey || e.metaKey || e.altKey) return;

    // Escape goes one step back. With nothing to go back from it pauses a
    // climb, and opens the settings on the landing page.
    if (e.key === 'Escape') {
      if (records.isOpen) {
        records.close();
      } else if (courseSheet.isOpen) {
        leaveCourseSheet();
      } else if (menu.isOpen) {
        leaveSettings();
      } else if (pauseMenu.isOpen) {
        closePause();
      } else if (overlay.side.chat.isChatSheetOpen) {
        overlay.side.chat.closeChatSheet();
        resetControls();
      } else if (overlay.inGame) {
        if (!isEditableTarget(e.target)) openPause();
      } else if (overlay.current === 'connecting' || overlay.current === 'error') {
        leaveToTitle();
      } else if (overlay.current !== 'title' || !overlay.cards.stepBack()) {
        openSettings();
      }
      e.preventDefault();
      return;
    }

    if (isEditableTarget(e.target)) return;

    // A control may type a shortcut's letter on another layout: it only plays.
    const shortcut = input.isBound(e.code) ? null : shortcutFor(e.key);
    if (shortcut === 'mute') {
      toggleMute();
      e.preventDefault();
      return;
    }

    if (
      shortcut === 'chat' &&
      !menu.isOpen &&
      !courseSheet.isOpen &&
      !pauseMenu.isOpen &&
      overlay.current === 'playing'
    ) {
      resetControls();
      overlay.side.chat.openChatInput();
      e.preventDefault();
    }
  });

  // Size the landing card and canvas before the first paint.
  layoutStage(overlay);
  stage.classList.add('ready');
  startLoop({
    update: () => {
      changeover.tick();
      menuKeys.sync();
      // Over the climb, and keeping its keys.
      const covered = menu.isOpen || courseSheet.isOpen || pauseMenu.isOpen;
      if (overlay.inGame) {
        // Still to be seen, until the climb's screen has opened over it.
        if (changeover.circle !== null) attract.tick();
        // Solo pauses behind the menu. A room cannot: everyone else is still
        // racing, so the climb runs on, just without anyone at the controls.
        if (covered && !session) return;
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
        if (covered) {
          world.update(NO_INPUT);
        } else {
          input.update();
          world.update(input);
        }
        session?.tick(world, tickCount);
        // One clock for the room's moving platforms, so a peer's ghost is not
        // drawn riding a cloud that sits elsewhere in your world - issue #8.
        const phase = session?.platformPhase(platformCycle(world.roomWidth)) ?? null;
        if (phase !== null) world.syncPlatforms(phase);
        const clock = session?.roomClock() ?? null;
        if (clock !== null) world.syncRails(clock);
        tickCount++;

        noteSplit();
        noteFinish();
        if (soloRun?.advance(world.levelIndex())) {
          showBestAltitude(Math.max(bestEverLevel, soloRun.level));
          if (soloRun.level === world.course.summitLevel) finishSoloRun();
        }
      } else {
        world.update(NO_INPUT);
        attract.tick();
      }
    },

    render: () => {
      const landingWide = layoutStage(overlay, changeover.shelfFalling);
      const now = performance.now();
      session?.sample(now);

      // The gauge is on the landing page too, climbing with the title race, so
      // starting a climb does not make it appear and shove the screen sideways.
      // Only on the wide landing row: narrow landing has nowhere to anchor it, and
      // the floating gauge would sit over the card.
      heightBar.setVisible(overlay.inGame || landingWide);
      touch.setVisible(overlay.inGame);
      if (overlay.inGame) {
        // The dash button wears the hair colour. Between death and respawn
        // there is no player, and it keeps the last colour.
        const player = world.objects.find((o) => o.isPlayer) as Player | undefined;
        if (player) touch.setHairColour(cssColour(hairColour(player.djump, world.frames)));
        clock.set(world);
        heightBar.set(
          world.course,
          world.levelIndex(),
          bestEverLevel,
          session ? climbers(session) : [],
        );
      } else if (landingWide) {
        // No best-ever line: the landing page is an invitation, not a record of
        // climbs already made, and the dashes read as part of the mountain.
        heightBar.set(
          attract.world.course,
          attract.world.levelIndex(),
          0,
          attractClimbers(attract),
        );
      }
      overlay.controls.setHeldButtons(overlay.inGame ? input.btnBits() : 0);

      const { circle } = changeover;
      if (!overlay.inGame || circle !== null) attract.draw(raceGfx);
      if (overlay.inGame) {
        const ghosts = session && settings.showGhosts ? session : null;
        // Under your own character: you are the one being played.
        world.draw(gfx, (g) => {
          if (!ghosts) return;
          drawGhosts(g, ghosts.visibleGhosts(), world.levelIndex(), {
            showName: settings.showNames,
            dashEffects: settings.dashEffects,
            ...ghostTerrain(world, settings.roomHints),
          });
        });
        if (ghosts) drawGhostArrows(gfx, ghosts.visibleGhosts(), world);
      }
      if (circle !== null) {
        // The climb in a circle over the race; leaving, the climb as it was left.
        const race = raceGfx.screen.slice();
        copyCircle(raceGfx.screen, gfx.screen, circle);
        raceGfx.present(ctx);
        // Put back, as a freeze frame draws nothing over what was there.
        raceGfx.screen.set(race);
      } else {
        (overlay.inGame ? gfx : raceGfx).present(ctx);
      }
    },
  });
}

boot().catch((err: unknown) => {
  const message = err instanceof Error ? err.message : String(err);
  hud.textContent = `failed to start: ${message}`;
  console.error(err);
});
