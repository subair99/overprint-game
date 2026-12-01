import { Hono } from 'hono';
import type { Context } from 'hono';
import { context, redis, reddit } from '@devvit/web/server';
import type {
  ArchivePrint,
  ArchiveResponse,
  ErrorResponse,
  HintRequest,
  HintResponse,
  PinRequest,
  PinResponse,
  ProposeTitleRequest,
  SubmitRequest,
  TitleIdRequest,
  TitlesResponse,
  SubmitResponse,
  TodayResponse,
} from '../../shared/api';
import type { Action } from '../../shared/press';
import { resultCard } from '../../shared/card';
import { getBroadside } from '../core/broadside';
import { getWinner, proposeTitle, removeTitle, titleBoard, voteTitle } from '../core/council';
import { LAUNCH_DAY, isDayKey, printNumber, shiftDay, todayKey } from '../core/days';
import {
  GameError,
  dayName,
  editionCount,
  emptyPlay,
  getDayPost,
  getGhost,
  getPlay,
  getPostDay,
  getProof,
  getStreak,
  submit,
  takeHint,
  type RedisLike,
} from '../core/store';

export const api = new Hono();

const store = redis as unknown as RedisLike;

/** The signed-in player's stable id, or null when logged out. */
async function currentUser(): Promise<{ id: string | null; name: string | null }> {
  const name = (await reddit.getCurrentUsername()) ?? null;
  const id = context.userId ?? name;
  return { id: id ?? null, name };
}

function community(): string {
  return context.subredditName ?? 'overprint';
}

/** The post's own day. Posts made before Step 4 have no day, so they show today. */
async function postDay(): Promise<string> {
  const today = todayKey();
  if (!context.postId) return today;
  return (await getPostDay(store, context.postId)) ?? today;
}

/**
 * Which day a request is about. A day other than the post's own is practice
 * (the Archive): playable, never scored. Future days are refused.
 */
async function resolveDay(requested: unknown): Promise<{ day: string; practice: boolean }> {
  const own = await postDay();
  if (requested === undefined || requested === null || requested === '' || requested === own) {
    return { day: own, practice: false };
  }
  if (!isDayKey(requested)) throw new GameError('Bad day.');
  if (requested > todayKey()) throw new GameError('That print isn’t ready yet.', 403);
  return { day: requested, practice: true };
}

function fail(c: Context, error: unknown) {
  if (error instanceof GameError) {
    return c.json<ErrorResponse>({ type: 'error', message: error.message }, error.status);
  }
  console.error('API error:', error);
  const message = error instanceof Error ? error.message : 'Something went wrong.';
  return c.json<ErrorResponse>({ type: 'error', message }, 500);
}

function isAction(a: unknown): a is Action {
  if (!a || typeof a !== 'object') return false;
  const o = a as Record<string, unknown>;
  if (o.t === 'undo' || o.t === 'fresh') return true;
  return (
    o.t === 'press' &&
    typeof o.blockId === 'string' &&
    typeof o.x === 'number' &&
    typeof o.y === 'number' &&
    typeof o.rot === 'number'
  );
}

api.get('/today', async (c) => {
  try {
    const { day, practice } = await resolveDay(c.req.query('day'));
    const [user, proof, editions] = await Promise.all([currentUser(), getProof(store, day, community()), editionCount(store, day)]);
    const play = user.id && !practice ? await getPlay(store, day, user.id) : emptyPlay();
    const streak = await getStreak(store, user.id, todayKey());
    // The solution and Ghost Ink only go out once this player has finished.
    const finished = play.finished;
    const ghost = finished ? await getGhost(store, day, proof.solution) : null;
    const pinned = Boolean(user.id && !practice && Number((await store.get(`pinned:${day}:${user.id}`)) ?? 0) > 0);

    return c.json<TodayResponse>({
      type: 'today',
      day,
      dayName: dayName(day),
      number: printNumber(day),
      practice,
      puzzle: proof.puzzle,
      play,
      editions,
      streak,
      username: user.name,
      solution: finished ? proof.solution : null,
      ghost,
      pinned,
      broadside: await getBroadside(store, context.postId),
    });
  } catch (error) {
    return fail(c, error);
  }
});

