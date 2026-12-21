import { describe, expect, it } from 'vitest';
import { SUMMIT_LEVEL } from '../src/game/classic-course.ts';
import { formatRank } from '../src/ui/climbers.ts';
import { trailGroups } from '../src/ui/trail.ts';

function climber(level: number, isSelf = false) {
  return { id: String(level), level, hair: isSelf ? 'red' : 'yellow', label: '', isSelf };
}

describe('trail groups', () => {
  it('keeps you in front and counts only climbers beyond the visible three', () => {
    const peers = Array.from({ length: 11 }, () => climber(13));
    const groups = trailGroups([...peers, climber(14), climber(13, true)], 360, 2, SUMMIT_LEVEL);
    expect(groups).toMatchObject([
      { level: 13, hair: ['red', 'yellow', 'yellow'], extra: 9 },
      { level: 14, hair: ['yellow'], extra: 0 },
    ]);
  });

  it('shows all three without an overflow badge', () => {
    const [group] = trailGroups([climber(1, true), climber(1), climber(1)], 360, 2, SUMMIT_LEVEL);
    expect(group.hair).toHaveLength(3);
    expect(group.extra).toBe(0);
  });

  it.each([1, 2])('keeps every group at its true room at %ix', (scale) => {
    const start = 10 * scale;
    const span = 360 - 26 * scale;
    for (let level = 1; level < SUMMIT_LEVEL; level++) {
      const groups = trailGroups(
        [climber(level, true), climber(level + 1), climber(level - 1)],
        360,
        scale,
        SUMMIT_LEVEL,
      );
      for (const group of groups) {
        expect(group.x).toBe(Math.round(start + (span * group.level) / SUMMIT_LEVEL));
      }
    }
  });

  it('does not move you ahead when someone is behind you', () => {
    for (const [width, scale] of [
      [360, 2],
      [180, 2],
      [120, 1],
    ]) {
      const alone = trailGroups([climber(1, true)], width, scale, SUMMIT_LEVEL)[0].x;
      const withFriend = trailGroups([climber(1, true), climber(0)], width, scale, SUMMIT_LEVEL);
      expect(withFriend.find((g) => g.level === 1)?.x).toBe(alone);
    }
  });

  it('keeps room order when every room is occupied in a compact header', () => {
    const players = Array.from({ length: SUMMIT_LEVEL + 1 }, (_, i) => climber(i, i === 14));
    const groups = trailGroups(players, 72, 1, SUMMIT_LEVEL).sort((a, b) => a.level - b.level);
    expect(groups).toHaveLength(players.length);
    for (let i = 1; i < groups.length; i++) {
      expect(groups[i].x).toBeGreaterThanOrEqual(groups[i - 1].x);
    }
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
