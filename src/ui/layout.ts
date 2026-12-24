import { SCREEN_W, createDisplay } from '../engine/gfx.ts';
import { BackdropCanvas, type Box } from './backdrop.ts';
import { BestNotice } from './best-notice.ts';
import { ClimbClock } from './climb-clock.ts';
import { HeightBar } from './height-bar.ts';
import type { Overlay } from './overlay.ts';

/** From this window width landing and gameplay lay out in two columns (style.css). */
const WIDE_LANDING = 1100;
/** Shared by the canvas sizing calculations and the CSS layout. */
const CONSOLE_WIDTH = 368;
const CONSOLE_GAP = 28;
const MOUNTAIN_GAP = 24;
const STAGE_PAD = 24;
const SIDE_SPACE = 2 * STAGE_PAD + CONSOLE_WIDTH + CONSOLE_GAP;
/** Reserve room for at least the 112px mountain gauge beside the wide game screen. */
const MOUNTAIN_MIN_RESERVE = 136;
/** Room below the wide game screen for the keycap controls hint and padding. */
const GAME_CHROME_H = 56;
/**
 * How far up the wide title screen the course shelf (course-shelf.ts) lies
 * over it: the scanlines stop there. Matches `--shelf-over` in course-shelf.css.
 */
const SHELF_OVER = 104;

/** Sets a CSS property in whole pixels, touching the page only when it changes. */
function pixelProperty(node: HTMLElement, name: string): (px: number) => void {
  let last: number | null = null;
  return (px) => {
    const value = Math.round(px);
    if (value === last) return;
    last = value;
    node.style.setProperty(name, `${value}px`);
  };
}

/**
 * A decoration laid over or behind the screen, hidden until it is placed.
 * Returns what places it, or hides it for null, touching the page only when it
 * moves. `style` is anything else that follows from its width; `node` is the
 * layer itself, when it holds something.
 */
function screenLayer(
  stage: HTMLElement,
  className: string,
  style?: (width: number) => Partial<CSSStyleDeclaration>,
  node = document.createElement('div'),
): (at: Box | null) => void {
  node.className = `${className} hidden`;
  stage.append(node);
  let last = '';
  return (at) => {
    const edges = at ? [at.left, at.top, at.width, at.height].map(Math.round) : [];
    const key = edges.join(',');
    if (key === last) return;
    last = key;
    node.classList.toggle('hidden', !at);
    if (!at) return;
    const [left, top, width, height] = edges;
    Object.assign(node.style, {
      left: `${left}px`,
      top: `${top}px`,
      width: `${width}px`,
      height: `${height}px`,
      ...style?.(width),
    });
  };
}

