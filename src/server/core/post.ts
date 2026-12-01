import { context, reddit, redis } from '@devvit/web/server';
import type { Broadside } from '../../shared/api';
import { weekdayOf } from '../../shared/press';
import { broadsideTitle } from './broadside';
import { printNumber, todayKey } from './days';
import { dayName, setPostDay, type RedisLike } from './store';

const WEEKDAY_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
/** Flair colours from the riso inks, one per weekday (Sunday first). */
const FLAIR: { bg: string; text: 'dark' | 'light' }[] = [
  { bg: '#24211f', text: 'light' },
  { bg: '#ff4fa3', text: 'dark' },
  { bg: '#0095a8', text: 'light' },
  { bg: '#ffd400', text: 'dark' },
  { bg: '#ff4fa3', text: 'dark' },
  { bg: '#0095a8', text: 'light' },
  { bg: '#ffd400', text: 'dark' },
];

/** Best effort: a subreddit may not allow post flair, and the post matters more than the flair. */
async function flair(postId: string, text: string, style: { bg: string; text: 'dark' | 'light' }): Promise<void> {
  try {
    await reddit.setPostFlair({
      subredditName: context.subredditName ?? '',
      postId: postId as `t3_${string}`,
      text,
      backgroundColor: style.bg,
      textColor: style.text,
    });
  } catch (error) {
    console.warn('Could not set post flair:', error);
  }
}

/** Create the post for a day (today by default) and remember which day it shows. */
export const createPost = async (day: string = todayKey()) => {
  const [y, m, d] = day.split('-');
  const post = await reddit.submitCustomPost({
    title: `Overprint #${printNumber(day)} · ${dayName(day)} · ${d}/${m}/${y}`,
  });
  await setPostDay(redis as unknown as RedisLike, post.id, day);
  const wd = weekdayOf(day);
  await flair(post.id, `${WEEKDAY_SHORT[wd]} · ${dayName(day)}`, FLAIR[wd] ?? FLAIR[0]!);
  return post;
};

/** Create the post that shows a Broadside. Its content is saved by the caller. */
export const createBroadsidePost = async (b: Broadside) => {
  const post = await reddit.submitCustomPost({ title: broadsideTitle(b) });
  await flair(post.id, 'Broadside', { bg: '#24211f', text: 'light' });
  return post;
};
