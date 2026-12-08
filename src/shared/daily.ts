import { hashString } from './sim/rng.ts';
import { PIECES, SIZES, type BoardSize, type PieceKind } from './sim/types.ts';
import type { Tally } from './api.ts';

/** UTC date string (YYYY-MM-DD) for a timestamp. */
export const utcDate = (ms: number): string => new Date(ms).toISOString().slice(0, 10);

export const nextUtcDate = (date: string): string =>
  utcDate(Date.parse(`${date}T00:00:00Z`) + 86_400_000);

export const prevUtcDate = (date: string): string =>
  utcDate(Date.parse(`${date}T00:00:00Z`) - 86_400_000);

/** Voting for `date`'s challenge closes at 00:00 UTC on `date`. */
export const votingClosesAt = (date: string): number => Date.parse(`${date}T00:00:00Z`);

export const emptyTally = (): Tally => ({
  piece: { knight: 0, rook: 0, bishop: 0 },
  size: { '6': 0, '8': 0, '10': 0 },
});

/**
 * Highest vote count wins. Ties are broken by a hash of the challenge date so
 * the result is deterministic but does not always favour the same option.
 * Returns null when nobody voted in that category.
 */
const pickWinner = <T extends string | number>(
  options: readonly T[],
  count: (o: T) => number,
  date: string,
  salt: string
): T | null => {
  const max = Math.max(...options.map(count));
  if (max <= 0) return null;
  const tied = options.filter((o) => count(o) === max);
  return tied[hashString(`${date}|${salt}|tie`) % tied.length]!;
};

export const resolveVotes = (
  tally: Tally,
  date: string,
  fallback: { piece: PieceKind; size: BoardSize }
): { piece: PieceKind; size: BoardSize; community: boolean } => {
  const piece = pickWinner(PIECES, (p) => tally.piece[p], date, 'piece');
  const size = pickWinner(SIZES, (s) => tally.size[`${s}`], date, 'size');
  return {
    piece: piece ?? fallback.piece,
    size: size ?? fallback.size,
    community: piece !== null || size !== null,
  };
};

export const isPiece = (v: unknown): v is PieceKind =>
  typeof v === 'string' && (PIECES as readonly string[]).includes(v);

export const isSize = (v: unknown): v is BoardSize =>
  typeof v === 'number' && (SIZES as readonly number[]).includes(v);

export const PIECE_LABEL: Record<PieceKind, string> = {
  knight: 'Knight',
  rook: 'Rook',
  bishop: 'Bishop',
};

export const formatTime = (ms: number): string => {
  const s = ms / 1000;
  return s < 60 ? `${s.toFixed(2)}s` : `${Math.floor(s / 60)}:${(s % 60).toFixed(2).padStart(5, '0')}`;
};
