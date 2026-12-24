import {
  BallRecord,
  ChatMessageRecord,
  InningsSummaryRecord,
  LeaderboardEntry,
  MatchRecord,
  MatchScorecard,
  PredictionBucket,
} from '../types';

export type WsConnectionStatus = 'connecting' | 'live' | 'reconnecting' | 'offline';

export type WsIncomingEvent =
  | { type: 'connected'; matchId: string; latestSeq: number; round: number; scorecard: MatchScorecard }
  | { type: 'ball'; matchId: string; seq: number; ball: BallRecord; scorecard: MatchScorecard; round: number; replayed?: boolean }
  | { type: 'commentary_update'; matchId: string; seq: number; commentary: string; commentarySource: BallRecord['commentarySource'] }
  | { type: 'chat'; matchId: string; message: ChatMessageRecord }
  | { type: 'reaction'; matchId: string; emoji: string; userName: string; timestamp: string }
  | { type: 'leaderboard'; matchId: string; round: number; leaderboard: LeaderboardEntry[]; scoredOver?: { innings: number; over: number; actualRuns: number; actualBucket: PredictionBucket } }
  | { type: 'innings_summary'; matchId: string; summary: InningsSummaryRecord }
  | { type: 'match_reset'; matchId: string; round: number; match: MatchRecord }
  | { type: 'match_updated'; matchId: string; match: MatchRecord }
  | { type: 'match_created'; matchId: string; match: MatchRecord };

export class MatchWsClient {
  private ws: WebSocket | null = null;
  private reconnectTimer: number | null = null;
  private closedByCaller = false;
  private lastSeq = 0;
  private retryAttempt = 0;

  constructor(
    private matchId: string,
    initialSeq: number,
    private onEvent: (evt: WsIncomingEvent) => void,
    private onStatus: (status: WsConnectionStatus) => void,
  ) {
    this.lastSeq = initialSeq;
  }

  updateLastSeq(seq: number): void {
    if (seq > this.lastSeq) this.lastSeq = seq;
  }

  connect(): void {
    this.closedByCaller = false;
    this.openSocket();
  }

  private openSocket(): void {
    if (this.closedByCaller) return;
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      this.onStatus('offline');
      this.scheduleReconnect();
      return;
    }

    this.onStatus(this.retryAttempt > 0 ? 'reconnecting' : 'connecting');

    const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const url = `${proto}//${window.location.host}/ws?matchId=${encodeURIComponent(this.matchId)}&since=${this.lastSeq}`;

    const ws = new WebSocket(url);
    this.ws = ws;

    ws.onopen = () => {
      this.retryAttempt = 0;
      this.onStatus('live');
    };

    ws.onmessage = (msg) => {
      try {
        const parsed = JSON.parse(String(msg.data)) as WsIncomingEvent;
        if (parsed.type === 'ball') {
          this.updateLastSeq(parsed.seq);
        } else if (parsed.type === 'connected') {
          this.updateLastSeq(parsed.latestSeq);
        }
        this.onEvent(parsed);
      } catch {
        // Ignore malformed frame
      }
    };

    ws.onclose = () => {
      if (this.closedByCaller) return;
      this.onStatus(navigator.onLine ? 'reconnecting' : 'offline');
      this.scheduleReconnect();
    };

    ws.onerror = () => {
      ws.close();
    };
  }

  private scheduleReconnect(): void {
    if (this.closedByCaller || this.reconnectTimer !== null) return;
    const delayMs = Math.min(8000, 500 * Math.pow(1.5, this.retryAttempt));
    this.retryAttempt += 1;
    this.reconnectTimer = window.setTimeout(() => {
      this.reconnectTimer = null;
      this.openSocket();
    }, delayMs);
  }

  disconnect(): void {
    this.closedByCaller = true;
    if (this.reconnectTimer !== null) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.ws) {
      this.ws.onclose = null;
      this.ws.close();
      this.ws = null;
    }
  }
}
