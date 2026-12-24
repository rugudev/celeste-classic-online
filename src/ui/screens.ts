/** Which screen is up, and what that means for the page around it. Our own code (MIT). */

export type ScreenName = 'title' | 'invite' | 'connecting' | 'solo' | 'playing' | 'error';

/** The landing screens: the ones a connection can be started from. */
export type LandingScreen = 'title' | 'invite';

/** The screens where the game itself is running and taking input. */
export function isInGame(screen: ScreenName): boolean {
  return screen === 'solo' || screen === 'playing';
}

/** The screens where a course can be picked, a climb started or an invitation opened. */
export function isLanding(screen: ScreenName): screen is LandingScreen {
  return screen === 'title' || screen === 'invite';
}

/**
 * The screens that show the landing page: also while connecting, which only
 * changes what its card says. Nothing on it can be used then but CANCEL.
 */
export function showsLandingPage(screen: ScreenName): boolean {
  return isLanding(screen) || screen === 'connecting';
}

/** From this window width landing and gameplay lay out in two columns (style.css). */
const WIDE_STAGE = 1100;

export interface StageMode {
  /** The landing page in two columns, with the mountain, the glow and the gauge. */
  readonly wideLanding: boolean;
  /** A climb in two columns, with the panel beside the game. */
  readonly widePlay: boolean;
  /** The course shelf, over the wide landing page's screen. */
  readonly shelf: boolean;
}

/** How the stage is laid out. `from` is the landing screen shown last. */
export function stageMode(
  screen: ScreenName,
  from: LandingScreen,
  touch: boolean,
  stageWidth: number,
): StageMode {
  const enoughSpace = stageWidth >= WIDE_STAGE;
  const wideLanding = showsLandingPage(screen) && enoughSpace;
  return {
    wideLanding,
    widePlay: isInGame(screen) && !touch && enoughSpace,
    // Only for choosing a course: an invitation's course is the host's. It
    // stays, unusable, while a connection started from the title is made.
    shelf: wideLanding && (screen === 'connecting' ? from : screen) === 'title',
  };
}
