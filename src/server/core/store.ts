import { context, reddit, redis } from '@devvit/web/server';
import type { T3 } from '@devvit/shared-types/tid.js';
import type { BestRun, LeaderboardEntry, MyVotes, Tally } from '../../shared/api.ts';
import { emptyTally, isPiece, isSize, resolveVotes } from '../../shared/daily.ts';
import { challengeFor, defaultCombo } from '../../shared/sim/config.ts';
import type { ChallengeConfig } from '../../shared/sim/types.ts';

// Devvit Redis is scoped to one app installation, i.e. one subreddit.
const K = {
  challenges: 'challenges', // hash date -> StoredChallenge JSON
  posts: 'posts', // hash date -> post id
  locks: 'locks', // hash name -> lock timestamp
  votesPiece: (date: string) => `votes:${date}:piece`, // hash userId -> piece
  votesSize: (date: string) => `votes:${date}:size`, // hash userId -> size
  board: (date: string) => `lb:${date}`, // zset userId -> score
  best: (date: string) => `best:${date}`, // hash userId -> BestRun JSON
  names: 'names', // hash userId -> username
  tutorial: 'tutorial', // hash userId -> '1'
  run: (token: string) => `run:${token}`, // RunTicket JSON
  shared: (date: string) => `shared:${date}`, // hash userId -> '1'
};

export type StoredChallenge = { config: ChallengeConfig; chosenBy: 'community' | 'default' };

export type RunTicket = {
  userId: string;
  date: string;
  challengeId: string;
  rulesVersion: number;
  startedAt: number;
};

const LOCK_STALE_MS = 2 * 60 * 1000;

/** Take a named lock once. Returns false if another call holds a fresh one. */
const takeLock = async (name: string): Promise<boolean> => {
  const now = Date.now();
  if ((await redis.hSetNX(K.locks, name, String(now))) === 1) return true;
  const held = Number((await redis.hGet(K.locks, name)) ?? 0);
  if (now - held < LOCK_STALE_MS) return false;
  // Stale lock from a crashed call: take it over.
  await redis.hSet(K.locks, { [name]: String(now) });
  return true;
};

const releaseLock = async (name: string): Promise<void> => {
  await redis.hDel(K.locks, [name]);
};

// ------------------------------------------------------------------ voting

export const getTally = async (date: string): Promise<Tally> => {
  const tally = emptyTally();
  const [pieces, sizes] = await Promise.all([
    redis.hGetAll(K.votesPiece(date)),
    redis.hGetAll(K.votesSize(date)),
  ]);
  for (const v of Object.values(pieces)) if (isPiece(v)) tally.piece[v]++;
  for (const v of Object.values(sizes)) {
    const n = Number(v);
    if (isSize(n)) tally.size[`${n}`]++;
  }
  return tally;
};

export const getMyVotes = async (date: string, userId: string | undefined): Promise<MyVotes> => {
  if (!userId) return { piece: null, size: null };
  const [p, s] = await Promise.all([
    redis.hGet(K.votesPiece(date), userId),
    redis.hGet(K.votesSize(date), userId),
  ]);
  const size = Number(s);
  return { piece: isPiece(p) ? p : null, size: isSize(size) ? size : null };
};

/** One vote per account per category; re-voting replaces the old vote. */
export const castVote = async (
  date: string,
  userId: string,
  category: 'piece' | 'size',
  value: string
): Promise<void> => {
  if (category === 'piece') {
    if (!isPiece(value)) throw new Error('Unknown piece');
    await redis.hSet(K.votesPiece(date), { [userId]: value });
  } else {
    const n = Number(value);
    if (!isSize(n)) throw new Error('Unknown board size');
    await redis.hSet(K.votesSize(date), { [userId]: String(n) });
  }
};

// -------------------------------------------------------------- challenges

/**
 * Get or create the challenge for a date. Creation is idempotent: the first
 * writer wins via HSETNX and every caller then reads the stored copy.
 * Votes for `date` were cast the day before and closed at 00:00 UTC.
 */
export const ensureChallenge = async (date: string): Promise<StoredChallenge> => {
  const existing = await redis.hGet(K.challenges, date);
  if (existing) return JSON.parse(existing) as StoredChallenge;
  const tally = await getTally(date);
  const pick = resolveVotes(tally, date, defaultCombo(date));
  const stored: StoredChallenge = {
    config: challengeFor(context.subredditName, date, pick.piece, pick.size),
    chosenBy: pick.community ? 'community' : 'default',
  };
  await redis.hSetNX(K.challenges, date, JSON.stringify(stored));
  const final = await redis.hGet(K.challenges, date);
  return JSON.parse(final!) as StoredChallenge;
};

