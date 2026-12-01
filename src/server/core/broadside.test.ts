import { describe, expect, it } from 'vitest';
import { shapeNameOf, solutionPresses } from '../../shared/press';
import { broadsideText, broadsideTitle, composeBroadside, getBroadside } from './broadside';
import { proposeTitle, settleTitle, voteTitle } from './council';
import { ghostSentence, pressReport, runDaily } from './daily';
import { fakeRedis } from './fakeRedis';
import { getGhost, getProof, getStats, setPostDay, submit, type RedisLike } from './store';

const SUB = 'overprint_game_dev';
const WEEK = ['2026-11-30', '2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04', '2026-12-05', '2026-12-06'];

async function play(redis: RedisLike, day: string, users: string[], sloppy = false) {
  const proof = await getProof(redis, day, SUB);
  const clean = solutionPresses(proof.solution).map((p) => ({ t: 'press' as const, ...p }));
  for (const user of users) {
    const actions = sloppy ? [...clean.slice(0, 1), { t: 'undo' as const }, ...clean] : clean;
    await submit(redis, { day, user, proof, actions, practice: false });
  }
  return proof;
}

describe('Press Report wording', () => {
  it('speaks of a lone printer in the singular', async () => {
    const redis = fakeRedis();
    const proof = await play(redis, WEEK[0]!, ['a']);
    const g = ghostSentence(await getGhost(redis, WEEK[0]!, proof.solution), proof.puzzle);
    expect(g?.startsWith('Ghost Ink: The only printer started with the')).toBe(true);
    expect(g?.includes('and was right') || g?.includes('>!It went down')).toBe(true);
  });

  it('links today’s post by its name', async () => {
    const redis = fakeRedis();
    const proof = await getProof(redis, WEEK[0]!, SUB);
    const text = pressReport({
      day: WEEK[0]!,
      stats: await getStats(redis, WEEK[0]!),
      ghost: null,
      puzzle: proof.puzzle,
      nextUrl: 'https://example/x',
    });
    expect(text.endsWith("Today's proof is up: [Overprint #2 · The Turning Press](https://example/x)")).toBe(true);
  });
});

describe("The People's Proof", () => {
  it('builds Saturday from the week’s Ghost Ink shapes', async () => {
    const redis = fakeRedis();
    const ghosts: string[] = [];
    for (const day of WEEK.slice(0, 5)) {
      const proof = await play(redis, day, ['a', 'b']);
      const ghost = await getGhost(redis, day, proof.solution);
      const block = proof.puzzle.blocks.find((b) => b.id === ghost?.blockId);
      if (block) ghosts.push(shapeNameOf(block.shape) ?? '?');
    }
    const sat = await getProof(redis, WEEK[5]!, SUB);
    const tray = sat.puzzle.blocks.map((b) => shapeNameOf(b.shape));
    expect(tray).toHaveLength(4);
    // The tray leads with the week's ghosts (deduplicated), so at least one is there.
    expect(tray.some((s) => s !== null && ghosts.includes(s))).toBe(true);
    // And it is cached: asking again gives the same proof.
    expect(await getProof(redis, WEEK[5]!, SUB)).toEqual(sat);
  });
});

describe('Sunday Broadside', () => {
  it('composes the week with titles, counts and the hardest day', async () => {
    const redis = fakeRedis();
    await play(redis, WEEK[0]!, ['a', 'b']);
    await play(redis, WEEK[2]!, ['a'], true);
    const t = await proposeTitle(redis, { day: WEEK[0]!, user: 'a', name: 'amy', text: 'Teal Gallows' });
    await voteTitle(redis, { day: WEEK[0]!, user: 'b', id: t.id });
    await settleTitle(redis, WEEK[0]!);
    const b = await composeBroadside(redis, SUB, WEEK[6]!);
    expect(b.days.map((d) => d.number)).toEqual([1, 2, 3, 4, 5, 6, 7]);
    expect(b.prints).toBe(3);
    expect(b.days[0]?.title).toBe('Teal Gallows');
    expect(b.busiest).toBe(1);
    expect(b.hardest).toBe(3);
    expect(broadsideTitle(b)).toBe('The Sunday Broadside · 30 Nov – 6 Dec');
    const text = await broadsideText(redis, SUB, b);
    expect(text.includes('**#1 First Impression** · *“Teal Gallows”* · 2 pulled, 100% clean')).toBe(true);
    expect(text.includes('**#2 The Turning Press** · no prints')).toBe(true);
  });

  it('is posted once by Monday’s job, and only on Monday', async () => {
    const redis = fakeRedis();
    await setPostDay(redis, 't3_sun', WEEK[6]!);
    const posted: string[] = [];
    const comments: string[] = [];
    const deps = (now: string) => ({
      redis,
      community: SUB,
      now: new Date(now),
      createPostFor: async (day: string) => {
        await setPostDay(redis, `t3_${day}`, day);
        return { id: `t3_${day}` };
      },
      comment: async (postId: string, text: string) => {
        comments.push(`${postId}: ${text.split('\n')[0]}`);
      },
      postBroadside: async () => {
        posted.push('broadside');
        return { id: 't3_bs' };
      },
    });
    const tue = await runDaily(deps('2026-12-01T00:00:05Z'));
    expect(tue.broadsideId).toBe(null);
    const mon = await runDaily(deps('2026-12-07T00:00:05Z'));
    expect(mon.broadsideId).toBe('t3_bs');
    await runDaily(deps('2026-12-07T00:00:05Z'));
    expect(posted).toEqual(['broadside']);
    expect(comments.some((c) => c.startsWith('t3_bs: **The Sunday Broadside · 30 Nov – 6 Dec**'))).toBe(true);
    expect((await getBroadside(redis, 't3_bs'))?.days).toHaveLength(7);
  });
});
