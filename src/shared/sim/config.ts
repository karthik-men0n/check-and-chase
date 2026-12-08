import { sqName, toSq } from './board.ts';
import { hashString } from './rng.ts';
import {
  PIECES,
  RULES_VERSION,
  type BoardSize,
  type ChallengeConfig,
  type EnemySpec,
  type PieceKind,
  type Timing,
} from './types.ts';

/** Enemies for each player piece: the two piece types the player is not. */
export const ENEMY_KINDS: Record<PieceKind, [PieceKind, PieceKind]> = {
  knight: ['rook', 'bishop'],
  rook: ['knight', 'bishop'],
  bishop: ['knight', 'rook'],
};

/** Column offset from each edge: rook 0, knight 1, bishop 2 (like a back rank). */
const COLUMN: Record<PieceKind, number> = { rook: 0, knight: 1, bishop: 2 };

export const DEFAULT_TIMING: Timing = {
  dashMs: 180,
  cooldownMs: 350,
  shiftCooldownMs: 4000,
  warnMs: 550,
  moveMs: 240,
  retryMs: 300,
};

type Pattern = 'ring' | 'cross' | 'zigzag';

/** A tested movement configuration. Same id always means same behaviour. */
export type Variant = {
  id: string;
  /** Per-enemy ms between arrivals, base before board-size scaling. */
  cycleMs: [number, number, number, number];
  warnMs: number;
  pattern: Pattern;
};

/**
 * The small library of tested variants. Each one is run through the
 * simulation tests for all nine piece/board combinations.
 */
export const VARIANTS: readonly Variant[] = [
  { id: 'steady', cycleMs: [1600, 1700, 1650, 1750], warnMs: 600, pattern: 'ring' },
  { id: 'crossfire', cycleMs: [1500, 1600, 1550, 1650], warnMs: 550, pattern: 'cross' },
  { id: 'prowl', cycleMs: [1400, 1500, 1450, 1550], warnMs: 500, pattern: 'zigzag' },
];

/** Smaller boards are more cramped, so they move a little slower. */
const SIZE_PACE: Record<BoardSize, number> = { 6: 1.1, 8: 1.0, 10: 0.88 };

const clamp = (v: number, lo: number, hi: number): number => Math.max(lo, Math.min(hi, v));

const waypointsFor = (pattern: Pattern, size: number, enemyIndex: number): number[] => {
  const lo = 1;
  const hi = size - 2;
  const mid = Math.floor(size / 2);
  let pts: [number, number][];
  if (pattern === 'ring') {
    pts = [
      [lo, lo],
      [hi, lo],
      [hi, hi - 1],
      [lo, hi - 1],
    ];
  } else if (pattern === 'cross') {
    pts = [
      [mid, lo],
      [hi, mid],
      [mid, hi - 1],
      [lo, mid],
    ];
  } else {
    pts = [
      [lo, lo],
      [hi, mid - 1],
      [lo, hi - 1],
      [hi, lo],
      [lo, mid],
    ];
  }
  // Mirror alternate enemies and rotate each one's starting point so they spread out.
  const mirrored = enemyIndex % 2 === 1 ? pts.map(([x, y]) => [size - 1 - x, y] as [number, number]) : pts;
  const rot = enemyIndex % mirrored.length;
  const ordered = mirrored.slice(rot).concat(mirrored.slice(0, rot));
  return ordered.map(([x, y]) => toSq(x, y, size));
};

export type ChallengeParams = {
  challengeId: string;
  date: string;
  piece: PieceKind;
  size: BoardSize;
  seed: number;
  variantId: string;
  /** Player's starting square. Defaults to the piece's back-rank square. */
  playerSq?: number;
};

/**
 * Rook games: a rook sweeping rank 8 would pick off a back-rank line one by
 * one, so the knights and bishops spread over ranks 8-5 instead, one per rank
 * and on different files, with the bishops on opposite colours
 * (8x8: knight g8, bishop c7, bishop e6, knight b5; mirrored on some days).
 */
const ROOK_SPREAD: readonly { kind: PieceKind; x: number; y: number }[] = [
  { kind: 'knight', x: 6, y: 0 },
  { kind: 'bishop', x: 2, y: 1 },
  { kind: 'bishop', x: 4, y: 2 },
  { kind: 'knight', x: 1, y: 3 },
];

/** Rook games: enemies move a little more often (10% shorter cycles). Warnings are unchanged. */
export const ROOK_ENEMY_PACE = 0.9;

