/** Day keys are UTC dates, "YYYY-MM-DD". Everything rolls over at 00:00 UTC (01:00 Lagos). */

/** Print #1 is the first day the daily loop went live. */
export const LAUNCH_DAY = '2026-11-30';

const DAY_MS = 86_400_000;

export function todayKey(now: Date = new Date()): string {
  return now.toISOString().slice(0, 10);
}

export function isDayKey(value: unknown): value is string {
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value);
}

export function dayIndex(day: string): number {
  const [y = 1970, m = 1, d = 1] = day.split('-').map(Number);
  return Math.floor(Date.UTC(y, m - 1, d) / DAY_MS);
}

export function shiftDay(day: string, days: number): string {
  return new Date((dayIndex(day) + days) * DAY_MS).toISOString().slice(0, 10);
}

/** 1 on launch day, 2 the day after, and so on. */
export function printNumber(day: string): number {
  return Math.max(1, dayIndex(day) - dayIndex(LAUNCH_DAY) + 1);
}

/** Week number used for the one-freeze-a-week streak rule. */
export function weekIndex(day: string): number {
  // Day 0 (1970-01-01) was a Thursday; shift so weeks start on Monday.
  return Math.floor((dayIndex(day) + 3) / 7);
}
