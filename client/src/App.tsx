import { useCallback, useEffect, useRef, useState } from 'react';
import { Bot, MessageSquare, Radio, Target } from 'lucide-react';
import { AdminPanel } from './components/AdminPanel';
import { AskMatch } from './components/AskMatch';
import { AuthModal } from './components/AuthModal';
import { BallFeed } from './components/BallFeed';
import { CricketGuideModal } from './components/CricketGuideModal';
import { FanChat } from './components/FanChat';
import { AppTheme, Header } from './components/Header';
import { InningsSummaryCard } from './components/InningsSummaryCard';
import { InstallAppModal } from './components/InstallAppModal';
import { NoLiveMatchState } from './components/NoLiveMatchState';
import { PredictionsPanel } from './components/PredictionsPanel';
import { FloatingReaction, Scoreboard } from './components/Scoreboard';
import {
  api,
  getStoredAuth,
  loadOfflineSnapshot,
  saveOfflineSnapshot,
  setStoredAuth,
} from './lib/api';
import { subscribeWicketPush, triggerLocalWicketNotification } from './lib/push';
import { MatchWsClient, WsConnectionStatus, WsIncomingEvent } from './lib/wsClient';
import {
  BallRecord,
  ChatMessageRecord,
  InningsSummaryRecord,
  LeaderboardEntry,
  MatchRecord,
  PredictionBucket,
  PredictionRecord,
  PublicUser,
} from './types';

type MobileTab = 'feed' | 'predict' | 'chat' | 'ask';
type MatchFilter = 'all' | 'live' | 'upcoming' | 'completed';

const THEME_KEY = 'krikbuzz_theme_v1';

function getInitialTheme(): AppTheme {
  try {
    const saved = localStorage.getItem(THEME_KEY);
    if (saved === 'night' || saved === 'daylight' || saved === 'calm') return saved;
  } catch {
    // ignore
  }
  return 'night';
}

