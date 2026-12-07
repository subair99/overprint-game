/**
 * The Title Council: players who have pulled today's print propose a title for it,
 * and everyone who has printed gives one vote (their "ink") to a title.
 * The title with the most ink when the day's job runs at 00:00 UTC wins
 * and goes into the Press Report.
 *
 * Keys:
 *   titles:<day>       hash id -> JSON {text, by, removed?}
 *   titlevotes:<day>   hash id -> votes
 *   titleseq:<day>     counter for ids
 *   proposed:<day>:<user>  guard, one title per player
 *   play:<day>:<user>  fields "title" (their title id) and "vote" (the id they inked)
 *   title:<day>        the settled winner, JSON or "none"
 */
import { GameError, getPlay, type RedisLike } from './store';

export const TITLE_MIN = 3;
export const TITLE_MAX = 40;
export const TITLE_CAP = 300;
const LIST_SIZE = 10;

export interface Title {
  id: string;
  text: string;
  by: string;
  votes: number;
}

export interface TitleBoard {
  open: boolean;
  titles: (Title & { mine: boolean })[];
  total: number;
  myTitle: string | null;
  myVote: string | null;
  winner: Title | null;
}

interface StoredTitle {
  text: string;
  by: string;
  removed?: boolean;
}

/** Trim, drop control characters, and collapse runs of spaces. */
export function cleanTitle(raw: string): string {
  return raw
    // Stripping control characters is the point here.
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Why a cleaned title can't be used, or null if it's fine. */
export function titleProblem(text: string): string | null {
  if (text.length < TITLE_MIN) return `Titles need at least ${TITLE_MIN} characters.`;
  if (text.length > TITLE_MAX) return `Titles can be ${TITLE_MAX} characters at most.`;
  if (!/\p{L}/u.test(text)) return 'Titles need some letters.';
  if (/https?:|www\.|\b[ru]\/\w|\.(com|net|org|io|gg|ly|co|me)\b/i.test(text)) return 'No links or usernames in titles.';
  if (/(.)\1{5,}/u.test(text)) return 'That looks like a keyboard accident.';
  return null;
}

function seq(id: string): number {
  return Number(id.slice(1)) || 0;
}

function byVotes(a: Title, b: Title): number {
  return b.votes - a.votes || seq(a.id) - seq(b.id);
}

async function allTitles(redis: RedisLike, day: string): Promise<Title[]> {
  const [raw, votes] = await Promise.all([redis.hGetAll(`titles:${day}`), redis.hGetAll(`titlevotes:${day}`)]);
  const out: Title[] = [];
  for (const [id, json] of Object.entries(raw ?? {})) {
    let t: StoredTitle;
    try {
      t = JSON.parse(json) as StoredTitle;
    } catch {
      continue;
    }
    if (t.removed) continue;
    out.push({ id, text: t.text, by: t.by, votes: Math.max(0, Number(votes?.[id] ?? 0)) });
  }
  return out.sort(byVotes);
}

export async function getWinner(redis: RedisLike, day: string): Promise<Title | null | undefined> {
  const raw = await redis.get(`title:${day}`);
  if (raw === undefined || raw === null) return undefined; // not settled yet
  if (raw === 'none') return null;
  try {
    return JSON.parse(raw) as Title;
  } catch {
    return null;
  }
}

async function requireOpen(redis: RedisLike, day: string): Promise<void> {
  if ((await getWinner(redis, day)) !== undefined) throw new GameError('The Title Council has closed for this print.', 409);
}

async function requirePrinted(redis: RedisLike, day: string, user: string): Promise<void> {
  const play = await getPlay(redis, day, user);
  if (!play.finished) throw new GameError('Pull your print first, then you can name it.', 403);
}

export async function proposeTitle(
  redis: RedisLike,
  opts: { day: string; user: string; name: string; text: string },
): Promise<Title> {
  const { day, user, name } = opts;
  await requireOpen(redis, day);
  await requirePrinted(redis, day, user);
  const text = cleanTitle(opts.text);
  const problem = titleProblem(text);
  if (problem) throw new GameError(problem);

  const existing = await allTitles(redis, day);
  if (existing.some((t) => t.text.toLowerCase() === text.toLowerCase())) {
    throw new GameError('That title is already up. Give it your ink instead.', 409);
  }
  if ((await redis.incrBy(`proposed:${day}:${user}`, 1)) > 1) {
    throw new GameError('You have already proposed a title for this print.', 409);
  }
  const n = await redis.incrBy(`titleseq:${day}`, 1);
  if (n > TITLE_CAP) throw new GameError('The council is full today. Give your ink to a title instead.', 409);

  const id = `t${n}`;
  await redis.hSet(`titles:${day}`, { [id]: JSON.stringify({ text, by: name } satisfies StoredTitle) });
  await redis.hSet(`play:${day}:${user}`, { title: id });
  return { id, text, by: name, votes: 0 };
}

export async function voteTitle(redis: RedisLike, opts: { day: string; user: string; id: string }): Promise<void> {
  const { day, user, id } = opts;
  await requireOpen(redis, day);
  await requirePrinted(redis, day, user);
  const raw = await redis.hGet(`titles:${day}`, id);
  if (!raw) throw new GameError('That title is gone.', 404);
  const t = JSON.parse(raw) as StoredTitle;
  if (t.removed) throw new GameError('That title was removed.', 404);

  const play = (await redis.hGetAll(`play:${day}:${user}`)) ?? {};
  if (play.title === id) throw new GameError('You can’t ink your own title.', 403);
  const prev = play.vote ?? '';
  if (prev === id) return;
  await redis.hSet(`play:${day}:${user}`, { vote: id });
  if (prev) await redis.hIncrBy(`titlevotes:${day}`, prev, -1);
  await redis.hIncrBy(`titlevotes:${day}`, id, 1);
}

/** Moderators can take a title down. Its votes stop counting. */
export async function removeTitle(redis: RedisLike, day: string, id: string): Promise<void> {
  const raw = await redis.hGet(`titles:${day}`, id);
  if (!raw) throw new GameError('That title is gone.', 404);
  const t = JSON.parse(raw) as StoredTitle;
  await redis.hSet(`titles:${day}`, { [id]: JSON.stringify({ ...t, removed: true }) });
}

export async function titleBoard(redis: RedisLike, day: string, user: string | null): Promise<TitleBoard> {
  const [titles, winner] = await Promise.all([allTitles(redis, day), getWinner(redis, day)]);
  const play = user ? ((await redis.hGetAll(`play:${day}:${user}`)) ?? {}) : {};
  const myTitle = play.title || null;
  const myVote = play.vote || null;
  const shown = titles.slice(0, LIST_SIZE);
  const mine = myTitle ? titles.find((t) => t.id === myTitle) : undefined;
  if (mine && !shown.includes(mine)) shown.push(mine);
  return {
    open: winner === undefined,
    titles: shown.map((t) => ({ ...t, mine: t.id === myTitle })),
    total: titles.length,
    myTitle,
    myVote,
    winner: winner ?? null,
  };
}

/** Close the council for a day and record the winner. Needs at least one vote. Idempotent. */
export async function settleTitle(redis: RedisLike, day: string): Promise<Title | null> {
  const already = await getWinner(redis, day);
  if (already !== undefined) return already;
  const top = (await allTitles(redis, day))[0];
  const winner = top && top.votes > 0 ? top : null;
  await redis.set(`title:${day}`, winner ? JSON.stringify(winner) : 'none');
  return winner;
}
