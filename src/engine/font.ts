/**
 * A 3x5 pixel font in the PICO-8 style, laid out on PICO-8's text metrics:
 * each glyph sits in a 4x6 cell, so characters advance 4px and lines 6px.
 *
 * These glyph shapes are our own (MIT), not PICO-8's font data. The cart only
 * prints lowercase, so - as in PICO-8 - a-z are drawn as capital letterforms
 * and uppercase input maps to the same glyphs.
 */

export const GLYPH_W = 3;
export const GLYPH_H = 5;
/** Horizontal advance per character, including the 1px gap. */
export const CHAR_W = 4;
/** Vertical advance per line, including the 1px gap. */
export const CHAR_H = 6;

/** Each glyph is 5 rows of 3 columns; '#' is ink, anything else is blank. */
const GLYPHS: Readonly<Record<string, readonly [string, string, string, string, string]>> = {
  ' ': ['...', '...', '...', '...', '...'],

  '0': ['###', '#.#', '#.#', '#.#', '###'],
  '1': ['.#.', '##.', '.#.', '.#.', '###'],
  '2': ['###', '..#', '###', '#..', '###'],
  '3': ['###', '..#', '.##', '..#', '###'],
  '4': ['#.#', '#.#', '###', '..#', '..#'],
  '5': ['###', '#..', '###', '..#', '###'],
  '6': ['###', '#..', '###', '#.#', '###'],
  '7': ['###', '..#', '..#', '..#', '..#'],
  '8': ['###', '#.#', '###', '#.#', '###'],
  '9': ['###', '#.#', '###', '..#', '###'],

  a: ['.#.', '#.#', '###', '#.#', '#.#'],
  b: ['##.', '#.#', '##.', '#.#', '##.'],
  c: ['###', '#..', '#..', '#..', '###'],
  d: ['##.', '#.#', '#.#', '#.#', '##.'],
  e: ['###', '#..', '###', '#..', '###'],
  f: ['###', '#..', '###', '#..', '#..'],
  g: ['###', '#..', '#.#', '#.#', '###'],
  h: ['#.#', '#.#', '###', '#.#', '#.#'],
  i: ['###', '.#.', '.#.', '.#.', '###'],
  j: ['..#', '..#', '..#', '#.#', '###'],
  k: ['#.#', '#.#', '##.', '#.#', '#.#'],
  l: ['#..', '#..', '#..', '#..', '###'],
  m: ['#.#', '###', '###', '#.#', '#.#'],
  n: ['##.', '#.#', '#.#', '#.#', '#.#'],
  o: ['###', '#.#', '#.#', '#.#', '###'],
  p: ['###', '#.#', '###', '#..', '#..'],
  q: ['###', '#.#', '#.#', '###', '..#'],
  r: ['##.', '#.#', '##.', '#.#', '#.#'],
  s: ['###', '#..', '###', '..#', '###'],
  t: ['###', '.#.', '.#.', '.#.', '.#.'],
  u: ['#.#', '#.#', '#.#', '#.#', '###'],
  v: ['#.#', '#.#', '#.#', '#.#', '.#.'],
  w: ['#.#', '#.#', '###', '###', '#.#'],
  x: ['#.#', '#.#', '.#.', '#.#', '#.#'],
  y: ['#.#', '#.#', '###', '.#.', '.#.'],
  z: ['###', '..#', '.#.', '#..', '###'],

  '.': ['...', '...', '...', '...', '.#.'],
  ',': ['...', '...', '...', '.#.', '#..'],
  ':': ['...', '.#.', '...', '.#.', '...'],
  ';': ['...', '.#.', '...', '.#.', '#..'],
  '!': ['.#.', '.#.', '.#.', '...', '.#.'],
  '?': ['###', '..#', '.##', '...', '.#.'],
  "'": ['.#.', '.#.', '...', '...', '...'],
  '"': ['#.#', '#.#', '...', '...', '...'],
  '-': ['...', '...', '###', '...', '...'],
  '+': ['...', '.#.', '###', '.#.', '...'],
  '*': ['#.#', '.#.', '#.#', '...', '...'],
  '=': ['...', '###', '...', '###', '...'],
  '/': ['..#', '..#', '.#.', '#..', '#..'],
  '\\': ['#..', '#..', '.#.', '..#', '..#'],
  '<': ['..#', '.#.', '#..', '.#.', '..#'],
  '>': ['#..', '.#.', '..#', '.#.', '#..'],
  '(': ['..#', '.#.', '.#.', '.#.', '..#'],
  ')': ['#..', '.#.', '.#.', '.#.', '#..'],
  '[': ['.##', '.#.', '.#.', '.#.', '.##'],
  ']': ['##.', '.#.', '.#.', '.#.', '##.'],
  '#': ['#.#', '###', '#.#', '###', '#.#'],
  '%': ['#.#', '..#', '.#.', '#..', '#.#'],
  _: ['...', '...', '...', '...', '###'],
  '~': ['...', '..#', '###', '#..', '...'],
  '@': ['###', '#.#', '###', '#..', '.##'],
  $: ['.##', '##.', '.##', '##.', '.#.'],
  '&': ['##.', '##.', '###', '#.#', '###'],
  '^': ['.#.', '#.#', '...', '...', '...'],
};

/** Drawn for any character with no glyph, so missing text is visible. */
const FALLBACK: readonly [string, string, string, string, string] = [
  '###',
  '#.#',
  '#.#',
  '#.#',
  '###',
];

/**
 * Glyph bitmasks, one entry per character code, 5 rows of 3 bits each.
 * Bit 0 of a row is the leftmost pixel. Built once at module load.
 */
const GLYPH_BITS = new Map<number, Uint8Array>();

function pack(rows: readonly string[]): Uint8Array {
  const bits = new Uint8Array(GLYPH_H);
  for (let y = 0; y < GLYPH_H; y++) {
    const row = rows[y];
    let mask = 0;
    for (let x = 0; x < GLYPH_W; x++) {
      if (row[x] === '#') mask |= 1 << x;
    }
    bits[y] = mask;
  }
  return bits;
}

for (const [ch, rows] of Object.entries(GLYPHS)) {
  const bits = pack(rows);
  GLYPH_BITS.set(ch.charCodeAt(0), bits);
  // Uppercase prints the same letterforms, as it does in PICO-8.
  const upper = ch.toUpperCase();
  if (upper !== ch) GLYPH_BITS.set(upper.charCodeAt(0), bits);
}

const FALLBACK_BITS = pack(FALLBACK);

/** Returns the 5 row bitmasks for a character code. */
export function glyph(code: number): Uint8Array {
  return GLYPH_BITS.get(code) ?? FALLBACK_BITS;
}

/** Whether every character of `text` can be drawn. */
export function hasGlyphs(text: string): boolean {
  return [...text].every((ch) => GLYPH_BITS.has(ch.charCodeAt(0)));
}

/** The width in pixels that `print` would use for a single-line string. */
export function textWidth(text: string): number {
  return text.length * CHAR_W;
}
