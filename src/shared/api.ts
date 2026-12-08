import type { ChallengeConfig, InputAction, PieceKind } from './sim/types.ts';

export type VoteCategory = 'piece' | 'square';

export type Tally = {
  piece: Record<PieceKind, number>;
  /** Votes per starting square, keyed by name (a1..h4). */
  square: Record<string, number>;
};

export type MyVotes = { piece: PieceKind | null; square: string | null };

export type BestRun = { timeMs: number; dashes: number; captures?: PieceKind[] };

export type LeaderboardEntry = { rank: number; username: string; timeMs: number; dashes: number };

export type InitResponse = {
  type: 'init';
  username: string | null;
  challenge: ChallengeConfig;
  /** How the challenge was chosen: by community vote or the rotating default. */
  chosenBy: 'community' | 'default';
  /** Date that tomorrow's votes count towards. */
  votingFor: string;
  /** Unix ms when voting closes (00:00 UTC). */
  votingClosesAt: number;
  myVotes: MyVotes;
  tally: Tally;
  best: BestRun | null;
  rank: number | null;
  tutorialDone: boolean;
};

export type RunStartResponse = { type: 'runStart'; token: string };

export type RunFinishRequest = {
  token: string;
  inputs: InputAction[];
};

export type RunFinishResponse = {
  type: 'runFinish';
  /** True only when the server replay reproduced a win. */
  verified: boolean;
  reason?: string;
  timeMs: number;
  dashes: number;
  best: BestRun | null;
  rank: number | null;
  newBest: boolean;
  leaderboard: LeaderboardEntry[];
};

export type VoteRequest = { category: VoteCategory; value: string };
export type VoteResponse = { type: 'vote'; myVotes: MyVotes; tally: Tally };

export type LeaderboardResponse = {
  type: 'leaderboard';
  entries: LeaderboardEntry[];
  rank: number | null;
};

/** `note` is the player's optional one-liner about how they cleared it. */
export type ShareRequest = { token: string; note?: string };
export type ShareResponse = { type: 'share'; ok: boolean; message: string };

export type ErrorResponse = { type: 'error'; message: string };
