/**
 * JSON laid out the way the project's Prettier settings lay it out, so a
 * course saved from the editor into public/courses passes `npm run lint`
 * untouched. Our own code (MIT).
 *
 * Course files hold only objects, arrays of objects, strings or lists of
 * numbers, and plain values, which keeps the rules short: objects always open onto their own
 * lines (Prettier keeps an object that was written that way), and an array
 * of plain values stays on one line when it fits the print width, trailing
 * comma included. So does a list with one such array in it, but not one with
 * more: Prettier gives each of those a line.
 */

/** The `printWidth` in .prettierrc.json. */
const PRINT_WIDTH = 100;
const INDENT = '  ';

type Json = string | number | boolean | null | Json[] | { [key: string]: Json };

function isPlain(v: Json): v is string | number | boolean | null {
  return v === null || typeof v !== 'object';
}

function write(value: Json, indent: string, lead: number, trail: number): string {
  if (isPlain(value)) return JSON.stringify(value);
  const flatten = (list: Json[]): string => `[${list.map((v) => JSON.stringify(v)).join(', ')}]`;
  const inner = indent + INDENT;
  if (Array.isArray(value)) {
    if (value.length === 0) return '[]';
    const [only] = value;
    const wraps = value.length === 1 && Array.isArray(only) && only.every(isPlain);
    if (value.every(isPlain) || wraps) {
      const flat = wraps ? `[${flatten(only)}]` : flatten(value);
      if (lead + flat.length + trail <= PRINT_WIDTH) return flat;
    }
    const items = value.map(
      (v, i) => inner + write(v, inner, inner.length, i < value.length - 1 ? 1 : 0),
    );
    return `[\n${items.join(',\n')}\n${indent}]`;
  }
  const entries = Object.entries(value);
  if (entries.length === 0) return '{}';
  const lines = entries.map(([key, v], i) => {
    const prefix = `${inner}${JSON.stringify(key)}: `;
    return prefix + write(v, inner, prefix.length, i < entries.length - 1 ? 1 : 0);
  });
  return `{\n${lines.join(',\n')}\n${indent}}`;
}

/** `value` as JSON text, as Prettier would format it, with a final newline. */
export function jsonText(value: unknown): string {
  // A round trip drops what JSON cannot hold (undefined, functions), as
  // JSON.stringify would.
  return `${write(JSON.parse(JSON.stringify(value)) as Json, '', 0, 0)}\n`;
}
