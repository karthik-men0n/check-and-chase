import {
  BLOCKED,
  between,
  CAPTURABLE,
  EMPTY,
  destinations,
  euclid2,
  moveDistances,
  sqX,
  sqY,
  type Occ,
} from './board.ts';
import { Rng } from './rng.ts';
import {
  TICK_MS,
  type ChallengeConfig,
  type InputAction,
  type InputKind,
  type PieceKind,
  type RunOutcome,
} from './types.ts';

export const msToTicks = (ms: number): number => Math.max(1, Math.round(ms / TICK_MS));

export type EnemyPhase = 'pause' | 'warn' | 'move' | 'retry';

export type EnemyState = {
  id: number;
  kind: PieceKind;
  /** Logical square. Stays the origin until a move completes. */
  sq: number;
  alive: boolean;
  phase: EnemyPhase;
  phaseStart: number;
  phaseEnd: number;
  /** Locked destination during warn/move, else -1. */
  target: number;
  /** True when the selected move is a chase move. */
  chase: boolean;
  /** Moves selected so far. Every third (3, 6, 9...) is a chase move. */
  moveCount: number;
  waypoints: number[];
  waypointIdx: number;
  movesTowardWaypoint: number;
  recent: number[];
  pauseTicks: number;
  /** Squares the enemy travelled through on its last completed move (for loss replay). */
  lastFrom: number;
};

export type PlayerState = {
  kind: PieceKind;
  /** Logical square. Stays the origin until a dash completes. */
  sq: number;
  alive: boolean;
  moving: InputKind | null;
  from: number;
  to: number;
  moveStart: number;
  moveEnd: number;
  /** First tick a new dash may be issued. */
  readyAt: number;
  /** First tick a Colour Shift may be issued (bishop only). */
  shiftReadyAt: number;
  dashes: number;
  shifts: number;
};

export type SimStatus = 'playing' | 'won' | 'lost';

export type SimEvent =
  | { type: 'dashStart'; t: number; kind: InputKind; from: number; to: number }
  | { type: 'dashLand'; t: number; kind: InputKind; sq: number }
  | { type: 'dashBlocked'; t: number; sq: number }
  | { type: 'capture'; t: number; enemyId: number; sq: number }
  | { type: 'enemyWarn'; t: number; enemyId: number; target: number; chase: boolean }
  | { type: 'enemyMove'; t: number; enemyId: number; from: number; to: number }
  | { type: 'enemyLand'; t: number; enemyId: number; sq: number }
  | { type: 'enemyBlocked'; t: number; enemyId: number }
  /** `path` is true when a sliding enemy ran over the player mid-move. */
  | { type: 'playerCaptured'; t: number; enemyId: number; sq: number; from: number; path: boolean }
  | { type: 'won'; t: number }
  | { type: 'inputRejected'; t: number; kind: InputKind; to: number };

/** Hard cap so a replay can never run forever (10 minutes). */
export const MAX_TICKS = msToTicks(10 * 60 * 1000);

/**
 * Deterministic real-time game simulation.
 *
 * Each `step()` resolves one fixed tick in this order:
 *   1. Player arrival (so the player's capture wins ties).
 *   2. Enemy arrivals, by id.
 *   3. Win check.
 *   4. Queued player inputs for this tick.
 *   5. Enemy phase changes (select + warn, start moving), by id.
 */
export class Simulation {
  readonly config: ChallengeConfig;
  readonly size: number;
  tick = 0;
  status: SimStatus = 'playing';
  player: PlayerState;
  enemies: EnemyState[];
  /** Every input queued during the run, in order. This is what gets replayed. */
  readonly inputs: InputAction[] = [];
  /** Events produced since the last `drainEvents()`. */
  private events: SimEvent[] = [];
  private pending: InputAction[] = [];
  private rng: Rng;
  private readonly dashTicks: number;
  private readonly cooldownTicks: number;
  private readonly shiftCooldownTicks: number;
  private readonly warnTicks: number;
  private readonly moveTicks: number;
  private readonly retryTicks: number;
  endTick = -1;
  killerId = -1;
  /** Kinds of enemies the player captured, in order. */
  readonly captureOrder: PieceKind[] = [];

