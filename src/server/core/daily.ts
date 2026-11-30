/**
 * The daily job, run by the scheduler at 00:00 UTC (and by a mod menu item for testing):
 *  1. post today's proof (once per day, guarded),
 *  2. comment yesterday's Press Report on yesterday's post (once per day, guarded).
 */
import { INK_NAMES_FOR_REPORT, ordinalOf } from './report';
import { printNumber, shiftDay, todayKey } from './days';
import { settleTitle, type Title } from './council';
import { dayName, getDayPost, getGhost, getProof, getStats, type DayStats, type RedisLike } from './store';
import type { GhostInk } from '../../shared/api';
import type { Puzzle } from '../../shared/press';

export interface DailyDeps {
  redis: RedisLike;
  community: string;
  /** Create the post for a day and record its day (core/post.ts createPost). */
  createPostFor: (day: string) => Promise<{ id: string }>;
  /** Add a comment to a post, stickied if possible. */
  comment: (postId: string, text: string) => Promise<void>;
  now?: Date;
}

export interface DailyResult {
  day: string;
  postedId: string | null;
  reportedOn: string | null;
}

/** Stop player-written text from being read as Reddit markdown. */
export function escapeMd(text: string): string {
  return text.replace(/([\\`*_~^>#|\[\]()!<-])/g, '\\$1');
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
    if (ghost) {
      const block = puzzle.blocks.find((b) => b.id === ghost.blockId);
      const ink = block ? INK_NAMES_FOR_REPORT[block.ink] ?? 'mystery' : 'mystery';
      lines.push('');
      lines.push(
        ghost.truePosition === 1
          ? `Ghost Ink: ${ghost.count} of ${ghost.total} printers started with the ${ink} block, and they were right.`
          : `Ghost Ink: ${ghost.count} of ${ghost.total} printers started with the ${ink} block. >!It went down ${ordinalOf(ghost.truePosition)}.!<`,
      );
    }
  }
  if (nextUrl) {
    lines.push('');
    lines.push(`Today's proof is up: ${nextUrl}`);
  }
  return lines.join('\n');
}

export async function runDaily(deps: DailyDeps): Promise<DailyResult> {
  const { redis, community, createPostFor, comment } = deps;
  const today = todayKey(deps.now ?? new Date());
  const yesterday = shiftDay(today, -1);
  const result: DailyResult = { day: today, postedId: null, reportedOn: null };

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
  return result;
}
