/**
 * Pixel-art SVG icons for the HUD. Our own code (MIT).
 *
 * The HUD is DOM rather than canvas (see `height-bar.ts` for why), but it
 * should still look like it belongs to the cart: every icon here is drawn on an
 * integer pixel grid, one `<rect>` per run of same-coloured pixels, and is
 * scaled by a whole number so the pixels stay square. Keycap letters are drawn
 * with the cart's own 3x5 font for the same reason - page text at this size
 * would be the one blurry thing on the screen.
 */

import { CHAR_W, GLYPH_H, GLYPH_W, glyph, hasGlyphs } from '../engine/font.ts';
import { SHEET_W } from '../engine/gfx.ts';
import { cssColour } from '../engine/palette.ts';
import type { Device } from '../net/protocol.ts';

const SVG_NS = 'http://www.w3.org/2000/svg';

/**
 * How each character of a pixel map is painted. A character with no entry is
 * left transparent. `className` instead of `fill` leaves the colour to CSS,
 * which is how keycaps light up when their key is held.
 */
type Ink = Readonly<Record<string, { fill?: string; className?: string }>>;

/** Creates an SVG element with attributes, saving a pile of setAttribute. */
export function svgNode<K extends keyof SVGElementTagNameMap>(
  tag: K,
  attrs: Readonly<Record<string, string | number>> = {},
): SVGElementTagNameMap[K] {
  const node = document.createElementNS(SVG_NS, tag);
  for (const [name, value] of Object.entries(attrs)) node.setAttribute(name, String(value));
  return node;
}

/** A pixel canvas: `width` x `height` pixels, drawn `scale` times larger. */
function pixelSvg(width: number, height: number, scale: number, className: string): SVGSVGElement {
  return svgNode('svg', {
    class: className,
    viewBox: `0 0 ${width} ${height}`,
    width: width * scale,
    height: height * scale,
    'shape-rendering': 'crispEdges',
    'aria-hidden': 'true',
  });
}

/** Paints a pixel map, merging each horizontal run of one colour into a rect. */
function paint(
  parent: SVGElement,
  rows: readonly string[],
  ink: Ink,
  originX = 0,
  originY = 0,
): void {
  for (let y = 0; y < rows.length; y++) {
    const row = rows[y];
    let x = 0;
    while (x < row.length) {
      const style = ink[row[x]];
      if (!style) {
        x++;
        continue;
      }
      let run = 1;
      while (x + run < row.length && row[x + run] === row[x]) run++;
      const attrs: Record<string, string | number> = {
        x: originX + x,
        y: originY + y,
        width: run,
        height: 1,
      };
      if (style.fill) attrs.fill = style.fill;
      if (style.className) attrs.class = style.className;
      parent.append(svgNode('rect', attrs));
      x += run;
    }
  }
}

// -- the climber -----------------------------------------------------------

/**
 * Madeline, looking up at what she is climbing.
 *
 * This is not drawn by hand: it is sprite 7 of the cart with its hair put
 * where the cart would put it. The hair is never part of the sprite - the
 * game keeps a chain of five blobs of radius 2, 2, 1, 1, 1, each easing two
 * thirds of the way toward the one in front of it, and paints them with
 * `circfill` every frame. These pixels are that chain at rest, settled behind
 * her head because the chain is anchored two pixels behind her face, painted
 * with the same midpoint fill the engine uses and with the sprite laid over
 * the top - exactly the order `draw_hair` then `spr` produces on screen.
 *
 * `tests/ui-icons.test.ts` re-derives the hair from `hair.ts` and fails if
 * these pixels and the game ever disagree.
 */
const CLIMBER_ROWS: readonly string[] = [
  '.hhhhhhh.',
  'hhhsesseh',
  'hhhsssssh',
  'hhhsssssh',
  '.hhbbbbh.',
  '..hbbbb..',
  '...l..l..',
];

/** Where the sprite's own left edge sits inside `CLIMBER_ROWS`. */
const SPRITE_X = 1;
/** Which row of `CLIMBER_ROWS` the sprite's top row became. */
const SPRITE_Y = -1;

