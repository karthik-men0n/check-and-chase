import type { InitResponse, LeaderboardEntry, RunFinishResponse } from '../shared/api.ts';
import { PIECE_LABEL, challengeLabel, formatTime } from '../shared/daily.ts';
import { sqName, sqX, sqY } from '../shared/sim/board.ts';
import { ENEMY_KINDS } from '../shared/sim/config.ts';
import { Simulation, msToTicks, type SimEvent } from '../shared/sim/sim.ts';
import { PIECES, TICK_MS, type PieceKind } from '../shared/sim/types.ts';
import { offlineApi, onlineApi, type Api } from './api.ts';
import { Sound } from './audio.ts';
import { journey } from './journey.ts';
import { CanvasRenderer, type UiView } from './render.ts';
import { tutorialSteps, type TutorialStep } from './tutorial.ts';

// ------------------------------------------------------------------ setup

const $ = <T extends HTMLElement>(id: string): T => {
  const el = document.getElementById(id);
  if (!el) throw new Error(`Missing #${id}`);
  return el as T;
};

const canvas = $<HTMLCanvasElement>('board');
const overlay = $('overlay');
const countdownEl = $('countdown');
const hintEl = $('hint');
const toastEl = $('toast');
const hudTime = $('hud-time');
const hudLeft = $('hud-left');
const hudCool = $('hud-cool');
const btnRestart = $<HTMLButtonElement>('btn-restart');
const btnSound = $<HTMLButtonElement>('btn-sound');
const btnShift = $<HTMLButtonElement>('btn-shift');
const shiftCool = $('shift-cool');

const renderer = new CanvasRenderer(canvas);
const sound = new Sound();

let api: Api = onlineApi;
let init: InitResponse | null = null;

type Mode = 'loading' | 'menu' | 'tutorial' | 'countdown' | 'playing' | 'over';
let mode: Mode = 'loading';
let sim: Simulation | null = null;
let ui: UiView = { targets: [], ready: false, mode: 'dash', hover: -1, cursor: -1, loss: null };
let runToken: string | null = null;
let tutorial: { steps: TutorialStep[]; index: number } | null = null;
let acc = 0;
let lastFrame = performance.now();
let hintTimer = 0;
let ranOver = false;

const escapeHtml = (s: string): string =>
  s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

const toast = (msg: string): void => {
  toastEl.textContent = msg;
  toastEl.hidden = false;
  window.clearTimeout(Number(toastEl.dataset.timer));
  toastEl.dataset.timer = String(window.setTimeout(() => (toastEl.hidden = true), 2600));
};

const setHint = (msg: string, ms = 0): void => {
  hintEl.textContent = msg;
  window.clearTimeout(hintTimer);
  if (ms > 0) hintTimer = window.setTimeout(() => (hintEl.textContent = ''), ms);
};

const showOverlay = (html: string): void => {
  overlay.innerHTML = html;
  overlay.hidden = false;
  const first = overlay.querySelector<HTMLButtonElement>('button.primary');
  first?.focus();
};

const hideOverlay = (): void => {
  overlay.hidden = true;
  overlay.innerHTML = '';
};

// ------------------------------------------------------------- overlays

const PIECE_GLYPH: Record<PieceKind, string> = { knight: 'N', rook: 'R', bishop: 'B' };