  constructor(config: ChallengeConfig) {
    this.config = config;
    this.size = config.size;
    this.rng = new Rng(config.seed);
    const tm = config.timing;
    this.dashTicks = msToTicks(tm.dashMs);
    this.cooldownTicks = msToTicks(tm.cooldownMs);
    this.shiftCooldownTicks = msToTicks(tm.shiftCooldownMs);
    this.warnTicks = msToTicks(tm.warnMs);
    this.moveTicks = msToTicks(tm.moveMs);
    this.retryTicks = msToTicks(tm.retryMs);
    this.player = {
      kind: config.piece,
      sq: config.player.sq,
      alive: true,
      moving: null,
      from: config.player.sq,
      to: config.player.sq,
      moveStart: 0,
      moveEnd: 0,
      readyAt: 0,
      shiftReadyAt: 0,
      dashes: 0,
      shifts: 0,
    };
    this.enemies = config.enemies.map((e) => ({
      id: e.id,
      kind: e.kind,
      sq: e.sq,
      alive: true,
      phase: 'pause' as EnemyPhase,
      phaseStart: 0,
      phaseEnd: msToTicks(e.startDelayMs),
      target: -1,
      chase: false,
      moveCount: 0,
      waypoints: e.waypoints.slice(),
      waypointIdx: 0,
      movesTowardWaypoint: 0,
      recent: [],
      pauseTicks: Math.max(
        1,
        msToTicks(e.cycleMs) - this.warnTicks - this.moveTicks
      ),
      lastFrom: e.sq,
    }));
  }

  get dashDurationTicks(): number {
    return this.dashTicks;
  }

  // ---------------------------------------------------------------- queries

  enemyAt(sq: number): EnemyState | undefined {
    return this.enemies.find((e) => e.alive && e.sq === sq);
  }

  remaining(): number {
    return this.enemies.filter((e) => e.alive).length;
  }

  /** Whether the player may issue a dash right now (ignoring which square). */
  canDash(): boolean {
    return (
      this.status === 'playing' &&
      this.player.moving === null &&
      this.pending.length === 0 &&
      this.tick >= this.player.readyAt
    );
  }

  canShift(): boolean {
    return (
      this.config.piece === 'bishop' && this.canDash() && this.tick >= this.player.shiftReadyAt
    );
  }

  /** Legal dash destinations from the player's logical square. */
  dashTargets(): number[] {
    return destinations(this.player.kind, this.player.sq, this.size, (s) =>
      this.enemyAt(s) ? CAPTURABLE : EMPTY
    );
  }

  /** Colour Shift destinations: one orthogonal step to an empty square. */
  shiftTargets(): number[] {
    if (this.config.piece !== 'bishop') return [];
    const x = sqX(this.player.sq, this.size);
    const y = sqY(this.player.sq, this.size);
    const out: number[] = [];
    for (const [dx, dy] of [
      [0, -1],
      [1, 0],
      [0, 1],
      [-1, 0],
    ] as const) {
      const nx = x + dx;
      const ny = y + dy;
      if (nx < 0 || ny < 0 || nx >= this.size || ny >= this.size) continue;
      const s = ny * this.size + nx;
      if (!this.enemyAt(s)) out.push(s);
    }
    return out;
  }

  // ----------------------------------------------------------------- inputs

  /**
   * Queue an input for the current tick. At most one unresolved input is
   * allowed, so nothing can stack up unseen. Returns false if refused now.
   * Validity is re-checked when the tick resolves; invalid input does nothing.
   */
  queue(kind: InputKind, to: number): boolean {
    if (kind === 'dash' ? !this.canDash() : !this.canShift()) return false;
    const action: InputAction = { t: this.tick, kind, to };
    this.inputs.push(action);
    this.pending.push(action);
    return true;
  }

