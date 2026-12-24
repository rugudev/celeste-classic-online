import { describe, expect, it } from 'vitest';
import {
  isInGame,
  isLanding,
  showsLandingPage,
  stageMode,
  type ScreenName,
} from '../src/ui/screens.ts';

const WIDE = 1440;
const NARROW = 1099;
const SCREENS: ScreenName[] = ['title', 'invite', 'connecting', 'solo', 'playing', 'error'];

describe('screens', () => {
  it('shows the landing page while connecting', () => {
    expect(SCREENS.filter(showsLandingPage)).toEqual(['title', 'invite', 'connecting']);
  });

  it('does not count connecting as a screen to pick a course or start a climb from', () => {
    expect(SCREENS.filter(isLanding)).toEqual(['title', 'invite']);
    expect(SCREENS.filter(isInGame)).toEqual(['solo', 'playing']);
  });
});

describe('stageMode', () => {
  it.each([false, true])(
    'lays a connection out as the screen it was started from (touch: %s)',
    (touch) => {
      for (const from of ['title', 'invite'] as const) {
        for (const width of [WIDE, 1100, NARROW, 390]) {
          expect(stageMode('connecting', from, touch, width)).toEqual(
            stageMode(from, from, touch, width),
          );
        }
      }
    },
  );

  it('keeps the wide landing layout while connecting, and the shelf only from the title', () => {
    expect(stageMode('connecting', 'title', false, WIDE)).toEqual({
      wideLanding: true,
      widePlay: false,
      shelf: true,
    });
    expect(stageMode('connecting', 'invite', false, WIDE).shelf).toBe(false);
  });

  it('leaves the landing layout for the error screen and for a climb', () => {
    const none = { wideLanding: false, widePlay: false, shelf: false };
    expect(stageMode('error', 'title', false, WIDE)).toEqual(none);
    for (const screen of ['solo', 'playing'] as const) {
      expect(stageMode(screen, 'title', false, WIDE)).toEqual({ ...none, widePlay: true });
      expect(stageMode(screen, 'title', true, WIDE)).toEqual(none);
      expect(stageMode(screen, 'title', false, NARROW)).toEqual(none);
    }
  });
});
