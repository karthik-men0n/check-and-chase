import { between, sqX, sqY } from '../shared/sim/board.ts';
import type { Simulation, SimEvent } from '../shared/sim/sim.ts';
import type { PieceKind } from '../shared/sim/types.ts';
import { drawPiece } from './pieces.ts';

/** What the UI wants highlighted. The renderer never decides game outcomes. */
export type UiView = {
  targets: number[];
  ready: boolean;
  mode: 'dash' | 'shift';
  hover: number;
  cursor: number;
  loss: { enemyId: number; from: number; to: number } | null;
};

/**
 * Anything that can draw the game. The canvas renderer below is the first
 * one; a Rive-backed renderer can implement the same interface later.
 */
export type GameRenderer = {
  resize(): void;
  squareAt(clientX: number, clientY: number): number;
  onEvents(events: SimEvent[], sim: Simulation): void;
  draw(sim: Simulation, alpha: number, ui: UiView): void;
};

type Effect =
  | { kind: 'trail'; from: number; to: number; start: number; dur: number; piece: PieceKind }
  | { kind: 'burst'; sq: number; start: number; dur: number; colour: string }
  | { kind: 'thud'; sq: number; start: number; dur: number }
  | { kind: 'blocked'; sq: number; start: number; dur: number };

const COLORS = {
  bg: '#121626',
  light: '#3b4569',
  dark: '#2a3152',
  frame: '#0c0f1c',
  coord: 'rgba(200,210,240,0.45)',
  player: '#5ee7ff',
  warn: '#ffb547',
  chase: '#ff2e63',
  shift: '#b48cff',
  enemy: '#ff5a4e',
};

const easeOut = (t: number): number => 1 - Math.pow(1 - t, 3);
const clamp01 = (t: number): number => Math.max(0, Math.min(1, t));

export class CanvasRenderer implements GameRenderer {
  private ctx: CanvasRenderingContext2D;
  private dpr = 1;
  private w = 0;
  private h = 0;
  private ox = 0;
  private oy = 0;
  private cell = 0;
  private size = 8;
  private effects: Effect[] = [];
  private shakeUntil = 0;
  readonly reducedMotion: boolean;

  constructor(private canvas: HTMLCanvasElement) {
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas 2D not available');
    this.ctx = ctx;
    this.reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  }

  setSize(size: number): void {
    this.size = size;
    this.effects = [];
    this.resize();
  }

  resize(): void {
    const rect = this.canvas.getBoundingClientRect();
    this.dpr = Math.min(window.devicePixelRatio || 1, 3);
    this.w = rect.width;
    this.h = rect.height;
    this.canvas.width = Math.round(rect.width * this.dpr);
    this.canvas.height = Math.round(rect.height * this.dpr);
    const pad = 8;
    const hintSpace = 24;
    const side = Math.max(0, Math.min(this.w - pad * 2, this.h - pad * 2 - hintSpace));
    this.cell = side / this.size;
    this.ox = (this.w - side) / 2;
    this.oy = (this.h - hintSpace - side) / 2;
  }

  squareAt(clientX: number, clientY: number): number {
    const rect = this.canvas.getBoundingClientRect();
    const x = Math.floor((clientX - rect.left - this.ox) / this.cell);
    const y = Math.floor((clientY - rect.top - this.oy) / this.cell);
    if (x < 0 || y < 0 || x >= this.size || y >= this.size) return -1;
    return y * this.size + x;
  }

  private cx(sq: number): number {
    return this.ox + (sqX(sq, this.size) + 0.5) * this.cell;
  }

  private cy(sq: number): number {
    return this.oy + (sqY(sq, this.size) + 0.5) * this.cell;
  }

  onEvents(events: SimEvent[], sim: Simulation): void {
    const now = performance.now();
    for (const ev of events) {
      if (ev.type === 'dashStart')
        this.effects.push({ kind: 'trail', from: ev.from, to: ev.to, start: now, dur: 420, piece: sim.player.kind });
      else if (ev.type === 'capture')
        this.effects.push({ kind: 'burst', sq: ev.sq, start: now, dur: 650, colour: COLORS.player });
      else if (ev.type === 'enemyLand') this.effects.push({ kind: 'thud', sq: ev.sq, start: now, dur: 380 });
      else if (ev.type === 'dashBlocked' || ev.type === 'enemyBlocked')
        this.effects.push({ kind: 'blocked', sq: ev.type === 'dashBlocked' ? ev.sq : -1, start: now, dur: 400 });
      else if (ev.type === 'playerCaptured') {
        this.effects.push({ kind: 'burst', sq: ev.sq, start: now, dur: 900, colour: COLORS.enemy });
        if (!this.reducedMotion) this.shakeUntil = now + 280;
      }
    }
  }

