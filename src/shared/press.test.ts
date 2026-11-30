import { describe, expect, it } from 'vitest';
import {
  SHAPES,
  WEEK,
  applyPresses,
  compare,
  dailyPuzzle,
  generate,
  hashSeed,
  hint,
  isChiral,
  mirror,
  printedShape,
  proofGrade,
  replay,
  rotate,
  shapeFromRows,
  shapeKey,
  solve,
  weekdayOf,
  type Action,
  type Block,
  type Puzzle,
  type Rules,
  type Weekday,
} from './press';

const PLAIN: Rules = { rotation: false, mirrorCarving: false };

/** A hand-made 3-block proof on 5x5 paper. */
function handMade(): { puzzle: Puzzle; presses: { blockId: string; x: number; y: number; rot: number }[] } {
  const blocks: Block[] = [
    { id: 'a', kind: 'ink', ink: 1, shape: SHAPES.O4 },
    { id: 'b', kind: 'ink', ink: 2, shape: SHAPES.I3 },
    { id: 'c', kind: 'ink', ink: 3, shape: SHAPES.L4 },
  ];
  // Press order: a, then c over it, then b across both.
  const presses = [
    { blockId: 'a', x: 1, y: 1, rot: 0 },
    { blockId: 'c', x: 2, y: 1, rot: 0 },
    { blockId: 'b', x: 0, y: 2, rot: 0 },
  ];
  const target = applyPresses(5, 5, blocks, PLAIN, presses).print;
  return { puzzle: { id: 'hand', w: 5, h: 5, rules: PLAIN, blocks, target, par: 3 }, presses };
}

describe('shapes', () => {
  it('parses rows into normalised cells', () => {
    expect(shapeFromRows('.#', '##')).toEqual([
      { x: 1, y: 0 },
      { x: 0, y: 1 },
      { x: 1, y: 1 },
    ]);
  });

  it('four quarter turns return the original shape', () => {
    for (const s of Object.values(SHAPES)) expect(shapeKey(rotate(s, 4))).toBe(shapeKey(s));
  });

  it('rotates an L clockwise', () => {
    // #.      ###
    // #.  ->  #..
    // ##
    expect(shapeKey(rotate(SHAPES.L4, 1))).toBe(shapeKey(shapeFromRows('###', '#..')));
  });

  it('mirrors left to right, and twice is the identity', () => {
    expect(shapeKey(mirror(SHAPES.L4))).toBe(shapeKey(shapeFromRows('.#', '.#', '##')));
    for (const s of Object.values(SHAPES)) expect(shapeKey(mirror(mirror(s)))).toBe(shapeKey(s));
  });

  it('knows which shapes are chiral', () => {
    expect(isChiral(SHAPES.L4)).toBe(true);
    expect(isChiral(SHAPES.S4)).toBe(true);
    expect(isChiral(SHAPES.O4)).toBe(false);
    expect(isChiral(SHAPES.T4)).toBe(false);
  });

  it('prints mirrored on Mirror Master days', () => {
    const block: Block = { id: 'a', kind: 'ink', ink: 1, shape: SHAPES.L4 };
    const rules: Rules = { rotation: false, mirrorCarving: true };
    expect(shapeKey(printedShape(block, 0, rules))).toBe(shapeKey(mirror(SHAPES.L4)));
  });

  it('ignores rotation when the day does not allow it', () => {
    const block: Block = { id: 'a', kind: 'ink', ink: 1, shape: SHAPES.L4 };
    expect(shapeKey(printedShape(block, 1, PLAIN))).toBe(shapeKey(SHAPES.L4));
  });
});

