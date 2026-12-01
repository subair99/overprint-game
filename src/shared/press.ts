/**
 * Overprint puzzle engine.
 *
 * Pure TypeScript, integer-only, no platform imports. The client uses it to
 * draw and play; the server uses the same code to generate daily proofs and
 * to replay every submission, so both sides always agree.
 *
 * Coordinates: x = column (0 at left), y = row (0 at top).
 * Grids are row-major arrays of ink numbers: 0 = bare paper, 1..4 = inks.
 */

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export type Ink = number;

export interface Cell {
  x: number;
  y: number;
}

/** A shape is a list of cells, normalised so the top-left corner is (0,0). */
export type Shape = Cell[];

export type BlockKind = 'ink' | 'mask';

export interface Block {
  id: string;
  kind: BlockKind;
  /** Ink printed by this block. Always 0 for a resist mask. */
  ink: Ink;
  /** The carved face, as shown in the tray. */
  shape: Shape;
}

export interface Rules {
  /** Players may rotate blocks (quarter turns). */
  rotation: boolean;
  /** Blocks print as a mirror image of the carved face (Thursday). */
  mirrorCarving: boolean;
}

export interface Placement {
  x: number;
  y: number;
  /** Quarter turns clockwise, 0..3. Always 0 when rotation is off. */
  rot: number;
}

export interface Press extends Placement {
  blockId: string;
}

export interface Puzzle {
  /** Stable id, e.g. "2026-12-03:overprint_game_dev". */
  id: string;
  w: number;
  h: number;
  rules: Rules;
  /** Tray order (not press order). */
  blocks: Block[];
  /** The proof the player must reproduce. */
  target: Ink[];
  /** Number of blocks = minimum presses. */
  par: number;
}

export interface Solution {
  /** Press order, first to last. */
  order: string[];
  placements: Record<string, Placement>;
}

export interface Grade {
  score: number;
  decoys: number;
  firstCandidates: number;
  overlapCells: number;
  holesShowing: number;
  nodes: number;
}

export interface GeneratedPuzzle {
  puzzle: Puzzle;
  solution: Solution;
  grade: Grade;
  /** True when the result landed inside the day's target band. */
  inBand: boolean;
  attempts: number;
}

// ---------------------------------------------------------------------------
// Small helpers
// ---------------------------------------------------------------------------

/** Read an array element that must exist (keeps strict index checks honest). */
export function at<T>(list: readonly T[], i: number): T {
  const v = list[i];
  if (v === undefined) throw new Error(`index ${i} out of range (length ${list.length})`);
  return v;
}

// ---------------------------------------------------------------------------
// Shapes
// ---------------------------------------------------------------------------

/** Build a shape from rows of '#' (carved, prints) and '.' (cut away). */
export function shapeFromRows(...rows: string[]): Shape {
  const cells: Shape = [];
  rows.forEach((row, y) => {
    for (let x = 0; x < row.length; x++) if (row[x] === '#') cells.push({ x, y });
  });
  return normalize(cells);
}

export function normalize(shape: Shape): Shape {
  let minX = Infinity;
  let minY = Infinity;
  for (const c of shape) {
    if (c.x < minX) minX = c.x;
    if (c.y < minY) minY = c.y;
  }
  return shape
    .map((c) => ({ x: c.x - minX, y: c.y - minY }))
    .sort((a, b) => a.y - b.y || a.x - b.x);
}

export function bounds(shape: Shape): { w: number; h: number } {
  let w = 0;
  let h = 0;
  for (const c of shape) {
    if (c.x + 1 > w) w = c.x + 1;
    if (c.y + 1 > h) h = c.y + 1;
  }
  return { w, h };
}

/** Rotate a quarter turn clockwise, `turns` times. */
export function rotate(shape: Shape, turns: number): Shape {
  let s = shape;
  const t = ((turns % 4) + 4) % 4;
  for (let i = 0; i < t; i++) {
    const { h } = bounds(s);
    s = normalize(s.map((c) => ({ x: h - 1 - c.y, y: c.x })));
  }
  return s;
}

/** Mirror left-to-right. */
export function mirror(shape: Shape): Shape {
  const { w } = bounds(shape);
  return normalize(shape.map((c) => ({ x: w - 1 - c.x, y: c.y })));
}

