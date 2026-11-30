import { describe, expect, it } from 'vitest';
import { solutionPresses, type Action } from '../../shared/press';
import { shiftDay } from './days';
import { GameError, bumpStreak, getGhost, getPlay, getProof, getStreak, submit, takeHint, type RedisLike } from './store';

/** In-memory stand-in for Devvit Redis. */
function fakeRedis(): RedisLike & { data: Map<string, string>; hashes: Map<string, Map<string, string>> } {
  const data = new Map<string, string>();
  const hashes = new Map<string, Map<string, string>>();
  const hash = (k: string) => {
    let h = hashes.get(k);
    if (!h) {
      h = new Map();
      hashes.set(k, h);
    }
    return h;
  };
  return {
    data,
    hashes,
    get: async (k) => data.get(k),
    set: async (k, v) => {
      data.set(k, v);
      return 'OK';
    },
    incrBy: async (k, n) => {
      const v = Number(data.get(k) ?? 0) + n;
      data.set(k, String(v));
      return v;
    },
    hGet: async (k, f) => hashes.get(k)?.get(f),
    hSet: async (k, fv) => {
      for (const [f, v] of Object.entries(fv)) hash(k).set(f, v);
      return Object.keys(fv).length;
    },
    hGetAll: async (k) => Object.fromEntries(hashes.get(k) ?? []),
    hIncrBy: async (k, f, n) => {
      const v = Number(hash(k).get(f) ?? 0) + n;
      hash(k).set(f, String(v));
      return v;
    },
  };
}

const DAY = '2026-12-02';
const SUB = 'overprint_game_dev';

async function cleanActions(redis: RedisLike): Promise<Action[]> {
  const proof = await getProof(redis, DAY, SUB);
  return solutionPresses(proof.solution).map((p) => ({ t: 'press' as const, ...p }));
}

describe('store', () => {
  it('generates a proof once and then serves it from Redis', async () => {
    const redis = fakeRedis();
    const a = await getProof(redis, DAY, SUB);
    expect(redis.data.has(`proof:${DAY}`)).toBe(true);
    const b = await getProof(redis, DAY, SUB);
    expect(b).toEqual(a);
  });

  it('records a clean print with edition 1, then edition 2 for the next player', async () => {
    const redis = fakeRedis();
    const proof = await getProof(redis, DAY, SUB);
    const actions = await cleanActions(redis);
    const r1 = await submit(redis, { day: DAY, user: 't2_a', proof, actions, practice: false });
    expect(r1.grade).toBe('clean');
    expect(r1.edition).toBe(1);
    expect(r1.streak).toBe(1);
    const r2 = await submit(redis, { day: DAY, user: 't2_b', proof, actions, practice: false });
    expect(r2.edition).toBe(2);
    const play = await getPlay(redis, DAY, 't2_a');
    expect(play.finished).toBe(true);
    expect(play.edition).toBe(1);
  });

  it('a repeat submit returns the first result instead of a new edition', async () => {
    const redis = fakeRedis();
    const proof = await getProof(redis, DAY, SUB);
    const actions = await cleanActions(redis);
    await submit(redis, { day: DAY, user: 't2_a', proof, actions, practice: false });
    const again = await submit(redis, { day: DAY, user: 't2_a', proof, actions: [...actions, ...actions], practice: false });
    expect(again.edition).toBe(1);
    expect(redis.data.get(`edition:${DAY}`)).toBe('1');
  });

  it('rejects an unsolved sheet and an invalid move list', async () => {
    const redis = fakeRedis();
    const proof = await getProof(redis, DAY, SUB);
    const actions = await cleanActions(redis);
    let err: unknown = null;
    try {
      await submit(redis, { day: DAY, user: 't2_a', proof, actions: actions.slice(0, 1), practice: false });
    } catch (e) {
      err = e;
    }
    expect(err instanceof GameError).toBe(true);
    err = null;
    try {
      await submit(redis, { day: DAY, user: 't2_a', proof, actions: [actions[0]!, actions[0]!], practice: false });
    } catch (e) {
      err = e;
    }
    expect(err instanceof GameError).toBe(true);
    expect(redis.data.has(`edition:${DAY}`)).toBe(false);
  });

  it('counts hints into the grade', async () => {
    const redis = fakeRedis();
    const proof = await getProof(redis, DAY, SUB);
    await takeHint(redis, DAY, 't2_a', proof.solution, 1);
    const r = await submit(redis, { day: DAY, user: 't2_a', proof, actions: await cleanActions(redis), practice: false });
    expect(r.hintsUsed).toBe(1);
    expect(r.grade).toBe('artist');
  });

  it('refuses to skip hint levels', async () => {
    const redis = fakeRedis();
    const proof = await getProof(redis, DAY, SUB);
    let err: unknown = null;
    try {
      await takeHint(redis, DAY, 't2_a', proof.solution, 3);
    } catch (e) {
      err = e;
    }
    expect(err instanceof GameError).toBe(true);
  });

  it('practice is graded but never recorded', async () => {
    const redis = fakeRedis();
    const proof = await getProof(redis, DAY, SUB);
    const r = await submit(redis, { day: DAY, user: 't2_a', proof, actions: await cleanActions(redis), practice: true });
    expect(r.grade).toBe('clean');
    expect(r.edition).toBe(null);
    expect(redis.data.has(`edition:${DAY}`)).toBe(false);
  });

  it('streaks grow day by day, survive one missed day a week, and reset after that', async () => {
    const redis = fakeRedis();
    const d0 = '2026-11-30'; // Monday
    expect(await bumpStreak(redis, 'u', d0)).toBe(1);
    expect(await bumpStreak(redis, 'u', shiftDay(d0, 1))).toBe(2);
    expect(await bumpStreak(redis, 'u', shiftDay(d0, 1))).toBe(2); // same day again
    expect(await bumpStreak(redis, 'u', shiftDay(d0, 3))).toBe(3); // missed one day: freeze
    expect(await bumpStreak(redis, 'u', shiftDay(d0, 5))).toBe(1); // missed again same week: reset
    expect(await getStreak(redis, 'u', shiftDay(d0, 5))).toBe(1);
    expect(await getStreak(redis, 'u', shiftDay(d0, 9))).toBe(0);
  });

  it('Ghost Ink names the block most players pressed first', async () => {
    const redis = fakeRedis();
    const proof = await getProof(redis, DAY, SUB);
    const order = proof.solution.order;
    const last = order[order.length - 1]!;
    // Two players start with the last block (wrong), one starts correctly.
    await redis.hIncrBy(`ghost:${DAY}`, last, 2);
    await redis.hIncrBy(`ghostpos:${DAY}`, `${last}:1,1,0`, 2);
    await redis.hIncrBy(`ghost:${DAY}`, order[0]!, 1);
    const g = await getGhost(redis, DAY, proof.solution);
    expect(g?.blockId).toBe(last);
    expect(g?.count).toBe(2);
    expect(g?.total).toBe(3);
    expect(g?.truePosition).toBe(order.length);
    expect(g?.placement).toEqual({ x: 1, y: 1, rot: 0 });
  });
});
