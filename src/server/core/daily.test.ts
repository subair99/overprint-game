import { describe, expect, it } from 'vitest';
import { solutionPresses } from '../../shared/press';
import { runDaily, pressReport, postUrl } from './daily';
import { fakeRedis } from './fakeRedis';
import { getDayPost, getGhost, getProof, getStats, setPostDay, submit } from './store';

const SUB = 'overprint_game_dev';

function deps(redis: ReturnType<typeof fakeRedis>, now: string) {
  const posts: string[] = [];
  const comments: { postId: string; text: string }[] = [];
  let n = 0;
  return {
    posts,
    comments,
    d: {
      redis,
      community: SUB,
      now: new Date(now),
      createPostFor: async (day: string) => {
        const id = `t3_p${++n}`;
        posts.push(day);
        await setPostDay(redis, id, day);
        return { id };
      },
      comment: async (postId: string, text: string) => {
        comments.push({ postId, text });
      },
    },
  };
}

describe('daily job', () => {
  it('posts today once, even if run twice', async () => {
    const redis = fakeRedis();
    const t = deps(redis, '2026-12-02T00:00:05Z');
    const r1 = await runDaily(t.d);
    const r2 = await runDaily(t.d);
    expect(r1.postedId).toBe('t3_p1');
    expect(r2.postedId).toBe(null);
    expect(t.posts).toEqual(['2026-12-02']);
    expect(await getDayPost(redis, '2026-12-02')).toBe('t3_p1');
  });

  it('does not post again if a mod already pulled today’s proof', async () => {
    const redis = fakeRedis();
    await setPostDay(redis, 't3_mod', '2026-12-02');
    const t = deps(redis, '2026-12-02T00:00:05Z');
    const r = await runDaily(t.d);
    expect(r.postedId).toBe(null);
    expect(t.posts).toEqual([]);
  });

  it('reports on yesterday once, linking today’s post', async () => {
    const redis = fakeRedis();
    await setPostDay(redis, 't3_y', '2026-12-01');
    const proof = await getProof(redis, '2026-12-01', SUB);
    const actions = solutionPresses(proof.solution).map((p) => ({ t: 'press' as const, ...p }));
    await submit(redis, { day: '2026-12-01', user: 'a', proof, actions, practice: false });
    await submit(redis, { day: '2026-12-01', user: 'b', proof, actions, practice: false });
    const t = deps(redis, '2026-12-02T00:00:05Z');
    const r = await runDaily(t.d);
    expect(r.reportedOn).toBe('t3_y');
    expect(t.comments).toHaveLength(1);
    const text = t.comments[0]!.text;
    expect(text.includes('Prints pulled: **2**')).toBe(true);
    expect(text.includes('Clean Proofs: **2** (100%)')).toBe(true);
    expect(text.includes(postUrl(SUB, 't3_p1'))).toBe(true);
    await runDaily(t.d);
    expect(t.comments).toHaveLength(1);
  });

  it('writes a sensible report when nobody played', async () => {
    const redis = fakeRedis();
    const day = '2026-12-01';
    const proof = await getProof(redis, day, SUB);
    const text = pressReport({
      day,
      stats: await getStats(redis, day),
      ghost: await getGhost(redis, day, proof.solution),
      puzzle: proof.puzzle,
      nextUrl: null,
    });
    expect(text.includes('No prints were pulled')).toBe(true);
    expect(text.startsWith('**Press Report: Overprint #1, The Turning Press**')).toBe(true);
  });
});