/** The cells a block actually prints for a given rotation under the day's rules. */
export function printedShape(block: Block, rot: number, rules: Rules): Shape {
  const r = rules.rotation ? rot : 0;
  const s = rotate(block.shape, r);
  return rules.mirrorCarving ? mirror(s) : s;
}

export function shapeKey(shape: Shape): string {
  return normalize(shape)
    .map((c) => `${c.x},${c.y}`)
    .join(';');
}

/** True when the shape's bounding box contains cut-away cells (a carved hole or notch). */
export function hasHoles(shape: Shape): boolean {
  const { w, h } = bounds(shape);
  return shape.length < w * h;
}

/** True when mirroring produces a shape no rotation can reach. */
export function isChiral(shape: Shape): boolean {
  const m = shapeKey(mirror(shape));
  for (let r = 0; r < 4; r++) if (shapeKey(rotate(shape, r)) === m) return false;
  return true;
}

/** Shape library. Names are for debugging and the tray's accessible labels. */
export const SHAPES = {
  I3: shapeFromRows('###'),
  V3: shapeFromRows('#.', '##'),
  I4: shapeFromRows('####'),
  L4: shapeFromRows('#.', '#.', '##'),
  T4: shapeFromRows('###', '.#.'),
  S4: shapeFromRows('.##', '##.'),
  O4: shapeFromRows('##', '##'),
  P5: shapeFromRows('##', '##', '#.'),
  F5: shapeFromRows('.##', '##.', '.#.'),
  U5: shapeFromRows('#.#', '###'),
  L5: shapeFromRows('#.', '#.', '#.', '##'),
  T5: shapeFromRows('###', '.#.', '.#.'),
  V5: shapeFromRows('###', '#..', '#..'),
  N5: shapeFromRows('.#', '.#', '##', '#.'),
  X5: shapeFromRows('.#.', '###', '.#.'),
  C7: shapeFromRows('###', '#..', '###'),
  H7: shapeFromRows('#.#', '###', '#.#'),
  RING8: shapeFromRows('###', '#.#', '###'),
  GATE7: shapeFromRows('###', '#.#', '#.#'),
} satisfies Record<string, Shape>;

export type ShapeName = keyof typeof SHAPES;

const PLAIN_SHAPES: ShapeName[] = ['I3', 'V3', 'I4', 'L4', 'T4', 'S4', 'O4', 'P5', 'L5', 'T5', 'N5'];
const HOLED_SHAPES: ShapeName[] = ['U5', 'C7', 'H7', 'RING8', 'GATE7', 'V5'];
const CHIRAL_SHAPES: ShapeName[] = ['L4', 'S4', 'P5', 'F5', 'L5', 'N5'];
const MASK_SHAPES: ShapeName[] = ['I3', 'V3', 'O4', 'I4'];

// ---------------------------------------------------------------------------
// Grids and pressing
// ---------------------------------------------------------------------------

export function blankGrid(w: number, h: number): Ink[] {
  return new Array<Ink>(w * h).fill(0);
}

/** Absolute cell indices a block covers at a placement, or null if it falls off the paper. */
export function coverage(
  w: number,
  h: number,
  block: Block,
  p: Placement,
  rules: Rules,
): number[] | null {
  const shape = printedShape(block, p.rot, rules);
  const b = bounds(shape);
  if (p.x < 0 || p.y < 0 || p.x + b.w > w || p.y + b.h > h) return null;
  return shape.map((c) => (p.y + c.y) * w + (p.x + c.x));
}

export interface SheetState {
  print: Ink[];
  /** Cells currently protected by a resist mask. */
  masked: boolean[];
  /** Index (into the press list) of the press that last inked each cell, or -1. */
  owner: number[];
}

/**
 * Apply presses in order. Later ink covers earlier ink. A resist mask prints
 * nothing; it shields its cells from every later press, and is lifted at the end.
 * Throws on an unknown block or an off-paper placement.
 */
