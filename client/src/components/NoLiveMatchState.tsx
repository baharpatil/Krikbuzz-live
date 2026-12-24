import { CalendarClock, Play, Radio, Trophy } from 'lucide-react';
import { MatchRecord, PublicUser } from '../types';
import { KrikkuMascot } from './KrikkuMascot';

interface NoLiveMatchStateProps {
  mode: 'empty-filter' | 'upcoming-match' | 'all-paused';
  selectedMatch?: MatchRecord | null;
  allMatches: MatchRecord[];
  user: PublicUser | null;
  onSelectMatch: (matchId: string) => void;
  onResetFilter: () => void;
  onStartMatchLive?: (matchId: string) => Promise<void>;
}

export function NoLiveMatchState({
  mode,
  selectedMatch,
  allMatches,
  user,
  onSelectMatch,
  onResetFilter,
  onStartMatchLive,
}: NoLiveMatchStateProps) {
  const demoMatch = allMatches.find((m) => m.id === 'demo');
  const upcomingMatches = allMatches.filter((m) => m.status === 'upcoming');
  const finishedMatches = allMatches.filter((m) => m.status === 'completed');

  return (
    <section className="card" style={{ textAlign: 'left', marginBottom: 14 }} aria-label="Match intermission pavilion">
      <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: 12 }}>
        <div>
          <span className="pill pill-warn" style={{ marginBottom: 8 }}>
            <CalendarClock size={14} aria-hidden="true" />
            {mode === 'upcoming-match'
              ? 'Upcoming Fixture · Pre-Match Pavilion'
              : mode === 'all-paused'
                ? 'Stumps / Match Break · No Active Ball Stream'
                : 'No Matches in This Filter'}
          </span>
          <h2 style={{ margin: '0 0 6px', fontSize: '1.25rem' }}>
            {mode === 'upcoming-match' && selectedMatch
              ? `${selectedMatch.teamA} vs ${selectedMatch.teamB}`
              : 'No Live Action Right This Second'}
          </h2>
          <p style={{ margin: 0, fontSize: '0.88rem', color: 'var(--text-muted)', maxWidth: 620 }}>
            {mode === 'upcoming-match' && selectedMatch
              ? `${selectedMatch.venue} · ${selectedMatch.format} · Scheduled ${
                  selectedMatch.scheduledAt
                    ? new Date(selectedMatch.scheduledAt).toLocaleString([], {
                        month: 'short',
                        day: 'numeric',
                        hour: '2-digit',
                        minute: '2-digit',
                      })
                    : 'Soon'
                }. You can still lock early over predictions or chat with fans before ball 1!`
              : 'Between matches or when the live stream is paused, you can browse upcoming fixtures, check past match highlights, or jump into the always-live demo match.'}
          </p>
        </div>

        <KrikkuMascot
          mood="sleeping"
          caption={mode === 'upcoming-match' ? 'Warming up before first ball!' : 'Resting between innings…'}
        />
      </div>

      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginTop: 14 }}>
        {demoMatch && selectedMatch?.id !== 'demo' && (
          <button
            type="button"
            className="btn btn-primary"
            onClick={() => {
              onResetFilter();
              onSelectMatch('demo');
            }}
          >
            <Radio size={15} />
            Watch Always-Live Demo Match
          </button>
        )}

        {mode === 'empty-filter' && (
          <button type="button" className="btn" onClick={onResetFilter}>
            Show All Matches ({allMatches.length})
          </button>
        )}

        {user?.role === 'admin' && selectedMatch && onStartMatchLive && (
          <button
            type="button"
            className="btn btn-amber"
            onClick={() => void onStartMatchLive(selectedMatch.id)}
          >
            <Play size={15} />
            Admin: Start Match Live Now
          </button>
        )}
      </div>

      {(upcomingMatches.length > 0 || finishedMatches.length > 0) && (
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))',
            gap: 10,
            marginTop: 16,
            paddingTop: 14,
            borderTop: '1px solid var(--border)',
          }}
        >
          {upcomingMatches.map((m) => (
            <div
              key={m.id}
              style={{
                padding: 12,
                borderRadius: 12,
                background: 'var(--surface-elevated)',
                border: '1px solid var(--border)',
              }}
            >
              <div style={{ fontSize: '0.72rem', color: 'var(--amber-text)', fontWeight: 700, marginBottom: 4 }}>
                UPCOMING · {m.format}
              </div>
              <div style={{ fontWeight: 700, fontSize: '0.92rem' }}>
                {m.teamA} vs {m.teamB}
              </div>
              <div style={{ fontSize: '0.78rem', color: 'var(--text-muted)', marginTop: 3 }}>{m.venue}</div>
              <button
                type="button"
                className="btn btn-sm"
                style={{ marginTop: 8 }}
                onClick={() => onSelectMatch(m.id)}
              >
                Open Match Room
              </button>
            </div>
          ))}

          {finishedMatches.map((m) => (
            <div
              key={m.id}
              style={{
                padding: 12,
                borderRadius: 12,
                background: 'var(--surface-elevated)',
                border: '1px solid var(--border)',
              }}
            >
              <div style={{ fontSize: '0.72rem', color: 'var(--emerald-bright)', fontWeight: 700, marginBottom: 4, display: 'flex', alignItems: 'center', gap: 4 }}>
                <Trophy size={12} /> FINISHED · {m.format}
              </div>
              <div style={{ fontWeight: 700, fontSize: '0.92rem' }}>
                {m.teamA} vs {m.teamB}
              </div>
              <div style={{ fontSize: '0.8rem', color: 'var(--amber-text)', marginTop: 3 }}>
                {m.scorecard.resultText ?? `${m.scorecard.runs}/${m.scorecard.wickets} (${m.scorecard.overs})`}
              </div>
              <button
                type="button"
                className="btn btn-sm"
                style={{ marginTop: 8 }}
                onClick={() => onSelectMatch(m.id)}
              >
                Inspect Scorecard
              </button>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
