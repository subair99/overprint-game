import { reddit, redis } from '@devvit/web/server';
import { printNumber, todayKey } from './days';
import { dayName, setPostDay, type RedisLike } from './store';

/** Create the post for a day (today by default) and remember which day it shows. */
export const createPost = async (day: string = todayKey()) => {
  const [y, m, d] = day.split('-');
  const post = await reddit.submitCustomPost({
    title: `Overprint #${printNumber(day)} · ${dayName(day)} · ${d}/${m}/${y}`,
  });
  await setPostDay(redis as unknown as RedisLike, post.id, day);
  return post;
};
