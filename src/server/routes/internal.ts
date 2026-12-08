import { Hono } from 'hono';
import { context } from '@devvit/web/server';
import type { TaskResponse } from '@devvit/web/server';
import type { TriggerResponse, UiResponse } from '@devvit/web/shared';
import { utcDate } from '../../shared/daily.ts';
import { ensureChallenge, ensureDailyPost } from '../core/store.ts';

export const internal = new Hono();

const postUrl = (postId: string) =>
  `https://reddit.com/r/${context.subredditName}/comments/${postId.replace(/^t3_/, '')}`;

/** Cron at 00:01 UTC: lock in today's challenge from yesterday's votes, then post it. */
internal.post('/scheduler/daily', async (c) => {
  const date = utcDate(Date.now());
  try {
    await ensureChallenge(date);
    const res = await ensureDailyPost(date);
    console.log(`daily ${date}: ${res ? (res.created ? 'created' : 'exists') : 'locked'} ${res?.postId ?? ''}`);
  } catch (e) {
    console.error('daily scheduler failed', e);
  }
  return c.json<TaskResponse>({});
});

internal.post('/triggers/on-app-install', async (c) => {
  try {
    const res = await ensureDailyPost(utcDate(Date.now()));
    return c.json<TriggerResponse>({ status: 'success', message: `Daily post ${res?.postId ?? 'pending'}` });
  } catch (e) {
    console.error('install trigger failed', e);
    return c.json<TriggerResponse>({ status: 'error', message: 'Failed to create daily post' }, 400);
  }
});

/** Moderator action: create today's post, or replace it if it was removed. */
internal.post('/menu/daily-post', async (c) => {
  try {
    const res = await ensureDailyPost(utcDate(Date.now()), true);
    if (!res) return c.json<UiResponse>({ showToast: 'Another request is creating the post. Try again shortly.' });
    return c.json<UiResponse>({ navigateTo: postUrl(res.postId) });
  } catch (e) {
    console.error('menu daily-post failed', e);
    return c.json<UiResponse>({ showToast: 'Failed to create today’s post' }, 400);
  }
});
