import './index.css';
import './fonts';
import { StrictMode, useCallback, useEffect, useMemo, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { solutionPresses, type Action, type Hint } from '../shared/press';
import type { ErrorResponse, HintResponse, PinResponse, SubmitResponse, TodayResponse } from '../shared/api';
import { resultCard } from '../shared/card';
import { Archive } from './press/Archive';
import { Council } from './press/Council';
import { ShareCard } from './press/ShareCard';
import { PressTable, type PrintResult } from './press/PressTable';
import './press/press.css';

/**
 * The expanded game view. Today's proof comes from the server (/api/today);
 * finished prints are replayed and recorded there (/api/submit).
 * Days other than the post's own are practice: playable, never scored.
 */

async function call<T>(path: string, body?: unknown): Promise<T> {
  const res = await fetch(path, {
    method: body === undefined ? 'GET' : 'POST',
    headers: body === undefined ? {} : { 'Content-Type': 'application/json' },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const data = (await res.json().catch(() => null)) as T | ErrorResponse | null;
  if (!res.ok || !data || (data as ErrorResponse).type === 'error') {
    throw new Error((data as ErrorResponse | null)?.message ?? `HTTP ${res.status}`);
  }
  return data as T;
}

function App() {
  const [view, setView] = useState<string | null>(null);
  const [data, setData] = useState<TodayResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<PrintResult | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [archiveOpen, setArchiveOpen] = useState(false);

  useEffect(() => {
    let cancelled = false;
    call<TodayResponse>(`/api/today${view ? `?day=${view}` : ''}`)
      .then((d) => {
        if (cancelled) return;
        setData(d);
        setResult(
          d.play.finished && d.play.grade
            ? {
                grade: d.play.grade,
                presses: d.play.presses,
                hintsUsed: d.play.hintsUsed,
                par: d.puzzle.par,
                edition: d.play.edition,
                editions: d.editions,
                streak: d.streak,
                ghost: d.ghost,
              }
            : null,
        );
      })
      .catch((e: unknown) => {
        if (cancelled) return;
        setError(e instanceof Error ? e.message : 'Could not load the press.');
        if (view) setView(null);
      });
    return () => {
      cancelled = true;
    };
  }, [view]);

  const onSolved = useCallback(
    (actions: Action[]) => {
      if (!data) return;
      setSubmitting(true);
      call<SubmitResponse>('/api/submit', { day: data.day, actions })
        .then((r) =>
          setResult({
            grade: r.grade,
            presses: r.presses,
            hintsUsed: r.hintsUsed,
            par: r.par,
            edition: r.edition,
            editions: r.editions,
            streak: r.streak,
            ghost: r.ghost,
          }),
        )
        .catch((e: unknown) => setError(e instanceof Error ? e.message : 'Could not record your print.'))
        .finally(() => setSubmitting(false));
    },
    [data],
  );

  const onHint = useCallback(
    async (level: 1 | 2 | 3): Promise<Hint | null> => {
      if (!data) return null;
      try {
        const r = await call<HintResponse>('/api/hint', { day: data.day, level });
        return r.hint;
      } catch (e) {
        setError(e instanceof Error ? e.message : 'No hint right now.');
        return null;
      }
    },
    [data],
  );

  /** Switch to another day (or back to today), clearing any old error. */
  const go = useCallback((day: string | null) => {
    setError(null);
    setView(day);
  }, []);

  const onPin = useCallback(async (): Promise<string> => {
    if (!data) throw new Error('Nothing to pin yet.');
    const r = await call<PinResponse>('/api/pin', { day: data.day });
    return r.asUser ? 'Pinned to the post’s comments.' : 'Pinned to the comments by the press on your behalf.';
  }, [data]);

  const restore = useMemo(
    () => (data?.play.finished && data.solution ? solutionPresses(data.solution) : undefined),
    [data],
  );

  if (!data) {
    return (
      <div className="op-root op-loading">
        <p>{error ?? 'Inking the press…'}</p>
      </div>
    );
  }

  const scored = Boolean(result?.edition) && !data.practice && Boolean(data.username);
  const doneExtra = result ? (
    <>
      <ShareCard
        lines={resultCard({ number: data.number, dayName: data.dayName, ...result })}
        pinned={data.pinned}
        {...(scored ? { onPin } : {})}
      />
      {scored ? <Council day={data.day} /> : null}
    </>
  ) : null;

  const nav = data.practice ? (
    <button type="button" className="op-toggle" onClick={() => go(null)}>
      Today
    </button>
  ) : (
    <button type="button" className="op-toggle" onClick={() => setArchiveOpen(true)}>
      Archive
    </button>
  );

  if (archiveOpen) {
    return (
      <Archive
        onClose={() => setArchiveOpen(false)}
        onOpen={(day) => {
          setArchiveOpen(false);
          go(day);
        }}
      />
    );
  }

  return (
    <>
      <PressTable
        key={`${data.day}:${data.practice ? 'p' : 's'}:${restore ? 'restored' : 'live'}`}
        puzzle={data.puzzle}
        dayName={`${data.dayName}${data.practice ? ' · practice' : ''}`}
        headerExtra={nav}
        onSolved={onSolved}
        onHint={onHint}
        initialStack={restore ?? []}
        initialPresses={data.play.presses}
        initialHints={data.play.hintsUsed}
        locked={Boolean(restore)}
        result={result}
        submitting={submitting}
        practice={data.practice}
        doneExtra={doneExtra}
        peoples={data.dayName === "The People's Proof"}
      />
      {error ? (
        <p className="op-error" role="alert">
          {error}
        </p>
      ) : null}
    </>
  );
}

const rootEl = document.getElementById('root') ?? document.body.appendChild(document.createElement('div'));
createRoot(rootEl).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