  /** Feed recorded inputs for replay. They are applied on their own ticks. */
  loadReplay(inputs: readonly InputAction[]): void {
    const sorted = inputs.slice().sort((a, b) => a.t - b.t);
    for (const a of sorted) {
      this.pending.push({ t: a.t, kind: a.kind, to: a.to });
      this.inputs.push({ t: a.t, kind: a.kind, to: a.to });
    }
  }

  drainEvents(): SimEvent[] {
    const out = this.events;
    this.events = [];
    return out;
  }

  // ------------------------------------------------------------------- step

  step(): void {
    if (this.status !== 'playing') return;
    const t = this.tick;

    // 1. Player arrival first: the player's capture has priority.
    if (this.player.moving && this.player.moveEnd === t) this.resolvePlayerArrival(t);

    // 2. Moving enemies: sliders capture anything on the squares they sweep
    //    through this tick, then arrivals resolve.
    for (const e of this.enemies) {
      if (this.status !== 'playing') break;
      if (!e.alive || e.phase !== 'move') continue;
      if (this.sweepPath(e, t)) break;
      if (e.phaseEnd === t) this.resolveEnemyArrival(e, t);
    }

    // 3. Win check.
    if (this.status === 'playing' && this.remaining() === 0) {
      this.status = 'won';
      this.endTick = t;
      this.events.push({ type: 'won', t });
    }

    if (this.status === 'playing') {
      // 4. Inputs for this tick.
      while (this.pending.length > 0 && this.pending[0]!.t <= t) {
        const a = this.pending.shift()!;
        if (a.t === t) this.applyInput(a, t);
      }

      // 5. Enemy phase changes.
      for (const e of this.enemies) {
        if (!e.alive || e.phaseEnd !== t) continue;
        if (e.phase === 'pause' || e.phase === 'retry') this.selectMove(e, t);
        else if (e.phase === 'warn') {
          e.phase = 'move';
          e.phaseStart = t;
          e.phaseEnd = t + this.moveTicks;
          this.events.push({ type: 'enemyMove', t, enemyId: e.id, from: e.sq, to: e.target });
        }
      }
    }

    this.tick++;
    if (this.status === 'playing' && this.tick >= MAX_TICKS) {
      this.status = 'lost';
      this.endTick = this.tick;
    }
  }

  private applyInput(a: InputAction, t: number): void {
    const p = this.player;
    const ok =
      a.kind === 'dash'
        ? p.moving === null && t >= p.readyAt && this.dashTargets().includes(a.to)
        : this.config.piece === 'bishop' &&
          p.moving === null &&
          t >= p.readyAt &&
          t >= p.shiftReadyAt &&
          this.shiftTargets().includes(a.to);
    if (!ok) {
      this.events.push({ type: 'inputRejected', t, kind: a.kind, to: a.to });
      return;
    }
    p.moving = a.kind;
    p.from = p.sq;
    p.to = a.to;
    p.moveStart = t;
    p.moveEnd = t + this.dashTicks;
    this.events.push({ type: 'dashStart', t, kind: a.kind, from: p.sq, to: a.to });
  }

  private resolvePlayerArrival(t: number): void {
    const p = this.player;
    const kind = p.moving!;
    // Revalidate against the board as it is now.
    const stillLegal =
      kind === 'dash' ? this.dashTargets().includes(p.to) : this.shiftTargets().includes(p.to);
    p.moving = null;
    p.readyAt = t + this.cooldownTicks;
    if (kind === 'shift') p.shiftReadyAt = t + this.shiftCooldownTicks;
    if (!stillLegal) {
      this.events.push({ type: 'dashBlocked', t, sq: p.sq });
      return;
    }
    p.sq = p.to;
    if (kind === 'dash') p.dashes++;
    else p.shifts++;
    this.events.push({ type: 'dashLand', t, kind, sq: p.sq });
    const victim = this.enemyAt(p.sq);
    if (victim && kind === 'dash') {
      victim.alive = false;
      victim.phase = 'pause';
      victim.target = -1;
      this.captureOrder.push(victim.kind);
      this.events.push({ type: 'capture', t, enemyId: victim.id, sq: p.sq });
    }
  }

