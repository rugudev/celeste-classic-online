import { SUMMIT_LEVEL } from '../game/constants.ts';

/** A climber to place on the gauge. */
export interface Climber {
  id: string;
  /** What to write beside them: a name, or your own altitude. */
  label: string;
  /** CSS colour for the hair. */
  hair: string;
  level: number;
  isSelf: boolean;
}

const suffixes: Record<string, string> = { one: 'st', two: 'nd', few: 'rd' };
const ordinals = new Intl.PluralRules('en', { type: 'ordinal' });

export function formatRank(place: number, total: number): string {
  const suffix = suffixes[ordinals.select(place)] ?? 'th';
  return `${place}${suffix} / ${total} players`;
}

export function playerRank(list: readonly Climber[]): string {
  const self = list.find((c) => c.isSelf);
  if (!self || list.length < 2) return '';
  const ahead = list.filter((c) => c.level > self.level).length;
  return formatRank(ahead + 1, list.length);
}

// Only the markers are limited. Every player counts toward the rank.
export function groupClimbers(list: readonly Climber[]) {
  const rooms = new Map<number, Climber[]>();
  for (const player of list) {
    const group = rooms.get(player.level) ?? [];
    if (player.isSelf) group.unshift(player);
    else group.push(player);
    rooms.set(player.level, group);
  }
  return Array.from(rooms, ([level, players]) => ({
    level,
    visible: players.slice(0, 3),
    extra: Math.max(0, players.length - 3),
  }));
}

/** Space occupied rooms along either gauge, keeping the local group at its
 * actual altitude wherever the remaining groups fit on each side. */
export function positionGroups(
  climbers: readonly Climber[],
  left: number,
  right: number,
  spacing: number,
) {
  const groups = groupClimbers(climbers).sort((a, b) => a.level - b.level);
  const span = right - left;
  const gap = Math.min(spacing, span / Math.max(1, groups.length - 1));
  // Center a run of adjacent rooms on your position and fan out in both
  // directions. Reserve enough space on each side at the foot and summit.
  const self = climbers.find((c) => c.isSelf);
  const pivot = Math.max(
    0,
    groups.findIndex((g) => g.level === self?.level),
  );
  const positions: number[] = [];
  function place(i: number, min: number, max: number) {
    const ideal = left + (span * groups[i].level) / SUMMIT_LEVEL;
    positions[i] = Math.min(max, Math.max(min, ideal));
  }
  if (!groups.length) return [];
  for (let i = pivot; i < groups.length; i++) {
    place(
      i,
      i === pivot ? left + i * gap : positions[i - 1] + gap,
      right - (groups.length - 1 - i) * gap,
    );
  }
  for (let i = pivot - 1; i >= 0; i--) place(i, left + i * gap, positions[i + 1] - gap);
  return groups.map((group, i) => ({ ...group, position: positions[i] }));
}