  draw(sim: Simulation, alpha: number, ui: UiView): void {
    const ctx = this.ctx;
    const now = performance.now();
    const t = sim.tick + alpha;
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.fillStyle = COLORS.bg;
    ctx.fillRect(0, 0, this.w, this.h);
    if (now < this.shakeUntil) {
      const k = (this.shakeUntil - now) / 280;
      ctx.translate((Math.random() - 0.5) * 10 * k, (Math.random() - 0.5) * 10 * k);
    }
    this.drawBoard();
    this.drawTargets(sim, ui, now);
    this.drawWarnings(sim, t, now);
    this.drawEffectsBelow(now);
    this.drawEnemies(sim, t);
    this.drawPlayer(sim, t, ui, now);
    this.drawEffectsAbove(now);
    if (ui.loss) this.drawLoss(ui.loss, now);
    this.effects = this.effects.filter((e) => now - e.start < e.dur);
  }

  private drawBoard(): void {
    const { ctx, cell, ox, oy, size } = this;
    ctx.fillStyle = COLORS.frame;
    const r = Math.max(4, cell * 0.12);
    ctx.beginPath();
    ctx.roundRect(ox - 6, oy - 6, cell * size + 12, cell * size + 12, r);
    ctx.fill();
    for (let y = 0; y < size; y++)
      for (let x = 0; x < size; x++) {
        ctx.fillStyle = (x + y) % 2 === 0 ? COLORS.light : COLORS.dark;
        ctx.fillRect(ox + x * cell, oy + y * cell, cell + 0.5, cell + 0.5);
      }
    if (cell > 26) {
      ctx.fillStyle = COLORS.coord;
      ctx.font = `600 ${Math.round(cell * 0.16)}px system-ui, sans-serif`;
      ctx.textBaseline = 'top';
      for (let i = 0; i < size; i++) {
        ctx.fillText(String.fromCharCode(97 + i), ox + i * cell + 3, oy + size * cell - cell * 0.2);
        ctx.fillText(String(size - i), ox + 3, oy + i * cell + 3);
      }
    }
  }