export function applyPresses(
  w: number,
  h: number,
  blocks: Block[],
  rules: Rules,
  presses: Press[],
): SheetState {
  const byId = new Map(blocks.map((b) => [b.id, b]));
  const print = blankGrid(w, h);
  const masked = new Array<boolean>(w * h).fill(false);
  const owner = new Array<number>(w * h).fill(-1);
  presses.forEach((p, i) => {
    const block = byId.get(p.blockId);
    if (!block) throw new Error(`unknown block ${p.blockId}`);
    const cells = coverage(w, h, block, p, rules);
    if (!cells) throw new Error(`block ${p.blockId} falls off the paper`);
    for (const idx of cells) {
      if (block.kind === 'mask') {
        masked[idx] = true;
      } else if (!masked[idx]) {
        print[idx] = block.ink;
        owner[idx] = i;
      }
    }
  });
  return { print, masked, owner };
}

export function compare(a: Ink[], b: Ink[]): { equal: boolean; diff: number[] } {
  const diff: number[] = [];
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) diff.push(i);
  return { equal: diff.length === 0, diff };
}

// ---------------------------------------------------------------------------
// Replay and scoring (server-authoritative)
// ---------------------------------------------------------------------------

export type Action =
  | ({ t: 'press' } & Press)
  | { t: 'undo' }
  | { t: 'fresh' };

export interface ReplayResult {
  valid: boolean;
  error?: string;
  /** Every press action counts, including ones later undone. */
  presses: number;
  /** Presses on the sheet at the end. */
  stack: Press[];
  print: Ink[];
  solved: boolean;
}

/** Replay a player's action log exactly as the client performed it. */
export function replay(puzzle: Puzzle, actions: Action[]): ReplayResult {
  const { w, h, blocks, rules, target } = puzzle;
  const ids = new Set(blocks.map((b) => b.id));
  let stack: Press[] = [];
  let presses = 0;
  const fail = (error: string): ReplayResult => ({
    valid: false,
    error,
    presses,
    stack,
    print: applyPresses(w, h, blocks, rules, stack).print,
    solved: false,
  });

  if (actions.length > 500) return fail('too many actions');
  for (const a of actions) {
    if (a.t === 'undo') {
      stack = stack.slice(0, -1);
    } else if (a.t === 'fresh') {
      stack = [];
    } else if (a.t === 'press') {
      if (!ids.has(a.blockId)) return fail(`unknown block ${a.blockId}`);
      if (!Number.isInteger(a.x) || !Number.isInteger(a.y) || !Number.isInteger(a.rot))
        return fail('non-integer placement');
      if (!rules.rotation && a.rot !== 0) return fail('rotation is off today');
      if (a.rot < 0 || a.rot > 3) return fail('bad rotation');
      if (stack.some((p) => p.blockId === a.blockId)) return fail(`block ${a.blockId} already on the sheet`);
      const block = blocks.find((b) => b.id === a.blockId)!;
      if (!coverage(w, h, block, a, rules)) return fail('off the paper');
      stack = [...stack, { blockId: a.blockId, x: a.x, y: a.y, rot: a.rot }];
      presses++;
    } else {
      return fail('unknown action');
    }
  }
  const print = applyPresses(w, h, blocks, rules, stack).print;
  const allUsed = stack.length === blocks.length;
  return { valid: true, presses, stack, print, solved: allUsed && compare(print, target).equal };
}

export type ProofGrade = 'clean' | 'artist' | 'working' | 'studio';

/** Golf scoring: par = number of blocks, each extra press or hint adds one. */
export function proofGrade(presses: number, hintsUsed: number, par: number): ProofGrade {
  const over = presses + hintsUsed - par;
  if (over <= 0) return 'clean';
  if (over === 1) return 'artist';
  if (over <= 5) return 'working';
  return 'studio';
}

// ---------------------------------------------------------------------------
// Solver (reverse peel)
// ---------------------------------------------------------------------------

interface Cand {
  rot: number;
  x: number;
  y: number;
  bits: bigint;
}

function bitsOf(cells: number[]): bigint {
  let m = 0n;
  for (const i of cells) m |= 1n << BigInt(i);
  return m;
}

/** Every distinct on-paper placement of a block. Symmetric rotations are merged. */
export function candidates(w: number, h: number, block: Block, rules: Rules): Cand[] {
  const out: Cand[] = [];
  const seen = new Set<string>();
  const rots = rules.rotation ? [0, 1, 2, 3] : [0];
  for (const rot of rots) {
    const shape = printedShape(block, rot, rules);
    const key = shapeKey(shape);
    if (seen.has(key)) continue;
    seen.add(key);
    const b = bounds(shape);
    for (let y = 0; y + b.h <= h; y++) {
      for (let x = 0; x + b.w <= w; x++) {
        out.push({ rot, x, y, bits: bitsOf(shape.map((c) => (y + c.y) * w + (x + c.x))) });
      }
    }
  }
  return out;
}

