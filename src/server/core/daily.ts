/**
 * The daily job, run by the scheduler at 00:00 UTC (and by a mod menu item for testing):
 *  1. post today's proof (once per day, guarded),
 *  2. comment yesterday's Press Report on yesterday's post (once per day, guarded).
 */
import { escapeMd, ghostSentence } from './report';

export { escapeMd, ghostSentence };
import { printNumber, shiftDay, todayKey } from './days';
import { broadsideText, composeBroadside, saveBroadside } from './broadside';
import { settleTitle, type Title } from './council';
import { dayName, getDayPost, getGhost, getProof, getStats, type DayStats, type RedisLike } from './store';
import type { Broadside, GhostInk } from '../../shared/api';
import { weekdayOf, type Puzzle } from '../../shared/press';

export interface DailyDeps {
  redis: RedisLike;
  community: string;
  /** Create the post for a day and record its day (core/post.ts createPost). */
  createPostFor: (day: string) => Promise<{ id: string }>;
  /** Add a comment to a post, stickied if possible. */
  comment: (postId: string, text: string) => Promise<void>;
  /** Create the custom post that shows a Broadside (Mondays only). */
  postBroadside?: (b: Broadside) => Promise<{ id: string }>;
  now?: Date;
}

export interface DailyResult {
  day: string;
  postedId: string | null;
  reportedOn: string | null;
  broadsideId: string | null;
}

export function postUrl(community: string, postId: string): string {
  return `https://www.reddit.com/r/${community}/comments/${postId.replace(/^t3_/, '')}/`;
}

/** The Press Report text for a finished day. Plain Reddit markdown. */
export function pressReport(opts: {
  day: string;
  stats: DayStats;
  ghost: GhostInk | null;
  puzzle: Puzzle;
  title?: Title | null;
  nextUrl: string | null;
}): string {
  const { day, stats, ghost, puzzle, nextUrl, title = null } = opts;
  const lines: string[] = [];
  lines.push(`**Press Report: Overprint #${printNumber(day)}, ${dayName(day)}**`);
  if (title) {
    lines.push('');
    lines.push(`The Title Council named it *“${escapeMd(title.text)}”* (u/${title.by}, ${title.votes} ${title.votes === 1 ? 'ink' : 'inks'}).`);
  }
  lines.push('');
  if (stats.editions === 0) {
    lines.push('No prints were pulled from this proof. It stays open in the Archive.');
  } else {
    const pct = Math.round((stats.clean * 100) / stats.editions);
    lines.push(
      `Prints pulled: **${stats.editions}** · Clean Proofs: **${stats.clean}** (${pct}%)`,
    );
    lines.push('');
    lines.push(
      `Clean ${stats.clean} · Artist's ${stats.artist} · Working ${stats.working} · Studio ${stats.studio}`,
    );
    const g = ghostSentence(ghost, puzzle);
    if (g) {
      lines.push('');
      lines.push(g);
    }
  }
  if (nextUrl) {
    lines.push('');
    const next = shiftDay(day, 1);
    lines.push(`Today's proof is up: [Overprint #${printNumber(next)} · ${dayName(next)}](${nextUrl})`);
  }
  return lines.join('\n');
}

export async function runDaily(deps: DailyDeps): Promise<DailyResult> {
  const { redis, community, createPostFor, comment } = deps;
  const today = todayKey(deps.now ?? new Date());
  const yesterday = shiftDay(today, -1);
  const result: DailyResult = { day: today, postedId: null, reportedOn: null, broadsideId: null };

  // 1. Today's post, once. A post made earlier from the mod menu counts.
  let todayPost = await getDayPost(redis, today);
  if (!todayPost && (await redis.incrBy(`guard:post:${today}`, 1)) === 1) {
    const post = await createPostFor(today);
    todayPost = post.id;
    result.postedId = post.id;
  }

  // 2. Yesterday's Press Report, once.
  const yPost = await getDayPost(redis, yesterday);
  if (yPost && (await redis.incrBy(`guard:report:${yesterday}`, 1)) === 1) {
    const proof = await getProof(redis, yesterday, community);
    const [stats, ghost, title] = await Promise.all([
      getStats(redis, yesterday),
      getGhost(redis, yesterday, proof.solution),
      settleTitle(redis, yesterday),
    ]);
    const text = pressReport({
      day: yesterday,
      stats,
      ghost,
      puzzle: proof.puzzle,
      title,
      nextUrl: todayPost ? postUrl(community, todayPost) : null,
    });
    await comment(yPost, text);
    result.reportedOn = yPost;
  }

  // 3. Monday: the Sunday Broadside for the week that just closed, once.
  if (deps.postBroadside && weekdayOf(today) === 1 && (await redis.incrBy(`guard:broadside:${yesterday}`, 1)) === 1) {
    result.broadsideId = await pullBroadside(redis, community, yesterday, deps.postBroadside, comment);
  }
  return result;
}

/** Compose the week ending `to`, post it, save it for the splash, and add the week in words. */
export async function pullBroadside(
  redis: RedisLike,
  community: string,
  to: string,
  post: (b: Broadside) => Promise<{ id: string }>,
  comment: (postId: string, text: string) => Promise<void>,
): Promise<string> {
  const b = await composeBroadside(redis, community, to);
  const created = await post(b);
  await saveBroadside(redis, created.id, b);
  await comment(created.id, await broadsideText(redis, community, b));
  return created.id;
}
