import {
  BallRecord,
  ChatMessageRecord,
  DiagnosticsReport,
  InningsSummaryRecord,
  LeaderboardEntry,
  MatchRecord,
  PredictionBucket,
  PredictionRecord,
  PublicUser,
} from '../types';

const TOKEN_KEY = 'krikbuzz_token';
const USER_KEY = 'krikbuzz_user';
const OFFLINE_SNAPSHOT_KEY = 'krikbuzz_offline_snapshot_v1';

export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
    public details?: Record<string, unknown>,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

export function getStoredAuth(): { token: string | null; user: PublicUser | null } {
  try {
    const token = localStorage.getItem(TOKEN_KEY);
    const rawUser = localStorage.getItem(USER_KEY);
    const user = rawUser ? (JSON.parse(rawUser) as PublicUser) : null;
    return { token, user };
  } catch {
    return { token: null, user: null };
  }
}

export function setStoredAuth(token: string | null, user: PublicUser | null): void {
  try {
    if (token && user) {
      localStorage.setItem(TOKEN_KEY, token);
      localStorage.setItem(USER_KEY, JSON.stringify(user));
    } else {
      localStorage.removeItem(TOKEN_KEY);
      localStorage.removeItem(USER_KEY);
    }
  } catch {
    // Ignore storage quota errors
  }
}

export interface OfflineMatchSnapshot {
  savedAt: string;
  match: MatchRecord;
  balls: BallRecord[];
  inningsSummaries: InningsSummaryRecord[];
  leaderboard: LeaderboardEntry[];
}

export function saveOfflineSnapshot(snapshot: OfflineMatchSnapshot): void {
  try {
    localStorage.setItem(
      `${OFFLINE_SNAPSHOT_KEY}:${snapshot.match.id}`,
      JSON.stringify({
        ...snapshot,
        balls: snapshot.balls.slice(-100),
      }),
    );
  } catch {
    // Ignore quota errors
  }
}

export function loadOfflineSnapshot(matchId: string): OfflineMatchSnapshot | null {
  try {
    const raw = localStorage.getItem(`${OFFLINE_SNAPSHOT_KEY}:${matchId}`);
    return raw ? (JSON.parse(raw) as OfflineMatchSnapshot) : null;
  } catch {
    return null;
  }
}

async function requestJson<T>(url: string, options: RequestInit = {}, token?: string | null): Promise<T> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...((options.headers as Record<string, string>) || {}),
  };
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }

  const res = await fetch(url, { ...options, headers });
  const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) {
    throw new ApiError(res.status, String(data.error ?? `Request failed (${res.status})`), data);
  }
  return data as T;
}

export const api = {
  signup(body: { email: string; password: string; name: string }) {
    return requestJson<{ token: string; user: PublicUser }>('/api/auth/signup', {
      method: 'POST',
      body: JSON.stringify(body),
    });
  },
  login(body: { email: string; password: string }) {
    return requestJson<{ token: string; user: PublicUser }>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify(body),
    });
  },
  me(token: string) {
    return requestJson<{ user: PublicUser }>('/api/auth/me', {}, token);
  },
  listMatches() {
    return requestJson<{ matches: MatchRecord[] }>('/api/matches');
  },
  createMatch(
    body: { teamA: string; teamB: string; venue: string; maxOvers: number; status: 'live' | 'upcoming'; simulatorRunning?: boolean },
    token: string,
  ) {
    return requestJson<{ match: MatchRecord }>(
      '/api/matches',
      { method: 'POST', body: JSON.stringify(body) },
      token,
    );
  },
  getMatch(matchId: string) {
    return requestJson<{
      match: MatchRecord;
      scorecard: MatchRecord['scorecard'];
      inningsSummaries: InningsSummaryRecord[];
    }>(`/api/matches/${encodeURIComponent(matchId)}`);
  },
  getBalls(matchId: string, since = 0) {
    return requestJson<{ balls: BallRecord[] }>(
      `/api/matches/${encodeURIComponent(matchId)}/balls?since=${since}`,
    );
  },
  reactMatch(matchId: string, emoji: string, token?: string | null) {
    return requestJson<{ ok: boolean }>(
      `/api/matches/${encodeURIComponent(matchId)}/react`,
      { method: 'POST', body: JSON.stringify({ emoji }) },
      token,
    );
  },
  submitPrediction(
    matchId: string,
    body: { innings: 1 | 2; over: number; bucket: PredictionBucket },
    token: string,
  ) {
    return requestJson<{ prediction: PredictionRecord }>(
      `/api/matches/${encodeURIComponent(matchId)}/predictions`,
      { method: 'POST', body: JSON.stringify(body) },
      token,
    );
  },
  getMyPredictions(matchId: string, token: string) {
    return requestJson<{ predictions: PredictionRecord[]; round: number }>(
      `/api/matches/${encodeURIComponent(matchId)}/predictions/me`,
      {},
      token,
    );
  },
  getLeaderboard(matchId: string) {
    return requestJson<{ leaderboard: LeaderboardEntry[]; round: number }>(
      `/api/matches/${encodeURIComponent(matchId)}/leaderboard`,
    );
  },
  getChat(matchId: string) {
    return requestJson<{ messages: ChatMessageRecord[] }>(
      `/api/matches/${encodeURIComponent(matchId)}/chat`,
    );
  },
  sendChat(matchId: string, text: string, token: string) {
    return requestJson<{ message: ChatMessageRecord }>(
      `/api/matches/${encodeURIComponent(matchId)}/chat`,
      { method: 'POST', body: JSON.stringify({ text }) },
      token,
    );
  },
  askMatch(matchId: string, question: string, token?: string | null) {
    return requestJson<{
      answer: string;
      grounded: boolean;
      refused: boolean;
      source: string;
    }>(
      `/api/matches/${encodeURIComponent(matchId)}/ask`,
      { method: 'POST', body: JSON.stringify({ question }) },
      token,
    );
  },
  simulate(matchId: string, body: Record<string, unknown>, token: string) {
    return requestJson<{
      ok: boolean;
      ball: BallRecord | null;
      balls: BallRecord[];
      match: MatchRecord;
    }>(
      `/api/matches/${encodeURIComponent(matchId)}/simulate`,
      { method: 'POST', body: JSON.stringify(body) },
      token,
    );
  },
  getDiagnostics(token: string) {
    return requestJson<DiagnosticsReport>('/api/diagnostics', {}, token);
  },
  testDiagnosticsAi(token: string) {
    return requestJson<{ ok: boolean; provider: string; detail: string; latencyMs: number }>(
      '/api/diagnostics/test-ai',
      { method: 'POST', body: JSON.stringify({}) },
      token,
    );
  },
  clearDiagnosticErrors(token: string) {
    return requestJson<{ cleared: boolean }>(
      '/api/diagnostics/clear-errors',
      { method: 'POST', body: JSON.stringify({}) },
      token,
    );
  },
  exportDiagnostics(token: string) {
    return requestJson<Record<string, unknown>>('/api/diagnostics/export', {}, token);
  },
};
