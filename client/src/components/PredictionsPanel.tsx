import { useEffect, useState } from 'react';
import { Award, Lock, Target } from 'lucide-react';
import { ApiError } from '../lib/api';
import { LeaderboardEntry, MatchRecord, PredictionBucket, PredictionRecord, PublicUser } from '../types';

interface PredictionsPanelProps {
  match: MatchRecord;
  user: PublicUser | null;
  token: string | null;
  leaderboard: LeaderboardEntry[];
  myPredictions: PredictionRecord[];
  onSubmitPrediction: (innings: 1 | 2, over: number, bucket: PredictionBucket) => Promise<void>;
  onOpenAuth: () => void;
}

const BUCKETS: Array<{ value: PredictionBucket; label: string; hint: string }> = [
  { value: '0-5', label: '0–5 Runs', hint: 'Tight / Wicket over' },
  { value: '6-10', label: '6–10 Runs', hint: 'Balanced over' },
  { value: '11+', label: '11+ Runs', hint: 'Big hitting over' },
];

export function PredictionsPanel({
  match,
  user,
  leaderboard,
  myPredictions,
  onSubmitPrediction,
  onOpenAuth,
}: PredictionsPanelProps) {
  const activeInnNum = match.currentInnings;
  const activeInn = activeInnNum === 1 ? match.scorecard.innings1 : (match.scorecard.innings2 ?? match.scorecard.innings1);

  const openOvers: Array<{ innings: 1 | 2; over: number }> = [];
  for (let o = 1; o <= match.maxOvers; o++) {
    if (!activeInn.startedOvers.includes(o) && !activeInn.completedOvers.includes(o) && match.status !== 'completed') {
      openOvers.push({ innings: activeInnNum, over: o });
    }
  }
  if (activeInnNum === 1 && !match.scorecard.innings2) {
    for (let o = 1; o <= match.maxOvers; o++) {
      openOvers.push({ innings: 2, over: o });
    }
  }

  const defaultTarget = openOvers[0] ?? { innings: activeInnNum, over: match.maxOvers };
  const [selectedKey, setSelectedKey] = useState(`${defaultTarget.innings}-${defaultTarget.over}`);
  const [submitting, setSubmitting] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'error' | 'info'; text: string } | null>(null);

  useEffect(() => {
    const stillValid = openOvers.some((o) => `${o.innings}-${o.over}` === selectedKey);
    if (!stillValid && openOvers[0]) {
      setSelectedKey(`${openOvers[0].innings}-${openOvers[0].over}`);
    }
  }, [match.latestSeq, match.currentInnings, match.currentRound]);

  const [selInnStr, selOverStr] = selectedKey.split('-');
  const selInnings = (Number(selInnStr) === 2 ? 2 : 1) as 1 | 2;
  const selOver = Number(selOverStr) || 1;
  const alreadyPredicted = myPredictions.find((p) => p.innings === selInnings && p.over === selOver);

  const handlePredict = async (bucket: PredictionBucket) => {
    if (!user) {
      onOpenAuth();
      return;
    }
    setFeedback(null);
    setSubmitting(true);
    try {
      await onSubmitPrediction(selInnings, selOver, bucket);
      setFeedback({ type: 'info', text: `Locked in "${bucket}" for Innings ${selInnings}, Over ${selOver}!` });
    } catch (err) {
      const msg = err instanceof ApiError ? err.message : 'Could not submit prediction';
      setFeedback({ type: 'error', text: msg });
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="panel-stack">
      <section className="card" aria-label="Over Run Predictions">
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
          <h2 style={{ margin: 0, fontSize: '1rem', display: 'flex', alignItems: 'center', gap: 6 }}>
            <Target size={17} color="var(--emerald-bright)" aria-hidden="true" />
            Predict Next Over
          </h2>
          <span style={{ fontSize: '0.75rem', color: 'var(--text-muted)' }}>
            Exact: +10 pts · Adjacent: +3 pts
          </span>
        </div>

        {openOvers.length === 0 ? (
          <div className="alert alert-warn">
            <Lock size={15} aria-hidden="true" />
            <span>All overs for this round are locked or completed. Next round starts shortly!</span>
          </div>
        ) : (
          <>
            <div style={{ display: 'flex', gap: 8, alignItems: 'center', marginBottom: 10 }}>
              <label htmlFor="over-select" style={{ fontSize: '0.82rem', color: 'var(--text-muted)' }}>
                Target Over:
              </label>
              <select
                id="over-select"
                className="input"
                style={{ width: 'auto', flex: 1, padding: '6px 10px' }}
                value={selectedKey}
                onChange={(e) => setSelectedKey(e.target.value)}
              >
                {openOvers.slice(0, 6).map((o) => (
                  <option key={`${o.innings}-${o.over}`} value={`${o.innings}-${o.over}`}>
                    Innings {o.innings} · Over {o.over} (Open)
                  </option>
                ))}
              </select>
            </div>

            {alreadyPredicted ? (
              <div className="alert alert-info">
                <Lock size={15} aria-hidden="true" />
                <span>
                  Predicted <strong>{alreadyPredicted.bucket}</strong> for Inn {selInnings} Over {selOver} (1 prediction per over).
                </span>
              </div>
            ) : (
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 8 }}>
                {BUCKETS.map((b) => (
                  <button
                    key={b.value}
                    type="button"
                    className="btn"
                    style={{ flexDirection: 'column', padding: '10px 6px' }}
                    disabled={submitting}
                    onClick={() => void handlePredict(b.value)}
                  >
                    <span style={{ fontWeight: 800, color: 'var(--emerald-bright)' }}>{b.label}</span>
                    <span style={{ fontSize: '0.7rem', color: 'var(--text-muted)', fontWeight: 500 }}>
                      {b.hint}
                    </span>
                  </button>
                ))}
              </div>
            )}

            {!user && (
              <p style={{ fontSize: '0.78rem', color: 'var(--text-muted)', marginTop: 8, marginBottom: 0 }}>
                Sign in to lock predictions and climb the live leaderboard.
              </p>
            )}
          </>
        )}

        {feedback && (
          <div className={`alert ${feedback.type === 'error' ? 'alert-error' : 'alert-info'}`} role="alert" style={{ marginTop: 10 }}>
            <span>{feedback.text}</span>
          </div>
        )}

        {myPredictions.length > 0 && (
          <div style={{ marginTop: 12, paddingTop: 10, borderTop: '1px solid var(--border)' }}>
            <div style={{ fontSize: '0.76rem', color: 'var(--text-muted)', marginBottom: 6 }}>Your Picks (Round #{match.currentRound})</div>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
              {myPredictions.map((p) => (
                <span key={p.id} className="pill" style={{ fontSize: '0.74rem' }}>
                  Inn{p.innings}·O{p.over}: <strong>{p.bucket}</strong>
                  {p.status === 'scored' ? (
                    <span style={{ color: (p.pointsAwarded ?? 0) > 0 ? 'var(--emerald-bright)' : 'var(--text-muted)' }}>
                      +{p.pointsAwarded} ({p.actualRuns}r)
                    </span>
                  ) : (
                    <span style={{ color: 'var(--amber)' }}>Pending</span>
                  )}
                </span>
              ))}
            </div>
          </div>
        )}
      </section>

      <section className="card" aria-label="Live Leaderboard">
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
          <h2 style={{ margin: 0, fontSize: '1rem', display: 'flex', alignItems: 'center', gap: 6 }}>
            <Award size={17} color="var(--amber)" aria-hidden="true" />
            Live Leaderboard
          </h2>
          <span style={{ fontSize: '0.74rem', color: 'var(--text-muted)' }}>Round #{match.currentRound}</span>
        </div>

        {leaderboard.length === 0 ? (
          <p style={{ margin: 0, fontSize: '0.86rem', color: 'var(--text-muted)' }}>
            No predictions placed yet this round — be the first!
          </p>
        ) : (
          <table className="data-table">
            <thead>
              <tr>
                <th>#</th>
                <th>Fan</th>
                <th>Picks</th>
                <th>Exact</th>
                <th>Pts</th>
              </tr>
            </thead>
            <tbody>
              {leaderboard.map((entry) => (
                <tr key={entry.userId}>
                  <td className="tabular" style={{ fontWeight: 700 }}>{entry.rank}</td>
                  <td>
                    {entry.name}
                    {user?.id === entry.userId && (
                      <span style={{ marginLeft: 6, fontSize: '0.7rem', color: 'var(--emerald-bright)' }}>(You)</span>
                    )}
                  </td>
                  <td className="tabular">{entry.predictionsCount}</td>
                  <td className="tabular">{entry.exactHits}</td>
                  <td className="tabular" style={{ fontWeight: 800, color: 'var(--emerald-bright)' }}>
                    {entry.points}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
    </div>
  );
}