/** The middle of her body, and the row her feet stand on. */
const BODY_CENTRE = SPRITE_X + 4;
const FEET_ROW = SPRITE_Y + 8;

const SKIN = cssColour(15);
const EYES = cssColour(1);
const SHIRT = cssColour(3);
const SOCKS = cssColour(7);

/**
 * Rings a pixel map in black, one pixel thick.
 *
 * The cart never does this - on its own screen Madeline always has rock or sky
 * behind her and the palette does the separating. The gauge has no such luxury:
 * the same marker has to sit on unlit rock, lit rock and snow, so it carries
 * its own edge.
 */
function outline(rows: readonly string[]): string[] {
  const width = rows[0].length + 2;
  const blank = '.'.repeat(width);
  const grid = [blank, ...rows.map((row) => `.${row}.`), blank].map((row) => [...row]);
  const filled = (x: number, y: number): boolean =>
    grid[y] !== undefined && grid[y][x] !== undefined && grid[y][x] !== '.';

  return grid.map((row, y) =>
    row
      .map((cell, x) => {
        if (cell !== '.') return cell;
        const touching =
          filled(x - 1, y) || filled(x + 1, y) || filled(x, y - 1) || filled(x, y + 1);
        return touching ? 'o' : '.';
      })
      .join(''),
  );
}

const CLIMBER_ART = outline(CLIMBER_ROWS);

/** Everything the gauge needs to place a climber, in icon pixels. */
export const CLIMBER = {
  width: CLIMBER_ART[0].length,
  height: CLIMBER_ART.length,
  /** Distance from the icon's left edge to the middle of her body. */
  anchorX: BODY_CENTRE + 1,
  /** Rows of icon below her feet: the outline, and nothing else. */
  anchorBelow: CLIMBER_ART.length - (FEET_ROW + 1),
  /** The art itself, unpadded, so a test can check it against the game. */
  rows: CLIMBER_ROWS,
  /** Where the cart's sprite sits inside `rows`. */
  spriteX: SPRITE_X,
  spriteY: SPRITE_Y,
} as const;

/** One climber, hair in their own colour, standing on the bottom of the icon. */
export function climberIcon(hair: string, scale = 2, className = 'px'): SVGSVGElement {
  const node = pixelSvg(CLIMBER.width, CLIMBER.height, scale, className);
  paint(node, CLIMBER_ART, {
    h: { fill: hair },
    s: { fill: SKIN },
    e: { fill: EYES },
    b: { fill: SHIRT },
    l: { fill: SOCKS },
    o: { fill: '#000000' },
  });
  return node;
}

// -- pixel text --------------------------------------------------------------

/**
 * A line of text in the 3x5 font, as crisp pixels at any whole-number scale.
 * The colour comes from CSS (`currentColor`), so it follows the theme. It is
 * decoration: callers put the same words somewhere a screen reader can see.
 */
export function pixelText(text: string, scale = 2, className = 'pixel-text'): SVGSVGElement {
  const advance = GLYPH_W + 1;
  const width = Math.max(1, text.length * advance - 1);
  const node = pixelSvg(width, GLYPH_H, scale, className);
  [...text].forEach((ch, i) => {
    paint(node, letterGlyph(ch), { '#': { fill: 'currentColor' } }, i * advance, 0);
  });
  return node;
}

/** The summit flag, for the top of the climb gauge. */
const FLAG: readonly string[] = ['.p....', '.pfff.', '.pffff', '.pfff.', '.p....', '.p....'];

export function flagIcon(scale = 2, className = 'px'): SVGSVGElement {
  const node = pixelSvg(6, 6, scale, className);
  paint(node, FLAG, { p: { fill: cssColour(6) }, f: { fill: cssColour(8) } });
  return node;
}

/** A strawberry, for a course finished with every one. */
const STRAWBERRY: readonly string[] = [
  '..g.g..',
  '.ggggg.',
  'rrgggrr',
  'rryrrrr',
  'rrrrryr',
  '.rryrr.',
  '..rrr..',
];

