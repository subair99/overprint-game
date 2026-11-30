/**
 * Print two weeks of generated proofs with their grades.
 * Run: npx tsx scripts/gen.ts [community] [startDay]
 */
import { dailyPuzzle, weekdayOf, WEEK, type Puzzle } from '../src/shared/press';

const INK = ['.', 'P', 'T', 'Y', 'K']; // paper, pink, teal, yellow, black

function draw(p: Puzzle): string {
  const rows: string[] = [];
  for (let y = 0; y < p.h; y++) {
    let row = '';
    for (let x = 0; x < p.w; x++) row += INK[p.target[y * p.w + x] ?? 0] + ' ';
    rows.push('    ' + row);
  }
  return rows.join('\n');
}

const community = process.argv[2] ?? 'overprint_game_dev';
const start = process.argv[3] ?? '2026-12-01';
const [y = 2026, m = 12, d = 1] = start.split('-').map(Number);
const base = Date.UTC(y, m - 1, d);

for (let i = 0; i < 14; i++) {
  const day = new Date(base + i * 86400000).toISOString().slice(0, 10);
  const t0 = Date.now();
  const g = dailyPuzzle(day, community);
  const ms = Date.now() - t0;
  const spec = WEEK[weekdayOf(day)];
  const tray = g.puzzle.blocks
    .map((b) => `${b.id}:${b.kind === 'mask' ? 'mask' : INK[b.ink]}(${b.shape.length})`)
    .join(' ');
  console.log(
    `${day} ${spec.name.padEnd(20)} score ${String(g.grade.score).padStart(2)} ` +
      `band ${spec.band.join('-')} ${g.inBand ? 'ok ' : 'OUT'} decoys ${g.grade.decoys} ` +
      `attempts ${g.attempts} ${ms}ms  tray ${tray}  order ${g.solution.order.join('>')}`,
  );
  console.log(draw(g.puzzle));
}
