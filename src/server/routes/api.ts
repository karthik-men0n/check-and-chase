import { Hono } from 'hono';
import type { Context as HonoContext } from 'hono';
import { context, reddit } from '@devvit/web/server';
import type { T1 } from '@devvit/shared-types/tid.js';
import type {
  ErrorResponse,
  InitResponse,
  LeaderboardResponse,
  RunFinishRequest,
  RunFinishResponse,
  RunStartResponse,
  ShareRequest,
  ShareResponse,
  VoteRequest,
  VoteResponse,
} from '../../shared/api.ts';
import { challengeLabel, formatTime, nextUtcDate, utcDate, votingClosesAt } from '../../shared/daily.ts';
import { cleanNote } from '../../shared/share.ts';
import { MAX_TICKS, replay } from '../../shared/sim/sim.ts';
import { RULES_VERSION, type InputAction } from '../../shared/sim/types.ts';
import {
  castVote,
  claimShare,
  consumeRun,
  ensureScoresComment,
  createRun,
  ensureChallenge,
  getBest,
  getLeaderboard,
  getMyVotes,
  getRank,
  getTally,
  isTutorialDone,
  markTutorialDone,
  recordVerifiedRun,
  releaseShare,
} from '../core/store.ts';

export const api = new Hono();

const fail = (c: HonoContext, message: string, status: 400 | 401 | 403 | 409 = 400) =>
  c.json<ErrorResponse>({ type: 'error', message }, status);

/** The date this post plays. Daily posts carry it; anything else plays today. */
const postDate = (): string => {
  const d = context.postData?.date;
  return typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d) ? d : utcDate(Date.now());
};

/** Tomorrow's challenge is what votes count toward. */
const votingDate = (): string => nextUtcDate(utcDate(Date.now()));

api.get('/init', async (c) => {
  const date = postDate();
  const userId = context.userId;
  const vDate = votingDate();
  const [stored, myVotes, tally, best, rank, tutorialDone, username] = await Promise.all([
    ensureChallenge(date),
    getMyVotes(vDate, userId),
    getTally(vDate),
    getBest(date, userId),
    getRank(date, userId),
    isTutorialDone(userId),
    reddit.getCurrentUsername(),
  ]);
  return c.json<InitResponse>({
    type: 'init',
    username: username ?? null,
    challenge: stored.config,
    chosenBy: stored.chosenBy,
    votingFor: vDate,
    votingClosesAt: votingClosesAt(vDate),
    myVotes,
    tally,
    best,
    rank,
    tutorialDone,
  });
});

api.post('/tutorial-done', async (c) => {
  if (context.userId) await markTutorialDone(context.userId);
  return c.json({ type: 'ok' });
});

api.post('/vote', async (c) => {
  const userId = context.userId;
  if (!userId) return fail(c, 'Log in to vote', 401);
  const body = await c.req.json<VoteRequest>();
  const vDate = votingDate();
  if (Date.now() >= votingClosesAt(vDate)) return fail(c, 'Voting has closed', 409);
  if (body.category !== 'piece' && body.category !== 'square') return fail(c, 'Unknown category');
  try {
    await castVote(vDate, userId, body.category, String(body.value));
  } catch (e) {
    return fail(c, e instanceof Error ? e.message : 'Invalid vote');
  }
  const [myVotes, tally] = await Promise.all([getMyVotes(vDate, userId), getTally(vDate)]);
  return c.json<VoteResponse>({ type: 'vote', myVotes, tally });
});

api.post('/run/start', async (c) => {
  const userId = context.userId;
  if (!userId) return fail(c, 'Log in to record ranked runs', 401);
  const date = postDate();
  const { config } = await ensureChallenge(date);
  const token = await createRun({
    userId,
    date,
    challengeId: config.challengeId,
    rulesVersion: RULES_VERSION,
    startedAt: Date.now(),
  });
  return c.json<RunStartResponse>({ type: 'runStart', token });
});

const validInputs = (raw: unknown, cells: number): raw is InputAction[] =>
  Array.isArray(raw) &&
  raw.length <= 5000 &&
  raw.every(
    (a: unknown) =>
      typeof a === 'object' &&
      a !== null &&
      Number.isInteger((a as InputAction).t) &&
      (a as InputAction).t >= 0 &&
      (a as InputAction).t < MAX_TICKS &&
      ((a as InputAction).kind === 'dash' || (a as InputAction).kind === 'shift') &&
      Number.isInteger((a as InputAction).to) &&
      (a as InputAction).to >= 0 &&
      (a as InputAction).to < cells
  );