describe('pressing', () => {
  it('later presses cover earlier ones', () => {
    const blocks: Block[] = [
      { id: 'a', kind: 'ink', ink: 1, shape: SHAPES.O4 },
      { id: 'b', kind: 'ink', ink: 2, shape: SHAPES.I3 },
    ];
    const s = applyPresses(4, 4, blocks, PLAIN, [
      { blockId: 'a', x: 0, y: 0, rot: 0 },
      { blockId: 'b', x: 0, y: 1, rot: 0 },
    ]);
    expect(s.print.slice(0, 4)).toEqual([1, 1, 0, 0]);
    expect(s.print.slice(4, 8)).toEqual([2, 2, 2, 0]);
  });

  it('a resist mask shields later presses and prints nothing itself', () => {
    const blocks: Block[] = [
      { id: 'a', kind: 'ink', ink: 1, shape: SHAPES.I4 },
      { id: 'm', kind: 'mask', ink: 0, shape: shapeFromRows('##') },
      { id: 'b', kind: 'ink', ink: 2, shape: SHAPES.I4 },
    ];
    const s = applyPresses(4, 1, blocks, PLAIN, [
      { blockId: 'a', x: 0, y: 0, rot: 0 },
      { blockId: 'm', x: 1, y: 0, rot: 0 },
      { blockId: 'b', x: 0, y: 0, rot: 0 },
    ]);
    expect(s.print).toEqual([2, 1, 1, 2]);
  });

  it('a mask pressed after the ink has no effect', () => {
    const blocks: Block[] = [
      { id: 'a', kind: 'ink', ink: 1, shape: SHAPES.I4 },
      { id: 'm', kind: 'mask', ink: 0, shape: shapeFromRows('##') },
    ];
    const s = applyPresses(4, 1, blocks, PLAIN, [
      { blockId: 'a', x: 0, y: 0, rot: 0 },
      { blockId: 'm', x: 1, y: 0, rot: 0 },
    ]);
    expect(s.print).toEqual([1, 1, 1, 1]);
  });

  it('carved holes let lower ink show through', () => {
    const blocks: Block[] = [
      { id: 'a', kind: 'ink', ink: 1, shape: SHAPES.O4 },
      { id: 'b', kind: 'ink', ink: 2, shape: SHAPES.RING8 },
    ];
    const s = applyPresses(3, 3, blocks, PLAIN, [
      { blockId: 'a', x: 1, y: 1, rot: 0 },
      { blockId: 'b', x: 0, y: 0, rot: 0 },
    ]);
    expect(s.print[4]).toBe(1); // centre hole shows block a
    expect(s.print[0]).toBe(2);
  });

  it('rejects placements off the paper', () => {
    const blocks: Block[] = [{ id: 'a', kind: 'ink', ink: 1, shape: SHAPES.I4 }];
    expect(() => applyPresses(3, 3, blocks, PLAIN, [{ blockId: 'a', x: 0, y: 0, rot: 0 }])).toThrow();
  });

  it('compare lists differing cells', () => {
    expect(compare([0, 1, 2], [0, 1, 2])).toEqual({ equal: true, diff: [] });
    expect(compare([0, 1, 2], [0, 3, 2])).toEqual({ equal: false, diff: [1] });
  });
});

describe('solver', () => {
  it('recovers the unique placement and a valid order for a hand-made proof', () => {
    const { puzzle, presses } = handMade();
    const r = solve(puzzle.w, puzzle.h, puzzle.blocks, puzzle.rules, puzzle.target, 2);
    expect(r.solutions).toHaveLength(1);
    const sol = r.solutions[0];
    for (const p of presses) expect(sol.placements[p.blockId]).toEqual({ x: p.x, y: p.y, rot: p.rot });
    const replayed = applyPresses(
      puzzle.w,
      puzzle.h,
      puzzle.blocks,
      puzzle.rules,
      sol.order.map((id) => ({ blockId: id, ...sol.placements[id] })),
    );
    expect(replayed.print).toEqual(puzzle.target);
  });

  it('reports more than one solution when a proof is ambiguous', () => {
    // Two identical teal dominoes side by side: they can swap places.
    const blocks: Block[] = [
      { id: 'a', kind: 'ink', ink: 2, shape: shapeFromRows('##') },
      { id: 'b', kind: 'ink', ink: 2, shape: shapeFromRows('##') },
    ];
    const target = applyPresses(4, 1, blocks, PLAIN, [
      { blockId: 'a', x: 0, y: 0, rot: 0 },
      { blockId: 'b', x: 2, y: 0, rot: 0 },
    ]).print;
    expect(solve(4, 1, blocks, PLAIN, target, 2).solutions.length).toBe(2);
  });

  it('finds no solution when the proof cannot be made', () => {
    const blocks: Block[] = [{ id: 'a', kind: 'ink', ink: 1, shape: SHAPES.O4 }];
    const target = [1, 1, 0, 1, 0, 0, 0, 0, 0];
    expect(solve(3, 3, blocks, PLAIN, target, 2).solutions).toHaveLength(0);
  });
});

