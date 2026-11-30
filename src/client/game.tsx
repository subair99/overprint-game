import './index.css';
import { StrictMode, useMemo, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { WEEK, dailyPuzzle, weekdayOf } from '../shared/press';
import { PressTable } from './press/PressTable';

/**
 * Step 2: the board runs on its own. Today's proof is generated in the browser
 * from the shared engine; Step 4 moves this to the server (/api/today).
 */
const SHOW_DAY_PICKER = true; // set false before submission
const COMMUNITY = 'overprint_game_dev';

function todayKey(): string {
  return new Date().toISOString().slice(0, 10);
}

function shiftDay(key: string, days: number): string {
  const [y = 1970, m = 1, d = 1] = key.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d) + days * 86400000).toISOString().slice(0, 10);
}

function App() {
  const [day, setDay] = useState(todayKey);
  const generated = useMemo(() => dailyPuzzle(day, COMMUNITY), [day]);
  const spec = WEEK[weekdayOf(day)];

  const picker = SHOW_DAY_PICKER ? (
    <span className="op-daypick">
      <button type="button" className="op-toggle" aria-label="Previous day" onClick={() => setDay((d) => shiftDay(d, -1))}>
        ‹
      </button>
      <button type="button" className="op-toggle" aria-label="Next day" onClick={() => setDay((d) => shiftDay(d, 1))}>
        ›
      </button>
    </span>
  ) : null;

  return (
    <PressTable
      puzzle={generated.puzzle}
      dayName={spec.name}
      headerExtra={picker}
      onSolved={(actions, presses) => console.log('solved', { day, presses, actions })}
    />
  );
}

const rootEl = document.getElementById('root') ?? document.body.appendChild(document.createElement('div'));
createRoot(rootEl).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