export function strawberryIcon(scale = 2, className = 'px'): SVGSVGElement {
  const node = pixelSvg(7, 7, scale, className);
  const ink = { g: { fill: cssColour(11) }, r: { fill: cssColour(8) }, y: { fill: cssColour(10) } };
  paint(node, STRAWBERRY, ink);
  return node;
}

/** A trophy, for your records. */
const TROPHY: readonly string[] = [
  'ooooooooo',
  'o.yyyyy.o',
  'o.yyyyy.o',
  '.oyyyyyo.',
  '...yyy...',
  '....y....',
  '..yyyyy..',
];

export function trophyIcon(scale = 2, className = 'px'): SVGSVGElement {
  const node = pixelSvg(9, 7, scale, className);
  paint(node, TROPHY, { o: { fill: cssColour(9) }, y: { fill: cssColour(10) } });
  return node;
}

/** A stopwatch, for the time a climb has taken. */
const STOPWATCH: readonly string[] = [
  '...ww....',
  '..wwwww..',
  '.wwkkkww.',
  'wwkkrkkww',
  'wkkkrkkkw',
  'wkkkrrrkw',
  'wwkkkkkww',
  '.wwkkkww.',
  '..wwwww..',
];

export function stopwatchIcon(scale = 2, className = 'px'): SVGSVGElement {
  const node = pixelSvg(9, 9, scale, className);
  paint(node, STOPWATCH, {
    w: { fill: cssColour(7) },
    k: { fill: cssColour(0) },
    r: { fill: cssColour(8) },
  });
  return node;
}

/** A skull, for deaths. */
const SKULL: readonly string[] = [
  '.wwwww.',
  'wwwwwww',
  'w..w..w',
  'w..w..w',
  'www.www',
  '.wwwww.',
  '.w.w.w.',
];

export function skullIcon(scale = 2, className = 'px'): SVGSVGElement {
  const node = pixelSvg(7, 7, scale, className);
  paint(node, SKULL, { w: { fill: cssColour(7) } });
  return node;
}

/** A strip of terrain, and an outlined tile above it where the next one goes: building rooms. */
const BLOCKS: readonly string[] = [
  '....oooo',
  '....o..o',
  '....o..o',
  '....oooo',
  'gggggggg',
  'gggggggg',
  'gggggggg',
  'gggggggg',
];

export function blocksIcon(scale = 2, className = 'px'): SVGSVGElement {
  const node = pixelSvg(8, 8, scale, className);
  paint(node, BLOCKS, { o: { fill: cssColour(6) }, g: { fill: cssColour(5) } });
  return node;
}

// -- keycaps ----------------------------------------------------------------

const CAP_W = 9;
const CAP_H = 9;

/** A key: a cap with its corner pixels knocked off, and a hollow face. */
function capRows(width: number): string[] {
  const edge = `.${'#'.repeat(width - 2)}.`;
  const face = `#${'o'.repeat(width - 2)}#`;
  return [edge, ...Array.from({ length: CAP_H - 2 }, () => face), edge];
}

/** Arrow heads, drawn in the spirit of the cart's font rather than as text. */
const ARROWS: Readonly<Record<Direction, readonly string[]>> = {
  left: ['..#', '.##', '###', '.##', '..#'],
  right: ['#..', '##.', '###', '##.', '#..'],
  up: ['..#..', '.###.', '#####'],
  down: ['#####', '.###.', '..#..'],
};

export type Direction = 'left' | 'right' | 'up' | 'down';

/** The cart's font, unpacked back into a pixel map. */
function letterGlyph(ch: string): string[] {
  const bits = glyph(ch.charCodeAt(0));
  const rows: string[] = [];
  for (let y = 0; y < GLYPH_H; y++) {
    let row = '';
    for (let x = 0; x < GLYPH_W; x++) row += (bits[y] >> x) & 1 ? '#' : '.';
    rows.push(row);
  }
  return rows;
}

