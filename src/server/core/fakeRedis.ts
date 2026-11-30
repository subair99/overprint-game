/** In-memory stand-in for Devvit Redis, for tests only. */
import type { RedisLike } from './store';

export type FakeRedis = RedisLike & { data: Map<string, string>; hashes: Map<string, Map<string, string>> };

export function fakeRedis(): FakeRedis {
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
