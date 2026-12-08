import type { PieceKind } from './types.ts';

/** Square contents as seen by the moving piece. */
export const EMPTY = 0;
export const CAPTURABLE = 1;
export const BLOCKED = 2;
export type Occ = typeof EMPTY | typeof CAPTURABLE | typeof BLOCKED;

export const sqX = (sq: number, size: number): number => sq % size;
export const sqY = (sq: number, size: number): number => Math.floor(sq / size);
export const toSq = (x: number, y: number, size: number): number => y * size + x;
export const onBoard = (x: number, y: number, size: number): boolean =>
  x >= 0 && y >= 0 && x < size && y < size;
export const sqColour = (sq: number, size: number): number =>
  (sqX(sq, size) + sqY(sq, size)) % 2;

const ROOK_DIRS: readonly (readonly [number, number])[] = [
  [1, 0],
  [-1, 0],
  [0, 1],
  [0, -1],
];
const BISHOP_DIRS: readonly (readonly [number, number])[] = [
  [1, 1],
  [1, -1],
  [-1, 1],
  [-1, -1],
];
const KNIGHT_JUMPS: readonly (readonly [number, number])[] = [
  [1, 2],
  [2, 1],
  [2, -1],
  [1, -2],
  [-1, -2],
  [-2, -1],
  [-2, 1],
  [-1, 2],
];

/**
 * Legal destinations for a piece. Sliders stop before BLOCKED squares and stop
 * on CAPTURABLE ones. Knights jump, so only the landing square matters.
 * Order is fixed so callers stay deterministic.
 */
export const destinations = (
  kind: PieceKind,
  from: number,
  size: number,
  occ: (sq: number) => Occ
): number[] => {
  const x = sqX(from, size);
  const y = sqY(from, size);
  const out: number[] = [];
  if (kind === 'knight') {
    for (const [dx, dy] of KNIGHT_JUMPS) {
      const nx = x + dx;
      const ny = y + dy;
      if (!onBoard(nx, ny, size)) continue;
      const s = toSq(nx, ny, size);
      if (occ(s) !== BLOCKED) out.push(s);
    }
    return out;
  }
  const dirs = kind === 'rook' ? ROOK_DIRS : BISHOP_DIRS;
  for (const [dx, dy] of dirs) {
    let nx = x + dx;
    let ny = y + dy;
    while (onBoard(nx, ny, size)) {
      const s = toSq(nx, ny, size);
      const o = occ(s);
      if (o === BLOCKED) break;
      out.push(s);
      if (o === CAPTURABLE) break;
      nx += dx;
      ny += dy;
    }
  }
  return out;
};

/** Squares strictly between two squares on a straight or diagonal line. */
export const between = (a: number, b: number, size: number): number[] => {
  const ax = sqX(a, size);
  const ay = sqY(a, size);
  const dx = Math.sign(sqX(b, size) - ax);
  const dy = Math.sign(sqY(b, size) - ay);
  const out: number[] = [];
  let x = ax + dx;
  let y = ay + dy;
  while (toSq(x, y, size) !== b && onBoard(x, y, size)) {
    out.push(toSq(x, y, size));
    x += dx;
    y += dy;
  }
  return out;
};

/**
 * Moves needed from every square to `target` for this piece kind, treating
 * squares where `blocked` is true as impassable. -1 means unreachable.
 * All three piece kinds move symmetrically, so a BFS out from the target is
 * the same as a BFS in towards it.
 */
export const moveDistances = (
  kind: PieceKind,
  target: number,
  size: number,
  blocked: (sq: number) => boolean
): Int16Array => {
  const dist = new Int16Array(size * size).fill(-1);
  dist[target] = 0;
  const queue = [target];
  for (let qi = 0; qi < queue.length; qi++) {
    const cur = queue[qi]!;
    const d = dist[cur]!;
    for (const n of destinations(kind, cur, size, (s) => (blocked(s) ? BLOCKED : EMPTY))) {
      if (dist[n] === -1) {
        dist[n] = d + 1;
        queue.push(n);
      }
    }
  }
  return dist;
};

export const euclid2 = (a: number, b: number, size: number): number => {
  const dx = sqX(a, size) - sqX(b, size);
  const dy = sqY(a, size) - sqY(b, size);
  return dx * dx + dy * dy;
};

/** Algebraic name, a1 bottom-left, for accessibility labels. */
export const sqName = (sq: number, size: number): string =>
  `${String.fromCharCode(97 + sqX(sq, size))}${size - sqY(sq, size)}`;
