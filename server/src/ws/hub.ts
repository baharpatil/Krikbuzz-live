import http from 'node:http';
import { WebSocket, WebSocketServer } from 'ws';
import { StorageAdapter } from '../db/adapter.js';
import { PubSubBus } from '../pubsub/bus.js';
import { DiagnosticsService } from '../services/diagnostics.js';
import { WsBroadcastEvent } from '../types.js';

interface ClientSession {
  ws: WebSocket;
  matchId: string;
  state: 'replaying' | 'live';
  lastSentSeq: number;
  buffer: WsBroadcastEvent[];
  isAlive: boolean;
}

export class MatchWsHub {
  private wss: WebSocketServer;
  private rooms = new Map<string, Set<ClientSession>>();
  private unsubscribePubSub: (() => void) | null = null;
  private heartbeatInterval: NodeJS.Timeout;

  constructor(
    server: http.Server,
    private db: StorageAdapter,
    private pubsub: PubSubBus,
    private diagnostics?: DiagnosticsService,
  ) {
    this.wss = new WebSocketServer({ noServer: true });

    server.on('upgrade', (req, socket, head) => {
      const url = new URL(req.url ?? '/', `http://${req.headers.host ?? 'localhost'}`);
      if (url.pathname !== '/ws') {
        socket.destroy();
        return;
      }
      this.wss.handleUpgrade(req, socket, head, (ws) => {
        this.handleConnection(ws, url);
      });
    });

    this.unsubscribePubSub = this.pubsub.subscribe((event) => {
      this.broadcastEvent(event);
    });

    this.heartbeatInterval = setInterval(() => {
      for (const room of this.rooms.values()) {
        for (const client of room) {
          if (!client.isAlive) {
            client.ws.terminate();
            room.delete(client);
            continue;
          }
          client.isAlive = false;
          if (client.ws.readyState === WebSocket.OPEN) {
            client.ws.ping();
          }
        }
      }
    }, 25_000);
    this.heartbeatInterval.unref();
  }

  getConnectedCount(matchId?: string): number {
    if (matchId) return this.rooms.get(matchId)?.size ?? 0;
    let total = 0;
    for (const room of this.rooms.values()) total += room.size;
    return total;
  }

  private handleConnection(ws: WebSocket, url: URL): void {
    const matchId = (url.searchParams.get('matchId') ?? 'demo').trim() || 'demo';
    const sinceRaw = url.searchParams.get('since');
    const parsedSince = sinceRaw !== null && sinceRaw !== '' ? Number(sinceRaw) : NaN;
    const hasExplicitSince = Number.isFinite(parsedSince) && parsedSince >= 0;
    const sinceSeq = hasExplicitSince ? Math.floor(parsedSince) : -1;

    const session: ClientSession = {
      ws,
      matchId,
      state: hasExplicitSince ? 'replaying' : 'live',
      lastSentSeq: hasExplicitSince ? sinceSeq : 0,
      buffer: [],
      isAlive: true,
    };

    let room = this.rooms.get(matchId);
    if (!room) {
      room = new Set();
      this.rooms.set(matchId, room);
    }
    room.add(session);

    ws.on('pong', () => {
      session.isAlive = true;
    });

    ws.on('message', (raw) => {
      try {
        const msg = JSON.parse(String(raw)) as { type?: string; since?: number };
        if (msg.type === 'replay' && typeof msg.since === 'number' && Number.isFinite(msg.since)) {
          void this.replayForClient(session, Math.max(0, Math.floor(msg.since)));
        }
      } catch {
        // Ignore invalid incoming WS frames
      }
    });

    ws.on('close', () => {
      const r = this.rooms.get(matchId);
      if (r) {
        r.delete(session);
        if (r.size === 0) this.rooms.delete(matchId);
      }
    });

    ws.on('error', (err) => {
      this.diagnostics?.recordError({
        severity: 'warn',
        category: 'websocket',
        message: `WebSocket client error on match "${matchId}"`,
        error: err,
        sourceFile: 'server/src/ws/hub.ts',
      });
      const r = this.rooms.get(matchId);
      if (r) r.delete(session);
    });

    if (hasExplicitSince) {
      void this.replayForClient(session, sinceSeq);
    } else {
      void this.sendInitialLatestSeq(session);
    }
  }