export interface SolveResult {
  /** Distinct placement sets found, capped at `limit`. */
  solutions: Solution[];
  /** Top-level ink placements that look like a valid last press. */
  firstCandidates: number;
  /** Of those, how many lead nowhere: blocks that look last but aren't. */
  decoys: number;
  nodes: number;
}

/**
 * Find every distinct way to reproduce `target` with the given blocks, up to `limit`.
 * Works backwards: the last press shows unbroken, so peel it off, mark its cells as
 * explained, and repeat.
 */
export function solve(
  w: number,
  h: number,
  blocks: Block[],
  rules: Rules,
  target: Ink[],
  limit = 2,
): SolveResult {
  const n = blocks.length;
  const cands = blocks.map((b) => candidates(w, h, b, rules));
  const inkMask = new Map<number, bigint>();
  let nonZero = 0n;
  target.forEach((ink, i) => {
    if (ink !== 0) {
      nonZero |= 1n << BigInt(i);
      inkMask.set(ink, (inkMask.get(ink) ?? 0n) | (1n << BigInt(i)));
    }
  });
  const inkIdx = blocks.map((_, i) => i).filter((i) => at(blocks, i).kind === 'ink');
  const maskIdx = blocks.map((_, i) => i).filter((i) => at(blocks, i).kind === 'mask');
  const sizeOf = blocks.map((b) => b.shape.length);

  const found = new Map<string, Solution>();
  let nodes = 0;
  const dead = new Set<string>();

  // Masks have no visible ink, so their placement is chosen up front.
  const maskCombos: Cand[][] = [[]];
  for (const mi of maskIdx) {
    const next: Cand[][] = [];
    for (const combo of maskCombos) for (const c of at(cands, mi)) next.push([...combo, c]);
    maskCombos.splice(0, maskCombos.length, ...next);
  }

  const chosen: (Cand | null)[] = new Array(n).fill(null);
  const peelOrder: number[] = [];

  // Two solutions are the same if every ink block sits in the same place. A mask can
  // often shift a cell or two with no visible effect, so its exact spot doesn't count.
  const solutionKey = (): string =>
    inkIdx.map((i) => {
      const c = chosen[i]!;
      return `${at(blocks, i).id}:${c.x},${c.y},${c.rot}`;
    }).join('|');

  function feasible(remaining: number, resolved: bigint): boolean {
    const open = nonZero & ~resolved;
    if (open === 0n) return true;
    let capacity = 0;
    const inks = new Set<number>();
    for (const i of inkIdx) {
      if (remaining & (1 << i)) {
        capacity += at(sizeOf, i);
        inks.add(at(blocks, i).ink);
      }
    }
    for (const [ink, m] of inkMask) if ((m & open) !== 0n && !inks.has(ink)) return false;
    let count = 0;
    for (let v = open; v !== 0n; v &= v - 1n) count++;
    return count <= capacity;
  }

  function dfs(remaining: number, resolved: bigint, maskKey: string): number {
    nodes++;
    if (found.size >= limit) return 0;
    if (remaining === 0) {
      if ((nonZero & ~resolved) !== 0n) return 0;
      const key = solutionKey();
      if (!found.has(key)) {
        const order = [...peelOrder].reverse().map((i) => at(blocks, i).id);
        const placements: Record<string, Placement> = {};
        blocks.forEach((b, i) => {
          const c = chosen[i];
          if (c) placements[b.id] = { x: c.x, y: c.y, rot: c.rot };
        });
        found.set(key, { order, placements });
      }
      return 1;
    }
    const memo = `${remaining}|${resolved}|${maskKey}`;
    if (dead.has(memo)) return 0;
    if (!feasible(remaining, resolved)) {
      dead.add(memo);
      return 0;
    }

    // Masks still to peel were pressed before everything peeled so far.
    let shield = 0n;
    for (const mi of maskIdx) if (remaining & (1 << mi)) shield |= chosen[mi]!.bits;

    let total = 0;
    for (let i = 0; i < n; i++) {
      if (!(remaining & (1 << i))) continue;
      const block = at(blocks, i);
      if (block.kind === 'mask') {
        peelOrder.push(i);
        total += dfs(remaining & ~(1 << i), resolved, maskKey);
        peelOrder.pop();
        continue;
      }
      const allowed = inkMask.get(block.ink) ?? 0n;
      for (const c of at(cands, i)) {
        const painted = c.bits & ~shield;
        if ((painted & ~resolved & ~allowed) !== 0n) continue;
        chosen[i] = c;
        peelOrder.push(i);
        total += dfs(remaining & ~(1 << i), resolved | painted, maskKey);
        peelOrder.pop();
        chosen[i] = null;
        if (found.size >= limit) return total;
      }
    }
    if (total === 0) dead.add(memo);
    return total;
  }

  const all = (1 << n) - 1;
  for (const combo of maskCombos) {
    maskIdx.forEach((mi, k) => (chosen[mi] = at(combo, k)));
    const maskKey = combo.map((c) => `${c.x},${c.y},${c.rot}`).join('/');
    dfs(all, 0n, maskKey);
    if (found.size >= limit) break;
  }

  // Read the proof the way a player does, against the real mask placement:
  // a first candidate is a placement that matches the proof exactly (it could be
  // the last press); a decoy is a block that almost looks last, one or two of its
  // cells hidden under other ink.
  let firstCandidates = 0;
  let decoys = 0;
  const sol = found.size > 0 ? [...found.values()][0] : null;
  let shield = 0n;
  if (sol) {
    for (const mi of maskIdx) {
      const p = sol.placements[at(blocks, mi).id];
      const c = p ? at(cands, mi).find((k) => k.x === p.x && k.y === p.y && k.rot === p.rot) : undefined;
      if (c) shield |= c.bits;
    }
  }
  for (const i of inkIdx) {
    const allowed = inkMask.get(at(blocks, i).ink) ?? 0n;
    let nearMiss = false;
    for (const c of at(cands, i)) {
      const painted = c.bits & ~shield;
      const wrong = painted & ~allowed;
      if (wrong === 0n) {
        firstCandidates++;
        continue;
      }
      if ((wrong & ~nonZero) !== 0n) continue; // it would print on bare paper: not tempting
      let count = 0;
      for (let v = wrong; v !== 0n; v &= v - 1n) count++;
      if (count <= 2 && painted !== wrong) nearMiss = true;
    }
    if (nearMiss) decoys++;
  }

  return { solutions: [...found.values()], firstCandidates, decoys, nodes };
}

