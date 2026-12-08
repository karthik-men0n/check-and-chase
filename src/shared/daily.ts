import { hashString } from './sim/rng.ts';
import { START_SQUARES } from './sim/config.ts';
import { sqName } from './sim/board.ts';
import { PIECES, type ChallengeConfig, type PieceKind } from './sim/types.ts';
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
  square: Object.fromEntries(START_SQUARES.map((sq) => [sq, 0])),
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
  fallback: { piece: PieceKind; square: string }
): { piece: PieceKind; square: string; community: boolean } => {
  const piece = pickWinner(PIECES, (p) => tally.piece[p], date, 'piece');
  const square = pickWinner(START_SQUARES, (s) => tally.square[s] ?? 0, date, 'square');
  return {
    piece: piece ?? fallback.piece,
    square: square ?? fallback.square,
    community: piece !== null || square !== null,
  };
};

export const isPiece = (v: unknown): v is PieceKind =>
  typeof v === 'string' && (PIECES as readonly string[]).includes(v);


export const PIECE_LABEL: Record<PieceKind, string> = {
  knight: 'Knight',
  rook: 'Rook',
  bishop: 'Bishop',
};

/** "Knight on e4": the piece and the square it starts on. */
export const challengeLabel = (config: Pick<ChallengeConfig, 'piece' | 'player' | 'size'>): string =>
  `${PIECE_LABEL[config.piece]} on ${sqName(config.player.sq, config.size)}`;

export const formatTime = (ms: number): string => {
  const s = ms / 1000;
  return s < 60 ? `${s.toFixed(2)}s` : `${Math.floor(s / 60)}:${(s % 60).toFixed(2).padStart(5, '0')}`;
};