  private async sendInitialLatestSeq(session: ClientSession): Promise<void> {
    try {
      const match = await this.db.getMatch(session.matchId);
      if (!match || session.ws.readyState !== WebSocket.OPEN) return;
      session.lastSentSeq = match.latestSeq;
      session.ws.send(
        JSON.stringify({
          type: 'connected',
          matchId: match.id,
          latestSeq: match.latestSeq,
          round: match.currentRound,
          scorecard: match.scorecard,
        }),
      );
    } catch {
      // Ignore closed/failed initial snapshot
    }
  }

  /**
   * Buffer-and-Drain Watermark Replay (M3):
   * 1. Socket is already registered in `room` with state='replaying' so any live balls
   *    arriving during DB read go into `session.buffer`.
   * 2. Fetch persisted missed balls `seq > sinceSeq` in ordered batches until caught up.
   * 3. Send replayed balls in strict sequence order, advancing `lastSentSeq`.
   * 4. Drain `session.buffer`, deduplicating any ball whose `seq <= lastSentSeq`.
   * 5. Flip state='live'.
   */
  private async replayForClient(session: ClientSession, sinceSeq: number): Promise<void> {
    session.state = 'replaying';
    session.lastSentSeq = sinceSeq;

    try {
      const match = await this.db.getMatch(session.matchId);
      if (!match || session.ws.readyState !== WebSocket.OPEN) {
        session.state = 'live';
        return;
      }

      const BATCH_SIZE = 500;
      let cursor = sinceSeq;
      while (true) {
        const missedBalls = await this.db.getBallsAfter(session.matchId, cursor, BATCH_SIZE);
        if (missedBalls.length === 0) break;

        for (const b of missedBalls) {
          if (session.ws.readyState !== WebSocket.OPEN) return;
          if (b.seq > session.lastSentSeq) {
            session.ws.send(
              JSON.stringify({
                type: 'ball',
                matchId: b.matchId,
                seq: b.seq,
                ball: b,
                scorecard: match.scorecard,
                round: b.round,
                replayed: true,
              }),
            );
            session.lastSentSeq = b.seq;
          }
          cursor = Math.max(cursor, b.seq);
        }

        if (missedBalls.length < BATCH_SIZE) break;
      }

      // Drain buffered live events in arrival order, skipping duplicates already replayed from DB
      while (session.buffer.length > 0) {
        const evt = session.buffer.shift()!;
        if (session.ws.readyState !== WebSocket.OPEN) return;
        if (evt.type === 'ball') {
          if (evt.seq > session.lastSentSeq) {
            session.ws.send(JSON.stringify(evt));
            session.lastSentSeq = evt.seq;
          }
        } else {
          session.ws.send(JSON.stringify(evt));
        }
      }

      session.state = 'live';
    } catch (err) {
      this.diagnostics?.recordError({
        category: 'websocket',
        message: `Replay failed for match "${session.matchId}" since=${sinceSeq}`,
        error: err,
        sourceFile: 'server/src/ws/hub.ts',
      });
      session.state = 'live';
    }
  }

  private broadcastEvent(event: WsBroadcastEvent): void {
    const room = this.rooms.get(event.matchId);
    if (!room || room.size === 0) return;

    // Serialize once for the entire room (critical for 100+ client sub-second fan-out)
    const serialized = JSON.stringify(event);

    for (const client of room) {
      if (client.ws.readyState !== WebSocket.OPEN) {
        room.delete(client);
        continue;
      }
      if (client.state === 'replaying') {
        client.buffer.push(event);
        continue;
      }
      if (event.type === 'ball') {
        if (event.seq <= client.lastSentSeq) continue;
        client.lastSentSeq = event.seq;
      }
      // Protect event loop from stalled slow consumers
      if (client.ws.bufferedAmount < 2 * 1024 * 1024) {
        client.ws.send(serialized);
      } else {
        this.diagnostics?.markSlowConsumerDrop(event.matchId);
      }
    }
  }

  async close(): Promise<void> {
    clearInterval(this.heartbeatInterval);
    this.unsubscribePubSub?.();
    await new Promise<void>((resolve) => {
      this.wss.close(() => resolve());
    });
  }
}