  /** Occupancy from enemy `self`'s point of view. */
  private enemyOcc(self: EnemyState): (sq: number) => Occ {
    return (s) => {
      if (s === this.player.sq) return CAPTURABLE;
      for (const o of this.enemies) if (o.alive && o !== self && o.sq === s) return BLOCKED;
      return EMPTY;
    };
  }

  /** Number of intermediate path squares a slider has reached after `elapsed` ticks. */
  private reachedCount(pathLen: number, elapsed: number, total: number): number {
    // Square i (0-based) is reached once the piece has covered i+1 of pathLen+1 steps.
    return Math.min(pathLen, Math.floor((elapsed * (pathLen + 1)) / total));
  }

  /**
   * Rooks and bishops sweep their line: if the player's logical square is on a
   * square the slider reaches (or is currently crossing) this tick, the player is
   * captured there and the enemy stops on that square. Squares it has already
   * passed are safe to step onto. Knights jump, so only their landing counts.
   * Returns true if the player was captured.
   */
  private sweepPath(e: EnemyState, t: number): boolean {
    if (e.kind === 'knight' || e.target < 0) return false;
    const path = between(e.sq, e.target, this.size);
    if (path.length === 0) return false;
    const total = Math.max(1, e.phaseEnd - e.phaseStart);
    const elapsed = t - e.phaseStart;
    const now = this.reachedCount(path.length, elapsed, total);
    if (now === 0) return false;
    const prev = elapsed > 0 ? this.reachedCount(path.length, elapsed - 1, total) : 0;
    for (let i = Math.min(prev, now - 1); i < now; i++) {
      if (path[i] !== this.player.sq) continue;
      const origin = e.sq;
      e.lastFrom = origin;
      e.sq = path[i]!;
      e.phase = 'pause';
      e.phaseStart = t;
      e.phaseEnd = t + e.pauseTicks;
      e.target = -1;
      e.recent.push(e.sq);
      if (e.recent.length > 4) e.recent.shift();
      this.player.alive = false;
      this.status = 'lost';
      this.endTick = t;
      this.killerId = e.id;
      this.events.push({ type: 'enemyLand', t, enemyId: e.id, sq: e.sq });
      this.events.push({ type: 'playerCaptured', t, enemyId: e.id, sq: e.sq, from: origin, path: true });
      return true;
    }
    return false;
  }

  private resolveEnemyArrival(e: EnemyState, t: number): void {
    const target = e.target;
    // Re-check against other enemies only. The player can't block a slider: anyone
    // still ahead on the path was already run over by sweepPath, and a player on an
    // already-swept square is behind the piece.
    const legal = destinations(e.kind, e.sq, this.size, (s) => {
      if (s === target && s === this.player.sq) return CAPTURABLE;
      for (const o of this.enemies) if (o.alive && o !== e && o.sq === s) return BLOCKED;
      return EMPTY;
    }).includes(target);
    e.phase = 'pause';
    e.phaseStart = t;
    e.phaseEnd = t + e.pauseTicks;
    e.target = -1;
    if (!legal) {
      this.events.push({ type: 'enemyBlocked', t, enemyId: e.id });
      return;
    }
    e.lastFrom = e.sq;
    e.sq = target;
    e.recent.push(target);
    if (e.recent.length > 4) e.recent.shift();
    this.events.push({ type: 'enemyLand', t, enemyId: e.id, sq: target });

    if (!e.chase) {
      e.movesTowardWaypoint++;
      if (e.sq === e.waypoints[e.waypointIdx] || e.movesTowardWaypoint >= 4) {
        e.waypointIdx = (e.waypointIdx + 1) % e.waypoints.length;
        e.movesTowardWaypoint = 0;
      }
    }

    if (target === this.player.sq) {
      this.player.alive = false;
      this.status = 'lost';
      this.endTick = t;
      this.killerId = e.id;
      this.events.push({ type: 'playerCaptured', t, enemyId: e.id, sq: target, from: e.lastFrom, path: false });
    }
  }