/** Tomorrow's vote: a piece, plus the square on ranks 1-4 it starts on. */
const voteSection = (): string => {
  if (!init) return '';
  const { tally, myVotes } = init;
  const closes = new Date(init.votingClosesAt);
  const hours = Math.max(0, Math.round((init.votingClosesAt - Date.now()) / 3_600_000));
  const pieceBtns = PIECES.map(
    (p) =>
      `<button data-vote="piece" data-value="${p}" aria-pressed="${myVotes.piece === p}">${PIECE_LABEL[p]}<small>${tally.piece[p]} vote${tally.piece[p] === 1 ? "" : "s"}</small></button>`
  ).join('');
  const max = Math.max(1, ...Object.values(tally.square));
  const cells: string[] = [];
  for (let rank = 4; rank >= 1; rank--)
    for (let f = 0; f < 8; f++) {
      const name = `${String.fromCharCode(97 + f)}${rank}`;
      const votes = tally.square[name] ?? 0;
      const mine = myVotes.square === name;
      const shade = (f + rank) % 2 === 1 ? 'dark' : 'light'; // a1 is dark
      const heat = votes > 0 ? ` style="--heat:${(0.25 + 0.75 * (votes / max)).toFixed(2)}"` : '';
      cells.push(
        `<button class="sq ${shade}${votes > 0 ? ' hot' : ''}" data-vote="square" data-value="${name}" aria-pressed="${mine}" aria-label="${name}, ${votes} vote${votes === 1 ? "" : "s"}"${heat}>` +
          `<span class="sq-name">${name}</span>` +
          (mine && myVotes.piece ? `<span class="sq-piece">${PIECE_GLYPH[myVotes.piece]}</span>` : '') +
          (votes > 0 ? `<span class="sq-votes">${votes}</span>` : '') +
          `</button>`
      );
    }
  const pick =
    myVotes.piece || myVotes.square
      ? `Your vote: <b>${myVotes.piece ? PIECE_LABEL[myVotes.piece] : '—'}</b> on <b>${myVotes.square ?? '—'}</b>`
      : 'Pick a piece, then tap its starting square.';
  return `
    <div id="vote-box">
      <h2>Vote for tomorrow</h2>
      <p class="muted">Choose tomorrow's piece and where it starts. Enemies always line up on rank 8. You can change your vote until ${closes.toISOString().slice(11, 16)} UTC (about ${hours}h).</p>
      <div class="vote-row" role="group" aria-label="Tomorrow's piece">${pieceBtns}</div>
      <div class="sq-board-wrap">
        <div class="sq-enemy-row" aria-hidden="true">Ranks 5–8 · enemy side</div>
        <div class="sq-board" role="group" aria-label="Tomorrow's starting square, ranks 1 to 4">${cells.join('')}</div>
      </div>
      <p class="vote-pick">${pick}</p>
    </div>`;
};

const leaderboardTable = (entries: LeaderboardEntry[]): string =>
  entries.length === 0
    ? '<p class="muted">No verified clears yet today. Be the first!</p>'
    : `<table class="leaderboard"><tbody>${entries
        .map(
          (e) =>
            `<tr><td>#${e.rank}</td><td>u/${escapeHtml(e.username)}</td><td>${formatTime(e.timeMs)}</td><td>${e.dashes} dashes</td></tr>`
        )
        .join('')}</tbody></table>`;

const showMenu = (): void => {
  if (!init) return;
  mode = 'menu';
  const c = init.challenge;
  const enemies = ENEMY_KINDS[c.piece].map((k) => `two ${k}s`).join(' and ');
  const chosen =
    init.chosenBy === 'community'
      ? `The community chose <span class="chosen">${challengeLabel(c)}</span>`
      : `Today's rotation: <span class="chosen">${challengeLabel(c)}</span>`;
  const best = init.best
    ? `<p class="muted">Your best today: ${formatTime(init.best.timeMs)} · ${init.best.dashes} dashes${init.rank ? ` · #${init.rank}` : ''}</p>`
    : '';
  showOverlay(`
    <div class="card">
      <h1>Check &amp; Chase</h1>
      <p>${chosen}</p>
      <p class="muted">You are the ${PIECE_LABEL[c.piece]}. Hunt down ${enemies}. They never stop moving.</p>
      <p class="rule">Land on them to capture.<br/>Don't let them land on you.</p>
      <p class="muted">Rooks and bishops also take you anywhere along the line they slide. Get off the lit path!</p>
      ${best}
      ${api.online ? '' : '<p><span class="badge">Local preview · runs are not ranked</span></p>'}
      <button class="primary" data-action="play">${init.tutorialDone ? 'Play' : 'Play (with quick tutorial)'}</button>
      <button class="secondary" data-action="tutorial">How to play</button>
      <button class="secondary" data-action="leaderboard">Today's leaderboard</button>
      ${voteSection()}
    </div>`);
};

