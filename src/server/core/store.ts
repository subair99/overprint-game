/**
 * Game state in Redis. Every function takes a minimal Redis interface, so the
 * logic can be tested with an in-memory fake (see store.test.ts).
 *
 * Keys (Redis is already separate per subreddit install):
 *   proof:<day>                 JSON { puzzle, solution, grade }    generated once, then cached
 *   post:<postId>               day key the post belongs to
 *   play:<day>:<user>           hash  presses, hints, finished, grade, edition, first
 *   submitted:<day>:<user>      counter; >1 means a repeat submit (idempotency guard)
 *   edition:<day>               counter of finished prints
 *   stats:<day>                 hash  clean, artist, working, studio
 *   ghost:<day>                 hash  blockId -> players who pressed it first
 *   ghostpos:<day>              hash  "blockId:x,y,rot" -> count
 *   user:<user>                 hash  lastDay, streak, best, freezeWeek
 */
import {
  WEEK,
  dailyPuzzle,
  peoplesShapes,
  hint as makeHint,
  proofGrade,
  replay,
  shapeNameOf,
  weekdayOf,
  type Action,
  type GeneratedPuzzle,
  type Hint,
  type Placement,
  type ProofGrade,
  type Puzzle,
  type ShapeName,
  type Solution,
} from '../../shared/press';
import type { GhostInk, PlayState } from '../../shared/api';
import { LAUNCH_DAY, shiftDay, weekIndex } from './days';

export interface RedisLike {
  get(key: string): Promise<string | undefined | null>;
  set(key: string, value: string): Promise<unknown>;
  incrBy(key: string, value: number): Promise<number>;
  hGet(key: string, field: string): Promise<string | undefined | null>;
  hSet(key: string, fieldValues: Record<string, string>): Promise<unknown>;
  hGetAll(key: string): Promise<Record<string, string> | undefined | null>;
  hIncrBy(key: string, field: string, value: number): Promise<number>;
}

export interface StoredProof {
  puzzle: Puzzle;
  solution: Solution;
}

// ---------------------------------------------------------------------------
// Proofs
// ---------------------------------------------------------------------------

export async function getProof(redis: RedisLike, day: string, community: string): Promise<StoredProof> {
  const key = `proof:${day}`;
  const cached = await redis.get(key);
  if (cached) return JSON.parse(cached) as StoredProof;
  const generated = weekdayOf(day) === 6 ? await peoplesProof(redis, day, community) : dailyPuzzle(day, community);
  const stored: StoredProof = { puzzle: generated.puzzle, solution: generated.solution };
  await redis.set(key, JSON.stringify(stored));
  return stored;
}

/**
 * Saturday, The People's Proof: the tray is made of the week's Ghost Ink blocks
 * (Monday to Friday, the block most printers pressed first). Days nobody played
 * lend their first block instead. Built once, the first time Saturday is opened.
 */
async function peoplesProof(redis: RedisLike, day: string, community: string): Promise<GeneratedPuzzle> {
  const spec = WEEK[6];
  const ghosts: ShapeName[] = [];
  const weekShapes: ShapeName[] = [];
  for (let back = 5; back >= 1; back--) {
    const d = shiftDay(day, -back);
    if (d < LAUNCH_DAY) continue;
    const proof = await getProof(redis, d, community);
    const ghost = await getGhost(redis, d, proof.solution);
    const ghostBlock = ghost ? proof.puzzle.blocks.find((b) => b.id === ghost.blockId) : undefined;
    const ghostName = ghostBlock && ghostBlock.kind === 'ink' ? shapeNameOf(ghostBlock.shape) : null;
    if (ghostName) ghosts.push(ghostName);
    for (const id of proof.solution.order) {
      const b = proof.puzzle.blocks.find((x) => x.id === id);
      const name = b && b.kind === 'ink' ? shapeNameOf(b.shape) : null;
      if (name) weekShapes.push(name);
    }
  }
  const shapes = peoplesShapes(ghosts, weekShapes, spec.blocks);
  if (shapes.length === spec.blocks) {
    try {
      return dailyPuzzle(day, community, { shapes });
    } catch (error) {
      console.warn(`People's Proof could not use the week's shapes (${shapes.join(', ')}):`, error);
    }
  }
  return dailyPuzzle(day, community);
}

export function dayName(day: string): string {
  return WEEK[weekdayOf(day)].name;
}

// ---------------------------------------------------------------------------
// Posts
// ---------------------------------------------------------------------------

export async function setPostDay(redis: RedisLike, postId: string, day: string): Promise<void> {
  await redis.set(`post:${postId}`, day);
  // The first post made for a day is that day's official post (for reports and links).
  if (!(await redis.get(`daypost:${day}`))) await redis.set(`daypost:${day}`, postId);
}