/** A keycap with `glyphRows` centred on its face, widened to fit them. */
function keycap(glyphRows: readonly string[], scale: number): SVGSVGElement {
  const capW = Math.max(CAP_W, glyphRows[0].length + 6);
  const node = pixelSvg(capW, CAP_H, scale, 'kc');
  paint(node, capRows(capW), { '#': { className: 'kc-edge' }, o: { className: 'kc-face' } });
  paint(
    node,
    glyphRows,
    { '#': { className: 'kc-ink' } },
    Math.floor((capW - glyphRows[0].length) / 2),
    Math.floor((CAP_H - glyphRows.length) / 2),
  );
  return node;
}

/** A lettered key, e.g. `letterKey('z')`. */
export function letterKey(ch: string, scale = 2): SVGSVGElement {
  return keycap(letterGlyph(ch), scale);
}

/** A key by its name, e.g. `namedKey('space')`. */
export function namedKey(name: string, scale = 2): SVGSVGElement {
  if (hasGlyphs(name)) {
    const letters = [...name].map(letterGlyph);
    const rows = letters[0].map((_, y) => letters.map((rows) => rows[y]).join('.'));
    return keycap(rows, scale);
  }
  // A letter the cart's font lacks, as on many layouts: the page's font then.
  const blank = '.'.repeat(name.length * CHAR_W - 1);
  const node = keycap([blank], scale);
  const text = svgNode('text', {
    class: 'kc-ink',
    x: '50%',
    y: 7,
    'font-size': 7,
    'text-anchor': 'middle',
  });
  text.textContent = name;
  node.append(text);
  return node;
}

/** An arrow key. */
export function arrowKey(direction: Direction, scale = 2): SVGSVGElement {
  return keycap(ARROWS[direction], scale);
}

// -- cart sprites as DOM icons ---------------------------------------------

/** The cart's idle climber sprite, and the red hair index inside it. */
export const IDLE_CLIMBER_SPRITE = 1;
const CLIMBER_HAIR_COLOUR = 8;
/** The golden key and green summit flag sprites from the cart. */
export const KEY_SPRITE = 8;
export const SUMMIT_FLAG_SPRITE = 118;

/** Paints one 8x8 sprite from the sheet into `parent`, skipping index 0. */
function paintSprite(
  parent: SVGElement,
  sprites: Uint8Array,
  index: number,
  originX = 0,
  originY = 0,
  swap?: Readonly<Record<number, number>>,
): void {
  const sx = (index % 16) * 8;
  const sy = Math.floor(index / 16) * 8;
  for (let y = 0; y < 8; y++) {
    let x = 0;
    while (x < 8) {
      const raw = sprites[(sy + y) * SHEET_W + (sx + x)];
      if (raw === 0) {
        x++;
        continue;
      }
      const colour = swap?.[raw] ?? raw;
      let run = 1;
      while (x + run < 8) {
        const nextRaw = sprites[(sy + y) * SHEET_W + (sx + x + run)];
        if (nextRaw === 0) break;
        const nextColour = swap?.[nextRaw] ?? nextRaw;
        if (nextColour !== colour) break;
        run++;
      }
      parent.append(
        svgNode('rect', {
          x: originX + x,
          y: originY + y,
          width: run,
          height: 1,
          fill: cssColour(colour),
        }),
      );
      x += run;
    }
  }
}

/** One 8x8 cart sprite rendered as a crisp pixel SVG. */
export function spriteIcon(
  sprites: Uint8Array,
  index: number,
  scale = 3,
  className = 'px',
): SVGSVGElement {
  const node = pixelSvg(8, 8, scale, className);
  paintSprite(node, sprites, index);
  return node;
}

/**
 * Climbers standing shoulder to shoulder (7px apart), each with their own hair
 * colour. Used on the title card to stand for racing together.
 */
export function climberGroupIcon(
  sprites: Uint8Array,
  hairColours: readonly number[],
  scale = 3,
  className = 'px',
): SVGSVGElement {
  const step = 7;
  const width = Math.max(8, (hairColours.length - 1) * step + 8);
  const node = pixelSvg(width, 8, scale, className);
  hairColours.forEach((colour, i) => {
    const swap = colour === CLIMBER_HAIR_COLOUR ? undefined : { [CLIMBER_HAIR_COLOUR]: colour };
    paintSprite(node, sprites, IDLE_CLIMBER_SPRITE, i * step, 0, swap);
  });
  return node;
}

