import { describe, expect, it } from 'vitest';
import { LuaFactory } from 'wasmoon';
import {
  hasCart,
  normaliseNe,
  readCartLua,
  translateCart,
  translateLine,
  untranslateLine,
} from './diff/cart-lua.ts';

describe('translating PICO-8 Lua to stock Lua', () => {
  it('expands compound assignment', () => {
    expect(translateLine('\t\tthis.spr_off+=0.25')).toBe('\t\tthis.spr_off=this.spr_off+(0.25)');
    expect(translateLine('this.x+=-1+rnd(2)')).toBe('this.x=this.x+(-1+rnd(2))');
    expect(translateLine(' this.dash_effect_time -=1')).toBe(
      ' this.dash_effect_time=this.dash_effect_time-(1)',
    );
    expect(translateLine('a*=2 -- double')).toBe('a=a*(2) -- double');
  });

  it('ends the right-hand side where the next statement on the line starts', () => {
    expect(translateLine('\tif freeze>0 then freeze-=1 return end')).toBe(
      '\tif freeze>0 then freeze=freeze-(1) return end',
    );
  });

  it('leaves comparisons alone', () => {
    for (const line of ['if a==b then', 'if a<=b then', 'if a>=b then', 'if a~=b then']) {
      expect(translateLine(line)).toBe(line);
    }
  });

  it('spells != as ~=', () => {
    expect(translateLine('if this.spd.x!=0 then')).toBe('if this.spd.x~=0 then');
  });

  it('expands a one-line if', () => {
    expect(translateLine('\t\tif (pause_player) return')).toBe(
      '\t\tif pause_player then return end',
    );
    expect(translateLine('if (f(a) and b) x+=1')).toBe('if f(a) and b then x=x+(1) end');
  });

  it('leaves an ordinary if with a parenthesised condition alone', () => {
    expect(translateLine('if (a or b) and c then')).toBe('if (a or b) and c then');
    expect(translateLine('if (a) then')).toBe('if (a) then');
  });

  it('can undo every rule', () => {
    for (const line of [
      '\t\tthis.spr_off+=0.25',
      'this.x+=-1+rnd(2)',
      '\tif freeze>0 then freeze-=1 return end',
      '\t\tif (pause_player) return',
    ]) {
      expect(untranslateLine(translateLine(line))).toContain(line);
    }
  });
});

describe.skipIf(!hasCart())('translating the real cart', () => {
  it('keeps every line on its own line number and changes only syntax', () => {
    const original = readCartLua().split('\n');
    const translated = translateCart(original.join('\n')).split('\n');
    expect(translated.length).toBe(original.length);

    const squash = (s: string): string => s.replace(/\s+/g, '');
    let changed = 0;
    translated.forEach((line, i) => {
      if (line === original[i]) return;
      changed++;
      // Undoing the rules must give back the original, give or take
      // whitespace and the spelling of "not equal".
      expect(untranslateLine(line).map(squash), `line ${i + 1}`).toContain(
        squash(normaliseNe(original[i])),
      );
    });
    // 68 compound assignments, 12 lines with !=, 1 one-line if.
    expect(changed).toBe(81);
  });

  it('compiles on stock Lua 5.4', async () => {
    const lua = await new LuaFactory().createEngine();
    try {
      // `load` only compiles; nothing in the cart runs.
      lua.global.set('__src', translateCart(readCartLua()));
      const err = lua.doStringSync('local f, err = load(__src, "celeste") return err') as
        string | null;
      expect(err ?? null).toBeNull();
    } finally {
      lua.global.close();
    }
  });
});