  private selectMove(e: EnemyState, t: number): void {
    const reserved = new Set<number>();
    for (const o of this.enemies) if (o.alive && o !== e && o.target >= 0) reserved.add(o.target);
    const options = destinations(e.kind, e.sq, this.size, this.enemyOcc(e)).filter(
      (s) => !reserved.has(s)
    );
    const chase = (e.moveCount + 1) % 3 === 0;
    const pick = chase ? this.pickChase(e, options) : this.pickPatrol(e, options);
    if (pick === undefined) {
      e.phase = 'retry';
      e.phaseStart = t;
      e.phaseEnd = t + this.retryTicks;
      return;
    }
    e.moveCount++;
    e.chase = chase;
    e.target = pick;
    e.phase = 'warn';
    e.phaseStart = t;
    e.phaseEnd = t + this.warnTicks;
    this.events.push({ type: 'enemyWarn', t, enemyId: e.id, target: pick, chase });
  }

  private otherEnemyBlocked(e: EnemyState): (sq: number) => boolean {
    return (s) => this.enemies.some((o) => o.alive && o !== e && o.sq === s);
  }

  /** Lowest score wins; ties broken by a seeded random draw. */
  private best(options: number[], score: (s: number) => number): number | undefined {
    let bestSq: number | undefined;
    let bestScore = Infinity;
    for (const s of options) {
      const v = score(s) + this.rng.next() * 0.01;
      if (v < bestScore) {
        bestScore = v;
        bestSq = s;
      }
    }
    return bestSq;
  }

  private pickChase(e: EnemyState, options: number[]): number | undefined {
    const goal = this.player.sq; // sampled now, then locked in
    if (options.includes(goal)) return goal;
    if (options.length === 0) return undefined;
    const dist = moveDistances(e.kind, goal, this.size, this.otherEnemyBlocked(e));
    const reachable = options.some((s) => dist[s]! >= 0);
    return this.best(options, (s) => {
      const d = dist[s]!;
      const near = euclid2(s, goal, this.size) / 1000;
      return reachable ? (d < 0 ? 1000 : d) + near : near * 1000;
    });
  }

  private pickPatrol(e: EnemyState, options: number[]): number | undefined {
    // Patrol moves never land on the player on purpose.
    const opts = options.filter((s) => s !== this.player.sq);
    if (opts.length === 0) return undefined;
    const wp = e.waypoints[e.waypointIdx] ?? e.sq;
    const dist = moveDistances(e.kind, wp, this.size, this.otherEnemyBlocked(e));
    return this.best(opts, (s) => {
      const d = dist[s]!;
      const base = d >= 0 ? d : Math.sqrt(euclid2(s, wp, this.size));
      const recentPenalty = e.recent.includes(s) ? 3 : 0;
      return base + recentPenalty + this.rng.next() * 0.6;
    });
  }

  // ---------------------------------------------------------------- results

  outcome(): RunOutcome {
    const ticks = this.endTick >= 0 ? this.endTick : this.tick;
    return {
      status:
        this.status === 'won' ? 'won' : this.status === 'lost' && this.player.alive ? 'timeout' : 'lost',
      ticks,
      timeMs: ticks * TICK_MS,
      dashes: this.player.dashes + this.player.shifts,
      captures: this.captureOrder.slice(),
    };
  }
}

/** Replay recorded inputs from scratch. Used by the server to verify runs. */
export const replay = (config: ChallengeConfig, inputs: readonly InputAction[]): RunOutcome => {
  const sim = new Simulation(config);
  sim.loadReplay(inputs);
  while (sim.status === 'playing') sim.step();
  return sim.outcome();
};