// -- 12x12 monochrome UI icons ---------------------------------------------

const UI_ICON_INK: Ink = { '#': { fill: 'currentColor' } };

const UI_ICONS = {
  code: [
    '............',
    '.......#....',
    '......##....',
    '..#...#..#..',
    '.#...##...#.',
    '#....#.....#',
    '#....#.....#',
    '.#..##....#.',
    '..#.#....#..',
    '....#.......',
    '............',
    '............',
  ],
  gear: [
    '.....##.....',
    '.##..##..##.',
    '.##########.',
    '..###..###..',
    '..##....##..',
    '###......###',
    '###......###',
    '..##....##..',
    '..###..###..',
    '.##########.',
    '.##..##..##.',
    '.....##.....',
  ],
  back: [
    '............',
    '...##.......',
    '...##.......',
    '.##.........',
    '.##.........',
    '.##########.',
    '.##########.',
    '.##.........',
    '.##.........',
    '...##.......',
    '...##.......',
    '............',
  ],
  soundOn: [
    '............',
    '....#.......',
    '...##...#...',
    '..###....#..',
    '#####.#...#.',
    '#####..#...#',
    '#####..#...#',
    '#####.#...#.',
    '..###....#..',
    '...##...#...',
    '....#.......',
    '............',
  ],
  soundOff: [
    '............',
    '....#.......',
    '...##.......',
    '..###.#....#',
    '#####..#..#.',
    '#####...##..',
    '#####...##..',
    '#####..#..#.',
    '..###.#....#',
    '...##.......',
    '....#.......',
    '............',
  ],
  chat: [
    '............',
    '.##########.',
    '##........##',
    '##.##..##.##',
    '##........##',
    '##.######.##',
    '##........##',
    '.####..####.',
    '...##.##....',
    '...###......',
    '...#........',
    '............',
  ],
  info: [
    '..########..',
    '.#........#.',
    '#....##....#',
    '#....##....#',
    '#..........#',
    '#....##....#',
    '#....##....#',
    '#....##....#',
    '#....##....#',
    '#..........#',
    '.#........#.',
    '..########..',
  ],
} as const satisfies Record<string, readonly string[]>;

export type UiIconName = keyof typeof UI_ICONS;

// -- touch action buttons ----------------------------------------------------

/**
 * Jump is an arrow leaving the ground; dash is an arrow trailing speed lines.
 * Drawn in `currentColor`, so the dash arrow can take the hair colour.
 */
const ACTION_ICONS = {
  jump: [
    '....#....',
    '...###...',
    '..#####..',
    '.#######.',
    '...###...',
    '...###...',
    '...###...',
    '.........',
    '#########',
  ],
  dash: [
    '.......#...',
    '.......##..',
    '##.#######.',
    '...########',
    '##.#######.',
    '.......##..',
    '.......#...',
  ],
} as const satisfies Record<string, readonly string[]>;

export type ActionIconName = keyof typeof ACTION_ICONS;

/** The picture on a touch action button, painted in `currentColor`. */
export function actionIcon(name: ActionIconName, scale = 3, className = 'tc-icon'): SVGSVGElement {
  const rows = ACTION_ICONS[name];
  const node = pixelSvg(rows[0].length, rows.length, scale, className);
  paint(node, rows, { '#': { fill: 'currentColor' } });
  return node;
}

/** A 12x12 monochrome pixel UI icon painted in `currentColor`. */
export function uiIcon(name: UiIconName, scale = 2, className = 'ui-icon'): SVGSVGElement {
  const rows = UI_ICONS[name];
  const node = pixelSvg(rows[0].length, rows.length, scale, className);
  paint(node, rows, UI_ICON_INK);
  return node;
}

// -- course editor tools -----------------------------------------------------