/**
 * Verify a finished run by replaying its inputs through the same simulation
 * the client ran. The client's own time and score are never trusted.
 */
api.post('/run/finish', async (c) => {
  const userId = context.userId;
  if (!userId) return fail(c, 'Log in to record ranked runs', 401);
  const body = await c.req.json<RunFinishRequest>();
  const ticket = await consumeRun(String(body.token));
  const date = postDate();
  const respond = async (verified: boolean, timeMs: number, dashes: number, reason?: string, newBest = false) => {
    const [best, rank, leaderboard] = await Promise.all([
      getBest(date, userId),
      getRank(date, userId),
      getLeaderboard(date),
    ]);
    return c.json<RunFinishResponse>({
      type: 'runFinish',
      verified,
      ...(reason ? { reason } : {}),
      timeMs,
      dashes,
      best,
      rank,
      newBest,
      leaderboard,
    });
  };

  if (!ticket || ticket.userId !== userId || ticket.date !== date)
    return respond(false, 0, 0, 'Run token missing or expired');
  const { config } = await ensureChallenge(date);
  if (ticket.rulesVersion !== RULES_VERSION || ticket.challengeId !== config.challengeId)
    return respond(false, 0, 0, 'Rules changed since this run started');
  if (!validInputs(body.inputs, config.size * config.size)) return respond(false, 0, 0, 'Malformed inputs');

  const outcome = replay(config, body.inputs);
  if (outcome.status !== 'won') return respond(false, outcome.timeMs, outcome.dashes, 'Replay did not finish with a win');
  // A run cannot finish faster in real time than it took in game time.
  const elapsed = Date.now() - ticket.startedAt;
  if (elapsed + 1500 < outcome.timeMs) return respond(false, outcome.timeMs, outcome.dashes, 'Run finished too quickly');

  const username = (await reddit.getCurrentUsername()) ?? 'unknown';
  const { newBest } = await recordVerifiedRun(date, userId, username, {
    timeMs: outcome.timeMs,
    dashes: outcome.dashes,
    captures: outcome.captures,
  });
  return respond(true, outcome.timeMs, outcome.dashes, undefined, newBest);
});

api.get('/leaderboard', async (c) => {
  const date = postDate();
  const [entries, rank] = await Promise.all([getLeaderboard(date, 25), getRank(date, context.userId)]);
  return c.json<LeaderboardResponse>({ type: 'leaderboard', entries, rank });
});

/**
 * Optional, player-initiated score share. Posts the player's verified best as
 * a reply (as the player) to the app's pinned scores comment on this post,
 * never as a top-level comment. One share per account per day. Never automatic.
 */
api.post('/share', async (c) => {
  const userId = context.userId;
  const postId = context.postId;
  if (!userId || !postId) return fail(c, 'Log in to share', 401);
  const body = await c.req.json<ShareRequest>().catch(() => ({ token: '' }) as ShareRequest);
  const note = cleanNote(body.note);
  const date = postDate();
  const best = await getBest(date, userId);
  if (!best) return c.json<ShareResponse>({ type: 'share', ok: false, message: 'Finish a verified run first' });
  if (!(await claimShare(date, userId)))
    return c.json<ShareResponse>({ type: 'share', ok: false, message: 'You already shared today' });
  const { config } = await ensureChallenge(date);
  const label = challengeLabel(config);
  const order =
    best.captures && best.captures.length > 0
      ? `\n\nCapture order: ${best.captures.join(' → ')}`
      : '';
  const text =
    `**${label}** · ${formatTime(best.timeMs)} · ${best.dashes} dashes${order}` +
    (note ? `\n\n> ${note}` : '');
  try {
    const threadId = await ensureScoresComment(postId, label);
    await reddit.submitComment({ id: threadId as T1, text, runAs: 'USER' });
  } catch (e) {
    await releaseShare(date, userId);
    console.error('share failed', e);
    return c.json<ShareResponse>({ type: 'share', ok: false, message: 'Could not post your score' });
  }
  return c.json<ShareResponse>({ type: 'share', ok: true, message: 'Posted to today’s scores thread' });
});
