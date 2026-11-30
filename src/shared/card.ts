/**
 * The result card: a spoiler-free summary of a print, for copying and for
 * "Pin to wall". It shows how many presses and hints, never the order or inks.
 */
import type { ProofGrade } from './press';

export const GRADE_LABEL: Record<ProofGrade, string> = {
  clean: 'Clean Proof',
  artist: "Artist's Proof",
  working: 'Working Proof',
  studio: 'Studio Proof',
};

export interface CardInput {
  number: number;
  dayName: string;
  grade: ProofGrade;
  presses: number;
  hintsUsed: number;
  par: number;
  edition: number | null;
  editions: number;
  streak: number;
}

/** ■ for each press up to par, □ for each press over it, ✎ for each hint. */
export function pressBar(presses: number, par: number, hints: number): string {
  const MAX = 12;
  const shown = Math.min(presses, MAX);
  let bar = '';
  for (let i = 0; i < shown; i++) bar += i < par ? '■' : '□';
  if (presses > MAX) bar += `+${presses - MAX}`;
  if (hints > 0) bar += ` ${'✎'.repeat(Math.min(hints, 3))}`;
  return bar;
}

/** The card as lines. Join with "\n" to copy, or "\n\n" for a Reddit comment. */
export function resultCard(c: CardInput): string[] {
  const lines = [
    `Overprint #${c.number} · ${c.dayName}`,
    `${pressBar(c.presses, c.par, c.hintsUsed)}  ${GRADE_LABEL[c.grade]}`,
  ];
  const parts: string[] = [];
  if (c.edition) parts.push(`No. ${c.edition} of ${c.editions}`);
  parts.push(`${c.presses} presses${c.hintsUsed ? ` + ${c.hintsUsed} hint${c.hintsUsed > 1 ? 's' : ''}` : ''}, par ${c.par}`);
  if (c.streak > 1) parts.push(`${c.streak}-day streak`);
  lines.push(parts.join(' · '));
  return lines;
}