/** 6x6 monochrome icons for the course editor's buttons, in `currentColor`. */
const EDITOR_ICONS = {
  plus: ['..##..', '..##..', '######', '######', '..##..', '..##..'],
  copy: ['####..', '#..#..', '#.####', '###..#', '..#..#', '..####'],
  trash: ['.####.', '######', '.#..#.', '.#..#.', '.#..#.', '.####.'],
  new: ['####..', '#..##.', '#...##', '#....#', '#....#', '######'],
  open: ['###...', '#..###', '#....#', '######', '#....#', '######'],
  save: ['#####.', '#...##', '#...##', '######', '#.##.#', '######'],
  play: [
    '#.....',
    '##....',
    '###...',
    '####..',
    '#####.',
    '######',
    '#####.',
    '####..',
    '###...',
    '##....',
    '#.....',
  ],
  stop: [
    '##########',
    '##########',
    '##########',
    '##########',
    '##########',
    '##########',
    '##########',
    '##########',
    '##########',
    '##########',
  ],
  left: ['.#', '##', '.#'],
  right: ['#.', '##', '#.'],
  turn: ['.##.#', '#..##', '#.###', '#....', '.###.'],
  text: ['######', '######', '..##..', '..##..', '..##..', '..##..'],
  // What a path does, in the editor's box beside one.
  slow: [
    '........',
    '...#....',
    '....#...',
    '.....#..',
    '....#...',
    '...#....',
    '........',
    '........',
  ],
  medium: [
    '........',
    '..#..#..',
    '...#..#.',
    '....#..#',
    '...#..#.',
    '..#..#..',
    '........',
    '........',
  ],
  fast: [
    '........',
    '#..#..#.',
    '.#..#..#',
    '..#..#..',
    '.#..#..#',
    '#..#..#.',
    '........',
    '........',
  ],
  zip: [
    '#..#..#.',
    '.#..#..#',
    '..#..#..',
    '.#..#..#',
    '#..#..#.',
    '........',
    '########',
    '........',
  ],
  'back-forth': [
    '........',
    '.#....#.',
    '##....##',
    '########',
    '##....##',
    '.#....#.',
    '........',
    '........',
  ],
  clockwise: [
    '..####.#',
    '.#....##',
    '#....###',
    '#.......',
    '#......#',
    '.#....#.',
    '..####..',
    '........',
  ],
  steady: [
    '......#.',
    '.....#..',
    '....#...',
    '...#....',
    '..#.....',
    '.#......',
    '#.......',
    '........',
  ],
  eased: [
    '....####',
    '...#....',
    '...#....',
    '...#....',
    '...#....',
    '...#....',
    '###.....',
    '........',
  ],
  track: [
    '........',
    '........',
    '........',
    '########',
    '########',
    '........',
    '........',
    '........',
  ],
  dots: [
    '........',
    '........',
    '........',
    '##.##.##',
    '##.##.##',
    '........',
    '........',
    '........',
  ],
  hidden: [
    '#.......',
    '.#......',
    '..#.....',
    '#..#.###',
    '##..#.##',
    '.....#..',
    '......#.',
    '.......#',
  ],
  wait0: [
    '........',
    '.#....#.',
    '..#..#..',
    '...##...',
    '...##...',
    '..#..#..',
    '.#....#.',
    '........',
  ],
  wait1: [
    '..####..',
    '.#....#.',
    '#..#...#',
    '#..#...#',
    '#..#...#',
    '#......#',
    '.#....#.',
    '..####..',
  ],
  wait2: [
    '..####..',
    '.#....#.',
    '#..#...#',
    '#..#...#',
    '#..###.#',
    '#......#',
    '.#....#.',
    '..####..',
  ],
  select: [
    '###..###',
    '#......#',
    '#......#',
    '........',
    '........',
    '#......#',
    '#......#',
    '###..###',
  ],
  anticlockwise: [
    '#.####..',
    '##....#.',
    '###....#',
    '.......#',
    '#......#',
    '.#....#.',
    '..####..',
    '........',
  ],
  caret: ['#####', '.###.', '..#..'],
  record: [
    '...####...',
    '.##....##.',
    '.#......#.',
    '#...##...#',
    '#..####..#',
    '#..####..#',
    '#...##...#',
    '.#......#.',
    '.##....##.',
    '...####...',
  ],
  watch: [
    '..........',
    '..######..',
    '.##....##.',
    '##..##..##',
    '#..####..#',
    '##..##..##',
    '.##....##.',
    '..######..',
    '..........',
    '..........',
  ],
  note: ['...###', '...#.#', '...#.#', '.###.#', '####..', '.##...'],
  drag: ['.##.', '####', '....', '####', '.##.'],
  check: ['.....#', '....##', '#..##.', '####..', '.##...'],
  warn: ['..##..', '..##..', '..##..', '......', '..##..'],
} as const satisfies Record<string, readonly string[]>;