// ---------------------------------------------------------------------------
// Hints
// ---------------------------------------------------------------------------

export interface Hint {
  level: 1 | 2 | 3;
  /** Level 1: a block that went down last. */
  blockId?: string;
  /** Level 2: where that block goes. */
  placement?: Placement;
  /** Level 3: the full press order. */
  order?: string[];
}

export function hint(solution: Solution, level: 1 | 2 | 3): Hint {
  const last = at(solution.order, solution.order.length - 1);
  if (level === 1) return { level, blockId: last };
  if (level === 2) return { level, blockId: last, placement: placementOf(solution, last) };
  return { level, order: [...solution.order] };
}

/** A block's placement in a solution (throws if the solution doesn't include it). */
export function placementOf(solution: Solution, blockId: string): Placement {
  const p = solution.placements[blockId];
  if (!p) throw new Error(`no placement for block ${blockId}`);
  return p;
}

/** The solution as a press list, in order. */
export function solutionPresses(solution: Solution): Press[] {
  return solution.order.map((id) => ({ blockId: id, ...placementOf(solution, id) }));
}

// ---------------------------------------------------------------------------
// Seeded randomness (32-bit integer only, identical on every JS engine)
// ---------------------------------------------------------------------------

export function hashSeed(text: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}

export function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return (t ^ (t >>> 14)) >>> 0;
  };
}

function pick<T>(next: () => number, list: readonly T[]): T {
  return at(list, next() % list.length);
}

function shuffle<T>(next: () => number, list: T[]): T[] {
  const a = [...list];
  for (let i = a.length - 1; i > 0; i--) {
    const j = next() % (i + 1);
    const t = at(a, i);
    a[i] = at(a, j);
    a[j] = t;
  }
  return a;
}

// ---------------------------------------------------------------------------
// The printing week
// ---------------------------------------------------------------------------

