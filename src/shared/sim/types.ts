export type PieceKind = 'knight' | 'rook' | 'bishop';
export type BoardSize = 6 | 8 | 10;

export const PIECES: readonly PieceKind[] = ['knight', 'rook', 'bishop'];
export const SIZES: readonly BoardSize[] = [6, 8, 10];

/** Bump whenever a change would make old replays resolve differently. */
export const RULES_VERSION = 3;

/** Fixed simulation step. Every duration is converted to whole ticks. */
export const TICK_MS = 10;

export type Timing = {
  /** Player dash animation length. */
  dashMs: number;
  /** Delay after a dash lands before the next one is allowed. */
  cooldownMs: number;
  /** Bishop-only Colour Shift cooldown. */
  shiftCooldownMs: number;
  /** Enemy warning shown on the locked destination before it moves (>= 400). */
  warnMs: number;
  /** Enemy movement animation length. */
  moveMs: number;
  /** Wait before an enemy with no legal move checks again. */
  retryMs: number;
};

export type EnemySpec = {
  id: number;
  kind: PieceKind;
  sq: number;
  /** Time between this enemy's arrivals (pause + warn + move). */
  cycleMs: number;
  /** Delay before this enemy's first selection, used to stagger enemies. */
  startDelayMs: number;
  /** Patrol circuit, visited in order. */
  waypoints: number[];
};

export type ChallengeConfig = {
  rulesVersion: number;
  challengeId: string;
  date: string;
  piece: PieceKind;
  size: BoardSize;
  seed: number;
  configId: string;
  timing: Timing;
  player: { sq: number };
  enemies: EnemySpec[];
};

export type InputKind = 'dash' | 'shift';

/** One recorded player input, applied at simulation tick `t`. */
export type InputAction = { t: number; kind: InputKind; to: number };

export type RunOutcome = {
  status: 'won' | 'lost' | 'timeout';
  ticks: number;
  timeMs: number;
  dashes: number;
  /** Kinds of enemies captured, in order. */
  captures: PieceKind[];
};
