import { toSq } from './board.ts';
import { hashString } from './rng.ts';
import {
  PIECES,
  RULES_VERSION,
  SIZES,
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
};

export const buildChallenge = (p: ChallengeParams): ChallengeConfig => {
  const variant = VARIANTS.find((v) => v.id === p.variantId) ?? VARIANTS[0]!;
  const n = p.size;
  const pace = SIZE_PACE[n];
  const [a, b] = ENEMY_KINDS[p.piece];
  // Left/right pair of each enemy kind on the top row.
  const slots: { kind: PieceKind; x: number }[] = [
    { kind: a, x: COLUMN[a] },
    { kind: b, x: COLUMN[b] },
    { kind: b, x: n - 1 - COLUMN[b] },
    { kind: a, x: n - 1 - COLUMN[a] },
  ];
  slots.sort((s1, s2) => s1.x - s2.x);
  const timing: Timing = { ...DEFAULT_TIMING, warnMs: variant.warnMs };
  const enemies: EnemySpec[] = slots.map((s, i) => {
    const cycle = clamp(Math.round(variant.cycleMs[i]! * pace), 1200, 1900);
    return {
      id: i,
      kind: s.kind,
      sq: toSq(s.x, 0, n),
      cycleMs: cycle,
      // Stagger first moves so all four never go together.
      startDelayMs: 700 + i * Math.round(cycle / 4) + (i % 2) * 90,
      waypoints: waypointsFor(variant.pattern, n, i),
    };
  });
  return {
    rulesVersion: RULES_VERSION,
    challengeId: p.challengeId,
    date: p.date,
    piece: p.piece,
    size: n,
    seed: p.seed >>> 0,
    configId: `${p.piece}-${n}-${variant.id}`,
    timing,
    player: { sq: toSq(COLUMN[p.piece], n - 1, n) },
    enemies,
  };
};

/** Deterministic variant choice for a date. */
export const variantForDate = (date: string, piece: PieceKind, size: BoardSize): string =>
  VARIANTS[hashString(`${date}|${piece}|${size}|variant`) % VARIANTS.length]!.id;

/** Default combination when nobody voted: rotates through all nine by day. */
export const defaultCombo = (date: string): { piece: PieceKind; size: BoardSize } => {
  const day = Math.floor(Date.parse(`${date}T00:00:00Z`) / 86_400_000);
  const idx = ((day % 9) + 9) % 9;
  return { piece: PIECES[idx % 3]!, size: SIZES[Math.floor(idx / 3)]! };
};

/** Make today's challenge for a subreddit, entirely from its inputs. */
export const challengeFor = (
  subreddit: string,
  date: string,
  piece: PieceKind,
  size: BoardSize
): ChallengeConfig =>
  buildChallenge({
    challengeId: `${subreddit}:${date}`,
    date,
    piece,
    size,
    seed: hashString(`${subreddit}|${date}|seed`),
    variantId: variantForDate(date, piece, size),
  });