export type Weekday = 0 | 1 | 2 | 3 | 4 | 5 | 6; // 0 = Sunday

export interface DaySpec {
  name: string;
  w: number;
  h: number;
  blocks: number;
  rules: Rules;
  /** Use at least one block with carved holes. */
  holes: boolean;
  /** Include one resist mask (counted in `blocks`). */
  mask: boolean;
  /** Require at least one decoy. */
  decoy: boolean;
  /** Target difficulty band [min, max] for Grade.score. */
  band: [number, number];
  /** Optional fixed shapes for the tray (The People's Proof). */
  shapes?: ShapeName[];
}

const NO_TWIST: Rules = { rotation: false, mirrorCarving: false };

export const WEEK: Record<Weekday, DaySpec> = {
  1: { name: 'First Impression', w: 5, h: 5, blocks: 3, rules: NO_TWIST, holes: false, mask: false, decoy: false, band: [6, 10] },
  2: { name: 'The Turning Press', w: 5, h: 5, blocks: 3, rules: { rotation: true, mirrorCarving: false }, holes: false, mask: false, decoy: false, band: [9, 13] },
  3: { name: 'Hidden Cuts', w: 6, h: 6, blocks: 4, rules: NO_TWIST, holes: true, mask: false, decoy: true, band: [13, 18] },
  4: { name: 'Mirror Master', w: 6, h: 6, blocks: 4, rules: { rotation: false, mirrorCarving: true }, holes: false, mask: false, decoy: true, band: [15, 20] },
  5: { name: 'Resist & Reveal', w: 6, h: 6, blocks: 5, rules: NO_TWIST, holes: false, mask: true, decoy: true, band: [16, 22] },
  6: { name: "The People's Proof", w: 6, h: 6, blocks: 4, rules: NO_TWIST, holes: true, mask: false, decoy: true, band: [13, 19] },
  0: { name: 'The Grand Press', w: 7, h: 7, blocks: 5, rules: { rotation: true, mirrorCarving: false }, holes: true, mask: false, decoy: true, band: [20, 28] },
};

/** Day of week for a "YYYY-MM-DD" key, integer arithmetic only (0 = Sunday). */
export function weekdayOf(dayKey: string): Weekday {
  const parts = dayKey.split('-').map((s) => parseInt(s, 10));
  const y0 = at(parts, 0);
  const m = at(parts, 1);
  const d = at(parts, 2);
  const t = [0, 3, 2, 5, 0, 3, 5, 1, 4, 6, 2, 4];
  const y = m < 3 ? y0 - 1 : y0;
  const dow = (y + Math.floor(y / 4) - Math.floor(y / 100) + Math.floor(y / 400) + at(t, m - 1) + d) % 7;
  return dow as Weekday;
}

// ---------------------------------------------------------------------------
// Grading
// ---------------------------------------------------------------------------

export function gradePuzzle(puzzle: Puzzle, solution: Solution, solved: SolveResult): Grade {
  const { w, h, blocks, rules } = puzzle;
  const presses: Press[] = solutionPresses(solution);
  // Count cells inked more than once.
  const hits = new Array<number>(w * h).fill(0);
  const masked = new Array<boolean>(w * h).fill(false);
  let holesShowing = 0;
  const finalState = applyPresses(w, h, blocks, rules, presses);
  presses.forEach((p, i) => {
    const block = blocks.find((b) => b.id === p.blockId)!;
    const cells = coverage(w, h, block, p, rules)!;
    if (block.kind === 'mask') {
      for (const c of cells) masked[c] = true;
      return;
    }
    for (const c of cells) if (!masked[c]) hits[c] = at(hits, c) + 1;
    // Holes: cells inside this block's footprint it didn't ink, showing ink from earlier.
    const shape = printedShape(block, p.rot, rules);
    const b = bounds(shape);
    const inShape = new Set(shape.map((s) => `${s.x},${s.y}`));
    for (let yy = 0; yy < b.h; yy++) {
      for (let xx = 0; xx < b.w; xx++) {
        if (inShape.has(`${xx},${yy}`)) continue;
        const idx = (p.y + yy) * w + (p.x + xx);
        const o = at(finalState.owner, idx);
        if (o >= 0 && o < i) holesShowing++;
      }
    }
  });
  const overlapCells = hits.filter((n) => n > 1).length;
  const score =
    solved.decoys * 3 +
    overlapCells +
    holesShowing * 2 +
    Math.max(0, solved.firstCandidates - 1) +
    (rules.mirrorCarving ? 2 : 0) +
    (blocks.some((b) => b.kind === 'mask') ? 3 : 0);
  return {
    score,
    decoys: solved.decoys,
    firstCandidates: solved.firstCandidates,
    overlapCells,
    holesShowing,
    nodes: solved.nodes,
  };
}

