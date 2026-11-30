import { useCallback, useEffect, useState, type ChangeEvent, type FormEvent } from 'react';
import type { ErrorResponse, TitlesResponse } from '../../shared/api';

const TITLE_MAX = 40;

async function call(path: string, body?: unknown): Promise<TitlesResponse> {
  const res = await fetch(path, {
    method: body === undefined ? 'GET' : 'POST',
    headers: body === undefined ? {} : { 'Content-Type': 'application/json' },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const data = (await res.json().catch(() => null)) as TitlesResponse | ErrorResponse | null;
  if (!res.ok || !data || data.type === 'error') {
    throw new Error((data as ErrorResponse | null)?.message ?? `HTTP ${res.status}`);
  }
  return data;
}

/**
 * The Title Council: name today's print, and give your ink to one title.
 * The title with the most ink at 00:00 UTC goes into the Press Report.
 */
export function Council({ day }: { day: string }) {
  const [board, setBoard] = useState<TitlesResponse | null>(null);
  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);

  useEffect(() => {
    call(`/api/titles?day=${day}`)
      .then(setBoard)
      .catch((e: unknown) => setNote(e instanceof Error ? e.message : 'The council is not sitting right now.'));
  }, [day]);

  const act = useCallback((path: string, body: unknown, after?: () => void) => {
    setBusy(true);
    setNote(null);
    call(path, body)
      .then((b) => {
        setBoard(b);
        after?.();
      })
      .catch((e: unknown) => setNote(e instanceof Error ? e.message : 'That didn’t work.'))
      .finally(() => setBusy(false));
  }, []);

  const propose = (e: FormEvent) => {
    e.preventDefault();
    if (!draft.trim()) return;
    act('/api/titles', { day, text: draft }, () => setDraft(''));
  };

  if (!board) {
    return note ? <p className="op-council-note">{note}</p> : null;
  }

  if (!board.open) {
    return (
      <section className="op-council" aria-label="Title Council">
        <h2 className="op-council-head">Title Council</h2>
        <p className="op-council-sub">
          {board.winner ? (
            <>
              The council named this print <strong>“{board.winner.text}”</strong>, proposed by u/{board.winner.by}.
            </>
          ) : (
            'The council has closed. No title won any ink.'
          )}
        </p>
      </section>
    );
  }

  return (
    <section className="op-council" aria-label="Title Council">
      <h2 className="op-council-head">Title Council</h2>
      <p className="op-council-sub">
        Name today’s print, or give your ink to a title. The one with the most ink at 00:00 UTC goes in the Press Report.
      </p>

      {board.canTake && !board.myTitle ? (
        <form className="op-council-form" onSubmit={propose}>
          <input
            className="op-council-input"
            value={draft}
            maxLength={TITLE_MAX}
            placeholder="A title for this print"
            aria-label="Your title for this print"
            onChange={(e: ChangeEvent<HTMLInputElement>) => setDraft(e.target.value)}
            disabled={busy}
          />
          <button type="submit" className="op-btn op-btn-small" disabled={busy || draft.trim().length < 3}>
            Propose
          </button>
        </form>
      ) : null}

      {board.titles.length === 0 ? (
        <p className="op-council-empty">No titles yet. Be the first to name it.</p>
      ) : (
        <ol className="op-council-list">
          {board.titles.map((t) => {
            const inked = board.myVote === t.id;
            return (
              <li key={t.id} className={`op-title-row${inked ? ' is-inked' : ''}`}>
                <span className="op-title-text">
                  “{t.text}”
                  <span className="op-title-by">u/{t.by}{t.mine ? ' · yours' : ''}</span>
                </span>
                <span className="op-title-votes" aria-label={`${t.votes} ink`}>
                  {t.votes}
                </span>
                {board.canTake && !t.mine ? (
                  <button
                    type="button"
                    className="op-ink-btn"
                    aria-pressed={inked}
                    aria-label={inked ? `Your ink is on “${t.text}”` : `Give your ink to “${t.text}”`}
                    disabled={busy || inked}
                    onClick={() => act('/api/titles/vote', { day, id: t.id })}
                  >
                    {inked ? '●' : '○'}
                  </button>
                ) : (
                  <span className="op-ink-btn op-ink-btn-off" aria-hidden="true" />
                )}
                {board.canModerate ? (
                  <button
                    type="button"
                    className="op-title-remove"
                    aria-label={`Remove “${t.text}”`}
                    disabled={busy}
                    onClick={() => act('/api/titles/remove', { day, id: t.id })}
                  >
                    ×
                  </button>
                ) : null}
              </li>
            );
          })}
        </ol>
      )}
      {board.total > board.titles.length ? (
        <p className="op-council-empty">Showing the top {board.titles.length} of {board.total} titles.</p>
      ) : null}
      {note ? <p className="op-council-note" role="alert">{note}</p> : null}
    </section>
  );
}
