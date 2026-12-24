import { useEffect, useState } from 'react';
import { BarChart3, ChevronDown, ChevronUp, Flame, Trophy } from 'lucide-react';
import { InningsScorecard, MatchRecord } from '../types';
import { KrikkuMascot, MascotMood } from './KrikkuMascot';

export interface FloatingReaction {
  id: string;
  emoji: string;
  offsetRight: number;
}

interface ScoreboardProps {
  match: MatchRecord;
  isOffline: boolean;
  lastSyncedAt: string | null;
  reactions: FloatingReaction[];
  onSendReaction: (emoji: string) => void;
}

const CHEER_EMOJIS = ['👏', '🔥', '🏏', '🎉', '😱'];

function OverManhattanChart({ inn }: { inn: InningsScorecard }) {
  const entries = Object.entries(inn.overRuns).sort((a, b) => Number(a[0]) - Number(b[0]));
  if (entries.length === 0) return null;
  const maxRuns = Math.max(12, ...entries.map(([, r]) => r));

  return (
    <div style={{ marginTop: 10 }}>
      <div style={{ fontSize: '0.76rem', color: 'var(--text-muted)', marginBottom: 6, display: 'flex', alignItems: 'center', gap: 6 }}>
        <BarChart3 size={14} aria-hidden="true" />
        <span>Over-by-Over Runs ({inn.battingTeam})</span>
      </div>
      <div className="manhattan-wrap" role="img" aria-label={`Over-by-over run chart for ${inn.battingTeam}`}>
        {entries.map(([overNum, runs]) => {
          const pct = Math.max(8, Math.round((runs / maxRuns) * 100));
          return (
            <div key={overNum} className="manhattan-col" title={`Over ${overNum}: ${runs} runs`}>
              <span className="tabular" style={{ fontSize: '0.68rem', fontWeight: 700, color: 'var(--text)' }}>
                {runs}
              </span>
              <div
                className="manhattan-bar"
                style={{
                  height: `${pct}%`,
                  background:
                    runs >= 11
                      ? 'linear-gradient(180deg, #fbbf24, #d97706)'
                      : runs <= 5
                        ? 'linear-gradient(180deg, #38bdf8, #0284c7)'
                        : undefined,
                }}
              />
              <span className="tabular" style={{ fontSize: '0.66rem', color: 'var(--text-muted)' }}>
                O{overNum}
              </span>
            </div>
          );
        })}
      </div>
    </div>
  );
}

