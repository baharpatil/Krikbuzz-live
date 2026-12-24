import { useEffect } from 'react';
import { BookOpen, X } from 'lucide-react';

interface CricketGuideModalProps {
  onClose: () => void;
}

export function CricketGuideModal({ onClose }: CricketGuideModalProps) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="guide-title" onClick={onClose}>
      <div className="modal-card" style={{ maxWidth: 540 }} onClick={(e) => e.stopPropagation()}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
          <h2 id="guide-title" style={{ margin: 0, fontSize: '1.1rem', display: 'flex', alignItems: 'center', gap: 8 }}>
            <BookOpen size={18} color="var(--emerald-bright)" />
            Cricket 101 &amp; Live Match Guide
          </h2>
          <button type="button" className="btn btn-sm" onClick={onClose} aria-label="Close guide">
            <X size={16} />
          </button>
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 10, fontSize: '0.86rem', lineHeight: 1.5 }}>
          <div className="card" style={{ padding: 12, background: 'var(--surface-elevated)' }}>
            <strong>1. Reading the Scoreboard (`142/3 · 13.2 ov`)</strong>
            <p style={{ margin: '4px 0 0', color: 'var(--text-muted)' }}>
              <strong>142</strong> is total runs scored; <strong>3</strong> is wickets lost (10 wickets ends an innings).
              <strong> 13.2 overs</strong> means 13 full overs plus 2 legal balls (each over has 6 legal balls).
            </p>
          </div>

          <div className="card" style={{ padding: 12, background: 'var(--surface-elevated)' }}>
            <strong>2. Ball Colors &amp; Extras</strong>
            <p style={{ margin: '4px 0 0', color: 'var(--text-muted)' }}>
              <span style={{ color: 'var(--sky-text)', fontWeight: 700 }}>Blue (4)</span>: Ball bounced then crossed boundary.{' '}
              <span style={{ color: 'var(--amber-text)', fontWeight: 700 }}>Gold (6)</span>: Cleared boundary on the full.{' '}
              <span style={{ color: 'var(--crimson-text)', fontWeight: 700 }}>Red (W)</span>: Wicket!{' '}
              <span style={{ color: 'var(--violet-text)', fontWeight: 700 }}>Violet (wd / nb)</span>: Wide or No-Ball (+1 extra run, must re-bowl; a No-Ball gives a <strong>Free Hit</strong> next ball!).
            </p>
          </div>

          <div className="card" style={{ padding: 12, background: 'var(--surface-elevated)' }}>
            <strong>3. Run Rates (`CRR` &amp; `RRR`)</strong>
            <p style={{ margin: '4px 0 0', color: 'var(--text-muted)' }}>
              <strong>CRR</strong> (Current Run Rate) = average runs per over scored so far. During the 2nd innings chase,{' '}
              <strong>RRR</strong> (Required Run Rate) = runs per over needed from remaining balls to win.
            </p>
          </div>

          <div className="card" style={{ padding: 12, background: 'var(--surface-elevated)' }}>
            <strong>4. Predictions, Ask AI &amp; Offline Mode</strong>
            <p style={{ margin: '4px 0 0', color: 'var(--text-muted)' }}>
              Pick how many runs the next over will score (<strong>0–5</strong>, <strong>6–10</strong>, or <strong>11+</strong>) before its first ball bowls (+10 pts exact, +3 pts adjacent).
              Use <strong>Ask Match AI</strong> (text or mic) for strictly verified stats, and if your network drops, Krikbuzz catches up missed balls in exact sequence on reconnect!
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}
