import type { GhostInk } from '../../shared/api';
import type { Puzzle } from '../../shared/press';

/** Small text helpers shared by the Press Report. */
export const INK_NAMES_FOR_REPORT = ['paper', 'pink', 'teal', 'yellow', 'black'];

export function ordinalOf(n: number): string {
  const s = ['th', 'st', 'nd', 'rd'];
  const v = n % 100;
  return `${n}${s[(v - 20) % 10] ?? s[v] ?? s[0]}`;
}

/** Stop player-written text from being read as Reddit markdown. */
export function escapeMd(text: string): string {
  return text.replace(/([\\`*_~^>#|\[\]()!<-])/g, '\\$1');
}

/** The Ghost Ink line, in plain words. The true position stays behind a spoiler tag. */
export function ghostSentence(ghost: GhostInk | null, puzzle: Puzzle): string | null {
  if (!ghost) return null;
  const block = puzzle.blocks.find((b) => b.id === ghost.blockId);
  const ink = block ? (INK_NAMES_FOR_REPORT[block.ink] ?? 'mystery') : 'mystery';
  const who =
    ghost.total === 1
      ? `The only printer started with the ${ink} block`
      : ghost.count === ghost.total
        ? `All ${ghost.total} printers started with the ${ink} block`
        : `${ghost.count} of ${ghost.total} printers started with the ${ink} block`;
  const one = ghost.count === 1;
  return ghost.truePosition === 1
    ? `Ghost Ink: ${who}, and ${one ? 'was' : 'were'} right.`
    : `Ghost Ink: ${who}. >!It went down ${ordinalOf(ghost.truePosition)}.!<`;
}

