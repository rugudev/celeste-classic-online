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