function InningsTable({ inn }: { inn: InningsScorecard }) {
  return (
    <div style={{ marginTop: 14 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
        <strong style={{ color: 'var(--emerald-bright)' }}>
          Innings {inn.innings}: {inn.battingTeam}
        </strong>
        <span className="tabular" style={{ fontWeight: 700 }}>
          {inn.runs}/{inn.wickets} ({inn.overs} ov · RR {inn.runRate})
        </span>
      </div>

      <OverManhattanChart inn={inn} />

      <div style={{ overflowX: 'auto', marginTop: 10 }}>
        <table className="data-table" aria-label={`${inn.battingTeam} batting scorecard`}>
          <thead>
            <tr>
              <th>Batter</th>
              <th>R</th>
              <th>B</th>
              <th>4s</th>
              <th>6s</th>
              <th>SR</th>
            </tr>
          </thead>
          <tbody>
            {inn.batsmen.map((b) => (
              <tr key={b.name}>
                <td>
                  <div style={{ fontWeight: 600 }}>
                    {b.name}
                    {!b.isOut && (b.name === inn.striker || b.name === inn.nonStriker) ? '*' : ''}
                  </div>
                  <div style={{ fontSize: '0.74rem', color: 'var(--text-muted)' }}>
                    {b.isOut ? b.dismissal : 'not out'}
                  </div>
                </td>
                <td className="tabular" style={{ fontWeight: 700 }}>{b.runs}</td>
                <td className="tabular">{b.balls}</td>
                <td className="tabular">{b.fours}</td>
                <td className="tabular">{b.sixes}</td>
                <td className="tabular">{b.strikeRate.toFixed(1)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div style={{ fontSize: '0.78rem', color: 'var(--text-muted)', marginTop: 6 }}>
        Extras: {inn.extras.total} (wd {inn.extras.wides}, nb {inn.extras.noBalls})
      </div>

      {inn.fallOfWickets.length > 0 && (
        <div style={{ fontSize: '0.76rem', color: 'var(--text-muted)', marginTop: 4 }}>
          Fall of Wickets:{' '}
          {inn.fallOfWickets.map((f) => `${f.wicket}-${f.runs} (${f.batter}, ${f.over})`).join(' · ')}
        </div>
      )}

      <div style={{ overflowX: 'auto', marginTop: 10 }}>
        <table className="data-table" aria-label={`${inn.bowlingTeam} bowling figures`}>
          <thead>
            <tr>
              <th>Bowler</th>
              <th>O</th>
              <th>M</th>
              <th>R</th>
              <th>W</th>
              <th>Econ</th>
            </tr>
          </thead>
          <tbody>
            {inn.bowlers.map((bw) => (
              <tr key={bw.name}>
                <td style={{ fontWeight: 600 }}>{bw.name}</td>
                <td className="tabular">{bw.overs}</td>
                <td className="tabular">{bw.maidens}</td>
                <td className="tabular">{bw.runsConceded}</td>
                <td className="tabular" style={{ fontWeight: 700, color: bw.wickets > 0 ? 'var(--amber)' : undefined }}>
                  {bw.wickets}
                </td>
                <td className="tabular">{bw.economy.toFixed(2)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

export function Scoreboard({
  match,
  isOffline,
  lastSyncedAt,
  reactions,
  onSendReaction,
}: ScoreboardProps) {
  const [expanded, setExpanded] = useState(false);
  const [flashClass, setFlashClass] = useState('');
  const [popKey, setPopKey] = useState(0);

  const sc = match.scorecard;
  const activeInn = sc.currentInnings === 1 ? sc.innings1 : (sc.innings2 ?? sc.innings1);
  const lastChip = sc.recentBalls[sc.recentBalls.length - 1];

  useEffect(() => {
    setPopKey((k) => k + 1);
    if (!lastChip) return;
    const nextFlash = lastChip.isWicket
      ? 'flash-wicket'
      : lastChip.label === '6'
        ? 'flash-six'
        : lastChip.label === '4'
          ? 'flash-four'
          : '';
    if (!nextFlash) return;
    setFlashClass(nextFlash);
    const timer = window.setTimeout(() => setFlashClass(''), 1400);
    return () => clearTimeout(timer);
  }, [match.latestSeq]);

  const strikerStat = activeInn.batsmen.find((b) => b.name === activeInn.striker);
  const nonStrikerStat = activeInn.batsmen.find((b) => b.name === activeInn.nonStriker);
  const bowlerStat = activeInn.bowlers.find((b) => b.name === activeInn.currentBowler);

  let mascotMood: MascotMood = 'live';
  if (match.status === 'upcoming') mascotMood = 'sleeping';
  else if (sc.resultText) mascotMood = 'celebrating';
  else if (lastChip?.isWicket) mascotMood = 'wicket';
  else if (lastChip?.label === '6') mascotMood = 'six';
  else if (lastChip?.label === '4') mascotMood = 'four';
  else if (sc.isFreeHit) mascotMood = 'freehit';
  else if (sc.requiredRunRate && sc.requiredRunRate >= 10) mascotMood = 'tense';

  const winBat = sc.winProbability?.battingTeam ?? 50;
  const winBowl = sc.winProbability?.bowlingTeam ?? 50;

  return (
    <section className={`scoreboard-hero ${flashClass}`} aria-label="Live Match Scoreboard">
      {reactions.length > 0 && (
        <div className="floating-reactions" aria-hidden="true">
          {reactions.map((r) => (
            <span key={r.id} className="floating-emoji" style={{ right: `${r.offsetRight}px` }}>
              {r.emoji}
            </span>
          ))}
        </div>
      )}

      {isOffline && (
        <div className="alert alert-warn" role="status" style={{ marginBottom: 12 }}>
          <span>
            Offline Pavilion — showing last cached scorecard
            {lastSyncedAt ? ` (synced ${new Date(lastSyncedAt).toLocaleTimeString()})` : ''}.
          </span>
        </div>
      )}

      <div className="score-top">
        <div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', marginBottom: 6 }}>
            <span className="pill" style={{ fontSize: '0.72rem' }}>{match.format}</span>
            <span className="pill" style={{ fontSize: '0.7rem', color: 'var(--text-muted)' }}>
              {match.id === 'demo' ? 'Always-Live Simulator' : 'Match Simulator'}
            </span>
            {sc.isFreeHit && (
              <span className="pill pill-warn" style={{ fontSize: '0.72rem' }}>
                <Flame size={12} aria-hidden="true" /> FREE HIT
              </span>
            )}
            <span style={{ fontSize: '0.8rem', color: 'var(--text-muted)' }}>
              {match.venue} · Round #{match.currentRound}
            </span>
          </div>

          <div style={{ fontSize: '0.96rem', fontWeight: 700, color: 'var(--emerald-bright)' }}>
            {sc.battingTeam} <span style={{ color: 'var(--text-muted)', fontWeight: 500 }}>vs {sc.bowlingTeam}</span>
          </div>

          <div className="score-main tabular" aria-live="polite">
            <span key={popKey} className="score-pop">
              {sc.runs}/{sc.wickets}
            </span>
            <span className="score-overs">
              ({sc.overs} / {sc.maxOvers} ov)
            </span>
          </div>

          {sc.target !== null && (
            <div style={{ marginTop: 6, fontSize: '0.85rem', color: 'var(--amber-text)', fontWeight: 600 }}>
              Target: {sc.target} · Need {Math.max(0, sc.target - sc.runs)} off{' '}
              {Math.max(0, sc.maxOvers * 6 - sc.legalBalls)} balls · RRR{' '}
              {(sc.requiredRunRate ?? 0).toFixed(2)}
            </div>
          )}

          {sc.resultText && (
            <div
              style={{
                marginTop: 8,
                display: 'inline-flex',
                alignItems: 'center',
                gap: 6,
                padding: '5px 10px',
                borderRadius: 9,
                background: 'rgba(245, 158, 11, 0.2)',
                color: 'var(--amber-text)',
                fontWeight: 700,
                fontSize: '0.85rem',
              }}
            >
              <Trophy size={15} aria-hidden="true" />
              {sc.resultText}
            </div>
          )}
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: 8 }}>
          <KrikkuMascot mood={mascotMood} />
          <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
            <div style={{ textAlign: 'right' }}>
              <div style={{ fontSize: '0.73rem', color: 'var(--text-muted)' }}>CRR</div>
              <div className="tabular" style={{ fontSize: '1.2rem', fontWeight: 800 }}>
                {sc.runRate.toFixed(2)}
              </div>
            </div>
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => setExpanded((v) => !v)}
              aria-expanded={expanded}
            >
              <span>{expanded ? 'Hide Scorecard' : 'Full Scorecard'}</span>
              {expanded ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
            </button>
          </div>
          {sc.innings2 && (
            <div style={{ fontSize: '0.76rem', color: 'var(--text-muted)' }}>
              1st Inn: {sc.innings1.battingTeam} {sc.innings1.runs}/{sc.innings1.wickets} ({sc.innings1.overs})
            </div>
          )}
        </div>
      </div>

      {/* Win Probability Momentum Bar */}
      {match.status !== 'upcoming' && (
        <div className="prob-bar-wrap" aria-label="Live Win Probability">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: 10, fontSize: '0.74rem', fontWeight: 600 }}>
            <span style={{ color: 'var(--emerald-bright)' }}>
              {sc.battingTeam}: <strong className="tabular">{winBat}%</strong>
            </span>
            <span style={{ color: 'var(--amber-text)', textAlign: 'right' }}>
              {sc.bowlingTeam}: <strong className="tabular">{winBowl}%</strong>
            </span>
          </div>
          <div className="prob-bar-track">
            <div className="prob-bar-fill" style={{ width: `${winBat}%` }} />
          </div>
          <div style={{ textAlign: 'center', fontSize: '0.67rem', color: 'var(--text-muted)', marginTop: 4 }}>
            Live Win Probability
          </div>
        </div>
      )}

      <div className="players-strip">
        <div className="mini-table">
          <div style={{ fontSize: '0.72rem', textTransform: 'uppercase', color: 'var(--text-muted)', letterSpacing: '0.06em' }}>
            Batting · Partnership {sc.partnership ? `${sc.partnership.runs} (${sc.partnership.balls})` : '0 (0)'}
          </div>
          {strikerStat && (
            <div className="mini-row">
              <span>
                <strong style={{ color: 'var(--emerald-bright)' }}>{strikerStat.name}*</strong>
              </span>
              <span className="tabular">
                <strong>{strikerStat.runs}</strong>({strikerStat.balls}) · {strikerStat.fours}×4 {strikerStat.sixes}×6 · SR {strikerStat.strikeRate}
              </span>
            </div>
          )}
          {nonStrikerStat && (
            <div className="mini-row" style={{ color: 'var(--text-muted)' }}>
              <span>{nonStrikerStat.name}</span>
              <span className="tabular">
                {nonStrikerStat.runs}({nonStrikerStat.balls}) · {nonStrikerStat.fours}×4 {nonStrikerStat.sixes}×6
              </span>
            </div>
          )}
        </div>

        <div className="mini-table">
          <div style={{ fontSize: '0.72rem', textTransform: 'uppercase', color: 'var(--text-muted)', letterSpacing: '0.06em' }}>
            Bowling · Seq #{match.latestSeq}
          </div>
          {bowlerStat && (
            <div className="mini-row">
              <strong>{bowlerStat.name}</strong>
              <span className="tabular">
                {bowlerStat.wickets}/{bowlerStat.runsConceded} ({bowlerStat.overs} ov · Econ {bowlerStat.economy.toFixed(2)})
              </span>
            </div>
          )}
          <div className="mini-row" style={{ color: 'var(--text-muted)', fontSize: '0.76rem', gap: 10 }}>
            <span>{sc.lastWicket ? `Last Wkt: ${sc.lastWicket}` : `Innings ${sc.currentInnings}`}</span>
            <span style={{ whiteSpace: 'nowrap', flexShrink: 0 }}>Extras: {activeInn.extras.total}</span>
          </div>
        </div>
      </div>

      <div className="balls-strip" aria-label="Recent deliveries">
        <span style={{ fontSize: '0.74rem', color: 'var(--text-muted)', marginRight: 4, whiteSpace: 'nowrap' }}>
          Recent:
        </span>
        {sc.recentBalls.length === 0 ? (
          <span style={{ fontSize: '0.78rem', color: 'var(--text-muted)' }}>Waiting for first ball…</span>
        ) : (
          sc.recentBalls.map((chip) => {
            const cls = chip.isWicket
              ? 'ball-dot wicket'
              : chip.extraType
                ? 'ball-dot extra'
                : chip.label === '6'
                  ? 'ball-dot six'
                  : chip.label === '4'
                    ? 'ball-dot four'
                    : 'ball-dot';
            return (
              <span key={chip.seq} className={cls} title={`Seq #${chip.seq} (${chip.overBall})`}>
                {chip.label}
              </span>
            );
          })
        )}
      </div>

      <div className="cheer-row">
        <span style={{ fontSize: '0.75rem', color: 'var(--text-muted)' }}>
          Tap to cheer with fans in the stands:
        </span>
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
          {CHEER_EMOJIS.map((emoji) => (
            <button
              key={emoji}
              type="button"
              className="cheer-btn"
              onClick={() => onSendReaction(emoji)}
              aria-label={`Send ${emoji} cheer`}
            >
              {emoji}
            </button>
          ))}
        </div>
      </div>

      {expanded && (
        <div style={{ marginTop: 12, paddingTop: 12, borderTop: '1px solid var(--border)' }}>
          <InningsTable inn={sc.innings1} />
          {sc.innings2 && <InningsTable inn={sc.innings2} />}
        </div>
      )}
    </section>
  );
}
