/**
 * The Sunday Broadside: when Sunday closes, the week's prints are set on one sheet,
 * with each day's winning title, how many prints were pulled, and the share of Clean Proofs.
 * The daily job posts it at 00:00 UTC on Monday, after Sunday's Press Report.
 *
 * Keys: broadside:<postId>  JSON Broadside, frozen when posted.
 */
import type { Broadside, BroadsideDay } from '../../shared/api';
import { getWinner } from './council';
import { escapeMd, ghostSentence } from './report';
import { LAUNCH_DAY, printNumber, shiftDay } from './days';
import { dayName, getGhost, getProof, getStats, type RedisLike } from './store';

/** The week of seven days ending on `to` (inclusive), skipping days before launch. */
export async function composeBroadside(redis: RedisLike, community: string, to: string): Promise<Broadside> {
  const days: BroadsideDay[] = [];
  for (let back = 6; back >= 0; back--) {
    const day = shiftDay(to, -back);
    if (day < LAUNCH_DAY) continue;
    const [proof, stats, winner] = await Promise.all([
      getProof(redis, day, community),
      getStats(redis, day),
      getWinner(redis, day),
    ]);
    days.push({
      day,
      number: printNumber(day),
      dayName: dayName(day),
      w: proof.puzzle.w,
      h: proof.puzzle.h,
      target: proof.puzzle.target,
      title: winner?.text ?? null,
      editions: stats.editions,
      cleanPct: stats.editions ? Math.round((stats.clean * 100) / stats.editions) : null,
    });
  }
  const played = days.filter((d) => d.editions > 0);
  const busiest = played.length ? played.reduce((a, b) => (b.editions > a.editions ? b : a)) : null;
  const hardest = played.length ? played.reduce((a, b) => ((b.cleanPct ?? 100) < (a.cleanPct ?? 100) ? b : a)) : null;
  return {
    from: days[0]?.day ?? to,
    to,
    days,
    prints: days.reduce((n, d) => n + d.editions, 0),
    busiest: busiest?.number ?? null,
    hardest: hardest && (hardest.cleanPct ?? 100) < 100 ? hardest.number : null,
  };
}

export function broadsideTitle(b: Broadside): string {
  return `The Sunday Broadside · ${shortDate(b.from)} – ${shortDate(b.to)}`;
}

function shortDate(day: string): string {
  const [, m = '1', d = '1'] = day.split('-');
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  return `${Number(d)} ${months[Number(m) - 1] ?? ''}`.trim();
}

/** The week in words, for a stickied comment under the Broadside. */
export async function broadsideText(redis: RedisLike, community: string, b: Broadside): Promise<string> {
  const lines = [`**${broadsideTitle(b)}**`, ''];
  lines.push(`${b.prints} ${b.prints === 1 ? 'print' : 'prints'} pulled this week.`);
  for (const d of b.days) {
    lines.push('');
    const title = d.title ? ` · *“${escapeMd(d.title)}”*` : '';
    const counts = d.editions ? `${d.editions} pulled, ${d.cleanPct}% clean` : 'no prints';
    lines.push(`**#${d.number} ${d.dayName}**${title} · ${counts}`);
    if (d.editions) {
      const proof = await getProof(redis, d.day, community);
      const g = ghostSentence(await getGhost(redis, d.day, proof.solution), proof.puzzle);
      if (g) lines.push(`${g}`.replace(/^Ghost Ink: /, '> Ghost Ink: '));
    }
  }
  if (b.busiest) {
    lines.push('');
    lines.push(`Busiest press: #${b.busiest}.${b.hardest ? ` Hardest proof: #${b.hardest}.` : ''}`);
  }
  lines.push('');
  lines.push('Every print stays open in the Archive.');
  return lines.join('\n');
}

export async function saveBroadside(redis: RedisLike, postId: string, b: Broadside): Promise<void> {
  await redis.set(`broadside:${postId}`, JSON.stringify(b));
}

export async function getBroadside(redis: RedisLike, postId: string | null | undefined): Promise<Broadside | null> {
  if (!postId) return null;
  const raw = await redis.get(`broadside:${postId}`);
  if (!raw) return null;
  try {
    return JSON.parse(raw) as Broadside;
  } catch {
    return null;
  }
}
