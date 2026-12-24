import { Sparkles } from 'lucide-react';
import { InningsSummaryRecord } from '../types';

interface InningsSummaryCardProps {
  summaries: InningsSummaryRecord[];
}

export function InningsSummaryCard({ summaries }: InningsSummaryCardProps) {
  if (summaries.length === 0) return null;

  return (
    <section className="card" style={{ borderColor: 'rgba(245, 158, 11, 0.35)' }} aria-label="AI Innings Summary">
      <h2 style={{ margin: '0 0 10px', fontSize: '1rem', display: 'flex', alignItems: 'center', gap: 6 }}>
        <Sparkles size={17} color="var(--amber)" aria-hidden="true" />
        AI Innings Summaries
      </h2>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        {summaries.map((s) => (
          <div
            key={s.id}
            style={{
              padding: 12,
              borderRadius: 12,
              background: 'var(--surface-elevated)',
              border: '1px solid var(--border)',
            }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 4 }}>
              <strong style={{ color: 'var(--amber)' }}>
                Innings {s.innings} · {s.battingTeam}
              </strong>
              <span className="tabular" style={{ fontSize: '0.82rem', fontWeight: 700 }}>{s.scoreText}</span>
            </div>
            <p style={{ margin: '4px 0 8px', fontSize: '0.86rem' }}>{s.summaryText}</p>
            <ul style={{ margin: 0, paddingLeft: 18, fontSize: '0.82rem', color: 'var(--text-muted)', display: 'flex', flexDirection: 'column', gap: 4 }}>
              {s.highlights.slice(0, 3).map((h, i) => (
                <li key={i}>{h}</li>
              ))}
            </ul>
          </div>
        ))}
      </div>
    </section>
  );
}
