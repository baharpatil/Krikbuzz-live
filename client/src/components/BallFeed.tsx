import { useState } from 'react';
import { Sparkles } from 'lucide-react';
import { BallRecord } from '../types';

interface BallFeedProps {
  balls: BallRecord[];
  loading: boolean;
}

type FeedFilter = 'all' | 'boundaries' | 'wickets' | 'extras';

export function BallFeed({ balls, loading }: BallFeedProps) {
  const [filter, setFilter] = useState<FeedFilter>('all');

  const ordered = [...balls]
    .sort((a, b) => b.seq - a.seq)
    .filter((b) => {
      if (filter === 'boundaries') return b.batterRuns === 4 || b.batterRuns === 6;
      if (filter === 'wickets') return b.isWicket;
      if (filter === 'extras') return b.extraType !== null;
      return true;
    });

  return (
    <section className="card" aria-label="Ball by ball live commentary">
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8, marginBottom: 10 }}>
        <h2 style={{ margin: 0, fontSize: '1rem' }}>Ball-by-Ball Commentary</h2>
        <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
          {(['all', 'boundaries', 'wickets', 'extras'] as FeedFilter[]).map((f) => (
            <button
              key={f}
              type="button"
              className={`btn btn-sm ${filter === f ? 'btn-primary' : ''}`}
              onClick={() => setFilter(f)}
            >
              {f === 'all' ? 'All' : f === 'boundaries' ? '4s & 6s' : f === 'wickets' ? 'Wickets' : 'Extras'}
            </button>
          ))}
          <span className="pill" style={{ fontSize: '0.72rem' }}>
            {balls.length} synced
          </span>
        </div>
      </div>

      {loading && balls.length === 0 ? (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }} aria-busy="true">
          <div className="skeleton" style={{ height: 56 }} />
          <div className="skeleton" style={{ height: 56 }} />
          <div className="skeleton" style={{ height: 56 }} />
        </div>
      ) : ordered.length === 0 ? (
        <p style={{ color: 'var(--text-muted)', fontSize: '0.9rem', margin: '8px 0' }}>
          {balls.length === 0
            ? 'Waiting for the first ball to be bowled…'
            : `No ${filter} deliveries recorded in this round yet.`}
        </p>
      ) : (
        <div className="feed-list" role="feed" aria-label="Live ball feed">
          {ordered.map((ball) => {
            const isSix = ball.batterRuns === 6;
            const isFour = ball.batterRuns === 4;
            const badgeText = ball.isWicket
              ? 'W'
              : ball.extraType === 'wide'
                ? `${ball.runs}wd`
                : ball.extraType === 'noball'
                  ? `${ball.runs}nb`
                  : String(ball.runs);

            const dotClass = ball.isWicket
              ? 'ball-dot wicket'
              : ball.extraType
                ? 'ball-dot extra'
                : isSix
                  ? 'ball-dot six'
                  : isFour
                    ? 'ball-dot four'
                    : 'ball-dot';

            const cardClass = `ball-card ${ball.isWicket ? 'is-wicket' : isSix || isFour ? 'is-boundary' : ''}`;

            return (
              <article key={ball.seq} className={cardClass}>
                <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 4 }}>
                  <span className={dotClass}>{badgeText}</span>
                  <span className="tabular" style={{ fontSize: '0.72rem', color: 'var(--text-muted)' }}>
                    {ball.over - 1}.{ball.ballInOver}
                  </span>
                </div>

                <div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                    <span style={{ fontSize: '0.78rem', color: 'var(--text-muted)', fontWeight: 600 }}>
                      Inn {ball.innings} · {ball.bowler} to {ball.batter} · {ball.ballSpeedKph} kph
                    </span>
                    <span className="tabular" style={{ fontSize: '0.72rem', color: 'var(--text-muted)', display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                      {ball.commentarySource !== 'instant' && (
                        <span style={{ color: 'var(--emerald-bright)', display: 'inline-flex', alignItems: 'center', gap: 2 }}>
                          <Sparkles size={11} /> AI
                        </span>
                      )}
                      #{ball.seq}
                    </span>
                  </div>
                  <p style={{ margin: '4px 0 0', fontSize: '0.88rem', lineHeight: 1.42 }}>
                    {ball.commentary}
                  </p>
                </div>
              </article>
            );
          })}
        </div>
      )}
    </section>
  );
}
