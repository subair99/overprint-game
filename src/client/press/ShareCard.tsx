import { useState } from 'react';

/** Copy text without relying on the async clipboard API, which some webviews block. */
function copyText(text: string): Promise<void> {
  if (navigator.clipboard?.writeText) {
    return navigator.clipboard.writeText(text).catch(() => legacyCopy(text));
  }
  return legacyCopy(text);
}

function legacyCopy(text: string): Promise<void> {
  const ta = document.createElement('textarea');
  ta.value = text;
  ta.setAttribute('readonly', '');
  ta.style.position = 'fixed';
  ta.style.opacity = '0';
  document.body.appendChild(ta);
  ta.select();
  const ok = document.execCommand('copy');
  ta.remove();
  return ok ? Promise.resolve() : Promise.reject(new Error('copy failed'));
}

export function ShareCard({
  lines,
  onPin,
  pinned = false,
}: {
  lines: string[];
  /** Already pinned on an earlier visit. */
  pinned?: boolean;
  /** Absent for practice prints: those can be copied but not pinned. */
  onPin?: () => Promise<string>;
}) {
  const [copied, setCopied] = useState<string | null>(null);
  const [pin, setPin] = useState<'idle' | 'busy' | 'done'>(pinned ? 'done' : 'idle');
  const [pinNote, setPinNote] = useState<string | null>(null);

  const copy = () => {
    copyText(lines.join('\n'))
      .then(() => setCopied('Copied'))
      .catch(() => setCopied('Select the card to copy it'));
    window.setTimeout(() => setCopied(null), 2200);
  };

  const pinIt = () => {
    if (!onPin || pin !== 'idle') return;
    setPin('busy');
    onPin()
      .then((note) => {
        setPin('done');
        setPinNote(note);
      })
      .catch((e: unknown) => {
        const msg = e instanceof Error ? e.message : 'Could not pin your print.';
        if (/already on the wall/i.test(msg)) {
          setPin('done');
          setPinNote('Already on the wall.');
        } else {
          setPin('idle');
          setPinNote(msg);
        }
      });
  };

  return (
    <section className="op-card" aria-label="Your result card">
      <pre className="op-card-text">{lines.join('\n')}</pre>
      <div className="op-card-actions">
        <button type="button" className="op-btn op-btn-small" onClick={copy}>
          {copied ?? 'Copy card'}
        </button>
        {onPin ? (
          <button type="button" className="op-btn op-btn-small op-btn-press" onClick={pinIt} disabled={pin !== 'idle'}>
            {pin === 'busy' ? 'Pinning…' : pin === 'done' ? 'On the wall' : 'Pin to wall'}
          </button>
        ) : null}
      </div>
      {pinNote ? <p className="op-card-note">{pinNote}</p> : null}
    </section>
  );
}