export type EditorIconName = keyof typeof EDITOR_ICONS;

/** One of the course editor's small icons, painted in `currentColor`. */
export function editorIcon(name: EditorIconName, scale = 2, className = 'px'): SVGSVGElement {
  const rows = EDITOR_ICONS[name];
  const node = pixelSvg(rows[0].length, rows.length, scale, className);
  paint(node, rows, UI_ICON_INK);
  return node;
}

// -- roster devices ----------------------------------------------------------

/**
 * What a player is on, drawn in the roster in place of a colour swatch. The
 * phone has rounded corners and solid bezels so it doesn't read as a box.
 */
const DEVICE_ICONS = {
  desktop: ['#######', '#.....#', '#.....#', '#.....#', '#######', '..###..'],
  touch: ['.###.', '#####', '#...#', '#...#', '#...#', '#...#', '#####', '.###.'],
} as const satisfies Record<Device, readonly string[]>;

/**
 * The host's crown, sitting a pixel above the device so the two read as
 * separate shapes. Its middle point rises above the sides, as a crown's does;
 * it is painted orange (`.player-crown`), so the colour says "crown" even
 * where three pixels of width can't.
 */
const DEVICE_CROWNS = {
  desktop: ['...c...', '.c.c.c.', '.ccccc.'],
  touch: ['..c..', 'c.c.c', 'ccccc'],
} as const satisfies Record<Device, readonly string[]>;

/** The pixel map of a roster device icon: '#' is the device, 'c' the crown. */
export function deviceArt(device: Device, host: boolean): readonly string[] {
  const body = DEVICE_ICONS[device];
  if (!host) return body;
  const crown = DEVICE_CROWNS[device];
  return [...crown, '.'.repeat(crown[0].length), ...body];
}

/** What a roster device icon says to a screen reader and in its tooltip. */
export function deviceLabel(device: Device, host: boolean, away: boolean): string {
  const parts = [device === 'touch' ? 'on a phone or tablet' : 'on a computer'];
  if (host) parts.push('host');
  if (away) parts.push('away');
  return parts.join(', ');
}

/**
 * The roster's device icon, painted in `currentColor` and labelled for screen
 * readers. It also carries the player's role and state, so a chip needs no
 * second icon: the host wears a crown, and an away player's icon is dimmed
 * (`.is-away`, in CSS).
 */
export function deviceIcon(
  device: Device,
  { host = false, away = false }: { host?: boolean; away?: boolean } = {},
  scale = 2,
  className = 'player-device',
): SVGSVGElement {
  const rows = deviceArt(device, host);
  const classes = [
    className,
    `is-${device}`,
    ...(host ? ['is-host'] : []),
    ...(away ? ['is-away'] : []),
  ];
  const node = pixelSvg(rows[0].length, rows.length, scale, classes.join(' '));
  const label = deviceLabel(device, host, away);
  node.removeAttribute('aria-hidden');
  node.setAttribute('role', 'img');
  node.setAttribute('aria-label', label);
  const title = svgNode('title');
  title.textContent = label;
  node.append(title);
  paint(node, rows, { '#': { fill: 'currentColor' }, c: { className: 'player-crown' } });
  return node;
}