// ---------------------------------------------------------------------------
// Generator
// ---------------------------------------------------------------------------

const INK_COUNT = 4;

function chooseShapes(next: () => number, spec: DaySpec): ShapeName[] {
  if (spec.shapes && spec.shapes.length) return spec.shapes.slice(0, spec.blocks);
  const inkBlocks = spec.blocks - (spec.mask ? 1 : 0);
  const pool = spec.rules.mirrorCarving ? CHIRAL_SHAPES : PLAIN_SHAPES;
  const names: ShapeName[] = [];
  if (spec.holes) names.push(pick(next, HOLED_SHAPES));
  if (spec.rules.mirrorCarving) {
    // Every block must look different in the mirror, or the twist does nothing.
    while (names.length < inkBlocks) {
      const s = pick(next, CHIRAL_SHAPES);
      if (!names.includes(s)) names.push(s);
    }
  }
  while (names.length < inkBlocks) {
    const s = pick(next, spec.holes ? [...pool, ...HOLED_SHAPES] : pool);
    if (!names.includes(s)) names.push(s);
  }
  return names;
}

/**
 * Generate a proof by pressing real blocks onto blank paper, so it is always
 * solvable. Reject it unless the solver finds exactly one way to make it.
 */
export function generate(
  seedText: string,
  spec: DaySpec,
  maxAttempts = 400,
  stats?: Record<string, number>,
): GeneratedPuzzle {
  const reject = (why: string) => {
    if (stats) stats[why] = (stats[why] ?? 0) + 1;
  };
  const next = rng(hashSeed(seedText));
  const { w, h, rules } = spec;
  let fallback: GeneratedPuzzle | null = null;
  let fallbackDistance = Infinity;
  const mid = (spec.band[0] + spec.band[1]) >> 1;

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    const shapeNames = chooseShapes(next, spec);
    const inks = shuffle(next, [1, 2, 3, 4].slice(0, INK_COUNT));
    const blocks: Block[] = [];
    shapeNames.forEach((name, i) => {
      blocks.push({ id: '', kind: 'ink', ink: at(inks, i % inks.length), shape: SHAPES[name] });
    });
    if (spec.mask) blocks.push({ id: '', kind: 'mask', ink: 0, shape: SHAPES[pick(next, MASK_SHAPES)] });

    // Tray order is shuffled separately from press order, so the tray gives nothing away.
    const tray = shuffle(next, blocks);
    tray.forEach((b, i) => (b.id = String.fromCharCode(97 + i)));

    // Choose a press order. A mask must come before at least one ink press.
    let order = shuffle(next, tray);
    if (spec.mask) {
      const maskBlock = order.find((b) => b.kind === 'mask')!;
      order = order.filter((b) => b !== maskBlock);
      order.splice(next() % Math.max(1, order.length - 1), 0, maskBlock);
    }

    const presses: Press[] = [];
    const usedCells = new Set<number>();
    let ok = true;
    for (const b of order) {
      const rot = rules.rotation ? next() % 4 : 0;
      const s = printedShape(b, rot, rules);
      const bb = bounds(s);
      if (bb.w > w || bb.h > h) {
        ok = false;
        break;
      }
      // Prefer a spot that overlaps what is already on the paper, so blocks interact.
      let press: Press = { blockId: b.id, rot, x: 0, y: 0 };
      for (let tries = 0; tries < 30; tries++) {
        press = { blockId: b.id, rot, x: next() % (w - bb.w + 1), y: next() % (h - bb.h + 1) };
        if (presses.length === 0) break;
        const cells = coverage(w, h, b, press, rules)!;
        if (cells.some((c) => usedCells.has(c))) break;
      }
      for (const c of coverage(w, h, b, press, rules)!) usedCells.add(c);
      presses.push(press);
    }
    if (!ok) {
      reject('too big');
      continue;
    }

    const state = applyPresses(w, h, tray, rules, presses);

    // Every ink block must show at least two cells.
    const visible = new Map<string, number>();
    state.owner.forEach((o) => {
      if (o >= 0) {
        const id = at(presses, o).blockId;
        visible.set(id, (visible.get(id) ?? 0) + 1);
      }
    });
    if (tray.some((b) => b.kind === 'ink' && (visible.get(b.id) ?? 0) < 2)) {
      reject('hidden block');
      continue;
    }

    // Blocks must interact: the overlap graph has to be connected.
    const cover = presses.map((p) => new Set(coverage(w, h, tray.find((b) => b.id === p.blockId)!, p, rules)!));
    const seen = new Set<number>([0]);
    const queue = [0];
    while (queue.length) {
      const i = queue.pop()!;
      for (let j = 0; j < cover.length; j++) {
        if (seen.has(j)) continue;
        for (const c of at(cover, i)) {
          if (at(cover, j).has(c)) {
            seen.add(j);
            queue.push(j);
            break;
          }
        }
      }
    }
    if (seen.size !== presses.length) {
      reject('no overlap');
      continue;
    }

    // A mask has to change the print, or it's pointless.
    if (spec.mask) {
      const withoutMask = applyPresses(
        w,
        h,
        tray,
        rules,
        presses.filter((p) => tray.find((b) => b.id === p.blockId)!.kind !== 'mask'),
      );
      if (compare(withoutMask.print, state.print).equal) {
        reject('mask does nothing');
        continue;
      }
    }

    const inked = state.print.filter((v) => v !== 0).length;
    if (inked < Math.floor((w * h * 2) / 5)) {
      reject('too sparse');
      continue;
    }

    const solved = solve(w, h, tray, rules, state.print, 2);
    if (solved.solutions.length !== 1) {
      reject(`solutions:${solved.solutions.length}`);
      continue;
    }
    if (spec.decoy && solved.decoys === 0) {
      reject('no decoy');
      continue;
    }

    const puzzle: Puzzle = {
      id: seedText,
      w,
      h,
      rules,
      blocks: tray,
      target: state.print,
      par: tray.length,
    };
    const solution = at(solved.solutions, 0);
    const grade = gradePuzzle(puzzle, solution, solved);
    const inBand = grade.score >= spec.band[0] && grade.score <= spec.band[1];
    const result: GeneratedPuzzle = { puzzle, solution, grade, inBand, attempts: attempt };
    if (inBand) return result;
    const distance = Math.abs(grade.score - mid);
    if (distance < fallbackDistance) {
      fallback = result;
      fallbackDistance = distance;
    }
  }
  if (fallback) return fallback;
  throw new Error(`could not generate a proof for ${seedText}`);
}