api.post('/submit', async (c) => {
  try {
    const body = await c.req.json<Partial<SubmitRequest>>();
    const actions = Array.isArray(body.actions) ? body.actions : null;
    if (!actions || !actions.every(isAction)) throw new GameError('Bad move list.');
    const { day, practice } = await resolveDay(body.day);
    const [user, proof] = await Promise.all([currentUser(), getProof(store, day, community())]);

    const result = await submit(store, { day, user: user.id, proof, actions, practice });
    const [editions, ghost] = await Promise.all([editionCount(store, day), getGhost(store, day, proof.solution)]);

    return c.json<SubmitResponse>({
      type: 'submit',
      practice: practice || !user.id,
      grade: result.grade,
      presses: result.presses,
      hintsUsed: result.hintsUsed,
      par: proof.puzzle.par,
      edition: result.edition,
      editions,
      streak: result.streak,
      solution: proof.solution,
      ghost,
      firstBlock: result.firstBlock,
    });
  } catch (error) {
    return fail(c, error);
  }
});

api.post('/hint', async (c) => {
  try {
    const body = await c.req.json<Partial<HintRequest>>();
    const level = body.level;
    if (level !== 1 && level !== 2 && level !== 3) throw new GameError('Bad hint level.');
    const { day, practice } = await resolveDay(body.day);
    const [user, proof] = await Promise.all([currentUser(), getProof(store, day, community())]);
    const result = await takeHint(store, day, practice ? null : user.id, proof.solution, level);
    return c.json<HintResponse>({ type: 'hint', hint: result.hint, hintsUsed: result.hintsUsed });
  } catch (error) {
    return fail(c, error);
  }
});

// ---------------------------------------------------------------------------
// Title Council (today's own print only, never practice)
// ---------------------------------------------------------------------------

async function scoredDay(requested: unknown): Promise<string> {
  const { day, practice } = await resolveDay(requested);
  if (practice) throw new GameError('The Title Council only sits for the post’s own print.', 403);
  return day;
}

async function signedIn(): Promise<{ id: string; name: string }> {
  const user = await currentUser();
  if (!user.id || !user.name) throw new GameError('Log in to Reddit to take part.', 401);
  return { id: user.id, name: user.name };
}

async function isModerator(name: string | null): Promise<boolean> {
  if (!name) return false;
  try {
    const mods = await reddit.getModerators({ subredditName: community(), username: name }).all();
    return mods.some((m) => m.username.toLowerCase() === name.toLowerCase());
  } catch (error) {
    console.warn('Moderator check failed:', error);
    return false;
  }
}

async function titlesFor(day: string): Promise<TitlesResponse> {
  const user = await currentUser();
  const [board, play, canModerate] = await Promise.all([
    titleBoard(store, day, user.id),
    user.id ? getPlay(store, day, user.id) : Promise.resolve(emptyPlay()),
    isModerator(user.name),
  ]);
  return { type: 'titles', day, canTake: play.finished, canModerate, ...board };
}

api.get('/titles', async (c) => {
  try {
    return c.json<TitlesResponse>(await titlesFor(await scoredDay(c.req.query('day'))));
  } catch (error) {
    return fail(c, error);
  }
});

api.post('/titles', async (c) => {
  try {
    const body = await c.req.json<Partial<ProposeTitleRequest>>();
    if (typeof body.text !== 'string') throw new GameError('Write a title first.');
    const day = await scoredDay(body.day);
    const user = await signedIn();
    await proposeTitle(store, { day, user: user.id, name: user.name, text: body.text });
    return c.json<TitlesResponse>(await titlesFor(day));
  } catch (error) {
    return fail(c, error);
  }
});