export async function getDayPost(redis: RedisLike, day: string): Promise<string | null> {
  return (await redis.get(`daypost:${day}`)) ?? null;
}

export interface DayStats {
  editions: number;
  clean: number;
  artist: number;
  working: number;
  studio: number;
}

export async function getStats(redis: RedisLike, day: string): Promise<DayStats> {
  const h = (await redis.hGetAll(`stats:${day}`)) ?? {};
  return {
    editions: await editionCount(redis, day),
    clean: Number(h.clean ?? 0),
    artist: Number(h.artist ?? 0),
    working: Number(h.working ?? 0),
    studio: Number(h.studio ?? 0),
  };
}

export async function getPostDay(redis: RedisLike, postId: string): Promise<string | null> {
  return (await redis.get(`post:${postId}`)) ?? null;
}

// ---------------------------------------------------------------------------
// Play state
// ---------------------------------------------------------------------------

const EMPTY_PLAY: PlayState = { finished: false, presses: 0, hintsUsed: 0, grade: null, edition: null };

export function emptyPlay(): PlayState {
  return { ...EMPTY_PLAY };
}

export async function getPlay(redis: RedisLike, day: string, user: string): Promise<PlayState> {
  const h = (await redis.hGetAll(`play:${day}:${user}`)) ?? {};
  if (!h || Object.keys(h).length === 0) return { ...EMPTY_PLAY };
  return {
    finished: h.finished === '1',
    presses: Number(h.presses ?? 0),
    hintsUsed: Number(h.hints ?? 0),
    grade: (h.grade as ProofGrade | undefined) ?? null,
    edition: h.edition ? Number(h.edition) : null,
  };
}

export async function editionCount(redis: RedisLike, day: string): Promise<number> {
  return Number((await redis.get(`edition:${day}`)) ?? 0);
}

// ---------------------------------------------------------------------------
// Hints
// ---------------------------------------------------------------------------

export type GameErrorStatus = 400 | 401 | 403 | 404 | 409;

export class GameError extends Error {
  readonly status: GameErrorStatus;
  constructor(message: string, status: GameErrorStatus = 400) {
    super(message);
    this.status = status;
  }
}

/** Serve a hint. Asking for the next level records it; earlier levels are free to see again. */
export async function takeHint(
  redis: RedisLike,
  day: string,
  user: string | null,
  solution: Solution,
  level: 1 | 2 | 3,
): Promise<{ hint: Hint; hintsUsed: number }> {
  if (!user) return { hint: makeHint(solution, level), hintsUsed: level };
  const play = await getPlay(redis, day, user);
  if (play.finished) throw new GameError('You have already pulled today’s print.', 409);
  if (level > play.hintsUsed + 1) throw new GameError('Take the hints in order.');
  const hintsUsed = Math.max(play.hintsUsed, level);
  if (hintsUsed !== play.hintsUsed) await redis.hSet(`play:${day}:${user}`, { hints: String(hintsUsed) });
  return { hint: makeHint(solution, level), hintsUsed };
}

// ---------------------------------------------------------------------------
// Submitting a print
// ---------------------------------------------------------------------------

export interface SubmitResult {
  grade: ProofGrade;
  presses: number;
  hintsUsed: number;
  edition: number | null;
  streak: number;
  firstBlock: string | null;
}

async function storedResult(redis: RedisLike, day: string, user: string): Promise<SubmitResult | null> {
  const play = await getPlay(redis, day, user);
  if (!play.finished || !play.grade) return null;
  const streak = Number((await redis.hGet(`user:${user}`, 'streak')) ?? 0);
  const first = (await redis.hGet(`play:${day}:${user}`, 'first')) ?? '';
  return {
    grade: play.grade,
    presses: play.presses,
    hintsUsed: play.hintsUsed,
    edition: play.edition,
    streak,
    firstBlock: first || null,
  };
}

function firstPress(actions: Action[]): (Placement & { blockId: string }) | null {
  for (const a of actions) if (a.t === 'press') return { blockId: a.blockId, x: a.x, y: a.y, rot: a.rot };
  return null;
}

/**
 * Replay the action log, and if it reproduces the proof, record the print.
 * Throws GameError if the log is invalid or doesn't solve the puzzle.
 * Practice days (and logged-out players) are graded but not recorded.
 */