export function App() {
  const initialAuth = getStoredAuth();
  const [token, setToken] = useState<string | null>(initialAuth.token);
  const [user, setUser] = useState<PublicUser | null>(initialAuth.user);
  const [showAuthModal, setShowAuthModal] = useState(false);
  const [showGuideModal, setShowGuideModal] = useState(false);
  const [showInstallModal, setShowInstallModal] = useState(false);

  const [theme, setTheme] = useState<AppTheme>(getInitialTheme);
  const [deferredInstallPrompt, setDeferredInstallPrompt] = useState<any>(null);
  const [isStandalone, setIsStandalone] = useState(false);

  const [matches, setMatches] = useState<MatchRecord[]>([]);
  const [matchFilter, setMatchFilter] = useState<MatchFilter>('all');
  const [activeMatchId, setActiveMatchId] = useState('demo');
  const [match, setMatch] = useState<MatchRecord | null>(null);
  const [balls, setBalls] = useState<BallRecord[]>([]);
  const [chatMessages, setChatMessages] = useState<ChatMessageRecord[]>([]);
  const [leaderboard, setLeaderboard] = useState<LeaderboardEntry[]>([]);
  const [myPredictions, setMyPredictions] = useState<PredictionRecord[]>([]);
  const [inningsSummaries, setInningsSummaries] = useState<InningsSummaryRecord[]>([]);
  const [reactions, setReactions] = useState<FloatingReaction[]>([]);
  const [wicketToast, setWicketToast] = useState<{ title: string; body: string } | null>(null);
  const toastTimerRef = useRef<number | null>(null);

  const showAlertToast = useCallback((title: string, body: string) => {
    setWicketToast({ title, body });
    if (toastTimerRef.current !== null) clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => {
      setWicketToast(null);
      toastTimerRef.current = null;
    }, 4500);
  }, []);

  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [wsStatus, setWsStatus] = useState<WsConnectionStatus>('connecting');
  const [isOffline, setIsOffline] = useState(!navigator.onLine);
  const [lastSyncedAt, setLastSyncedAt] = useState<string | null>(null);
  const [pushEnabled, setPushEnabled] = useState(
    typeof Notification !== 'undefined' && Notification.permission === 'granted',
  );
  const [mobileTab, setMobileTab] = useState<MobileTab>('feed');

  const wsRef = useRef<MatchWsClient | null>(null);
  const pushEnabledRef = useRef(pushEnabled);
  pushEnabledRef.current = pushEnabled;
  const tokenRef = useRef(token);
  tokenRef.current = token;
  const initialSeqForWsRef = useRef(0);

  // Sync theme to <html data-theme="...">
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    try {
      localStorage.setItem(THEME_KEY, theme);
    } catch {
      // ignore
    }
  }, [theme]);

  // Capture PWA install prompt + standalone mode detection
  useEffect(() => {
    const standalone =
      window.matchMedia?.('(display-mode: standalone)')?.matches ||
      (window.navigator as any).standalone === true;
    setIsStandalone(Boolean(standalone));

    const onBeforeInstall = (e: Event) => {
      e.preventDefault();
      setDeferredInstallPrompt(e);
    };
    const onAppInstalled = () => {
      setDeferredInstallPrompt(null);
      setIsStandalone(true);
    };
    window.addEventListener('beforeinstallprompt', onBeforeInstall);
    window.addEventListener('appinstalled', onAppInstalled);
    return () => {
      window.removeEventListener('beforeinstallprompt', onBeforeInstall);
      window.removeEventListener('appinstalled', onAppInstalled);
    };
  }, []);

  useEffect(() => {
    const onOnline = () => setIsOffline(false);
    const onOffline = () => {
      setIsOffline(true);
      setWsStatus('offline');
    };
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, []);

  // Verify stored token on boot
  useEffect(() => {
    if (!token) return;
    api.me(token).then(
      (res) => setUser(res.user),
      () => {
        setToken(null);
        setUser(null);
        setStoredAuth(null, null);
      },
    );
  }, [token]);

  const spawnFloatingReaction = useCallback((emoji: string) => {
    const id = `${Date.now()}-${Math.random()}`;
    const offsetRight = Math.floor(Math.random() * 80);
    setReactions((prev) => [...prev.slice(-14), { id, emoji, offsetRight }]);
    window.setTimeout(() => {
      setReactions((prev) => prev.filter((r) => r.id !== id));
    }, 1500);
  }, []);

  const loadMatchData = useCallback(async (matchId: string) => {
    setLoading(true);
    setLoadError(null);
    try {
      const [listRes, matchRes, ballsRes, lbRes, chatRes] = await Promise.all([
        api.listMatches(),
        api.getMatch(matchId),
        api.getBalls(matchId, 0),
        api.getLeaderboard(matchId),
        api.getChat(matchId),
      ]);

      const roundBalls = ballsRes.balls.filter((b) => b.round === matchRes.match.currentRound);
      const visibleBalls = roundBalls.length > 0 ? roundBalls : ballsRes.balls;
      const maxBallSeq = visibleBalls.reduce((max, b) => Math.max(max, b.seq), 0);
      initialSeqForWsRef.current = Math.max(maxBallSeq, matchRes.match.latestSeq);

      setMatches(listRes.matches);
      setMatch(matchRes.match);
      setBalls(visibleBalls);
      setInningsSummaries(matchRes.inningsSummaries);
      setLeaderboard(lbRes.leaderboard);
      setChatMessages(chatRes.messages);
      setIsOffline(false);

      const now = new Date().toISOString();
      setLastSyncedAt(now);
      saveOfflineSnapshot({
        savedAt: now,
        match: matchRes.match,
        balls: visibleBalls,
        inningsSummaries: matchRes.inningsSummaries,
        leaderboard: lbRes.leaderboard,
      });
    } catch {
      const cached = loadOfflineSnapshot(matchId);
      if (cached) {
        setMatch(cached.match);
        setMatches((prev) => (prev.length > 0 ? prev : [cached.match]));
        setBalls(cached.balls);
        setInningsSummaries(cached.inningsSummaries);
        setLeaderboard(cached.leaderboard);
        setLastSyncedAt(cached.savedAt);
        setIsOffline(true);
        setWsStatus('offline');
      } else {
        setLoadError('Could not load live match data. Please check your connection and retry.');
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadMatchData(activeMatchId);
  }, [activeMatchId, loadMatchData]);

  useEffect(() => {
    if (!token || !activeMatchId) {
      setMyPredictions([]);
      return;
    }
    api.getMyPredictions(activeMatchId, token).then(
      (res) => setMyPredictions(res.predictions),
      () => {},
    );
  }, [token, activeMatchId, match?.currentRound]);

  const matchLoaded = Boolean(match);

  // WebSocket Subscription with Automatic Reconnect Replay (independent of auth token changes!)
  useEffect(() => {
    if (!matchLoaded) return;

    wsRef.current?.disconnect();
    const initialSeq = initialSeqForWsRef.current;

    const handleWsEvent = (evt: WsIncomingEvent) => {
      if (evt.type === 'match_created') {
        setMatches((prev) => (prev.some((m) => m.id === evt.match.id) ? prev : [...prev, evt.match]));
        return;
      }

      if (evt.type === 'match_updated') {
        setMatches((prev) => prev.map((m) => (m.id === evt.match.id ? evt.match : m)));
        if (evt.matchId === activeMatchId) {
          setMatch(evt.match);
        }
        return;
      }

      if (evt.matchId !== activeMatchId) return;

      if (evt.type === 'ball') {
        setMatch((prev) =>
          prev
            ? {
                ...prev,
                latestSeq: Math.max(prev.latestSeq, evt.seq),
                currentRound: evt.round,
                currentInnings: evt.scorecard.currentInnings,
                status: evt.scorecard.resultText ? 'completed' : 'live',
                scorecard: evt.scorecard,
              }
            : prev,
        );
        setMatches((prev) =>
          prev.map((m) =>
            m.id === activeMatchId
              ? {
                  ...m,
                  latestSeq: Math.max(m.latestSeq, evt.seq),
                  currentRound: evt.round,
                  currentInnings: evt.scorecard.currentInnings,
                  status: evt.scorecard.resultText ? 'completed' : 'live',
                  scorecard: evt.scorecard,
                }
              : m,
          ),
        );
        setBalls((prev) => {
          if (prev.some((b) => b.seq === evt.seq)) return prev;
          const sameRound = prev.filter((b) => b.round === evt.round);
          return [...sameRound, evt.ball].slice(-120);
        });

        setLastSyncedAt(new Date().toISOString());

        if (evt.ball.isWicket && !evt.replayed) {
          const title = `WICKET! ${evt.ball.batter} OUT`;
          const body = `${evt.ball.bowler} strikes · ${evt.scorecard.runs}/${evt.scorecard.wickets} (${evt.scorecard.overs})`;
          if (pushEnabledRef.current) {
            triggerLocalWicketNotification(title, body);
            showAlertToast(title, body);
          }
        }
      } else if (evt.type === 'commentary_update') {
        setBalls((prev) =>
          prev.map((b) =>
            b.seq === evt.seq
              ? { ...b, commentary: evt.commentary, commentarySource: evt.commentarySource }
              : b,
          ),
        );
      } else if (evt.type === 'chat') {
        setChatMessages((prev) => {
          if (prev.some((m) => m.id === evt.message.id)) return prev;
          return [...prev.slice(-79), evt.message];
        });
      } else if (evt.type === 'reaction') {
        spawnFloatingReaction(evt.emoji);
      } else if (evt.type === 'leaderboard') {
        setLeaderboard(evt.leaderboard);
        if (tokenRef.current) {
          api.getMyPredictions(activeMatchId, tokenRef.current).then(
            (res) => setMyPredictions(res.predictions),
            () => {},
          );
        }
      } else if (evt.type === 'innings_summary') {
        setInningsSummaries((prev) => {
          const filtered = prev.filter((s) => !(s.round === evt.summary.round && s.innings === evt.summary.innings));
          return [...filtered, evt.summary].sort((a, b) => a.innings - b.innings);
        });
      } else if (evt.type === 'match_reset') {
        setMatch(evt.match);
        setBalls([]);
        setInningsSummaries([]);
        setLeaderboard([]);
        setMyPredictions([]);
      }
    };

    const client = new MatchWsClient(activeMatchId, initialSeq, handleWsEvent, setWsStatus);
    wsRef.current = client;
    client.connect();

    return () => {
      client.disconnect();
    };
  }, [activeMatchId, matchLoaded, spawnFloatingReaction, showAlertToast]);

  // Keep offline snapshot fresh whenever match state updates
  useEffect(() => {
    if (!match || isOffline) return;
    saveOfflineSnapshot({
      savedAt: new Date().toISOString(),
      match,
      balls,
      inningsSummaries,
      leaderboard,
    });
  }, [match, balls, inningsSummaries, leaderboard, isOffline]);

  const handleEnablePush = async () => {
    const res = await subscribeWicketPush(activeMatchId, token);
    if (res.permission === 'granted') {
      setPushEnabled(true);
      triggerLocalWicketNotification('Krikbuzz Live Alerts Active', 'You will be notified immediately whenever a wicket falls!');
      showAlertToast('Wicket Alerts Active', 'Browser + in-app wicket notifications enabled!');
    } else {
      // Incognito windows or denied permissions still get in-app live wicket banners!
      setPushEnabled(true);
      showAlertToast(
        'In-App Wicket Alerts Active',
        res.permission === 'denied'
          ? 'Browser push is blocked (common in Incognito) — live in-app wicket banners are enabled instead!'
          : 'Live in-app wicket alerts are enabled for this session!',
      );
    }
  };

  const handleTriggerNativeInstall = async () => {
    if (!deferredInstallPrompt) return;
    deferredInstallPrompt.prompt();
    const choice = await deferredInstallPrompt.userChoice;
    if (choice?.outcome === 'accepted') {
      setDeferredInstallPrompt(null);
      setShowInstallModal(false);
    }
  };

  const handleAuthenticated = (newToken: string, newUser: PublicUser) => {
    setToken(newToken);
    setUser(newUser);
    setStoredAuth(newToken, newUser);
  };

  const handleLogout = () => {
    setToken(null);
    setUser(null);
    setMyPredictions([]);
    setStoredAuth(null, null);
  };

  const handleSubmitPrediction = async (innings: 1 | 2, over: number, bucket: PredictionBucket) => {
    if (!token) return;
    const res = await api.submitPrediction(activeMatchId, { innings, over, bucket }, token);
    setMyPredictions((prev) => [...prev, res.prediction]);
    const lb = await api.getLeaderboard(activeMatchId);
    setLeaderboard(lb.leaderboard);
  };

  const handleSendChat = async (text: string) => {
    if (!token) return;
    await api.sendChat(activeMatchId, text, token);
  };

  const handleSendReaction = (emoji: string) => {
    spawnFloatingReaction(emoji);
    void api.reactMatch(activeMatchId, emoji, token).catch(() => {});
  };

  const handleStartMatchLive = async (matchId: string) => {
    if (!token) return;
    const res = await api.simulate(matchId, { action: 'start_match' }, token);
    setMatch(res.match);
    setMatches((prev) => prev.map((m) => (m.id === res.match.id ? res.match : m)));
  };

  const filteredMatches = matches.filter((m) => {
    if (matchFilter === 'all') return true;
    return m.status === matchFilter;
  });

  const anyLiveRunning = matches.some((m) => m.status === 'live');
  const showEmptyFilterPavilion = matchFilter !== 'all' && filteredMatches.length === 0;
  const showUpcomingPavilion = match?.status === 'upcoming';
  const showAllPausedBanner = !anyLiveRunning && matches.length > 0 && match?.status !== 'upcoming';

  const activeRightTab = mobileTab === 'feed' ? 'predict' : mobileTab;

  return (
    <div className="app-shell">
      <Header
        wsStatus={wsStatus}
        user={user}
        pushEnabled={pushEnabled}
        theme={theme}
        isStandalone={isStandalone}
        onChangeTheme={setTheme}
        onEnablePush={() => void handleEnablePush()}
        onOpenInstall={() => setShowInstallModal(true)}
        onOpenGuide={() => setShowGuideModal(true)}
        onOpenAuth={() => setShowAuthModal(true)}
        onLogout={handleLogout}
      />

      {matches.length > 0 && (
        <div className="match-toolbar">
          <div className="match-bar" role="tablist" aria-label="Available matches">
            {filteredMatches.map((m) => (
              <button
                key={m.id}
                type="button"
                role="tab"
                aria-selected={m.id === activeMatchId}
                className={`match-chip ${m.id === activeMatchId ? 'active' : ''}`}
                onClick={() => setActiveMatchId(m.id)}
              >
                {m.status === 'live' ? (
                  <span
                    className={m.simulatorRunning ? 'pulse-dot' : ''}
                    style={{
                      width: 7,
                      height: 7,
                      borderRadius: '50%',
                      background: m.simulatorRunning ? 'var(--emerald-bright)' : 'var(--amber)',
                    }}
                    aria-hidden="true"
                  />
                ) : m.status === 'upcoming' ? (
                  <span style={{ fontSize: '0.7rem', color: 'var(--amber-text)' }}>SOON</span>
                ) : (
                  <span style={{ fontSize: '0.7rem', color: 'var(--text-muted)' }}>DONE</span>
                )}
                <span>
                  {m.teamA} vs {m.teamB}
                </span>
              </button>
            ))}
          </div>

          <div className="filter-pills" role="group" aria-label="Filter matches by status">
            {(['all', 'live', 'upcoming', 'completed'] as MatchFilter[]).map((f) => (
              <button
                key={f}
                type="button"
                className={`btn btn-sm ${matchFilter === f ? 'btn-primary' : ''}`}
                onClick={() => setMatchFilter(f)}
              >
                {f === 'all' ? 'All' : f === 'live' ? 'Live' : f === 'upcoming' ? 'Upcoming' : 'Finished'}
              </button>
            ))}
          </div>
        </div>
      )}

      {loadError && !match ? (
        <div className="card" role="alert">
          <div className="alert alert-error">{loadError}</div>
          <button type="button" className="btn btn-primary" style={{ marginTop: 12 }} onClick={() => void loadMatchData(activeMatchId)}>
            Retry
          </button>
        </div>
      ) : loading && !match ? (
        <div className="card" aria-busy="true">
          <div className="skeleton" style={{ height: 150, marginBottom: 12 }} />
          <div className="skeleton" style={{ height: 220 }} />
        </div>
      ) : match ? (
        <main>
          {showEmptyFilterPavilion ? (
            <NoLiveMatchState
              mode="empty-filter"
              selectedMatch={match}
              allMatches={matches}
              user={user}
              onSelectMatch={setActiveMatchId}
              onResetFilter={() => setMatchFilter('all')}
              onStartMatchLive={handleStartMatchLive}
            />
          ) : (
            <>
              {(showUpcomingPavilion || showAllPausedBanner) && (
                <NoLiveMatchState
                  mode={showUpcomingPavilion ? 'upcoming-match' : 'all-paused'}
                  selectedMatch={match}
                  allMatches={matches}
                  user={user}
                  onSelectMatch={setActiveMatchId}
                  onResetFilter={() => setMatchFilter('all')}
                  onStartMatchLive={handleStartMatchLive}
                />
              )}

              <Scoreboard
                match={match}
                isOffline={isOffline}
                lastSyncedAt={lastSyncedAt}
                reactions={reactions}
                onSendReaction={handleSendReaction}
              />

              {user?.role === 'admin' && token && (
                <div style={{ marginBottom: 14 }}>
                  <AdminPanel
                    match={match}
                    token={token}
                    onSimulated={() => {
                      void api.getMatch(activeMatchId).then((r) => setMatch(r.match)).catch(() => {});
                    }}
                    onMatchCreated={(created) => {
                      setMatches((prev) => (prev.some((m) => m.id === created.id) ? prev : [...prev, created]));
                      setMatchFilter('all');
                      setActiveMatchId(created.id);
                    }}
                  />
                </div>
              )}

              {/* Desktop split grid / Mobile active tab — components stay mounted so Q&A history and drafts persist! */}
              <div className="workspace-grid">
                <div className={`panel-stack ${mobileTab === 'feed' ? '' : 'hidden-mobile'}`}>
                  <InningsSummaryCard summaries={inningsSummaries} />
                  <BallFeed balls={balls} loading={loading} />
                </div>

                <div className={`panel-stack ${mobileTab === 'feed' ? 'hidden-mobile' : ''}`}>
                  <div className="desktop-tabs" role="tablist" aria-label="Match engagement panels">
                    <button
                      type="button"
                      role="tab"
                      aria-selected={activeRightTab === 'predict'}
                      className={`btn btn-sm ${activeRightTab === 'predict' ? 'btn-primary' : ''}`}
                      onClick={() => setMobileTab('predict')}
                    >
                      Predictions &amp; Rank
                    </button>
                    <button
                      type="button"
                      role="tab"
                      aria-selected={activeRightTab === 'chat'}
                      className={`btn btn-sm ${activeRightTab === 'chat' ? 'btn-primary' : ''}`}
                      onClick={() => setMobileTab('chat')}
                    >
                      Fan Chat ({chatMessages.length})
                    </button>
                    <button
                      type="button"
                      role="tab"
                      aria-selected={activeRightTab === 'ask'}
                      className={`btn btn-sm ${activeRightTab === 'ask' ? 'btn-primary' : ''}`}
                      onClick={() => setMobileTab('ask')}
                    >
                      Ask Match AI
                    </button>
                  </div>

                  <div className={activeRightTab === 'predict' ? 'tab-pane' : 'tab-pane-hidden'}>
                    <PredictionsPanel
                      match={match}
                      user={user}
                      token={token}
                      leaderboard={leaderboard}
                      myPredictions={myPredictions}
                      onSubmitPrediction={handleSubmitPrediction}
                      onOpenAuth={() => setShowAuthModal(true)}
                    />
                  </div>

                  <div className={activeRightTab === 'chat' ? 'tab-pane' : 'tab-pane-hidden'}>
                    <FanChat
                      messages={chatMessages}
                      user={user}
                      onSendMessage={handleSendChat}
                      onOpenAuth={() => setShowAuthModal(true)}
                    />
                  </div>

                  <div className={activeRightTab === 'ask' ? 'tab-pane' : 'tab-pane-hidden'}>
                    <AskMatch matchId={activeMatchId} token={token} />
                  </div>
                </div>
              </div>
            </>
          )}
        </main>
      ) : null}

      <nav className="mobile-nav" aria-label="Mobile match sections">
        <button
          type="button"
          className={`mobile-nav-btn ${mobileTab === 'feed' ? 'active' : ''}`}
          onClick={() => setMobileTab('feed')}
        >
          <Radio size={18} aria-hidden="true" />
          <span>Live Feed</span>
        </button>
        <button
          type="button"
          className={`mobile-nav-btn ${mobileTab === 'predict' ? 'active' : ''}`}
          onClick={() => setMobileTab('predict')}
        >
          <Target size={18} aria-hidden="true" />
          <span>Predict</span>
        </button>
        <button
          type="button"
          className={`mobile-nav-btn ${mobileTab === 'chat' ? 'active' : ''}`}
          onClick={() => setMobileTab('chat')}
        >
          <MessageSquare size={18} aria-hidden="true" />
          <span>Chat</span>
        </button>
        <button
          type="button"
          className={`mobile-nav-btn ${mobileTab === 'ask' ? 'active' : ''}`}
          onClick={() => setMobileTab('ask')}
        >
          <Bot size={18} aria-hidden="true" />
          <span>Ask AI</span>
        </button>
      </nav>

      {showAuthModal && (
        <AuthModal
          onClose={() => setShowAuthModal(false)}
          onAuthenticated={handleAuthenticated}
        />
      )}

      {showGuideModal && <CricketGuideModal onClose={() => setShowGuideModal(false)} />}

      {showInstallModal && (
        <InstallAppModal
          canPromptInstall={Boolean(deferredInstallPrompt)}
          isStandalone={isStandalone}
          onTriggerNativeInstall={handleTriggerNativeInstall}
          onClose={() => setShowInstallModal(false)}
        />
      )}

      {wicketToast && (
        <div className="wicket-toast" role="status" aria-live="assertive">
          <div style={{ fontWeight: 800, fontSize: '0.9rem', marginBottom: 2 }}>{wicketToast.title}</div>
          <div style={{ fontSize: '0.8rem', opacity: 0.92 }}>{wicketToast.body}</div>
        </div>
      )}
    </div>
  );
}

export default App;