describe('replay and scoring', () => {
  it('accepts a clean solve', () => {
    const { puzzle, presses } = handMade();
    const actions: Action[] = presses.map((p) => ({ t: 'press', ...p }));
    const r = replay(puzzle, actions);
    expect(r.valid).toBe(true);
    expect(r.solved).toBe(true);
    expect(r.presses).toBe(3);
    expect(proofGrade(r.presses, 0, puzzle.par)).toBe('clean');
  });

  it('counts undone presses and still solves after a fresh sheet', () => {
    const { puzzle, presses } = handMade();
    const actions: Action[] = [
      { t: 'press', ...presses[2] },
      { t: 'undo' },
      { t: 'press', ...presses[0] },
      { t: 'fresh' },
      ...presses.map((p) => ({ t: 'press' as const, ...p })),
    ];
    const r = replay(puzzle, actions);
    expect(r.solved).toBe(true);
    expect(r.presses).toBe(5);
    expect(proofGrade(r.presses, 0, puzzle.par)).toBe('working');
  });

  it('rejects pressing the same block twice on one sheet', () => {
    const { puzzle, presses } = handMade();
    const r = replay(puzzle, [
      { t: 'press', ...presses[0] },
      { t: 'press', ...presses[0] },
    ]);
    expect(r.valid).toBe(false);
  });

  it('rejects rotation on days without it, and off-paper presses', () => {
    const { puzzle } = handMade();
    expect(replay(puzzle, [{ t: 'press', blockId: 'a', x: 1, y: 1, rot: 1 }]).valid).toBe(false);
    expect(replay(puzzle, [{ t: 'press', blockId: 'b', x: 4, y: 0, rot: 0 }]).valid).toBe(false);
  });

  it('is not solved until every block is on the sheet', () => {
    const { puzzle, presses } = handMade();
    const r = replay(puzzle, [{ t: 'press', ...presses[0] }]);
    expect(r.valid).toBe(true);
    expect(r.solved).toBe(false);
  });

  it('grades golf-style', () => {
    expect(proofGrade(4, 0, 4)).toBe('clean');
    expect(proofGrade(4, 1, 4)).toBe('artist');
    expect(proofGrade(5, 0, 4)).toBe('artist');
    expect(proofGrade(6, 0, 4)).toBe('working');
    expect(proofGrade(9, 0, 4)).toBe('working');
    expect(proofGrade(10, 0, 4)).toBe('studio');
  });
});

describe('calendar and seeds', () => {
  it('computes weekdays from day keys', () => {
    expect(weekdayOf('2026-11-30')).toBe(1); // Monday
    expect(weekdayOf('2026-12-06')).toBe(0); // Sunday
    expect(weekdayOf('2026-12-08')).toBe(2); // Tuesday
    expect(weekdayOf('2024-02-29')).toBe(4); // Thursday, leap day
  });

  it('hashes deterministically', () => {
    expect(hashSeed('overprint')).toBe(hashSeed('overprint'));
    expect(hashSeed('overprint')).not.toBe(hashSeed('overprint '));
  });
});

describe('generator', () => {
  const days = [1, 2, 3, 4, 5, 6, 0] as Weekday[];

  for (const wd of days) {
    it(`makes a valid, unique ${WEEK[wd].name} proof`, () => {
      const g = generate(`test-${wd}`, WEEK[wd]);
      const { puzzle, solution } = g;
      expect(puzzle.blocks).toHaveLength(WEEK[wd].blocks);
      // The stored solution reproduces the proof.
      const r = replay(
        puzzle,
        solution.order.map((id) => ({ t: 'press', blockId: id, ...solution.placements[id] })),
      );
      expect(r.solved).toBe(true);
      // And it is the only way to make it.
      const again = solve(puzzle.w, puzzle.h, puzzle.blocks, puzzle.rules, puzzle.target, 2);
      expect(again.solutions).toHaveLength(1);
      if (WEEK[wd].decoy) expect(g.grade.decoys).toBeGreaterThan(0);
      if (WEEK[wd].mask) expect(puzzle.blocks.some((b) => b.kind === 'mask')).toBe(true);
    });
  }

  it('gives the same proof for the same day and community', () => {
    const a = dailyPuzzle('2026-12-03', 'overprint_game_dev');
    const b = dailyPuzzle('2026-12-03', 'overprint_game_dev');
    expect(a.puzzle).toEqual(b.puzzle);
    expect(a.solution).toEqual(b.solution);
  });

  it('gives different communities different proofs', () => {
    const a = dailyPuzzle('2026-12-03', 'overprint_game_dev');
    const b = dailyPuzzle('2026-12-03', 'OverprintDaily');
    expect(a.puzzle.target).not.toEqual(b.puzzle.target);
  });

  it('serves hints in order: last block, its place, the full order', () => {
    const { solution } = dailyPuzzle('2026-12-02', 'overprint_game_dev');
    const last = solution.order[solution.order.length - 1];
    expect(hint(solution, 1)).toEqual({ level: 1, blockId: last });
    expect(hint(solution, 2).placement).toEqual(solution.placements[last]);
    expect(hint(solution, 3).order).toEqual(solution.order);
  });
});
