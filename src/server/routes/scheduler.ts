import { Hono } from 'hono';
import type { UiResponse } from '@devvit/web/shared';
import { context, reddit, redis } from '@devvit/web/server';
import { createPost } from '../core/post';
import { runDaily } from '../core/daily';
import type { RedisLike } from '../core/store';

export const scheduler = new Hono();

/** Post a comment, then try to sticky it (works when the app is a moderator). */
async function stickyComment(postId: string, text: string): Promise<void> {
  const comment = await reddit.submitComment({ id: postId as `t3_${string}`, text });
  try {
    await comment.distinguish(true);
  } catch (error) {
    console.warn('Could not sticky the Press Report:', error);
  }
}

function runDailyNow() {
  return runDaily({
    redis: redis as unknown as RedisLike,
    community: context.subredditName ?? 'overprint',
    createPostFor: (day) => createPost(day),
    comment: stickyComment,
  });
}

/** 00:00 UTC every day (devvit.json "scheduler" > "daily-press"). */
scheduler.post('/daily', async (c) => {
  try {
    const result = await runDailyNow();
    console.log('daily job:', JSON.stringify(result));
    return c.json({ status: 'ok', ...result }, 200);
  } catch (error) {
    console.error('daily job failed:', error);
    return c.json({ status: 'error', message: error instanceof Error ? error.message : String(error) }, 500);
  }
});

/** Mod menu "Run the daily job now": the same work, on demand, for testing. */
scheduler.post('/run-now', async (c) => {
  try {
    const r = await runDailyNow();
    const parts = [
      r.postedId ? 'Posted today’s proof' : 'Today’s proof already up',
      r.reportedOn ? 'Press Report added to yesterday' : 'no new report',
    ];
    return c.json<UiResponse>({ showToast: parts.join('; ') }, 200);
  } catch (error) {
    console.error('daily job failed:', error);
    return c.json<UiResponse>({ showToast: 'Daily job failed (see logs)' }, 400);
  }
});