export async function submit(
  redis: RedisLike,
  opts: { day: string; user: string | null; proof: StoredProof; actions: Action[]; practice: boolean },
): Promise<SubmitResult> {
  const { day, user, proof, actions, practice } = opts;

  // Already finished today? Return the stored result (retries, double taps).
  if (user && !practice) {
    const done = await storedResult(redis, day, user);
    if (done) return done;
  }

  const r = replay(proof.puzzle, actions);
  if (!r.valid) throw new GameError(`That move list isn't valid: ${r.error ?? 'unknown'}.`);
  if (!r.solved) throw new GameError('The sheet doesn’t match the proof yet.');

  const first = firstPress(actions);

  if (practice || !user) {
    return {
      grade: proofGrade(r.presses, 0, proof.puzzle.par),
      presses: r.presses,
      hintsUsed: 0,
      edition: null,
      streak: user ? Number((await redis.hGet(`user:${user}`, 'streak')) ?? 0) : 0,
      firstBlock: first?.blockId ?? null,
    };
  }

  // Two submits racing each other: only the first one records.
  const attempt = await redis.incrBy(`submitted:${day}:${user}`, 1);
  if (attempt > 1) {
    const done = await storedResult(redis, day, user);
    if (done) return done;
    throw new GameError('Your print is already being recorded. Reload in a moment.', 409);
  }

  const before = await getPlay(redis, day, user);
  const hintsUsed = before.hintsUsed;
  const grade = proofGrade(r.presses, hintsUsed, proof.puzzle.par);
  const edition = await redis.incrBy(`edition:${day}`, 1);

  await redis.hSet(`play:${day}:${user}`, {
    finished: '1',
    presses: String(r.presses),
    hints: String(hintsUsed),
    grade,
    edition: String(edition),
    first: first?.blockId ?? '',
  });
  await redis.hIncrBy(`stats:${day}`, grade, 1);
  if (first) {
    await redis.hIncrBy(`ghost:${day}`, first.blockId, 1);
    await redis.hIncrBy(`ghostpos:${day}`, `${first.blockId}:${first.x},${first.y},${first.rot}`, 1);
  }
  const streak = await bumpStreak(redis, user, day);

  return { grade, presses: r.presses, hintsUsed, edition, streak, firstBlock: first?.blockId ?? null };
}

// ---------------------------------------------------------------------------
// Streaks: a missed day pauses the streak once a week instead of resetting it
// ---------------------------------------------------------------------------

export async function bumpStreak(redis: RedisLike, user: string, day: string): Promise<number> {
  const key = `user:${user}`;
  const u = (await redis.hGetAll(key)) ?? {};
  const last = u.lastDay ?? '';
  const prev = Number(u.streak ?? 0);
  const best = Number(u.best ?? 0);
  let streak: number;
  let freezeWeek = u.freezeWeek ?? '';

  if (last === day) {
    return prev;
  } else if (last === shiftDay(day, -1)) {
    streak = prev + 1;
  } else if (last === shiftDay(day, -2) && freezeWeek !== String(weekIndex(day))) {
    // One missed day, freeze not yet used this week: the streak survives.
    streak = prev + 1;
    freezeWeek = String(weekIndex(day));
  } else {
    streak = 1;
  }
  await redis.hSet(key, {
    lastDay: day,
    streak: String(streak),
    best: String(Math.max(best, streak)),
    freezeWeek,
  });
  return streak;
}

export async function getStreak(redis: RedisLike, user: string | null, today: string): Promise<number> {
  if (!user) return 0;
  const u = (await redis.hGetAll(`user:${user}`)) ?? {};
  const last = u.lastDay ?? '';
  const streak = Number(u.streak ?? 0);
  // Still alive if they played today, yesterday, or the day before (freeze).
  if (last === today || last === shiftDay(today, -1) || last === shiftDay(today, -2)) return streak;
  return 0;
}

// ---------------------------------------------------------------------------
// Ghost Ink: where the subreddit was fooled
// ---------------------------------------------------------------------------

export async function getGhost(redis: RedisLike, day: string, solution: Solution): Promise<GhostInk | null> {
  const counts = (await redis.hGetAll(`ghost:${day}`)) ?? {};
  let top: string | null = null;
  let topCount = 0;
  let total = 0;
  for (const [blockId, raw] of Object.entries(counts)) {
    const n = Number(raw);
    total += n;
    if (n > topCount || (n === topCount && top !== null && blockId < top)) {
      top = blockId;
      topCount = n;
    }
  }
  if (!top || total === 0) return null;

  const positions = (await redis.hGetAll(`ghostpos:${day}`)) ?? {};
  let placement: Placement | null = null;
  let best = 0;
  for (const [key, raw] of Object.entries(positions)) {
    const [blockId, xyz] = key.split(':');
    if (blockId !== top || !xyz) continue;
    const n = Number(raw);
    if (n > best) {
      const [x = 0, y = 0, rot = 0] = xyz.split(',').map(Number);
      placement = { x, y, rot };
      best = n;
    }
  }

  return {
    blockId: top,
    count: topCount,
    total,
    truePosition: solution.order.indexOf(top) + 1,
    placement,
  };
}
