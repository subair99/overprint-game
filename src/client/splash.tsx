import './index.css';
import './fonts';
import './press/press.css';

import { requestExpandedMode } from '@devvit/web/client';
import { StrictMode, useEffect, useState, type MouseEvent } from 'react';
import { createRoot } from 'react-dom/client';
import type { ErrorResponse, TodayResponse } from '../shared/api';
import type { ProofGrade } from '../shared/press';
import { CELL, InkLayer, SheetDefs } from './press/Sheet';

const GRADE_LABEL: Record<ProofGrade, string> = {
  clean: 'Clean Proof',
  artist: "Artist's Proof",
  working: 'Working Proof',
  studio: 'Studio Proof',
};

/** The post as it appears in the feed: today's proof, the edition so far, one button. Taps only. */
export const Splash = () => {
  const [data, setData] = useState<TodayResponse | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    fetch('/api/today')
      .then(async (res) => {
        const body = (await res.json()) as TodayResponse | ErrorResponse;
        if (!res.ok || body.type === 'error') throw new Error('load failed');
        setData(body);
      })
      .catch(() => setFailed(true));
  }, []);

  const open = (e: MouseEvent) => requestExpandedMode(e.nativeEvent, 'game');

  const p = data?.puzzle;
  const finished = data?.play.finished ?? false;

  return (
    <div className="op-splash">
      <div className="op-splash-proof">
        {p ? (
          <svg viewBox={`0 0 ${p.w * CELL} ${p.h * CELL}`} role="img" aria-label="Today's proof">
            <SheetDefs id="op-splash" />
            <InkLayer id="op-splash" w={p.w} h={p.h} cells={p.target} patterns={false} />
          </svg>
        ) : (
          <div className="op-splash-blank" aria-hidden="true" />
        )}
      </div>

      <div className="op-splash-text">
        <h1 className="op-splash-title">
          Overprint{data ? <span className="op-splash-no"> #{data.number}</span> : null}
        </h1>
        <p className="op-splash-day">{data ? data.dayName : failed ? 'A daily block-printing puzzle' : ' '}</p>
        <p className="op-splash-line">
          {data
            ? finished && data.play.grade
              ? `Your print: No. ${data.play.edition ?? '?'} · ${GRADE_LABEL[data.play.grade]}`
              : data.editions > 0
                ? `${data.editions} ${data.editions === 1 ? 'print' : 'prints'} pulled today`
                : 'Be the first to pull today’s print'
            : 'Read the print backwards. Later presses cover earlier ones.'}
        </p>
        {data && data.streak > 1 ? <p className="op-splash-streak">{data.streak}-day streak</p> : null}
        <button type="button" className="op-btn op-btn-press op-splash-btn" onClick={open}>
          {finished ? 'See your print' : 'Pull a print'}
        </button>
      </div>
    </div>
  );
};

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Splash />
  </StrictMode>,
);
