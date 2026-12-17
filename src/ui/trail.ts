import { SHEET_W } from '../engine/gfx.ts';
import { cssColour } from '../engine/palette.ts';
import { SUMMIT_LEVEL } from '../game/constants.ts';
import { groupClimbers, type Climber } from './climbers.ts';
import { CLIMBER, IDLE_CLIMBER_SPRITE } from './icons.ts';

// Offsets are measured from the front climber's feet, in sprite pixels.
const POSES = [
  { dx: 0, dy: 0, size: 1, opacity: 1 },
  { dx: -3, dy: 4, size: 0.85, opacity: 0.92 },
  { dx: -6, dy: 8, size: 0.69, opacity: 0.79 },
];

export function trailGroups(climbers: readonly Climber[], width: number, scale: number) {
  const groups = groupClimbers(climbers).sort((a, b) => a.level - b.level);
  const left = 10 * scale;
  const right = width - 16 * scale;
  const span = right - left;
  const gap = Math.min(15 * scale, span / Math.max(1, groups.length - 1));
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
  return groups.map(({ level, visible, extra }, i) => {
    const x = positions[i];
    return {
      level,
      x: Math.round(x),
      hair: visible.map((c) => c.hair),
      extra,
    };
  });
}

function drawIdle(
  ctx: CanvasRenderingContext2D,
  sprites: Uint8Array,
  hair: string,
  x: number,
  y: number,
  size: number,
) {
  // Sprite 1 faces right. Fill its transparent pixels with the same resting
  // hair as the mountain icon, including the strand outside the 8x8 sprite.
  for (let row = 0; row < 7; row++) {
    for (let col = 0; col < 9; col++) {
      const colour =
        col === 0 ? 0 : sprites[(row + 1) * SHEET_W + IDLE_CLIMBER_SPRITE * 8 + col - 1];
      if (!colour && CLIMBER.rows[row][col] !== 'h') continue;
      ctx.fillStyle = !colour || colour === 8 ? hair : cssColour(colour);
      const left = Math.round(x + (col - 4.5) * size);
      const top = Math.round(y + (row - 7) * size);
      ctx.fillRect(
        left,
        top,
        Math.round(x + (col - 3.5) * size) - left,
        Math.round(y + (row - 6) * size) - top,
      );
    }
  }
}

export function drawTrail(
  ctx: CanvasRenderingContext2D,
  sprites: Uint8Array,
  climbers: readonly Climber[],
  level: number,
  best: number,
) {
  const { width, height } = ctx.canvas;
  const compact = height === 30;
  const scale = compact && width < 180 ? 1 : 2;
  const groups = trailGroups(climbers, width, scale);
  const start = 10 * scale;
  const span = width - 26 * scale;
  const x = (room: number) => Math.round(start + (span * room) / SUMMIT_LEVEL);
  const y = (at: number) =>
    height - 4 - Math.round(Math.max(0, Math.min(1, (at - start) / span)) * (compact ? 2 : 11));
  const pole = width - 6 * scale;
  const reached = groups.find((g) => g.level === level)?.x ?? x(level);
  ctx.clearRect(0, 0, width, height);
  for (let room = 0; room <= SUMMIT_LEVEL; room++) {
    const from = room === 0 ? 0 : x(room);
    const to = room === SUMMIT_LEVEL ? pole : x(room + 1);
    const top = y(x(room));
    const lit =
      room === SUMMIT_LEVEL && level === SUMMIT_LEVEL ? to : Math.min(to, Math.max(from, reached));
    ctx.fillStyle = '#262b40';
    ctx.fillRect(from, top, to - from, height - top);
    ctx.fillStyle = '#9097b5';
    ctx.fillRect(from, top, to - from, 2);
    ctx.fillStyle = '#53213c';
    ctx.fillRect(from, top, lit - from, height - top);
    ctx.fillStyle = cssColour(8);
    ctx.fillRect(from, top, lit - from, 2);
  }
  ctx.fillStyle = cssColour(6);
  ctx.fillRect(pole, y(pole) - 6 * scale, scale, 7 * scale);
  ctx.fillStyle = cssColour(8);
  ctx.fillRect(pole + scale, y(pole) - 5 * scale, 5 * scale, 3 * scale);
  if (best > level) {
    ctx.fillStyle = cssColour(9);
    ctx.fillRect(x(best) - 1, y(x(best)) + 2, 2, 4);
  }

  // Keep the local player visible even if every room is occupied.
  groups.sort((a, b) => Number(a.level === level) - Number(b.level === level));
  for (const group of groups) {
    const feet = y(group.x);
    for (let i = group.hair.length - 1; i >= 0; i--) {
      const pose = POSES[i];
      ctx.globalAlpha = pose.opacity;
      drawIdle(
        ctx,
        sprites,
        group.hair[i],
        group.x + pose.dx * scale,
        feet - pose.dy * scale * (compact && scale === 2 ? 0.875 : 1),
        pose.size * scale,
      );
    }
    if (group.extra) {
      const label = '+' + group.extra;
      ctx.font = 'bold 9px monospace';
      const w = Math.ceil(ctx.measureText(label).width) + 4;
      const beside = compact && scale === 2;
      const left = Math.max(0, Math.min(width - w, beside ? group.x : Math.round(group.x - w / 2)));
      const top = beside ? 0 : feet - 13 * scale - 11;
      ctx.fillStyle = cssColour(7);
      ctx.fillRect(left, top, w, 10);
      ctx.fillStyle = cssColour(1);
      ctx.fillText(label, left + 2, top + 8);
    }
  }
}
