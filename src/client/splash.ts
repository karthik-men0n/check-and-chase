import { requestExpandedMode } from '@devvit/web/client';
import type { InitResponse } from '../shared/api.ts';
import { PIECE_LABEL, formatTime } from '../shared/daily.ts';

const combo = document.getElementById('splash-combo')!;
const bestEl = document.getElementById('splash-best')!;
const play = document.getElementById('splash-play') as HTMLButtonElement;

play.addEventListener('click', (e) => {
  try {
    requestExpandedMode(e, 'game');
  } catch {
    // Outside Reddit (local preview) there is no expanded mode.
    window.location.href = './game.html';
  }
});

void (async () => {
  try {
    const res = await fetch('/api/init');
    const data = (await res.json()) as InitResponse;
    if (data.type !== 'init') return;
    const c = data.challenge;
    combo.textContent = `${data.chosenBy === 'community' ? 'The community chose' : "Today's rotation:"} ${PIECE_LABEL[c.piece]} · ${c.size}×${c.size}`;
    if (data.best) bestEl.textContent = `Your best today: ${formatTime(data.best.timeMs)}${data.rank ? ` · #${data.rank}` : ''}`;
  } catch {
    // The splash still works without data.
  }
})();