export function createLayout(
  stage: HTMLElement,
  canvas: HTMLCanvasElement,
  gameArea: HTMLElement,
  workspace: HTMLElement,
  topbar: HTMLElement,
  sprites: Uint8Array,
) {
  stage.style.setProperty('--console-width', `${CONSOLE_WIDTH}px`);
  stage.style.setProperty('--console-gap', `${CONSOLE_GAP}px`);
  stage.style.setProperty('--mountain-gap', `${MOUNTAIN_GAP}px`);
  stage.style.setProperty('--stage-pad', `${STAGE_PAD}px`);

  // On a wide window both landing and gameplay lay out in two columns. The
  // canvas yields an integer scale step if it would otherwise crowd its
  // companion card or the mountain beside it.
  let wide = false;
  const setContentLeft = pixelProperty(topbar, '--content-left');
  const setSlotRight = pixelProperty(stage, '--slot-right');
  const { ctx, resize } = createDisplay(canvas, stage, () => {
    if (!wide) return null;
    // One rule for both wide screens, and the console's column always counted,
    // though landing has no console yet: the canvas is this size throughout
    // and never resizes.
    return Math.min(
      stage.clientWidth - SIDE_SPACE - MOUNTAIN_MIN_RESERVE,
      stage.clientHeight - GAME_CHROME_H,
    );
  });
  const backdrop = new BackdropCanvas(stage);
  /**
   * Faint scanlines over the screen while the title race plays: with the
   * PREVIEW badge, it reads as a tape being played back. Never over a climb.
   */
  const placeScanlines = screenLayer(stage, 'screen-scanlines', (width) => ({
    // One dark line per row of the screen's pixels, so they sit on its grid.
    backgroundSize: `100% ${width / SCREEN_W}px`,
  }));
  /** Behind the wide landing page's screen: its rim, the rim's shadow and its light (layout.css). */
  const placeGlow = screenLayer(stage, 'screen-glow');
  /** Exactly over the game: what stands on it, or by its edge, during a climb. */
  const overGame = document.createElement('div');
  const placeOverGame = screenLayer(stage, 'over-game', undefined, overGame);
  const clock = new ClimbClock();
  const bestNotice = new BestNotice();
  overGame.append(clock.root, bestNotice.root);
  const heightBar = new HeightBar(stage, gameArea, topbar, sprites, clock);
  /**
   * Keeps landing and gameplay layouts in step with the window and screen:
   * integer canvas sizing, the desktop left console, anchored mountain gauge,
   * and the pixel-grid backdrop (mountain on landing, quiet stars in game).
   * Run every frame; it measures, and only resizes or repaints on change.
   */
  const layoutStage = (overlay: Overlay): boolean => {
    const enoughSpace = stage.clientWidth >= WIDE_LANDING;
    const wideLand = overlay.landing && enoughSpace;
    const widePlay = overlay.inGame && !overlay.isTouchMode && enoughSpace;
    const nextWide = widePlay || wideLand;
    overlay.setWideGame(nextWide);
    stage.classList.toggle('in-game', overlay.inGame);
    stage.classList.toggle('wide-game', widePlay);
    stage.classList.toggle('wide-landing', wideLand);
    // Over the screen's foot, and only for choosing a course: an invitation's
    // course is the host's.
    const shelf = wideLand && overlay.cards.current === 'title';
    stage.classList.toggle('with-shelf', shelf);
    if (wide !== nextWide) {
      wide = nextWide;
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
    const lead = overlay.cards.card ?? overlay.consoleBox;
    setContentLeft(lead ? lead.getBoundingClientRect().left : screenBox.left + origin.left);

    if (wide) stage.style.setProperty('--game-size', canvas.style.width);
    if (overlay.inGame || wideLand) {
      const margin = wide
        ? stage.clientWidth - SIDE_SPACE - screenBox.width - MOUNTAIN_GAP
        : (stage.clientWidth - screenBox.width) / 2;
      heightBar.layout(wide, margin, screenBox.width, overlay.inGame && overlay.isTouchMode);
    }

    if (wideLand) {
      // The card fills the column held open for the console, right edge to right
      // edge, so it covers none of the race and the two swap without the race or
      // the gauge moving. Published as a distance from the stage's right edge,
      // which is what the overlay's padding needs.
      const slotEdge = workspace.getBoundingClientRect().left - origin.left + CONSOLE_WIDTH;
      setSlotRight(origin.width - slotEdge);
    }

    // Not over the course shelf, whose cartridges they would stripe.
    const scanHeight = screenBox.height - (shelf ? SHELF_OVER : 0);
    placeScanlines(overlay.inGame ? null : { ...screenBox, height: scanHeight });
    placeGlow(wideLand ? screenBox : null);
    placeOverGame(overlay.inGame ? screenBox : null);

    if (wideLand && overlay.cards.card) {
      backdrop.show({
        width: origin.width,
        height: origin.height,
        scale: screenBox.width / SCREEN_W,
        race: screenBox,
        card: box(overlay.cards.card.getBoundingClientRect()),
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
    return wideLand;
  };

  return { ctx, heightBar, clock, bestNotice, layoutStage };
}