const showLeaderboard = async (): Promise<void> => {
  showOverlay(`<div class="card"><h1>Leaderboard</h1><p class="muted">Loading…</p></div>`);
  try {
    const lb = await api.leaderboard();
    showOverlay(`
      <div class="card">
        <h1>Today's fastest</h1>
        <p class="muted">Verified clears only · fastest time, then fewest dashes</p>
        ${leaderboardTable(lb.entries)}
        ${lb.rank ? `<p>Your rank: #${lb.rank}</p>` : ''}
        <button class="primary" data-action="menu">Back</button>
      </div>`);
  } catch {
    showOverlay(`<div class="card"><p>Could not load the leaderboard.</p><button class="primary" data-action="menu">Back</button></div>`);
  }
};

const showWin = (local: { timeMs: number; dashes: number }, res: RunFinishResponse | null, pending: boolean): void => {
  const best = res?.best;
  const verified = res?.verified ?? false;
  const status = pending
    ? '<span class="badge">Verifying…</span>'
    : verified
      ? `<span class="badge" style="color:var(--good)">Verified${res?.newBest ? ' · New personal best!' : ''}</span>`
      : `<span class="badge">Unverified${res?.reason ? ` · ${escapeHtml(res.reason)}` : ''}</span>`;
  showOverlay(`
    <div class="card">
      <h1 class="big-title title-win">Cleared!</h1>
      ${status}
      <div class="stats">
        <div><b>${formatTime(local.timeMs)}</b><span>Time</span></div>
        <div><b>${local.dashes}</b><span>Dashes</span></div>
        <div><b>${best ? formatTime(best.timeMs) : '—'}</b><span>Personal best</span></div>
      </div>
      ${res?.rank ? `<p>Today's leaderboard: <b>#${res.rank}</b></p>` : ''}
      <button class="primary" data-action="retry">Play again</button>
      ${verified && api.online ? shareBox() : ''}
      ${res && res.leaderboard.length > 0 ? `<h2>Today's fastest</h2>${leaderboardTable(res.leaderboard)}` : ''}
      ${voteSection()}
      <button class="secondary" data-action="menu">Menu</button>
    </div>`);
};

/** Optional one-liner, posted as a reply in the post's pinned scores thread. */
const shareBox = (): string => `
  <div class="share-box">
    <label for="share-note">Share to today's scores thread</label>
    <textarea id="share-note" maxlength="140" rows="2" placeholder="How did you clear it? (optional) e.g. baited the rook, then took it from the side"></textarea>
    <button class="secondary" data-action="share">Post my time as a reply</button>
    <p class="muted">Posts once per day, as you, under the pinned scores comment.</p>
  </div>`;

const showLoss = (killer: string): void => {
  showOverlay(`
    <div class="card">
      <h1 class="big-title title-lose">Caught!</h1>
      <p>${escapeHtml(killer)}</p>
      <button class="primary" data-action="retry">Try again</button>
      <p class="muted">Press R or Enter to retry instantly.</p>
      <button class="secondary" data-action="menu">Menu</button>
    </div>`);
};

// ---------------------------------------------------------- run control

const resetUi = (): void => {
  ui = { targets: [], ready: false, mode: 'dash', hover: -1, cursor: -1, loss: null };
  btnShift.setAttribute('aria-pressed', 'false');
};

const loadSim = (s: Simulation): void => {
  sim = s;
  renderer.setSize(s.size);
  btnShift.hidden = s.config.piece !== 'bishop';
  resetUi();
  acc = 0;
};

const countdown = async (quick: boolean): Promise<void> => {
  countdownEl.hidden = false;
  const steps = quick ? ['Ready…'] : ['3', '2', '1'];
  for (const s of steps) {
    countdownEl.textContent = s;
    sound.play('tick');
    await new Promise((r) => setTimeout(r, quick ? 700 : 600));
    if (mode !== 'countdown') return;
  }
  countdownEl.textContent = 'Go!';
  setTimeout(() => {
    if (countdownEl.textContent === 'Go!') countdownEl.hidden = true;
  }, 400);
};

/** Start a ranked attempt at today's challenge. */
const startRun = async (quick: boolean): Promise<void> => {
  if (!init) return;
  journey.start(); // explicit Play / Try again / Restart
  hideOverlay();
  tutorial = null;
  mode = 'countdown';
  loadSim(new Simulation(init.challenge));
  runToken = null;
  const tokenP = api
    .startRun()
    .then((r) => (runToken = r.token))
    .catch(() => (runToken = null));
  await Promise.all([countdown(quick), tokenP]);
  if (mode !== 'countdown') return;
  mode = 'playing';
  lastFrame = performance.now();
  acc = 0;
  setHint("Land on them to capture. Don't let them land on you.", 3500);
  canvas.focus();
};

const startTutorial = (thenPlay: boolean): void => {
  if (!init) return;
  hideOverlay();
  tutorial = { steps: tutorialSteps(init.challenge.piece), index: 0 };
  tutorialAfterPlay = thenPlay;
  beginTutorialStep();
};
let tutorialAfterPlay = false;

const beginTutorialStep = (retryMsg?: string): void => {
  if (!tutorial) return;
  const step = tutorial.steps[tutorial.index]!;
  mode = 'tutorial';
  loadSim(step.make());
  lastFrame = performance.now();
  setHint(`${step.title} — ${retryMsg ?? step.hint}`);
  canvas.focus();
};

const finishTutorial = async (): Promise<void> => {
  mode = 'menu';
  setHint('');
  showOverlay(`
    <div class="card">
      <h1>Last thing: the chase</h1>
      <p>Every enemy moves on its own clock. <b>Every third move is a chase</b>: it comes straight for where you are.</p>
      <div class="legend">
        <span class="swatch" style="background:var(--warn)"></span><span>Amber square: a patrol move landing there</span>
        <span class="swatch" style="background:var(--chase)"></span><span>Red square with crosshair: a chase move coming for you</span>
        <span class="swatch" style="background:var(--warn);opacity:.5"></span><span>Lit squares along a rook or bishop's line: it captures anything on its path, not just where it lands</span>
        <span class="swatch" style="border:2px solid var(--chase)"></span><span>Three bars above each enemy: when the red third lights up, it's chasing</span>
      </div>
      ${init?.challenge.piece === 'bishop' ? '<p>Bishops: use <b>Colour Shift</b> to reach the other half of the board.</p>' : ''}
      <button class="primary" data-action="${tutorialAfterPlay ? 'play-now' : 'menu'}">${tutorialAfterPlay ? 'Start today\'s challenge' : 'Got it'}</button>
    </div>`);
  if (init && !init.tutorialDone) {
    init.tutorialDone = true;
    void api.tutorialDone().catch(() => undefined);
  }
};

const interruptRun = (why: string): void => {
  if (mode !== 'playing' && mode !== 'countdown') return;
  mode = 'over';
  countdownEl.hidden = true;
  runToken = null;
  journey.abandon();
  showOverlay(`
    <div class="card">
      <h1>Run ended</h1>
      <p>${escapeHtml(why)}</p>
      <p class="muted">Ranked runs have to be played in one go, so the clock can't be paused.</p>
      <button class="primary" data-action="retry">Restart</button>
      <button class="secondary" data-action="menu">Menu</button>
    </div>`);
};

const onRunEnd = async (s: Simulation): Promise<void> => {
  mode = 'over';
  if (s.status === 'won') {
    const local = s.outcome();
    journey.win(local.timeMs);
    const token = runToken;
    runToken = null;
    showWin(local, null, true);
    try {
      const res = token ? await api.finishRun(token, s.inputs) : null;
      if (res && init && res.best) {
        init.best = res.best;
        init.rank = res.rank;
      }
      if (mode === 'over' && sim === s) showWin(local, res ?? { type: 'runFinish', verified: false, reason: 'Not signed in', timeMs: local.timeMs, dashes: local.dashes, best: init?.best ?? null, rank: null, newBest: false, leaderboard: [] }, false);
    } catch (e) {
      if (mode === 'over' && sim === s)
        showWin(local, { type: 'runFinish', verified: false, reason: e instanceof Error ? e.message : 'Network error', timeMs: local.timeMs, dashes: local.dashes, best: init?.best ?? null, rank: null, newBest: false, leaderboard: [] }, false);
    }
  } else {
    journey.lose();
    const killer = s.enemies.find((e) => e.id === s.killerId);
    const msg = killer
      ? ranOver
        ? `The ${killer.kind} ran you over. Stay off its lit path!`
        : `The ${killer.kind} landed on you${killer.chase ? ' on its chase move' : ''}.`
      : 'Out of time.';
    // Let the capture path linger briefly before the retry card.
    setTimeout(() => {
      if (mode === 'over' && sim === s) showLoss(msg);
    }, renderer.reducedMotion ? 300 : 900);
  }
};

// ---------------------------------------------------------------- events

const handleEvents = (s: Simulation, events: SimEvent[]): void => {
  renderer.onEvents(events, s);
  for (const ev of events) {
    switch (ev.type) {
      case 'dashStart':
        sound.play(ev.kind === 'shift' ? 'shift' : 'dash');
        break;
      case 'capture':
        sound.play('capture');
        if (mode === 'playing') journey.capture(s.enemies.length - s.remaining(), s.enemies.length);
        break;
      case 'enemyWarn':
        sound.play(ev.chase ? 'chase' : 'warn');
        break;
      case 'enemyLand':
        sound.play('land');
        break;
      case 'playerCaptured':
        sound.play('lose');
        ui.loss = { enemyId: ev.enemyId, from: ev.from, to: ev.sq };
        ranOver = ev.path;
        break;
      case 'won':
        sound.play('win');
        break;
      case 'dashBlocked':
        setHint('Blocked! Something moved into your path.', 1500);
        break;
      default:
        break;
    }
  }
};

// ------------------------------------------------------------------ loop

const updateHud = (s: Simulation): void => {
  hudTime.textContent = (s.tick * TICK_MS / 1000).toFixed(2);
  hudLeft.textContent = String(s.remaining());
  const cd = msToTicks(s.config.timing.cooldownMs);
  const p = s.player;
  const frac = p.moving ? 0 : 1 - Math.max(0, p.readyAt - s.tick) / cd;
  hudCool.style.width = `${Math.round(frac * 100)}%`;
  hudCool.parentElement!.classList.toggle('cooling', frac < 1);
  if (s.config.piece === 'bishop') {
    const sc = msToTicks(s.config.timing.shiftCooldownMs);
    const sf = 1 - Math.max(0, p.shiftReadyAt - s.tick) / sc;
    shiftCool.style.width = `${Math.round(sf * 100)}%`;
    btnShift.disabled = sf < 1 || s.status !== 'playing';
    if (btnShift.disabled && ui.mode === 'shift') {
      ui.mode = 'dash';
      btnShift.setAttribute('aria-pressed', 'false');
    }
  }
};

const frame = (now: number): void => {
  const dt = now - lastFrame;
  lastFrame = now;
  const s = sim;
  if (s && (mode === 'playing' || mode === 'tutorial')) {
    if (mode === 'playing' && dt > 500) {
      // The page was throttled or frozen; real time and game time diverged.
      interruptRun('The game stopped updating for a moment.');
    } else {
      acc += Math.min(dt, 250);
      while (acc >= TICK_MS && s.status === 'playing') {
        s.step();
        acc -= TICK_MS;
        const events = s.drainEvents();
        if (events.length) handleEvents(s, events);
        if (mode === 'tutorial' && tutorial) {
          const verdict = tutorial.steps[tutorial.index]!.check(s, events);
          if (verdict === 'done') {
            sound.play('win');
            tutorial.index++;
            if (tutorial.index >= tutorial.steps.length) {
              tutorial = null;
              void finishTutorial();
            } else {
              const next = tutorial;
              setTimeout(() => {
                if (tutorial === next) beginTutorialStep();
              }, 500);
              mode = 'menu';
            }
            break;
          }
          if (verdict === 'retry') {
            const msg = tutorial.steps[tutorial.index]!.retryHint;
            mode = 'menu';
            setTimeout(() => beginTutorialStep(msg), 900);
            break;
          }
        }
      }
      if (mode === 'playing' && s.status !== 'playing') void onRunEnd(s);
    }
  }
  if (s) {
    ui.targets = ui.mode === 'shift' ? s.shiftTargets() : s.dashTargets();
    ui.ready =
      (mode === 'playing' || mode === 'tutorial') && (ui.mode === 'shift' ? s.canShift() : s.canDash());
    if (ui.cursor >= 0 && !ui.targets.includes(ui.cursor)) ui.cursor = -1;
    renderer.draw(s, Math.min(1, acc / TICK_MS), ui);
    updateHud(s);
  }
  requestAnimationFrame(frame);
};

// ----------------------------------------------------------------- input

const tryMove = (sq: number): void => {
  const s = sim;
  if (!s || (mode !== 'playing' && mode !== 'tutorial')) return;
  if (!ui.targets.includes(sq)) return; // invalid input has no effect
  if (!ui.ready) {
    sound.play('deny');
    return;
  }
  if (s.queue(ui.mode, sq)) {
    ui.cursor = -1;
    if (ui.mode === 'shift') {
      ui.mode = 'dash';
      btnShift.setAttribute('aria-pressed', 'false');
    }
  }
};

canvas.addEventListener('pointerdown', (e) => {
  sound.unlock();
  const sq = renderer.squareAt(e.clientX, e.clientY);
  if (sq < 0) return;
  e.preventDefault();
  tryMove(sq);
});

canvas.addEventListener('pointermove', (e) => {
  if (e.pointerType !== 'mouse') return;
  ui.hover = renderer.squareAt(e.clientX, e.clientY);
});
canvas.addEventListener('pointerleave', () => (ui.hover = -1));

const toggleShift = (): void => {
  if (!sim || sim.config.piece !== 'bishop' || btnShift.disabled) return;
  ui.mode = ui.mode === 'shift' ? 'dash' : 'shift';
  ui.cursor = -1;
  btnShift.setAttribute('aria-pressed', String(ui.mode === 'shift'));
};

btnShift.addEventListener('click', () => {
  sound.unlock();
  toggleShift();
});

/** Arrow keys walk the cursor between legal destinations. */
const moveCursor = (dx: number, dy: number): void => {
  const s = sim;
  if (!s || ui.targets.length === 0) return;
  const n = s.size;
  const from = ui.cursor >= 0 ? ui.cursor : s.player.sq;
  const fx = sqX(from, n);
  const fy = sqY(from, n);
  let best = -1;
  let bestScore = Infinity;
  for (const t of ui.targets) {
    if (t === from) continue;
    const vx = sqX(t, n) - fx;
    const vy = sqY(t, n) - fy;
    const along = vx * dx + vy * dy;
    if (along <= 0) continue;
    const across = Math.abs(vx * dy - vy * dx);
    const score = along + across * 2;
    if (score < bestScore) {
      bestScore = score;
      best = t;
    }
  }
  if (best >= 0) {
    ui.cursor = best;
    setHint(`${sim?.enemyAt(best) ? 'Capture on' : 'Dash to'} ${sqName(best, n)} — Enter to confirm`, 1500);
  }
};

window.addEventListener('keydown', (e) => {
  // Typing a share note must never trigger game shortcuts (R = retry, M = mute...).
  const el = e.target as HTMLElement | null;
  if (el && (el.tagName === 'TEXTAREA' || el.tagName === 'INPUT')) return;
  sound.unlock();
  const k = e.key;
  if (!overlay.hidden) {
    if ((k === 'r' || k === 'R') && mode === 'over') void startRun(true);
    return;
  }
  if (k === 'm' || k === 'M') btnSound.click();
  else if (k === 'r' || k === 'R') btnRestart.click();
  else if (mode === 'playing' || mode === 'tutorial') {
    if (k === 'ArrowUp') moveCursor(0, -1);
    else if (k === 'ArrowDown') moveCursor(0, 1);
    else if (k === 'ArrowLeft') moveCursor(-1, 0);
    else if (k === 'ArrowRight') moveCursor(1, 0);
    else if ((k === 'Enter' || k === ' ') && ui.cursor >= 0) tryMove(ui.cursor);
    else if (k === 's' || k === 'S') toggleShift();
    else if (k === 'Escape' && ui.mode === 'shift') toggleShift();
    else return;
    e.preventDefault();
  }
});

btnRestart.addEventListener('click', () => {
  sound.unlock();
  if (mode === 'tutorial') beginTutorialStep();
  else if (init && mode !== 'loading') void startRun(true);
});

const syncSoundButton = (): void => {
  btnSound.setAttribute('aria-pressed', String(sound.muted));
  btnSound.setAttribute('aria-label', sound.muted ? 'Unmute sound' : 'Mute sound');
};
btnSound.addEventListener('click', () => {
  sound.unlock();
  sound.toggle();
  syncSoundButton();
});
syncSoundButton();

overlay.addEventListener('click', (e) => {
  sound.unlock();
  const target = (e.target as HTMLElement).closest<HTMLButtonElement>('button');
  if (!target) return;
  const action = target.dataset.action;
  if (target.dataset.vote) {
    void castVote(target.dataset.vote as 'piece' | 'square', target.dataset.value ?? '', target);
    return;
  }
  if (action === 'play') {
    if (init && !init.tutorialDone) startTutorial(true);
    else void startRun(false);
  } else if (action === 'play-now') void startRun(false);
  else if (action === 'retry') void startRun(true);
  else if (action === 'tutorial') startTutorial(false);
  else if (action === 'leaderboard') void showLeaderboard();
  else if (action === 'menu') showMenu();
  else if (action === 'share') void share(target);
});

const castVote = async (category: 'piece' | 'square', value: string, btn: HTMLButtonElement): Promise<void> => {
  if (!init) return;
  btn.disabled = true;
  try {
    const res = await api.vote(category, value);
    init.myVotes = res.myVotes;
    init.tally = res.tally;
    // Re-render just the vote panel in place.
    const box = overlay.querySelector('#vote-box');
    if (box) box.outerHTML = voteSection();
    toast('Vote saved');
  } catch (e) {
    toast(e instanceof Error ? e.message : 'Vote failed');
  } finally {
    btn.disabled = false;
  }
};

const share = async (btn: HTMLButtonElement): Promise<void> => {
  btn.disabled = true;
  try {
    const noteEl = overlay.querySelector<HTMLTextAreaElement>('#share-note');
    const res = await api.share(noteEl?.value ?? '');
    toast(res.message);
    if (res.ok) {
      btn.textContent = 'Shared ✓';
      if (noteEl) noteEl.disabled = true;
    }
    else btn.disabled = false;
  } catch {
    toast('Could not share right now');
    btn.disabled = false;
  }
};

// Hidden or unfocused pages end ranked runs so throttling can't change results.
document.addEventListener('visibilitychange', () => {
  if (document.hidden) interruptRun('The game was hidden.');
});
window.addEventListener('blur', () => interruptRun('The game lost focus.'));
window.addEventListener('resize', () => renderer.resize());
new ResizeObserver(() => renderer.resize()).observe(canvas);

// ------------------------------------------------------------------ boot

const boot = async (): Promise<void> => {
  showOverlay('<div class="card"><h1>Check &amp; Chase</h1><p class="muted">Loading today\'s challenge…</p></div>');
  try {
    init = await onlineApi.init();
    api = onlineApi;
  } catch {
    api = offlineApi();
    init = await api.init();
  }
  loadSim(new Simulation(init.challenge));
  requestAnimationFrame(frame);
  journey.enable(api.online);
  showMenu();
  journey.ready(); // the menu is interactive
};

void boot();