  private drawTargets(sim: Simulation, ui: UiView, now: number): void {
    if (sim.status !== 'playing') return;
    const { ctx, cell } = this;
    const colour = ui.mode === 'shift' ? COLORS.shift : COLORS.player;
    const a = ui.ready ? 1 : 0.28;
    for (const sq of ui.targets) {
      const x = this.cx(sq);
      const y = this.cy(sq);
      ctx.globalAlpha = a;
      if (sim.enemyAt(sq)) {
        ctx.lineWidth = Math.max(2, cell * 0.07);
        ctx.strokeStyle = colour;
        ctx.beginPath();
        ctx.arc(x, y, cell * 0.44, 0, Math.PI * 2);
        ctx.stroke();
      } else {
        ctx.fillStyle = colour;
        ctx.beginPath();
        ctx.arc(x, y, cell * (ui.mode === 'shift' ? 0.2 : 0.13), 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.globalAlpha = 1;
    }
    const focus = ui.hover >= 0 && ui.targets.includes(ui.hover) ? ui.hover : ui.cursor;
    if (focus >= 0 && ui.targets.includes(focus)) {
      const x0 = this.cx(sim.player.sq);
      const y0 = this.cy(sim.player.sq);
      const x1 = this.cx(focus);
      const y1 = this.cy(focus);
      ctx.globalAlpha = ui.ready ? 0.9 : 0.35;
      ctx.strokeStyle = colour;
      ctx.lineWidth = Math.max(2, cell * 0.06);
      ctx.setLineDash([cell * 0.12, cell * 0.1]);
      ctx.lineDashOffset = this.reducedMotion ? 0 : -now / 30;
      ctx.beginPath();
      ctx.moveTo(x0, y0);
      ctx.lineTo(x1, y1);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.lineWidth = Math.max(2, cell * 0.08);
      ctx.strokeRect(x1 - cell / 2 + 3, y1 - cell / 2 + 3, cell - 6, cell - 6);
      ctx.globalAlpha = 1;
    }
  }

  private drawWarnings(sim: Simulation, t: number, now: number): void {
    const { ctx, cell } = this;
    for (const e of sim.enemies) {
      if (!e.alive || (e.phase !== 'warn' && e.phase !== 'move')) continue;
      const colour = e.chase ? COLORS.chase : COLORS.warn;
      const x = this.cx(e.target);
      const y = this.cy(e.target);
      const p = e.phase === 'warn' ? clamp01((t - e.phaseStart) / (e.phaseEnd - e.phaseStart)) : 1;
      const pulse = this.reducedMotion ? 0.5 : 0.5 + 0.5 * Math.sin(now / 90);
      // Rooks and bishops capture along their whole line, so light up every square on it.
      if (e.kind !== 'knight') {
        const path = between(e.sq, e.target, this.size);
        // During the move, squares already swept are safe again: only show what's ahead.
        const done =
          e.phase === 'move'
            ? Math.floor(clamp01((t - e.phaseStart) / (e.phaseEnd - e.phaseStart)) * (path.length + 1))
            : 0;
        ctx.fillStyle = colour;
        for (let i = done; i < path.length; i++) {
          const sq = path[i]!;
          ctx.globalAlpha = 0.14 + 0.22 * p + 0.06 * pulse;
          ctx.fillRect(this.cx(sq) - cell / 2, this.cy(sq) - cell / 2, cell, cell);
          ctx.globalAlpha = 0.55;
          ctx.fillRect(this.cx(sq) - cell * 0.06, this.cy(sq) - cell * 0.06, cell * 0.12, cell * 0.12);
        }
        ctx.globalAlpha = 1;
      }
      // Square fill grows stronger as arrival approaches.
      ctx.fillStyle = colour;
      ctx.globalAlpha = 0.18 + 0.32 * p + 0.1 * pulse;
      ctx.fillRect(x - cell / 2, y - cell / 2, cell, cell);
      ctx.globalAlpha = 1;
      // Countdown ring.
      ctx.strokeStyle = colour;
      ctx.lineWidth = Math.max(2.5, cell * 0.075);
      ctx.beginPath();
      ctx.arc(x, y, cell * 0.38, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * p);
      ctx.stroke();
      if (e.chase) {
        // Crosshair marks a chase move.
        ctx.lineWidth = Math.max(2, cell * 0.05);
        const r1 = cell * 0.22;
        const r2 = cell * 0.48;
        ctx.beginPath();
        for (const [dx, dy] of [
          [1, 0],
          [-1, 0],
          [0, 1],
          [0, -1],
        ] as const) {
          ctx.moveTo(x + dx * r1, y + dy * r1);
          ctx.lineTo(x + dx * r2, y + dy * r2);
        }
        ctx.stroke();
      }
      // Path from enemy to target.
      ctx.globalAlpha = 0.6;
      ctx.setLineDash([cell * 0.08, cell * 0.08]);
      ctx.lineWidth = Math.max(1.5, cell * 0.04);
      ctx.beginPath();
      ctx.moveTo(this.cx(e.sq), this.cy(e.sq));
      ctx.lineTo(x, y);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.globalAlpha = 1;
    }
  }

  private lerpPos(
    from: number,
    to: number,
    start: number,
    end: number,
    t: number,
    linear = false
  ): [number, number, number] {
    const raw = clamp01((t - start) / Math.max(1, end - start));
    const p = linear ? raw : easeOut(raw);
    return [this.cx(from) + (this.cx(to) - this.cx(from)) * p, this.cy(from) + (this.cy(to) - this.cy(from)) * p, p];
  }

  private drawEnemies(sim: Simulation, t: number): void {
    const { ctx, cell } = this;
    for (const e of sim.enemies) {
      if (!e.alive) continue;
      let x = this.cx(e.sq);
      let y = this.cy(e.sq);
      let lift = 0;
      if (e.phase === 'move') {
        // Sliders move at constant speed so the visual matches the sweep timing exactly.
        const [lx, ly, p] = this.lerpPos(e.sq, e.target, e.phaseStart, e.phaseEnd, t, e.kind !== 'knight');
        x = lx;
        y = ly;
        if (e.kind === 'knight' && !this.reducedMotion) lift = Math.sin(Math.PI * p) * cell * 0.3;
      }
      drawPiece(ctx, e.kind, x, y, cell, 'enemy', { lift });

      // Three-segment move indicator; the third segment is the chase.
      const inTrio = e.phase === 'warn' || e.phase === 'move' ? ((e.moveCount - 1) % 3) + 1 : e.moveCount % 3;
      const segW = cell * 0.2;
      const gap = cell * 0.05;
      const sy = y - cell * 0.5 - lift + 2;
      for (let i = 0; i < 3; i++) {
        const sx = x - (segW * 3 + gap * 2) / 2 + i * (segW + gap);
        const filled = i < inTrio;
        const isChase = i === 2;
        ctx.fillStyle = filled ? (isChase ? COLORS.chase : COLORS.warn) : 'rgba(255,255,255,0.18)';
        ctx.fillRect(sx, sy, segW, Math.max(3, cell * 0.06));
        if (isChase && !filled) {
          ctx.strokeStyle = COLORS.chase;
          ctx.lineWidth = 1.5;
          ctx.strokeRect(sx, sy, segW, Math.max(3, cell * 0.06));
        }
      }
    }
  }

  private drawPlayer(sim: Simulation, t: number, ui: UiView, now: number): void {
    const p = sim.player;
    if (!p.alive) return;
    const { ctx, cell } = this;
    let x = this.cx(p.sq);
    let y = this.cy(p.sq);
    let lift = 0;
    if (p.moving) {
      const [lx, ly, prog] = this.lerpPos(p.from, p.to, p.moveStart, p.moveEnd, t);
      x = lx;
      y = ly;
      if (p.kind === 'knight' && !this.reducedMotion) lift = Math.sin(Math.PI * prog) * cell * 0.35;
    }
    if (ui.ready && sim.status === 'playing') {
      const pulse = this.reducedMotion ? 0 : Math.sin(now / 160) * 0.04;
      ctx.strokeStyle = ui.mode === 'shift' ? COLORS.shift : COLORS.player;
      ctx.lineWidth = Math.max(2, cell * 0.05);
      ctx.beginPath();
      ctx.arc(x, y, cell * (0.47 + pulse), 0, Math.PI * 2);
      ctx.stroke();
    }
    drawPiece(ctx, p.kind, x, y, cell, 'player', { lift, glow: true });
  }

  private drawEffectsBelow(now: number): void {
    if (this.reducedMotion) return;
    const { ctx, cell } = this;
    for (const e of this.effects) {
      const k = (now - e.start) / e.dur;
      if (e.kind !== 'trail') continue;
      const x0 = this.cx(e.from);
      const y0 = this.cy(e.from);
      const x1 = this.cx(e.to);
      const y1 = this.cy(e.to);
      const g = ctx.createLinearGradient(x0, y0, x1, y1);
      g.addColorStop(0, 'rgba(94,231,255,0)');
      g.addColorStop(1, `rgba(94,231,255,${0.85 * (1 - k)})`);
      ctx.strokeStyle = g;
      ctx.lineCap = 'round';
      ctx.lineWidth = cell * 0.32 * (1 - k * 0.6);
      ctx.beginPath();
      ctx.moveTo(x0, y0);
      ctx.lineTo(x1, y1);
      ctx.stroke();
      ctx.lineCap = 'butt';
    }
  }

  private drawEffectsAbove(now: number): void {
    const { ctx, cell } = this;
    for (const e of this.effects) {
      const k = clamp01((now - e.start) / e.dur);
      if (e.kind === 'burst') {
        const x = this.cx(e.sq);
        const y = this.cy(e.sq);
        ctx.strokeStyle = e.colour;
        ctx.globalAlpha = 1 - k;
        ctx.lineWidth = cell * 0.1 * (1 - k) + 1;
        ctx.beginPath();
        ctx.arc(x, y, cell * (0.3 + (this.reducedMotion ? 0.2 : k * 0.9)), 0, Math.PI * 2);
        ctx.stroke();
        if (!this.reducedMotion) {
          ctx.fillStyle = e.colour;
          for (let i = 0; i < 10; i++) {
            const a = (i / 10) * Math.PI * 2 + e.start;
            const d = cell * (0.3 + k * 1.1);
            ctx.fillRect(x + Math.cos(a) * d - 3, y + Math.sin(a) * d - 3, 6 * (1 - k) + 1, 6 * (1 - k) + 1);
          }
        }
        ctx.globalAlpha = 1;
      } else if (e.kind === 'thud') {
        // Enemy arrival: hard square flash, deliberately unlike the player's trail.
        const x = this.cx(e.sq);
        const y = this.cy(e.sq);
        ctx.strokeStyle = COLORS.enemy;
        ctx.globalAlpha = 1 - k;
        ctx.lineWidth = 3;
        const s = cell * (0.5 + (this.reducedMotion ? 0 : k * 0.25));
        ctx.strokeRect(x - s, y - s, s * 2, s * 2);
        ctx.globalAlpha = 1;
      }
    }
  }

  private drawLoss(loss: NonNullable<UiView['loss']>, now: number): void {
    const { ctx, cell } = this;
    const pulse = this.reducedMotion ? 1 : 0.6 + 0.4 * Math.sin(now / 120);
    ctx.globalAlpha = pulse;
    ctx.strokeStyle = COLORS.chase;
    ctx.lineWidth = Math.max(3, cell * 0.1);
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(this.cx(loss.from), this.cy(loss.from));
    ctx.lineTo(this.cx(loss.to), this.cy(loss.to));
    ctx.stroke();
    ctx.lineCap = 'butt';
    ctx.beginPath();
    ctx.arc(this.cx(loss.to), this.cy(loss.to), cell * 0.5, 0, Math.PI * 2);
    ctx.stroke();
    ctx.globalAlpha = 1;
  }
}
