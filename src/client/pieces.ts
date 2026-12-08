import type { PieceKind } from '../shared/sim/types.ts';

/** Original piece silhouettes drawn in a 100×100 box, centred at (50, 50). */
const SHAPES: Record<PieceKind, string> = {
  rook: 'M22 88 H78 V80 H71 L67 47 H74 V20 H63 V29 H56 V20 H44 V29 H37 V20 H26 V47 H33 L29 80 H22 Z',
  bishop:
    'M24 88 H76 V80 H67 C70 67 74 56 70 44 C66 32 57 25 50 19 C43 25 34 32 30 44 C26 56 30 67 33 80 H24 Z M50 4 A7 7 0 1 1 49.99 4 Z',
  knight:
    'M25 88 H78 V80 H71 C74 62 72 44 64 30 C58 20 49 14 40 11 L42 20 C34 22 26 30 22 40 L17 52 C17 59 24 61 29 56 L36 50 C41 48 45 50 47 47 C43 60 35 68 32 80 H25 Z',
};

const paths = new Map<PieceKind, Path2D>();
const shape = (kind: PieceKind): Path2D => {
  let p = paths.get(kind);
  if (!p) {
    p = new Path2D(SHAPES[kind]);
    paths.set(kind, p);
  }
  return p;
};

export type PieceStyle = 'player' | 'enemy';

/**
 * Draw a piece centred at (cx, cy) filling a cell of `size` pixels.
 * Player and enemies differ in fill, outline and base shape, not just colour:
 * the player stands on a round glowing disc, enemies on a spiked base.
 */
export const drawPiece = (
  ctx: CanvasRenderingContext2D,
  kind: PieceKind,
  cx: number,
  cy: number,
  size: number,
  style: PieceStyle,
  opts: { lift?: number; alpha?: number; glow?: boolean } = {}
): void => {
  const lift = opts.lift ?? 0;
  ctx.save();
  ctx.globalAlpha = opts.alpha ?? 1;

  // Base marker.
  const br = size * 0.36;
  ctx.beginPath();
  if (style === 'player') {
    ctx.ellipse(cx, cy + size * 0.3, br, br * 0.32, 0, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(94,231,255,0.28)';
    ctx.fill();
    ctx.lineWidth = Math.max(1.5, size * 0.03);
    ctx.strokeStyle = '#5ee7ff';
    ctx.stroke();
  } else {
    const spikes = 8;
    for (let i = 0; i <= spikes * 2; i++) {
      const a = (i / (spikes * 2)) * Math.PI * 2;
      const r = i % 2 === 0 ? br : br * 0.78;
      const px = cx + Math.cos(a) * r;
      const py = cy + size * 0.3 + Math.sin(a) * r * 0.32;
      if (i === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.closePath();
    ctx.fillStyle = 'rgba(255,90,78,0.25)';
    ctx.fill();
  }

  // Silhouette.
  const s = (size * 0.78) / 100;
  ctx.translate(cx - 50 * s, cy - 50 * s - lift - size * 0.05);
  ctx.scale(s, s);
  const path = shape(kind);
  if (style === 'player') {
    if (opts.glow) {
      ctx.shadowColor = 'rgba(94,231,255,0.9)';
      ctx.shadowBlur = 18 / s;
    }
    ctx.fillStyle = '#f4fbff';
    ctx.fill(path);
    ctx.shadowBlur = 0;
    ctx.lineWidth = 6;
    ctx.strokeStyle = '#18b8d9';
    ctx.lineJoin = 'round';
    ctx.stroke(path);
  } else {
    ctx.fillStyle = '#2a0f1a';
    ctx.fill(path);
    ctx.lineJoin = 'round';
    ctx.lineWidth = 9;
    ctx.strokeStyle = '#ff5a4e';
    ctx.stroke(path);
    ctx.lineWidth = 3;
    ctx.strokeStyle = '#ffd0c4';
    ctx.stroke(path);
  }
  // Details: bishop slit, knight eye.
  ctx.lineCap = 'round';
  if (kind === 'bishop') {
    ctx.beginPath();
    ctx.moveTo(57, 34);
    ctx.lineTo(45, 52);
    ctx.lineWidth = 5;
    ctx.strokeStyle = style === 'player' ? '#18b8d9' : '#ff5a4e';
    ctx.stroke();
  } else if (kind === 'knight') {
    ctx.beginPath();
    ctx.arc(40, 30, 4, 0, Math.PI * 2);
    ctx.fillStyle = style === 'player' ? '#18b8d9' : '#ffb547';
    ctx.fill();
  }
  ctx.restore();
};
