import { useEffect, useState } from 'react';
import type { ArchiveResponse, ErrorResponse } from '../../shared/api';
import { GRADE_LABEL } from '../../shared/card';
import { CELL, InkLayer, SheetDefs } from './Sheet';

/**
 * Earlier prints. Each one opens as practice: playable, hints allowed, never scored.
 * Your own grade from the day you played it is shown on the card.
 */
export function Archive({ onOpen, onClose }: { onOpen: (day: string) => void; onClose: () => void }) {
  const [data, setData] = useState<ArchiveResponse | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    fetch('/api/archive')
      .then(async (res) => {
        const body = (await res.json()) as ArchiveResponse | ErrorResponse;
        if (!res.ok || body.type === 'error') throw new Error(body.type === 'error' ? body.message : 'load failed');
        setData(body);
      })
      .catch((e: unknown) => setError(e instanceof Error ? e.message : 'The Archive is shut right now.'));
  }, []);

  return (
    <div className="op-root op-root-done op-archive">
      <header className="op-header">
        <h1 className="op-title">
          Overprint<span className="op-day">Archive</span>
        </h1>
        <button type="button" className="op-toggle" onClick={onClose}>
          Back to today
        </button>
      </header>
      <p className="op-archive-sub">Earlier prints, open for practice. Nothing here changes your score or streak.</p>

      {error ? <p className="op-error">{error}</p> : null}
      {!data && !error ? <p className="op-archive-sub">Fetching the flat files…</p> : null}
      {data && data.prints.length === 0 ? (
        <p className="op-archive-sub">Today is the first print. The Archive fills up from tomorrow.</p>
      ) : null}

      {data && data.prints.length > 0 ? (
        <ul className="op-archive-grid">
          {data.prints.map((p) => (
            <li key={p.day}>
              <button type="button" className="op-archive-card" onClick={() => onOpen(p.day)}>
                <svg viewBox={`0 0 ${p.w * CELL} ${p.h * CELL}`} aria-hidden="true">
                  <SheetDefs id={`ar-${p.day}`} />
                  <InkLayer id={`ar-${p.day}`} w={p.w} h={p.h} cells={p.target} patterns={false} />
                </svg>
                <span className="op-archive-no">#{p.number}</span>
                <span className="op-archive-name">{p.dayName}</span>
                {p.title ? <span className="op-archive-title">“{p.title}”</span> : null}
                <span className="op-archive-grade">{p.grade ? GRADE_LABEL[p.grade] : 'Not pulled'}</span>
              </button>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
