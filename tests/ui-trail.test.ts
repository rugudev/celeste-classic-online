import { describe, expect, it } from 'vitest';
import { SUMMIT_LEVEL } from '../src/game/constants.ts';
import { formatRank } from '../src/ui/climbers.ts';
import { trailGroups } from '../src/ui/trail.ts';

function climber(level: number, isSelf = false) {
  return { id: String(level), level, hair: isSelf ? 'red' : 'yellow', label: '', isSelf };
}

describe('trail groups', () => {
  it('keeps you in front and counts only climbers beyond the visible three', () => {
    const peers = Array.from({ length: 11 }, () => climber(13));
    const groups = trailGroups([...peers, climber(14), climber(13, true)], 360, 2);
    expect(groups).toMatchObject([
      { level: 13, hair: ['red', 'yellow', 'yellow'], extra: 9 },
      { level: 14, hair: ['yellow'], extra: 0 },
    ]);
  });

  it('shows all three without an overflow badge', () => {
    const [group] = trailGroups([climber(1, true), climber(1), climber(1)], 360, 2);
    expect(group.hair).toHaveLength(3);
    expect(group.extra).toBe(0);
  });

  it.each([1, 2])('leaves space between neighboring groups at %ix', (scale) => {
    for (let level = 1; level < SUMMIT_LEVEL; level++) {
      const groups = trailGroups(
        [climber(level, true), climber(level + 1), climber(level - 1)],
        360,
        scale,
      );
      const [first, middle, last] = groups;
      expect(first.x).toBeGreaterThanOrEqual(10 * scale);
      expect(middle.x - first.x).toBeGreaterThanOrEqual(15 * scale);
      expect(last.x - middle.x).toBeGreaterThanOrEqual(15 * scale);
      expect(last.x).toBeLessThanOrEqual(360 - 16 * scale);
    }
  });

  it('preserves room order when every room is occupied in a compact header', () => {
    const players = Array.from({ length: SUMMIT_LEVEL + 1 }, (_, i) => climber(i, i === 14));
    const groups = trailGroups(players, 72, 1);
    expect(groups).toHaveLength(players.length);
    for (let i = 1; i < groups.length; i++) expect(groups[i].x).toBeGreaterThan(groups[i - 1].x);
  });
});

it('labels finishing positions including teens and later decades', () => {
  for (const place of [
    '1st',
    '2nd',
    '3rd',
    '4th',
    '11th',
    '12th',
    '13th',
    '21st',
    '22nd',
    '23rd',
    '112th',
  ]) {
    expect(formatRank(parseInt(place, 10), 120)).toBe(place + ' / 120 players');
  }
});
