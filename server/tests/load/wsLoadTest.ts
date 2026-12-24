import WebSocket from 'ws';
import { createKrikbuzzServer } from '../../src/app.js';

async function runLoadTest() {
  const CLIENT_COUNT = 120;
  const LIVE_BALLS = 10;
  const RECONNECT_CLIENTS = 30;
  const MISSED_BALLS = 5;

  console.log(`\n[LoadTest] Booting Krikbuzz Live server (in-memory SQLite)...`);
  const ctx = await createKrikbuzzServer({
    port: 0,
    sqlitePath: ':memory:',
    simulatorEnabled: false,
    aiProvider: 'fallback',
  });
  const port = await ctx.startListening(0);
  const wsUrl = `ws://127.0.0.1:${port}/ws?matchId=demo`;

  // 1. Connect 120 concurrent WebSocket fans
  console.log(`[LoadTest] Connecting ${CLIENT_COUNT} concurrent WebSocket clients...`);
  const clients: Array<{
    ws: WebSocket;
    received: Map<number, number>;
  }> = [];

  await Promise.all(
    Array.from({ length: CLIENT_COUNT }, () => {
      return new Promise<void>((resolve, reject) => {
        const ws = new WebSocket(wsUrl);
        const received = new Map<number, number>();
        ws.on('message', (data) => {
          const msg = JSON.parse(String(data)) as { type: string; seq?: number };
          if (msg.type === 'ball' && typeof msg.seq === 'number') {
            received.set(msg.seq, performance.now());
          }
        });
        ws.on('open', () => {
          clients.push({ ws, received });
          resolve();
        });
        ws.on('error', reject);
      });
    }),
  );
  console.log(`[LoadTest] ${clients.length} clients connected.`);

  // 2. Simulate 10 deliveries and track per-client delivery latency
  const sentTimes = new Map<number, number>();
  for (let i = 0; i < LIVE_BALLS; i++) {
    const t0 = performance.now();
    const { ball } = await ctx.simulator.simulateNextBall('demo');
    sentTimes.set(ball.seq, t0);
    await new Promise((r) => setTimeout(r, 40));
  }

  // Wait up to 1s for all frames
  const waitStart = Date.now();
  while (Date.now() - waitStart < 1500) {
    const allDone = clients.every((c) => {
      for (const seq of sentTimes.keys()) {
        if (!c.received.has(seq)) return false;
      }
      return true;
    });
    if (allDone) break;
    await new Promise((r) => setTimeout(r, 15));
  }

  const latencies: number[] = [];
  let missingCount = 0;
  for (const c of clients) {
    for (const [seq, tSent] of sentTimes.entries()) {
      const tRecv = c.received.get(seq);
      if (tRecv === undefined) {
        missingCount += 1;
      } else {
        latencies.push(Math.max(0, tRecv - tSent));
      }
    }
  }

  latencies.sort((a, b) => a - b);
  const p50 = latencies[Math.floor(latencies.length * 0.5)] ?? 0;
  const p95 = latencies[Math.floor(latencies.length * 0.95)] ?? 0;
  const max = latencies[latencies.length - 1] ?? 0;

  console.log(
    `[LoadTest] Fan-out results: ${CLIENT_COUNT} clients × ${LIVE_BALLS} balls = ${latencies.length}/${CLIENT_COUNT * LIVE_BALLS} delivered (missing=${missingCount})`,
  );
  console.log(
    `[LoadTest] Latency (including DB write + WS fan-out): p50=${p50.toFixed(2)}ms, p95=${p95.toFixed(2)}ms, max=${max.toFixed(2)}ms`,
  );

  // 3. Disconnect 30 clients, simulate 5 missed balls, reconnect with since=<lastSeq>, verify replay + live order
  const lastSeqBeforeDrop = Math.max(...sentTimes.keys());
  for (let i = 0; i < RECONNECT_CLIENTS; i++) {
    clients[i].ws.close();
  }
  await new Promise((r) => setTimeout(r, 50));

  const missedSeqs: number[] = [];
  for (let i = 0; i < MISSED_BALLS; i++) {
    const { ball } = await ctx.simulator.simulateNextBall('demo');
    missedSeqs.push(ball.seq);
  }

  const reconnected: Array<{ ws: WebSocket; seqs: number[] }> = [];
  await Promise.all(
    Array.from({ length: RECONNECT_CLIENTS }, () => {
      return new Promise<void>((resolve, reject) => {
        const ws = new WebSocket(`${wsUrl}&since=${lastSeqBeforeDrop}`);
        const seqs: number[] = [];
        ws.on('message', (data) => {
          const msg = JSON.parse(String(data)) as { type: string; seq?: number };
          if (msg.type === 'ball' && typeof msg.seq === 'number') {
            seqs.push(msg.seq);
          }
        });
        ws.on('open', () => {
          reconnected.push({ ws, seqs });
          resolve();
        });
        ws.on('error', reject);
      });
    }),
  );

  // Simulate 1 more live ball right after reconnect
  const { ball: liveAfter } = await ctx.simulator.simulateNextBall('demo');
  const expectedSeqs = [...missedSeqs, liveAfter.seq];

  await new Promise((r) => setTimeout(r, 250));

  let replayFailures = 0;
  for (const rc of reconnected) {
    if (JSON.stringify(rc.seqs) !== JSON.stringify(expectedSeqs)) {
      replayFailures += 1;
    }
    rc.ws.close();
  }

  for (let i = RECONNECT_CLIENTS; i < clients.length; i++) {
    clients[i].ws.close();
  }
  await ctx.shutdown();

  console.log(
    `[LoadTest] Reconnect replay (${RECONNECT_CLIENTS} clients, ${MISSED_BALLS} missed + 1 live): failures=${replayFailures}`,
  );

  if (missingCount > 0 || max >= 1000 || replayFailures > 0) {
    console.error('[LoadTest] FAILED SLA!');
    process.exit(1);
  }
  console.log('[LoadTest] PASSED ALL SLAs (< 1000ms fan-out & exact ordered reconnect replay)!\n');
}

runLoadTest().catch((err) => {
  console.error(err);
  process.exit(1);
});
