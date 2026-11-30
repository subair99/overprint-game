/**
 * SVG drawing for paper, ink and blocks. One grid cell = 10 viewBox units.
 * Ink gets a grain filter and a slight per-colour offset (off-register), so
 * presses look stamped rather than filled.
 */
import type { ReactNode } from 'react';
import type { Ink, Shape } from '../../shared/press';

export const CELL = 10;

export const INK_FILL = ['none', 'var(--ink-pink)', 'var(--ink-teal)', 'var(--ink-yellow)', 'var(--ink-black)'];
export const INK_NAME = ['paper', 'pink', 'teal', 'yellow', 'black'];

/** Off-register offsets per ink, in viewBox units. */
const OFFSET: [number, number][] = [
  [0, 0],
  [0.5, -0.35],
  [-0.4, 0.4],
  [0.35, 0.5],
  [0, 0],
];

/** Hatch pattern id per ink, for pattern mode (colour is never the only signal). */
const PATTERN = ['', 'op-pat-dots', 'op-pat-diag', 'op-pat-cross', 'op-pat-solid'];

/** Shared <defs>: paper grain, ink grain and the pattern-mode hatches. Render once per SVG. */
export function SheetDefs({ id }: { id: string }) {
  return (
    <defs>
      <filter id={`${id}-paper`} x="0" y="0" width="100%" height="100%">
        <feTurbulence type="fractalNoise" baseFrequency="0.9" numOctaves="2" seed="7" result="noise" />
        <feColorMatrix in="noise" type="saturate" values="0" result="grey" />
        <feComponentTransfer in="grey" result="faint">
          <feFuncA type="linear" slope="0.08" />
        </feComponentTransfer>
        <feComposite in="faint" in2="SourceGraphic" operator="over" />
      </filter>
      <filter id={`${id}-ink`} x="-5%" y="-5%" width="110%" height="110%">
        <feTurbulence type="fractalNoise" baseFrequency="3.4" numOctaves="2" seed="3" result="speck" />
        <feColorMatrix
          in="speck"
          type="matrix"
          values="0 0 0 0 1  0 0 0 0 1  0 0 0 0 1  0 0 0 -1.5 1.78"
          result="mask"
        />
        <feComposite in="SourceGraphic" in2="mask" operator="in" />
      </filter>
      <pattern id={`${id}-op-pat-dots`} width="3" height="3" patternUnits="userSpaceOnUse">
        <circle cx="1.5" cy="1.5" r="0.55" fill="rgba(36,33,31,0.55)" />
      </pattern>
      <pattern id={`${id}-op-pat-diag`} width="3" height="3" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
        <line x1="0" y1="0" x2="0" y2="3" stroke="rgba(36,33,31,0.5)" strokeWidth="0.7" />
      </pattern>
      <pattern id={`${id}-op-pat-cross`} width="3" height="3" patternUnits="userSpaceOnUse">
        <path d="M0 1.5H3M1.5 0V3" stroke="rgba(36,33,31,0.5)" strokeWidth="0.5" />
      </pattern>
      <pattern id={`${id}-op-pat-solid`} width="3" height="3" patternUnits="userSpaceOnUse">
        <line x1="0" y1="0" x2="3" y2="3" stroke="rgba(243,238,227,0.55)" strokeWidth="0.5" />
      </pattern>
      <pattern id={`${id}-mask-hatch`} width="2.5" height="2.5" patternUnits="userSpaceOnUse" patternTransform="rotate(-45)">
        <line x1="0" y1="0" x2="0" y2="2.5" stroke="rgba(91,85,80,0.45)" strokeWidth="0.45" />
      </pattern>
    </defs>
  );
}

/** Paper with inked cells drawn over it. */
export function InkLayer({
  id,
  w,
  h,
  cells,
  patterns,
}: {
  id: string;
  w: number;
  h: number;
  cells: Ink[];
  patterns: boolean;
}) {
  const byInk: ReactNode[][] = [[], [], [], [], []];
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const ink = cells[y * w + x];
      if (!ink) continue;
      byInk[ink]?.push(<rect key={`${x},${y}`} x={x * CELL} y={y * CELL} width={CELL + 0.05} height={CELL + 0.05} />);
    }
  }
  return (
    <>
      <rect width={w * CELL} height={h * CELL} fill="var(--paper)" filter={`url(#${id}-paper)`} />
      {byInk.map((rects, ink) =>
        rects.length ? (
          <g key={ink} transform={`translate(${OFFSET[ink]?.[0] ?? 0} ${OFFSET[ink]?.[1] ?? 0})`}>
            <g fill={INK_FILL[ink]} filter={`url(#${id}-ink)`} style={{ mixBlendMode: 'multiply' }}>
              {rects}
            </g>
            {patterns ? <g fill={`url(#${id}-${PATTERN[ink]})`}>{rects}</g> : null}
          </g>
        ) : null,
      )}
    </>
  );
}

/** A small, standalone drawing of a shape (used in the tray). */
export function ShapeIcon({
  shape,
  ink,
  mask,
  size = 11,
  patterns,
  idPrefix,
}: {
  shape: Shape;
  ink: Ink;
  mask: boolean;
  size?: number;
  patterns: boolean;
  idPrefix: string;
}) {
  let w = 0;
  let h = 0;
  for (const c of shape) {
    w = Math.max(w, c.x + 1);
    h = Math.max(h, c.y + 1);
  }
  const id = `${idPrefix}-icon`;
  return (
    <svg
      width={Math.max(w, 3) * size + 2}
      height={Math.max(h, 3) * size + 2}
      viewBox={`-1 -1 ${Math.max(w, 3) * CELL + 2} ${Math.max(h, 3) * CELL + 2}`}
      aria-hidden="true"
    >
      <SheetDefs id={id} />
      <g transform={`translate(${((Math.max(w, 3) - w) * CELL) / 2} ${((Math.max(h, 3) - h) * CELL) / 2})`}>
        {shape.map((c) =>
          mask ? (
            <g key={`${c.x},${c.y}`}>
              <rect
                x={c.x * CELL}
                y={c.y * CELL}
                width={CELL}
                height={CELL}
                fill="var(--paper)"
                stroke="var(--pencil)"
                strokeWidth="0.8"
                strokeDasharray="2 1.5"
              />
              <rect x={c.x * CELL} y={c.y * CELL} width={CELL} height={CELL} fill={`url(#${id}-mask-hatch)`} />
            </g>
          ) : (
            <g key={`${c.x},${c.y}`}>
              <rect
                x={c.x * CELL + 0.3}
                y={c.y * CELL + 0.3}
                width={CELL - 0.6}
                height={CELL - 0.6}
                fill={INK_FILL[ink]}
                filter={`url(#${id}-ink)`}
              />
              {patterns ? (
                <rect
                  x={c.x * CELL + 0.3}
                  y={c.y * CELL + 0.3}
                  width={CELL - 0.6}
                  height={CELL - 0.6}
                  fill={`url(#${id}-${PATTERN[ink]})`}
                />
              ) : null}
            </g>
          ),
        )}
      </g>
    </svg>
  );
}
