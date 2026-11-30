import { Hono } from 'hono';
import type { Context } from 'hono';
import { context, redis, reddit } from '@devvit/web/server';
import type {
  ErrorResponse,
  HintRequest,
  HintResponse,
  SubmitRequest,
  SubmitResponse,
  TodayResponse,
} from '../../shared/api';
import type { Action } from '../../shared/press';
import { isDayKey, printNumber, todayKey } from '../core/days';
import {
  GameError,
  dayName,
  editionCount,
  emptyPlay,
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