export const buildChallenge = (p: ChallengeParams): ChallengeConfig => {
  const variant = VARIANTS.find((v) => v.id === p.variantId) ?? VARIANTS[0]!;
  const n = p.size;
  const rookGame = p.piece === 'rook';
  const pace = SIZE_PACE[n] * (rookGame ? ROOK_ENEMY_PACE : 1);
  const [a, b] = ENEMY_KINDS[p.piece];
  let slots: { kind: PieceKind; x: number; y: number }[];
  if (rookGame && n === 8) {
    const mirror = (p.seed & 1) === 1;
    slots = ROOK_SPREAD.map((s) => ({ ...s, x: mirror ? n - 1 - s.x : s.x }));
  } else {
    // Left/right pair of each enemy kind on the top row.
    slots = [
      { kind: a, x: COLUMN[a], y: 0 },
      { kind: b, x: COLUMN[b], y: 0 },
      { kind: b, x: n - 1 - COLUMN[b], y: 0 },
      { kind: a, x: n - 1 - COLUMN[a], y: 0 },
    ];
    slots.sort((s1, s2) => s1.x - s2.x);
  }
  const timing: Timing = { ...DEFAULT_TIMING, warnMs: variant.warnMs };
  const enemies: EnemySpec[] = slots.map((s, i) => {
    const cycle = clamp(Math.round(variant.cycleMs[i]! * pace), 1200, 1900);
    return {
      id: i,
      kind: s.kind,
      sq: toSq(s.x, s.y, n),
      cycleMs: cycle,
      // Stagger first moves so all four never go together.
      startDelayMs: 700 + i * Math.round(cycle / 4) + (i % 2) * 90,
      waypoints: waypointsFor(variant.pattern, n, i),
    };
  });
  const playerSq = p.playerSq ?? toSq(COLUMN[p.piece], n - 1, n);
  if (enemies.some((e) => e.sq === playerSq)) throw new Error('Player cannot start on an enemy square');
  return {
    rulesVersion: RULES_VERSION,
    challengeId: p.challengeId,
    date: p.date,
    piece: p.piece,
    size: n,
    seed: p.seed >>> 0,
    configId: `${p.piece}-${n}-${sqName(playerSq, n)}-${variant.id}`,
    timing,
    player: { sq: playerSq },
    enemies,
  };
};

// ------------------------------------------------------------ daily game

/** The daily game is always played on a standard 8x8 board. */
export const BOARD: BoardSize = 8;

/**
 * Squares the community can vote for as the player's start: ranks 1-4,
 * so every start is at least four rows from the enemies on rank 8.
 */
export const START_SQUARES: readonly string[] = [1, 2, 3, 4].flatMap((rank) =>
  ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'].map((file) => `${file}${rank}`)
);

export const isStartSquare = (v: unknown): v is string =>
  typeof v === 'string' && START_SQUARES.includes(v);

/** Algebraic name (e.g. "e4") to a square index on the 8x8 board. */
export const squareIndex = (name: string): number =>
  toSq(name.charCodeAt(0) - 97, BOARD - Number(name.slice(1)), BOARD);

/** The piece's usual back-rank square: knight b1, rook a1, bishop c1. */
export const homeSquare = (piece: PieceKind): string => `${String.fromCharCode(97 + COLUMN[piece])}1`;

/** Deterministic variant choice for a date. */
export const variantForDate = (date: string, piece: PieceKind, square: string): string =>
  VARIANTS[hashString(`${date}|${piece}|${square}|variant`) % VARIANTS.length]!.id;

/** Default when nobody voted: the piece rotates by day and starts on its home square. */
export const defaultCombo = (date: string): { piece: PieceKind; square: string } => {
  const day = Math.floor(Date.parse(`${date}T00:00:00Z`) / 86_400_000);
  const piece = PIECES[((day % 3) + 3) % 3]!;
  return { piece, square: homeSquare(piece) };
};

/** Make a day's challenge for a subreddit, entirely from its inputs. */
export const challengeFor = (
  subreddit: string,
  date: string,
  piece: PieceKind,
  square: string
): ChallengeConfig =>
  buildChallenge({
    challengeId: `${subreddit}:${date}`,
    date,
    piece,
    size: BOARD,
    seed: hashString(`${subreddit}|${date}|seed`),
    variantId: variantForDate(date, piece, square),
    playerSq: squareIndex(isStartSquare(square) ? square : homeSquare(piece)),
  });
