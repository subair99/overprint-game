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
  type Press,
  type Puzzle,
} from '../../shared/press';
import { CELL, INK_NAME, InkLayer, SheetDefs, ShapeIcon } from './Sheet';
import './press.css';

export interface PressTableProps {
  puzzle: Puzzle;
  dayName: string;
  /** Called when the sheet matches the proof, with the full action log. */
  onSolved?: (actions: Action[], presses: number) => void;
  /** Optional extra control in the header (e.g. a dev day picker). */
  headerExtra?: ReactNode;
}

interface Anchor {
  x: number;
  y: number;
}

const SEEN_KEY = 'overprint:seen-table';
const COVER_NOTE = 'Later presses cover earlier ones.';

/** One line about today's twist, shown when the table opens. */
function twistNote(p: Puzzle): string {
  if (p.blocks.some((b) => b.kind === 'mask')) return 'The dashed block is a resist mask: it keeps later ink off.';
  if (p.rules.mirrorCarving) return 'Mirror Master: every block prints reversed.';
  if (p.rules.rotation) return 'Today you can rotate blocks.';
  if (p.blocks.some((b) => b.kind === 'ink' && b.shape.length < blockArea(b.shape)))
    return 'Cut-away cells let lower ink show through.';
  return '';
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

export function PressTable({ puzzle, dayName, onSolved, headerExtra }: PressTableProps) {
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

  const paperRef = useRef<SVGSVGElement | null>(null);
  const solvedReported = useRef(false);

  // Reset when the puzzle changes.
  useEffect(() => {
    setStack([]);
    setActions([]);
    setPresses(0);
    setSelected(null);
    setRots({});
    setAnchor(null);
    solvedReported.current = false;
    setNote(firstVisit ? 'Pick a block, place it on the paper, then press.' : twistNote(puzzle));
  }, [puzzle, firstVisit]);

  const sheet = useMemo(() => applyPresses(w, h, blocks, rules, stack), [w, h, blocks, rules, stack]);
  const used = useMemo(() => new Set(stack.map((p) => p.blockId)), [stack]);
  const complete = stack.length === blocks.length;
  const diff = useMemo(() => (complete ? compare(sheet.print, target).diff : []), [complete, sheet, target]);
  const solved = complete && diff.length === 0;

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

  const ghostCells = useMemo(() => {
    if (!selectedBlock || !anchor) return null;
    return coverage(w, h, selectedBlock, { ...anchor, rot }, rules);
  }, [selectedBlock, anchor, rot, rules, w, h]);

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

  const grade = solved ? proofGrade(presses, 0, par) : null;
  const gradeLabel = { clean: 'Clean Proof', artist: "Artist's Proof", working: 'Working Proof', studio: 'Studio Proof' };

  return (
    <div className="op-root" onKeyDown={onKeyDown}>
      <header className="op-header">
        <h1 className="op-title">
          Overprint<span className="op-day">{dayName}</span>
        </h1>
        <span className="op-count" aria-live="polite">
          Presses <strong>{presses}</strong> · Par {par}
        </span>
      </header>

      <div className="op-proof-row">
        <span className="op-proof-label">Proof</span>
        <svg className="op-proof" viewBox={`0 0 ${w * CELL} ${h * CELL}`} role="img" aria-label="Today's proof, the print to match">
          <SheetDefs id="op-proof" />
          <InkLayer id="op-proof" w={w} h={h} cells={target} patterns={patterns} />
        </svg>
        <button type="button" className="op-toggle" onClick={() => setPatterns((p) => !p)} aria-pressed={patterns}>
          {patterns ? 'Colours' : 'Patterns'}
        </button>
        {headerExtra}
      </div>

      <p className="op-note" aria-live="polite">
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
          {ghostCells
            ? ghostCells.map((i) => (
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
            className={`op-block ${firstVisit && presses === 0 && i === 0 && !selected ? 'op-breathe' : ''}`}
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
          </button>
        ))}
      </div>

      {solved ? (
        <div className="op-done" role="status">
          <span className="op-seal">{grade ? gradeLabel[grade] : ''}</span>
          <span>
            {presses} presses · par {par}
          </span>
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
