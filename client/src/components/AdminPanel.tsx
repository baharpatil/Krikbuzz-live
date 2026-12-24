import { FormEvent, useEffect, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  Download,
  FastForward,
  FileCode2,
  Pause,
  Play,
  PlusCircle,
  RefreshCw,
  RotateCcw,
  Shield,
  Sparkles,
  Trash2,
  Zap,
} from 'lucide-react';
import { api, ApiError } from '../lib/api';
import { DiagnosticsReport, MatchRecord } from '../types';

interface AdminPanelProps {
  match: MatchRecord;
  token: string;
  onSimulated: () => void;
  onMatchCreated: (created: MatchRecord) => void;
}

type AdminTab = 'director' | 'create' | 'ops';

export function AdminPanel({ match, token, onSimulated, onMatchCreated }: AdminPanelProps) {
  const [tab, setTab] = useState<AdminTab>('director');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);

  // Create match form state
  const [teamA, setTeamA] = useState('Mumbai Mavericks');
  const [teamB, setTeamB] = useState('Bengaluru Blasters');
  const [venue, setVenue] = useState('Wankhede Stadium, Mumbai');
  const [maxOvers, setMaxOvers] = useState(5);
  const [newStatus, setNewStatus] = useState<'live' | 'upcoming'>('live');

  // Server Ops & Diagnostics state
  const [report, setReport] = useState<DiagnosticsReport | null>(null);
  const [opsLoading, setOpsLoading] = useState(false);
  const [aiProbeResult, setAiProbeResult] = useState<{ ok: boolean; provider: string; detail: string; latencyMs: number } | null>(null);

  const loadDiagnostics = async () => {
    setOpsLoading(true);
    try {
      const res = await api.getDiagnostics(token);
      setReport(res);
    } catch (err) {
      setMsg(err instanceof ApiError ? err.message : 'Failed loading diagnostics');
    } finally {
      setOpsLoading(false);
    }
  };

  useEffect(() => {
    if (tab === 'ops') {
      void loadDiagnostics();
    }
  }, [tab]);

  const runSim = async (body: Record<string, unknown>, label: string) => {
    setBusy(true);
    setMsg(null);
    try {
      await api.simulate(match.id, body, token);
      setMsg(label);
      onSimulated();
    } catch (err) {
      setMsg(err instanceof ApiError ? err.message : 'Simulation failed');
    } finally {
      setBusy(false);
    }
  };

  const handleCreateMatch = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setMsg(null);
    try {
      const res = await api.createMatch(
        { teamA, teamB, venue, maxOvers, status: newStatus, simulatorRunning: newStatus === 'live' },
        token,
      );
      setMsg(`Created "${res.match.title}" (${res.match.status})`);
      onMatchCreated(res.match);
      setTab('director');
    } catch (err) {
      setMsg(err instanceof ApiError ? err.message : 'Could not create match');
    } finally {
      setBusy(false);
    }
  };

  const handleTestAi = async () => {
    setOpsLoading(true);
    try {
      const probe = await api.testDiagnosticsAi(token);
      setAiProbeResult(probe);
      await loadDiagnostics();
    } catch (err) {
      setMsg(err instanceof ApiError ? err.message : 'AI test failed');
    } finally {
      setOpsLoading(false);
    }
  };

  const handleExportSnapshot = async () => {
    try {
      const data = await api.exportDiagnostics(token);
      const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `krikbuzz-snapshot-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')}.json`;
      a.click();
      URL.revokeObjectURL(url);
    } catch (err) {
      setMsg(err instanceof ApiError ? err.message : 'Export failed');
    }
  };

  return (
    <section className="card" style={{ borderColor: 'rgba(245, 158, 11, 0.42)' }} aria-label="Admin Match Director and Server Operations">
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8, marginBottom: 10 }}>
        <h2 style={{ margin: 0, fontSize: '0.98rem', display: 'flex', alignItems: 'center', gap: 6, color: 'var(--amber-text)' }}>
          <Shield size={16} aria-hidden="true" />
          Admin Director &amp; Server Ops
        </h2>

        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
          <button
            type="button"
            className={`btn btn-sm ${tab === 'director' ? 'btn-amber' : ''}`}
            onClick={() => setTab('director')}
          >
            <Zap size={13} /> Match Controls
          </button>
          <button
            type="button"
            className={`btn btn-sm ${tab === 'create' ? 'btn-amber' : ''}`}
            onClick={() => setTab('create')}
          >
            <PlusCircle size={13} /> New Match
          </button>
          <button
            type="button"
            className={`btn btn-sm ${tab === 'ops' ? 'btn-amber' : ''}`}
            onClick={() => setTab('ops')}
          >
            <Activity size={13} /> Server Health &amp; File Fixes
          </button>
        </div>
      </div>

      {tab === 'director' && (
        <div>
          <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 6 }}>
            <span className="pill" style={{ fontSize: '0.72rem' }}>
              Match: {match.id} ({match.status}) · Auto-Sim: {match.simulatorRunning ? 'Running' : 'Paused'}
            </span>
          </div>

          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 8 }}>
            {match.status === 'upcoming' && (
              <button
                type="button"
                className="btn btn-sm btn-primary"
                disabled={busy}
                onClick={() => void runSim({ action: 'start_match' }, 'Match is now LIVE!')}
              >
                <Play size={13} /> Start Match Live
              </button>
            )}
            <button type="button" className="btn btn-sm btn-primary" disabled={busy} onClick={() => void runSim({}, 'Bowled 1 ball')}>
              <Zap size={13} /> +1 Ball
            </button>
            <button type="button" className="btn btn-sm btn-amber" disabled={busy} onClick={() => void runSim({ action: 'over' }, 'Completed over')}>
              <FastForward size={13} /> Finish Over
            </button>
            <button
              type="button"
              className="btn btn-sm"
              disabled={busy}
              onClick={() =>
                void runSim(
                  { action: match.simulatorRunning ? 'pause' : 'resume' },
                  match.simulatorRunning ? 'Auto-sim paused' : 'Auto-sim resumed',
                )
              }
            >
              {match.simulatorRunning ? <Pause size={13} /> : <Play size={13} />}
              {match.simulatorRunning ? 'Pause Auto' : 'Resume Auto'}
            </button>
            <button type="button" className="btn btn-sm" disabled={busy} onClick={() => void runSim({ batterRuns: 4 }, 'Forced FOUR!')}>
              Force 4
            </button>
            <button type="button" className="btn btn-sm" disabled={busy} onClick={() => void runSim({ batterRuns: 6 }, 'Forced SIX!')}>
              Force 6
            </button>
            <button type="button" className="btn btn-sm btn-danger" disabled={busy} onClick={() => void runSim({ isWicket: true, wicketType: 'bowled' }, 'Forced Wicket!')}>
              Force Wicket
            </button>
            <button type="button" className="btn btn-sm" disabled={busy} onClick={() => void runSim({ extraType: 'wide' }, 'Forced Wide')}>
              Wide
            </button>
            <button type="button" className="btn btn-sm" disabled={busy} onClick={() => void runSim({ extraType: 'noball', batterRuns: 1 }, 'Forced No-Ball (Free Hit next!)')}>
              No-Ball
            </button>
            <button type="button" className="btn btn-sm" disabled={busy} onClick={() => void runSim({ action: 'reset' }, 'Started new round')}>
              <RotateCcw size={13} /> New Round
            </button>
          </div>
        </div>
      )}

      {tab === 'create' && (
        <form onSubmit={(e) => void handleCreateMatch(e)} style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))', gap: 8 }}>
          <input className="input" value={teamA} onChange={(e) => setTeamA(e.target.value)} placeholder="Team A" required aria-label="Team A" />
          <input className="input" value={teamB} onChange={(e) => setTeamB(e.target.value)} placeholder="Team B" required aria-label="Team B" />
          <input className="input" value={venue} onChange={(e) => setVenue(e.target.value)} placeholder="Stadium Venue" required aria-label="Venue" />
          <select className="input" value={maxOvers} onChange={(e) => setMaxOvers(Number(e.target.value))} aria-label="Max overs">
            <option value={2}>2 Overs (Quick)</option>
            <option value={5}>5 Overs (Blast)</option>
            <option value={10}>10 Overs (T10)</option>
            <option value={20}>20 Overs (T20)</option>
          </select>
          <select className="input" value={newStatus} onChange={(e) => setNewStatus(e.target.value as 'live' | 'upcoming')} aria-label="Initial status">
            <option value="live">Go Live Immediately</option>
            <option value="upcoming">Schedule as Upcoming</option>
          </select>
          <button type="submit" className="btn btn-primary" disabled={busy}>
            <PlusCircle size={15} /> Create Match
          </button>
        </form>
      )}

      {tab === 'ops' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
            <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
              {report && (
                <span
                  className={`pill ${
                    report.overallStatus === 'healthy'
                      ? 'pill-live'
                      : report.overallStatus === 'attention'
                        ? 'pill-warn'
                        : 'pill-offline'
                  }`}
                >
                  {report.overallStatus === 'healthy' ? <CheckCircle2 size={14} /> : <AlertTriangle size={14} />}
                  Status: {report.overallStatus.toUpperCase()}
                </span>
              )}
              {report && (
                <span style={{ fontSize: '0.76rem', color: 'var(--text-muted)' }}>
                  Uptime {report.uptimeSeconds}s · {report.metrics.connectedWsClients} WS clients · RSS {report.memoryMb.rss}MB · Node {report.nodeVersion}
                </span>
              )}
            </div>

            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
              <button type="button" className="btn btn-sm" onClick={() => void loadDiagnostics()} disabled={opsLoading}>
                <RefreshCw size={13} /> Refresh
              </button>
              <button type="button" className="btn btn-sm btn-primary" onClick={() => void handleTestAi()} disabled={opsLoading}>
                <Sparkles size={13} /> Test AI Key
              </button>
              <button type="button" className="btn btn-sm" onClick={() => void handleExportSnapshot()}>
                <Download size={13} /> Export JSON
              </button>
            </div>
          </div>

          {aiProbeResult && (
            <div className={`alert ${aiProbeResult.ok ? 'alert-info' : 'alert-error'}`}>
              <span>
                <strong>AI Probe ({aiProbeResult.provider}, {aiProbeResult.latencyMs}ms):</strong> {aiProbeResult.detail}
              </span>
            </div>
          )}

          {report && (
            <>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(250px, 1fr))', gap: 8 }}>
                {report.checks.map((c) => (
                  <div
                    key={c.id}
                    style={{
                      padding: 10,
                      borderRadius: 11,
                      background: 'var(--surface-elevated)',
                      border: `1px solid ${
                        c.status === 'error'
                          ? 'rgba(239, 68, 68, 0.55)'
                          : c.status === 'warn'
                            ? 'rgba(245, 158, 11, 0.45)'
                            : 'var(--border)'
                      }`,
                    }}
                  >
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 4 }}>
                      <strong style={{ fontSize: '0.84rem' }}>{c.name}</strong>
                      <span
                        className="pill"
                        style={{
                          padding: '2px 7px',
                          fontSize: '0.68rem',
                          color: c.status === 'ok' ? 'var(--emerald-bright)' : c.status === 'warn' ? 'var(--amber-text)' : 'var(--crimson-text)',
                        }}
                      >
                        {c.status.toUpperCase()}
                      </span>
                    </div>
                    <div style={{ fontSize: '0.78rem', color: 'var(--text-muted)', lineHeight: 1.35 }}>{c.summary}</div>
                    <div style={{ marginTop: 6, fontSize: '0.72rem', color: 'var(--sky-text)', display: 'flex', alignItems: 'center', gap: 4 }}>
                      <FileCode2 size={12} /> File: <code>{c.fileToCheck}</code>
                    </div>
                    {c.suggestedFix && (
                      <div style={{ marginTop: 4, fontSize: '0.74rem', color: 'var(--amber-text)' }}>
                        Fix: {c.suggestedFix}
                      </div>
                    )}
                  </div>
                ))}
              </div>

              <div style={{ marginTop: 4 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
                  <strong style={{ fontSize: '0.85rem' }}>
                    Captured Runtime Errors &amp; Warnings ({report.recentErrors.length})
                  </strong>
                  {report.recentErrors.length > 0 && (
                    <button
                      type="button"
                      className="btn btn-sm"
                      onClick={() => void api.clearDiagnosticErrors(token).then(() => loadDiagnostics())}
                    >
                      <Trash2 size={12} /> Clear Log
                    </button>
                  )}
                </div>

                {report.recentErrors.length === 0 ? (
                  <div className="alert alert-info">
                    <CheckCircle2 size={15} />
                    <span>Zero runtime errors recorded this session! All subsystems are running cleanly.</span>
                  </div>
                ) : (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 6, maxHeight: 220, overflowY: 'auto' }}>
                    {report.recentErrors.map((err) => (
                      <div key={err.id} className={`alert ${err.severity === 'error' ? 'alert-error' : 'alert-warn'}`} style={{ flexDirection: 'column', gap: 4 }}>
                        <div style={{ display: 'flex', justifyContent: 'space-between', width: '100%', fontSize: '0.8rem' }}>
                          <strong>
                            [{err.category.toUpperCase()}] {err.message} (×{err.count})
                          </strong>
                          <span>{new Date(err.lastOccurredAt).toLocaleTimeString()}</span>
                        </div>
                        <div style={{ fontSize: '0.75rem' }}>
                          <strong>Go fix in file:</strong>{' '}
                          <code>
                            {err.sourceFile}
                            {err.line ? `:${err.line}` : ''}
                          </code>
                        </div>
                        <div style={{ fontSize: '0.75rem' }}>
                          <strong>How to fix:</strong> {err.suggestedFix}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </>
          )}
        </div>
      )}

      {msg && (
        <div style={{ marginTop: 8, fontSize: '0.78rem', color: 'var(--text-muted)' }}>
          {msg}
        </div>
      )}
    </section>
  );
}