/** The library name of a carved shape, whatever way round it is turned. Null if it isn't one of ours. */
export function shapeNameOf(shape: Shape): ShapeName | null {
  const keys = new Set<string>();
  for (let t = 0; t < 4; t++) {
    keys.add(shapeKey(rotate(shape, t)));
    keys.add(shapeKey(rotate(mirror(shape), t)));
  }
  for (const name of Object.keys(SHAPES) as ShapeName[]) {
    if (keys.has(shapeKey(SHAPES[name]))) return name;
  }
  return null;
}

/**
 * The People's Proof tray: the week's Ghost Ink shapes first (the blocks most printers
 * reached for), then other shapes the week used, without repeats.
 */
export function peoplesShapes(ghosts: ShapeName[], weekShapes: ShapeName[], count: number): ShapeName[] {
  const out: ShapeName[] = [];
  for (const s of [...ghosts, ...weekShapes]) {
    if (!out.includes(s)) out.push(s);
    if (out.length === count) break;
  }
  return out;
}

/** Today's proof for a community. The subreddit is part of the seed, so communities differ. */
export function dailyPuzzle(dayKey: string, community: string, overrides: Partial<DaySpec> = {}): GeneratedPuzzle {
  const spec = { ...WEEK[weekdayOf(dayKey)], ...overrides };
  return generate(`${dayKey}:${community}`, spec);
}

/** What the client may see before finishing: no solution. */
export function publicPuzzle(p: Puzzle): Puzzle {
  return { ...p, blocks: p.blocks.map((b) => ({ ...b, shape: [...b.shape] })), target: [...p.target] };
}
