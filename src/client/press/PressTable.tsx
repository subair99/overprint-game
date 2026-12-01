/**
 * The printing table: proof at the top, paper in the middle, block tray at
 * the bottom. Pick a block, place it (drag or tap a cell), then Press.
 * Every press counts; undo and a fresh sheet are free but don't refund presses.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { KeyboardEvent as ReactKeyboardEvent, PointerEvent as ReactPointerEvent, ReactNode } from 'react';
import {
  applyPresses,
  bounds,
  compare,
  coverage,
  printedShape,
  proofGrade,
  rotate,
  type Action,
  type Hint,
  type Press,
  type ProofGrade,
  type Puzzle,
} from '../../shared/press';
import type { GhostInk } from '../../shared/api';
import { CELL, INK_NAME, InkLayer, SheetDefs, ShapeIcon } from './Sheet';
import './press.css';

/** What the server said about a finished print. */
export interface PrintResult {
  grade: ProofGrade;
  presses: number;
  hintsUsed: number;
  par: number;
  /** Edition number, or null for practice and logged-out prints. */
  edition: number | null;
  editions: number;
  streak: number;
  ghost: GhostInk | null;
}

export interface PressTableProps {
  puzzle: Puzzle;
  dayName: string;
  /** Called when the sheet matches the proof, with the full action log. */
  onSolved?: (actions: Action[], presses: number) => void;
  /** Ask the server for a hint. Hints cost +1 each. */
  onHint?: (level: 1 | 2 | 3) => Promise<Hint | null>;
  /** Optional extra control in the header (e.g. a dev day picker). */
  headerExtra?: ReactNode;
  /** Restore a finished print: these presses are on the sheet and nothing can change. */
  initialStack?: Press[];
  initialPresses?: number;
  initialHints?: number;
  locked?: boolean;
  /** The server's verdict, once it arrives. */
  result?: PrintResult | null;
  /** Shown while the result is on its way. */
  submitting?: boolean;
  practice?: boolean;
  /** Extra content under the result: the card, the Title Council. */
  doneExtra?: ReactNode;
  /** Saturday: the tray is the week's Ghost Inks. */
  peoples?: boolean;
}

const GRADE_LABEL: Record<ProofGrade, string> = {
  clean: 'Clean Proof',
  artist: "Artist's Proof",
  working: 'Working Proof',
  studio: 'Studio Proof',
};

function ordinal(n: number): string {
  const s = ['th', 'st', 'nd', 'rd'];
  const v = n % 100;
  return `${n}${s[(v - 20) % 10] ?? s[v] ?? s[0]}`;
}

interface Anchor {
  x: number;
  y: number;
}

const SEEN_KEY = 'overprint:seen-table';
const COVER_NOTE = 'Later presses cover earlier ones.';

interface Twist {
  key: string;
  icon: string;
  label: string;
  text: string;
}

/** Today's twists, shown as chips under the proof. Tap one to read what it does. */
function twistsOf(p: Puzzle, peoples = false): Twist[] {
  const out: Twist[] = [];
  if (peoples)
    out.push({ key: 'ppl', icon: '☰', label: "People's tray", text: 'Today’s blocks are this week’s Ghost Inks: the blocks most printers reached for first.' });
  if (p.rules.rotation) out.push({ key: 'rot', icon: '↻', label: 'Rotate', text: 'Blocks can turn today: tap Rotate, or press R.' });
  if (p.rules.mirrorCarving)
    out.push({ key: 'mir', icon: '⇋', label: 'Mirror', text: 'Every block prints reversed, the way a real woodcut does.' });
  if (p.blocks.some((b) => b.kind === 'mask'))
    out.push({ key: 'res', icon: '▨', label: 'Resist', text: 'The hatched block is a resist mask: it prints nothing and keeps later ink off.' });
  if (p.blocks.some((b) => b.kind === 'ink' && b.shape.length < blockArea(b.shape)))
    out.push({ key: 'cut', icon: '◌', label: 'Cut-aways', text: 'Cut-away cells let lower ink show through.' });
  return out;
}

