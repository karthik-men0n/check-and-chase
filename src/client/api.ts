import type {
  InitResponse,
  LeaderboardResponse,
  RunFinishResponse,
  RunStartResponse,
  ShareResponse,
  VoteCategory,
  VoteResponse,
} from '../shared/api.ts';
import { emptyTally, nextUtcDate, utcDate, votingClosesAt } from '../shared/daily.ts';
import { challengeFor, defaultCombo, isStartSquare } from '../shared/sim/config.ts';
import { replay } from '../shared/sim/sim.ts';
import type { InputAction } from '../shared/sim/types.ts';

const post = async <T>(path: string, body: unknown): Promise<T> => {
  const res = await fetch(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const data = (await res.json()) as T & { type?: string; message?: string };
  if (!res.ok || data.type === 'error') throw new Error(data.message ?? `HTTP ${res.status}`);
  return data;
};

const get = async <T>(path: string): Promise<T> => {
  const res = await fetch(path);
  const data = (await res.json()) as T & { type?: string; message?: string };
  if (!res.ok || data.type === 'error') throw new Error(data.message ?? `HTTP ${res.status}`);
  return data;
};

export type Api = {
  /** False when running outside Reddit (local preview): nothing is ranked. */
  online: boolean;
  init(): Promise<InitResponse>;
  tutorialDone(): Promise<void>;
  vote(category: VoteCategory, value: string): Promise<VoteResponse>;
  startRun(): Promise<RunStartResponse>;
  finishRun(token: string, inputs: InputAction[]): Promise<RunFinishResponse>;
  leaderboard(): Promise<LeaderboardResponse>;
  /** Share the verified best as a reply in the scores thread, with an optional note. */
  share(note: string): Promise<ShareResponse>;
};

export const onlineApi: Api = {
  online: true,
  init: () => get<InitResponse>('/api/init'),
  tutorialDone: async () => {
    await post('/api/tutorial-done', {});
  },
  vote: (category, value) => post<VoteResponse>('/api/vote', { category, value }),
  startRun: () => post<RunStartResponse>('/api/run/start', {}),
  finishRun: (token, inputs) => post<RunFinishResponse>('/api/run/finish', { token, inputs }),
  leaderboard: () => get<LeaderboardResponse>('/api/leaderboard'),
  share: (note) => post<ShareResponse>('/api/share', { token: '', note }),
};

/**
 * Stand-in used when the Devvit server is unreachable (e.g. a plain Vite
 * preview). Plays today's default challenge locally; runs are never ranked.
 */
export const offlineApi = (): Api => {
  const date = utcDate(Date.now());
  const params = new URLSearchParams(location.search);
  const combo = defaultCombo(date);
  const piece = (params.get('piece') as typeof combo.piece | null) ?? combo.piece;
  const square = params.get('square') ?? combo.square;
  const challenge = challengeFor('local-preview', date, piece, isStartSquare(square) ? square : combo.square);
  const tally = emptyTally();
  const myVotes: InitResponse['myVotes'] = { piece: null, square: null };
  let best: { timeMs: number; dashes: number } | null = null;
  let tutorial = params.get('tutorial') !== '1' && localStorage.getItem('cc-tutorial') === '1';
  return {
    online: false,
    init: async () => ({
      type: 'init',
      username: null,
      challenge,
      chosenBy: 'default',
      votingFor: nextUtcDate(date),
      votingClosesAt: votingClosesAt(nextUtcDate(date)),
      myVotes,
      tally,
      best,
      rank: null,
      tutorialDone: tutorial,
    }),
    tutorialDone: async () => {
      tutorial = true;
      localStorage.setItem('cc-tutorial', '1');
    },
    vote: async (category, value) => {
      if (category === 'piece') {
        if (myVotes.piece) tally.piece[myVotes.piece]--;
        myVotes.piece = value as NonNullable<typeof myVotes.piece>;
        tally.piece[myVotes.piece]++;
      } else {
        if (!isStartSquare(value)) throw new Error('Pick a square on ranks 1-4');
        if (myVotes.square) tally.square[myVotes.square] = (tally.square[myVotes.square] ?? 1) - 1;
        myVotes.square = value;
        tally.square[value] = (tally.square[value] ?? 0) + 1;
      }
      return { type: 'vote', myVotes: { ...myVotes }, tally };
    },
    startRun: async () => ({ type: 'runStart', token: 'local' }),
    finishRun: async (_token, inputs) => {
      // Still replay locally so the preview exercises the same verification path.
      const out = replay(challenge, inputs);
      const won = out.status === 'won';
      let newBest = false;
      if (won && (!best || out.timeMs < best.timeMs || (out.timeMs === best.timeMs && out.dashes < best.dashes))) {
        best = { timeMs: out.timeMs, dashes: out.dashes };
        newBest = true;
      }
      return {
        type: 'runFinish',
        verified: false,
        reason: 'Local preview: not ranked',
        timeMs: out.timeMs,
        dashes: out.dashes,
        best,
        rank: null,
        newBest,
        leaderboard: [],
      };
    },
    leaderboard: async () => ({ type: 'leaderboard', entries: [], rank: null }),
    share: async () => ({ type: 'share', ok: false, message: 'Sharing works inside Reddit only' }),
  };
};