// ------------------------------------------------------------------ posts

const postIsLive = async (id: string): Promise<boolean> => {
  try {
    const post = await reddit.getPostById(id as T3);
    return !post.removed && !post.isRemoved();
  } catch {
    return false;
  }
};

/**
 * Get or create the daily post. Safe to call repeatedly (scheduler retries,
 * install trigger, moderator menu): it creates at most one live post per day.
 * With `recover`, a stored post that was removed or deleted is replaced.
 */
export const ensureDailyPost = async (
  date: string,
  recover = false
): Promise<{ postId: string; created: boolean } | null> => {
  const stored = await redis.hGet(K.posts, date);
  if (stored && (!recover || (await postIsLive(stored)))) return { postId: stored, created: false };

  const lockName = `post:${date}`;
  if (!(await takeLock(lockName))) return null;
  try {
    // Re-check after taking the lock in case another call just finished.
    const again = await redis.hGet(K.posts, date);
    if (again && again !== stored) return { postId: again, created: false };
    const { config } = await ensureChallenge(date);
    const label = `${config.piece[0]!.toUpperCase()}${config.piece.slice(1)} · ${config.size}×${config.size}`;
    const post = await reddit.submitCustomPost({
      subredditName: context.subredditName,
      title: `Check & Chase — ${date} — ${label}`,
      entry: 'default',
      postData: { date },
      textFallback: { text: `Today's Check & Chase: ${label}. Open on new Reddit or the app to play.` },
    });
    await redis.hSet(K.posts, { [date]: post.id });
    return { postId: post.id, created: true };
  } finally {
    await releaseLock(lockName);
  }
};

// ------------------------------------------------------------------- runs

export const createRun = async (ticket: RunTicket): Promise<string> => {
  const token = crypto.randomUUID();
  await redis.set(K.run(token), JSON.stringify(ticket), {
    expiration: new Date(Date.now() + 60 * 60 * 1000),
  });
  return token;
};

/** Read and delete a run ticket, so each token is used once. */
export const consumeRun = async (token: string): Promise<RunTicket | null> => {
  const raw = await redis.get(K.run(token));
  if (!raw) return null;
  await redis.del(K.run(token));
  return JSON.parse(raw) as RunTicket;
};

/** Rank by time, then dashes. Lower score is better. */
const scoreOf = (r: BestRun): number => r.timeMs * 1000 + Math.min(r.dashes, 999);

export const getBest = async (date: string, userId: string | undefined): Promise<BestRun | null> => {
  if (!userId) return null;
  const raw = await redis.hGet(K.best(date), userId);
  return raw ? (JSON.parse(raw) as BestRun) : null;
};

/** Store a verified completed run if it beats the account's best. */
export const recordVerifiedRun = async (
  date: string,
  userId: string,
  username: string,
  run: BestRun
): Promise<{ best: BestRun; newBest: boolean }> => {
  const prev = await getBest(date, userId);
  if (prev && scoreOf(prev) <= scoreOf(run)) return { best: prev, newBest: false };
  await Promise.all([
    redis.hSet(K.best(date), { [userId]: JSON.stringify(run) }),
    redis.zAdd(K.board(date), { member: userId, score: scoreOf(run) }),
    redis.hSet(K.names, { [userId]: username }),
  ]);
  return { best: run, newBest: true };
};

export const getRank = async (date: string, userId: string | undefined): Promise<number | null> => {
  if (!userId) return null;
  const r = await redis.zRank(K.board(date), userId);
  return r === undefined ? null : r + 1;
};

export const getLeaderboard = async (date: string, limit = 10): Promise<LeaderboardEntry[]> => {
  const rows = await redis.zRange(K.board(date), 0, limit - 1, { by: 'rank' });
  if (rows.length === 0) return [];
  const names = await redis.hMGet(K.names, rows.map((r) => r.member));
  return rows.map((r, i) => ({
    rank: i + 1,
    username: names[i] ?? 'unknown',
    timeMs: Math.floor(r.score / 1000),
    dashes: r.score % 1000,
  }));
};

// ---------------------------------------------------------------- misc

export const isTutorialDone = async (userId: string | undefined): Promise<boolean> =>
  userId ? (await redis.hGet(K.tutorial, userId)) === '1' : false;

export const markTutorialDone = async (userId: string): Promise<void> => {
  await redis.hSet(K.tutorial, { [userId]: '1' });
};

/** One score-share comment per account per day. */
export const claimShare = async (date: string, userId: string): Promise<boolean> =>
  (await redis.hSetNX(K.shared(date), userId, '1')) === 1;

export const releaseShare = async (date: string, userId: string): Promise<void> => {
  await redis.hDel(K.shared(date), [userId]);
};