api.post('/titles/vote', async (c) => {
  try {
    const body = await c.req.json<Partial<TitleIdRequest>>();
    if (typeof body.id !== 'string') throw new GameError('Pick a title.');
    const day = await scoredDay(body.day);
    const user = await signedIn();
    await voteTitle(store, { day, user: user.id, id: body.id });
    return c.json<TitlesResponse>(await titlesFor(day));
  } catch (error) {
    return fail(c, error);
  }
});

api.post('/titles/remove', async (c) => {
  try {
    const body = await c.req.json<Partial<TitleIdRequest>>();
    if (typeof body.id !== 'string') throw new GameError('Pick a title.');
    const day = await scoredDay(body.day);
    const user = await signedIn();
    if (!(await isModerator(user.name))) throw new GameError('Only moderators can remove titles.', 403);
    await removeTitle(store, day, body.id);
    return c.json<TitlesResponse>(await titlesFor(day));
  } catch (error) {
    return fail(c, error);
  }
});

// ---------------------------------------------------------------------------
// Pin to wall: the player's result card as a comment on the day's post
// ---------------------------------------------------------------------------

api.post('/pin', async (c) => {
  try {
    const body = await c.req.json<Partial<PinRequest>>();
    const day = await scoredDay(body.day);
    const user = await signedIn();
    const play = await getPlay(store, day, user.id);
    if (!play.finished || !play.grade) throw new GameError('Pull your print first.', 403);
    const postId = context.postId ?? (await getDayPost(store, day));
    if (!postId) throw new GameError('This print has no post to pin to.', 404);

    const guard = `pinned:${day}:${user.id}`;
    if ((await store.incrBy(guard, 1)) > 1) throw new GameError('Your print is already on the wall.', 409);

    const proof = await getProof(store, day, community());
    const card = resultCard({
      number: printNumber(day),
      dayName: dayName(day),
      grade: play.grade,
      presses: play.presses,
      hintsUsed: play.hintsUsed,
      par: proof.puzzle.par,
      edition: play.edition,
      editions: await editionCount(store, day),
      streak: await getStreak(store, user.id, todayKey()),
    });
    const id = postId as `t3_${string}`;
    try {
      await reddit.submitComment({ id, text: card.join('\n\n'), runAs: 'USER' });
      return c.json<PinResponse>({ type: 'pin', asUser: true });
    } catch (error) {
      console.warn('Pin as user failed, posting as the app:', error);
    }
    try {
      await reddit.submitComment({ id, text: [`u/${user.name} pulled a print:`, ...card].join('\n\n') });
      return c.json<PinResponse>({ type: 'pin', asUser: false });
    } catch (error) {
      await store.set(guard, '0');
      throw error;
    }
  } catch (error) {
    return fail(c, error);
  }
});

// ---------------------------------------------------------------------------
// The Archive: earlier prints, playable as practice
// ---------------------------------------------------------------------------

const ARCHIVE_DAYS = 28;

api.get('/archive', async (c) => {
  try {
    const today = await postDay();
    const user = await currentUser();
    const days: string[] = [];
    for (let i = 1; i <= ARCHIVE_DAYS; i++) {
      const day = shiftDay(today, -i);
      if (day < LAUNCH_DAY) break;
      days.push(day);
    }
    const prints = await Promise.all(
      days.map(async (day): Promise<ArchivePrint> => {
        const [proof, play, winner] = await Promise.all([
          getProof(store, day, community()),
          user.id ? getPlay(store, day, user.id) : Promise.resolve(emptyPlay()),
          getWinner(store, day),
        ]);
        return {
          day,
          number: printNumber(day),
          dayName: dayName(day),
          w: proof.puzzle.w,
          h: proof.puzzle.h,
          target: proof.puzzle.target,
          grade: play.finished ? play.grade : null,
          title: winner?.text ?? null,
        };
      }),
    );
    return c.json<ArchiveResponse>({ type: 'archive', today, prints });
  } catch (error) {
    return fail(c, error);
  }
});