/** One line about today's twist, shown when the table opens. */
function twistNote(p: Puzzle): string {
  return twistsOf(p)[0]?.text ?? '';
}

function blockArea(shape: { x: number; y: number }[]): number {
  let w = 0;
  let h = 0;
  for (const c of shape) {
    w = Math.max(w, c.x + 1);
    h = Math.max(h, c.y + 1);
  }
  return w * h;
}

function readSeen(): boolean {
  try {
    return localStorage.getItem(SEEN_KEY) === '1';
  } catch {
    return false;
  }
}

function writeSeen(): void {
  try {
    localStorage.setItem(SEEN_KEY, '1');
  } catch {
    /* storage unavailable: the hint will just show again */
  }
}

export function PressTable({
  puzzle,
  dayName,
  onSolved,
  onHint,
  headerExtra,
  initialStack,
  initialPresses,
  initialHints,
  locked = false,
  result = null,
  submitting = false,
  practice = false,
  doneExtra,
  peoples = false,
}: PressTableProps) {
  const { w, h, blocks, rules, target, par } = puzzle;

  const [stack, setStack] = useState<Press[]>([]);
  const [actions, setActions] = useState<Action[]>([]);
  const [presses, setPresses] = useState(0);
  const [selected, setSelected] = useState<string | null>(null);
  const [rots, setRots] = useState<Record<string, number>>({});
  const [anchor, setAnchor] = useState<Anchor | null>(null);
  const [dragging, setDragging] = useState(false);
  const [note, setNote] = useState<string>('');
  const [patterns, setPatterns] = useState(false);
  const [pressing, setPressing] = useState(false);
  const [firstVisit] = useState(() => !readSeen());
  const twists = useMemo(() => twistsOf(puzzle, peoples), [puzzle, peoples]);
  const [hints, setHints] = useState<Hint[]>([]);
  const [hintsUsed, setHintsUsed] = useState(0);
  const [hintBusy, setHintBusy] = useState(false);

  const paperRef = useRef<SVGSVGElement | null>(null);
  const solvedReported = useRef(false);

  // Reset when the puzzle changes (or a finished print is restored).
  useEffect(() => {
    setStack(initialStack ?? []);
    setActions([]);
    setPresses(initialPresses ?? 0);
    setSelected(null);
    setRots({});
    setAnchor(null);
    setHints([]);
    setHintsUsed(initialHints ?? 0);
    solvedReported.current = locked;
    setNote(locked ? '' : firstVisit ? 'Pick a block, place it on the paper, then press.' : twistNote(puzzle));
    // Only reset for a new puzzle or a new restore, not on every parent render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [puzzle, locked]);

  const sheet = useMemo(() => applyPresses(w, h, blocks, rules, stack), [w, h, blocks, rules, stack]);
  const used = useMemo(() => new Set(stack.map((p) => p.blockId)), [stack]);
  const complete = stack.length === blocks.length;
  const diff = useMemo(() => (complete ? compare(sheet.print, target).diff : []), [complete, sheet, target]);
  const solved = locked || (complete && diff.length === 0);

  useEffect(() => {
    if (solved && !solvedReported.current) {
      solvedReported.current = true;
      onSolved?.(actions, presses);
    }
  }, [solved, actions, presses, onSolved]);

  useEffect(() => {
    if (complete && !solved) setNote('Not quite. Undo, or start a fresh sheet.');
  }, [complete, solved]);

  const selectedBlock = selected ? blocks.find((b) => b.id === selected) ?? null : null;
  const rot = selected ? rots[selected] ?? 0 : 0;

  /** Keep the block on the paper. */
  const clamp = useCallback(
    (a: Anchor, blockId: string, r: number): Anchor => {
      const block = blocks.find((b) => b.id === blockId)!;
      const b = bounds(printedShape(block, r, rules));
      return {
        x: Math.max(0, Math.min(w - b.w, a.x)),
        y: Math.max(0, Math.min(h - b.h, a.y)),
      };
    },
    [blocks, rules, w, h],
  );

  const placeCells = useMemo(() => {
    if (!selectedBlock || !anchor) return null;
    return coverage(w, h, selectedBlock, { ...anchor, rot }, rules);
  }, [selectedBlock, anchor, rot, rules, w, h]);

  const hinted = hints.find((h) => h.level >= 1)?.blockId ?? null;
  const hintPlacement = hints.find((h) => h.level === 2)?.placement ?? null;
  const hintOrder = hints.find((h) => h.level === 3)?.order ?? null;

  const hintCells = useMemo(() => {
    if (!hinted || !hintPlacement || solved) return null;
    const block = blocks.find((b) => b.id === hinted);
    return block ? coverage(w, h, block, hintPlacement, rules) : null;
  }, [hinted, hintPlacement, solved, blocks, rules, w, h]);

  const ghostCells = useMemo(() => {
    const g = result?.ghost;
    if (!g || !g.placement || !solved) return null;
    const block = blocks.find((b) => b.id === g.blockId);
    return block ? coverage(w, h, block, g.placement, rules) : null;
  }, [result, solved, blocks, rules, w, h]);

  /** The outline of the Ghost Ink block: only the edges that face outside it. */
  const ghostEdges = useMemo(() => {
    if (!ghostCells) return null;
    const set = new Set(ghostCells);
    const edges: [number, number, number, number][] = [];
    for (const i of ghostCells) {
      const x = (i % w) * CELL;
      const y = Math.floor(i / w) * CELL;
      const cx = i % w;
      const cy = Math.floor(i / w);
      if (cy === 0 || !set.has(i - w)) edges.push([x, y, x + CELL, y]);
      if (cy === h - 1 || !set.has(i + w)) edges.push([x, y + CELL, x + CELL, y + CELL]);
      if (cx === 0 || !set.has(i - 1)) edges.push([x, y, x, y + CELL]);
      if (cx === w - 1 || !set.has(i + 1)) edges.push([x + CELL, y, x + CELL, y + CELL]);
    }
    return edges;
  }, [ghostCells, w, h]);

  const askHint = async () => {
    if (!onHint || hintBusy || solved || hintsUsed >= 3) return;
    const level = (hintsUsed + 1) as 1 | 2 | 3;
    setHintBusy(true);
    try {
      const h = await onHint(level);
      if (h) {
        setHints((list) => [...list.filter((x) => x.level !== h.level), h]);
        setHintsUsed(level);
        setNote(
          level === 1
            ? 'The marked block went down last.'
            : level === 2
              ? 'The pencil outline shows where it goes.'
              : 'Numbers show the press order.',
        );
      }
    } finally {
      setHintBusy(false);
    }
  };

  const select = (id: string) => {
    if (used.has(id) || solved) return;
    setSelected(id);
    setAnchor((a) => (a ? clamp(a, id, rots[id] ?? 0) : null));
  };

  const cellFromPoint = (clientX: number, clientY: number): Anchor | null => {
    const svg = paperRef.current;
    if (!svg) return null;
    const r = svg.getBoundingClientRect();
    if (clientX < r.left || clientX > r.right || clientY < r.top || clientY > r.bottom) return null;
    return {
      x: Math.min(w - 1, Math.floor(((clientX - r.left) / r.width) * w)),
      y: Math.min(h - 1, Math.floor(((clientY - r.top) / r.height) * h)),
    };
  };

  /** Centre the block on the cell under the finger. */
  const anchorForCell = (cell: Anchor, blockId: string, r: number): Anchor => {
    const block = blocks.find((b) => b.id === blockId)!;
    const b = bounds(printedShape(block, r, rules));
    return clamp({ x: cell.x - Math.floor((b.w - 1) / 2), y: cell.y - Math.floor((b.h - 1) / 2) }, blockId, r);
  };

  // Dragging a block from the tray onto the paper.
  useEffect(() => {
    if (!dragging || !selected) return;
    const move = (e: PointerEvent) => {
      const cell = cellFromPoint(e.clientX, e.clientY);
      if (cell) setAnchor(anchorForCell(cell, selected, rots[selected] ?? 0));
    };
    const up = () => setDragging(false);
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', up);
    return () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', up);
    };
    // cellFromPoint/anchorForCell only read refs and stable props
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dragging, selected, rots]);

  const onTrayPointerDown = (id: string) => (e: ReactPointerEvent) => {
    if (used.has(id) || solved) return;
    e.preventDefault();
    select(id);
    setDragging(true);
  };

  const onPaperPointerDown = (e: ReactPointerEvent<SVGSVGElement>) => {
    if (!selected) {
      setNote('Pick a block from the tray first.');
      return;
    }
    const cell = cellFromPoint(e.clientX, e.clientY);
    if (cell) setAnchor(anchorForCell(cell, selected, rot));
    setDragging(true);
  };

  const doRotate = () => {
    if (!selected || !rules.rotation) return;
    const r = (rot + 1) % 4;
    setRots((m) => ({ ...m, [selected]: r }));
    setAnchor((a) => (a ? clamp(a, selected, r) : null));
  };

  const doPress = () => {
    if (!selected || !anchor || used.has(selected)) return;
    const press: Press = { blockId: selected, x: anchor.x, y: anchor.y, rot: rules.rotation ? rot : 0 };
    setStack((s) => [...s, press]);
    setActions((a) => [...a, { t: 'press', ...press }]);
    setPresses((n) => n + 1);
    setSelected(null);
    setAnchor(null);
    setPressing(true);
    window.setTimeout(() => setPressing(false), 200);
    if (presses === 0 && firstVisit) {
      setNote(COVER_NOTE);
      writeSeen();
      window.setTimeout(() => setNote((n) => (n === COVER_NOTE ? '' : n)), 3000);
    } else {
      setNote('');
    }
  };

  const doUndo = () => {
    if (!stack.length || solved) return;
    setStack((s) => s.slice(0, -1));
    setActions((a) => [...a, { t: 'undo' }]);
    setNote('');
  };

  const doFresh = () => {
    if (!stack.length || solved) return;
    setStack([]);
    setActions((a) => [...a, { t: 'fresh' }]);
    setSelected(null);
    setAnchor(null);
    setNote('Fresh sheet. Your press count stays.');
  };

  const onKeyDown = (e: ReactKeyboardEvent) => {
    if (solved) return;
    const k = e.key;
    if (/^[1-9]$/.test(k)) {
      const b = blocks[Number(k) - 1];
      if (b) select(b.id);
    } else if (k.startsWith('Arrow') && selected) {
      e.preventDefault();
      const a = anchor ?? { x: 0, y: 0 };
      const dx = k === 'ArrowLeft' ? -1 : k === 'ArrowRight' ? 1 : 0;
      const dy = k === 'ArrowUp' ? -1 : k === 'ArrowDown' ? 1 : 0;
      setAnchor(clamp({ x: a.x + dx, y: a.y + dy }, selected, rot));
    } else if (k === 'r' || k === 'R') {
      doRotate();
    } else if (k === ' ' || k === 'Enter') {
      e.preventDefault();
      doPress();
    } else if (k === 'z' || k === 'Z' || k === 'Backspace') {
      doUndo();
    }
  };

  const localGrade = solved ? proofGrade(presses, hintsUsed, par) : null;
  const shownGrade = result?.grade ?? localGrade;
  const ghost = result?.ghost ?? null;
  const ghostBlock = ghost ? blocks.find((b) => b.id === ghost.blockId) : undefined;
  const ghostLine =
    ghost && ghostBlock && ghost.total > 0
      ? ghost.total < 10
        ? ghost.truePosition === 1
          ? `${ghost.count === 1 ? 'One printer' : `${ghost.count} printers`} started with the ${INK_NAME[ghostBlock.ink]} block, and rightly so.`
          : `${ghost.count === 1 ? 'One printer' : `${ghost.count} printers`} started with the ${INK_NAME[ghostBlock.ink]} block. It went down ${ordinal(ghost.truePosition)}.`
        : ghost.truePosition === 1
          ? `${Math.round((ghost.count * 100) / ghost.total)}% started with the ${INK_NAME[ghostBlock.ink]} block, and they were right.`
          : `${Math.round((ghost.count * 100) / ghost.total)}% of printers pressed the ${INK_NAME[ghostBlock.ink]} block first. It went down ${ordinal(ghost.truePosition)}.`
      : null;

  return (
    <div className={`op-root${solved ? ' op-root-done' : ''}`} onKeyDown={onKeyDown}>
      <header className="op-header">
        <h1 className="op-title">
          Overprint<span className="op-day">{dayName}</span>
        </h1>
        <span className="op-count" aria-live="polite">
          Presses <strong>{presses + hintsUsed}</strong> · Par {par}
        </span>
      </header>

      <div className="op-proof-row">
        <span className="op-proof-label">Proof</span>
        <svg className="op-proof" viewBox={`0 0 ${w * CELL} ${h * CELL}`} role="img" aria-label="Today's proof, the print to match">
          <SheetDefs id="op-proof" />
          <InkLayer id="op-proof" w={w} h={h} cells={target} patterns={patterns} />
          {ghostEdges ? (
            <g className="op-ghost-outline" aria-hidden="true">
              {ghostEdges.map(([x1, y1, x2, y2]) => (
                <line key={`ge${x1},${y1},${x2},${y2}`} x1={x1} y1={y1} x2={x2} y2={y2} />
              ))}
            </g>
          ) : null}
        </svg>
        <button type="button" className="op-toggle" onClick={() => setPatterns((p) => !p)} aria-pressed={patterns}>
          {patterns ? 'Colours' : 'Patterns'}
        </button>
        {onHint && !solved && hintsUsed < 3 ? (
          <button type="button" className="op-toggle" onClick={() => void askHint()} disabled={hintBusy}>
            Hint +1
          </button>
        ) : null}
        {headerExtra}
      </div>

      {twists.length && !solved ? (
        <div className="op-twists" aria-label="Today's twists">
          {twists.map((t) => (
            <button key={t.key} type="button" className="op-twist" onClick={() => setNote(t.text)}>
              <span aria-hidden="true">{t.icon}</span> {t.label}
            </button>
          ))}
        </div>
      ) : null}

      <p className={`op-note${note ? '' : ' op-note-empty'}`} aria-live="polite">
        {note}
      </p>

      <div className="op-paper-wrap">
        <svg
          ref={paperRef}
          className={`op-paper ${pressing ? 'op-press-anim' : ''}`}
          viewBox={`0 0 ${w * CELL} ${h * CELL}`}
          role="application"
          aria-label={`Your sheet, ${w} by ${h}. ${stack.length} of ${blocks.length} blocks pressed.`}
          tabIndex={0}
          onPointerDown={onPaperPointerDown}
        >
          <SheetDefs id="op-paper" />
          <InkLayer id="op-paper" w={w} h={h} cells={sheet.print} patterns={patterns} />

          {/* Faint grid so placement is legible. */}
          <g stroke="rgba(91,85,80,0.12)" strokeWidth="0.25">
            {Array.from({ length: w + 1 }, (_, i) => (
              <line key={`v${i}`} x1={i * CELL} y1={0} x2={i * CELL} y2={h * CELL} />
            ))}
            {Array.from({ length: h + 1 }, (_, i) => (
              <line key={`h${i}`} x1={0} y1={i * CELL} x2={w * CELL} y2={i * CELL} />
            ))}
          </g>

          {/* Resist mask still on the paper. */}
          {!complete
            ? sheet.masked.map((m, i) =>
                m ? (
                  <rect
                    key={`m${i}`}
                    x={(i % w) * CELL}
                    y={Math.floor(i / w) * CELL}
                    width={CELL}
                    height={CELL}
                    fill="url(#op-paper-mask-hatch)"
                    stroke="var(--pencil)"
                    strokeWidth="0.3"
                  />
                ) : null,
              )
            : null}

          {/* Where the selected block will land: outline only, no ink preview. */}
          {placeCells
            ? placeCells.map((i) => (
                <rect
                  key={`g${i}`}
                  x={(i % w) * CELL + 0.8}
                  y={Math.floor(i / w) * CELL + 0.8}
                  width={CELL - 1.6}
                  height={CELL - 1.6}
                  fill="none"
                  stroke="var(--text)"
                  strokeWidth="0.7"
                  strokeDasharray="1.6 1.2"
                />
              ))
            : null}

          {/* Hint 2: where the last block goes, in pencil. */}
          {hintCells
            ? hintCells.map((i) => (
                <rect
                  key={`h${i}`}
                  x={(i % w) * CELL + 1.6}
                  y={Math.floor(i / w) * CELL + 1.6}
                  width={CELL - 3.2}
                  height={CELL - 3.2}
                  fill="none"
                  stroke="var(--ink-pink)"
                  strokeWidth="0.6"
                  strokeDasharray="0.8 1"
                />
              ))
            : null}

          {/* Pencil circles where the finished sheet differs from the proof. */}
          {diff.map((i) => (
            <circle
              key={`d${i}`}
              cx={(i % w) * CELL + CELL / 2}
              cy={Math.floor(i / w) * CELL + CELL / 2}
              r={CELL * 0.42}
              fill="none"
              stroke="var(--pencil)"
              strokeWidth="0.6"
              strokeDasharray="5 1"
            />
          ))}
        </svg>
      </div>

      <div className="op-tray" role="toolbar" aria-label="Blocks">
        {blocks.map((b, i) => (
          <button
            key={b.id}
            type="button"
            className={`op-block ${firstVisit && presses === 0 && i === 0 && !selected && !locked ? 'op-breathe' : ''} ${hinted === b.id && !solved ? 'op-hinted' : ''}`}
            aria-pressed={selected === b.id}
            aria-label={`${b.kind === 'mask' ? 'Resist mask' : `${INK_NAME[b.ink]} block`}, ${b.shape.length} cells${used.has(b.id) ? ', already pressed' : ''}`}
            disabled={used.has(b.id) || solved}
            onPointerDown={onTrayPointerDown(b.id)}
            onClick={() => select(b.id)}
          >
            <ShapeIcon
              shape={rotate(b.shape, rules.rotation ? rots[b.id] ?? 0 : 0)}
              ink={b.ink}
              mask={b.kind === 'mask'}
              patterns={patterns}
              idPrefix={`tray-${b.id}`}
            />
            {hintOrder && !solved ? <span className="op-order">{hintOrder.indexOf(b.id) + 1}</span> : null}
          </button>
        ))}
      </div>

      {solved ? (
        <div className="op-done" role="status">
          <div className="op-done-row">
            <span className="op-seal">{shownGrade ? GRADE_LABEL[shownGrade] : ''}</span>
            <span className="op-edition">
              {submitting && !result
                ? 'Pulling your print…'
                : result?.edition
                  ? `No. ${result.edition} of ${result.editions}`
                  : practice
                    ? 'Practice print'
                    : `${presses} presses · par ${par}`}
            </span>
          </div>
          {result ? (
            <div className="op-done-meta">
              {result.presses} presses{result.hintsUsed ? ` + ${result.hintsUsed} hint${result.hintsUsed > 1 ? 's' : ''}` : ''} · par{' '}
              {result.par}
              {result.streak > 1 ? ` · ${result.streak}-day streak` : ''}
            </div>
          ) : null}
          {ghostLine ? <div className="op-ghost-line">{ghostLine}</div> : null}
          {doneExtra}
        </div>
      ) : (
        <div className="op-actions">
          <button type="button" className="op-btn" onClick={doRotate} disabled={!rules.rotation || !selected}>
            Rotate
          </button>
          <button type="button" className="op-btn" onClick={doUndo} disabled={!stack.length}>
            Undo
          </button>
          <button type="button" className="op-btn" onClick={doFresh} disabled={!stack.length}>
            Fresh
          </button>
          <button type="button" className="op-btn op-btn-press" onClick={doPress} disabled={!selected || !anchor}>
            Press
          </button>
        </div>
      )}
      {rules.mirrorCarving ? <p className="op-sr">Today's blocks print as a mirror image of their carved face.</p> : null}
    </div>
  );
}
