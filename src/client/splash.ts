import { requestExpandedMode } from '@devvit/web/client';
import type { InitResponse } from '../shared/api.ts';
import { PIECE_LABEL, formatTime } from '../shared/daily.ts';
import { ENEMY_KINDS } from '../shared/sim/config.ts';
import type { PieceKind } from '../shared/sim/types.ts';
import { drawPiece } from './pieces.ts';

const combo = document.getElementById('splash-combo')!;
const bestEl = document.getElementById('splash-best')!;
const play = document.getElementById('splash-play') as HTMLButtonElement;
const art = document.getElementById('splash-art') as HTMLCanvasElement;

const drawArt = (piece: PieceKind): void => {
  const dpr = Math.min(window.devicePixelRatio || 1, 3);
  art.width = 240 * dpr;
  art.height = 80 * dpr;
  art.style.width = '240px';
  art.style.height = '80px';
  const ctx = art.getContext('2d');
  if (!ctx) return;
  ctx.scale(dpr, dpr);
  const [a, b] = ENEMY_KINDS[piece];
  drawPiece(ctx, a, 30, 40, 56, 'enemy');
  drawPiece(ctx, b, 80, 40, 56, 'enemy');
  drawPiece(ctx, piece, 140, 40, 70, 'player', { glow: true });
  drawPiece(ctx, b, 200, 40, 56, 'enemy');
};

play.addEventListener('click', (e) => {
  try {
    requestExpandedMode(e, 'game');
  } catch {
    // Outside Reddit (local preview) there is no expanded mode.
    window.location.href = './game.html';
  }
});

drawArt('knight');

void (async () => {
  try {
    const res = await fetch('/api/init');
    const data = (await res.json()) as InitResponse;
    if (data.type !== 'init') return;
    const c = data.challenge;
    combo.textContent = `${data.chosenBy === 'community' ? 'The community chose' : "Today's rotation:"} ${PIECE_LABEL[c.piece]} · ${c.size}×${c.size}`;
    drawArt(c.piece);
    if (data.best) bestEl.textContent = `Your best today: ${formatTime(data.best.timeMs)}${data.rank ? ` · #${data.rank}` : ''}`;
  } catch {
    // The splash still works without data.
  }
})();
