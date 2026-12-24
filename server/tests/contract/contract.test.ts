import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import WebSocket from 'ws';
import { createKrikbuzzServer, ServerContext } from '../../src/app.js';

function connectWs(url: string): Promise<{ ws: WebSocket; messages: any[] }> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url);
    const messages: any[] = [];
    ws.on('message', (data) => {
      try {
        messages.push(JSON.parse(String(data)));
      } catch {
        // ignore
      }
    });
    ws.on('open', () => resolve({ ws, messages }));
    ws.on('error', (err) => reject(err));
  });
}

async function waitForCondition(fn: () => boolean | Promise<boolean>, timeoutMs = 4000): Promise<void> {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (await fn()) return;
    await new Promise((r) => setTimeout(r, 25));
  }
  throw new Error('Timed out waiting for condition');
}

describe('Krikbuzz Live Full Contract & Integration Suite', () => {
  let ctx: ServerContext;
  let port: number;
  let baseUrl: string;
  let wsBase: string;
  let fanToken: string;
  let adminToken: string;

  beforeAll(async () => {
    ctx = await createKrikbuzzServer({
      port: 0,
      sqlitePath: ':memory:',
      simulatorEnabled: false,
      demoMatchOvers: 3,
      aiProvider: 'fallback',
    });
    port = await ctx.startListening(0);
    baseUrl = `http://127.0.0.1:${port}`;
    wsBase = `ws://127.0.0.1:${port}`;
  });

  afterAll(async () => {
    await ctx.shutdown();
  });

  it('GET /api/health returns exact { status: "ok" }', async () => {
    const res = await request(ctx.app).get('/api/health');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ status: 'ok' });
  });

  it('enforces M1 auth: signup always assigns fan role, login issues Bearer token, admin-only simulate enforced', async () => {
    // Attempt privilege escalation on signup -> server forces role: 'fan'
    const signup = await request(ctx.app).post('/api/auth/signup').send({
      email: 'contractfan@example.com',
      password: 'Password123!',
      name: 'Contract Fan',
      role: 'admin',
    });
    expect(signup.status).toBe(201);
    expect(signup.body.token).toBeTypeOf('string');
    expect(signup.body.user.role).toBe('fan');
    fanToken = signup.body.token;

    // Duplicate signup blocked
    const dup = await request(ctx.app).post('/api/auth/signup').send({
      email: 'contractfan@example.com',
      password: 'Password123!',
      name: 'Duplicate',
    });
    expect(dup.status).toBe(409);

    // Login works
    const login = await request(ctx.app).post('/api/auth/login').send({
      email: 'contractfan@example.com',
      password: 'Password123!',
    });
    expect(login.status).toBe(200);
    expect(login.body.token).toBeTypeOf('string');

    // Unauthenticated simulate -> 401
    const unauthSim = await request(ctx.app).post('/api/matches/demo/simulate').send({});
    expect(unauthSim.status).toBe(401);

    // Fan simulate -> 403
    const fanSim = await request(ctx.app)
      .post('/api/matches/demo/simulate')
      .set('Authorization', `Bearer ${fanToken}`)
      .send({});
    expect(fanSim.status).toBe(403);

    // Seeded admin login -> simulate succeeds
    const adminLogin = await request(ctx.app).post('/api/auth/login').send({
      email: 'admin@krikbuzz.live',
      password: process.env.SEED_ADMIN_PASSWORD || 'AdminPass123!',
    });
    expect(adminLogin.status).toBe(200);
    expect(adminLogin.body.user.role).toBe('admin');
    adminToken = adminLogin.body.token;
  });

  it('lists demo match and returns sequenced balls after since=<seq>', async () => {
    const matchesRes = await request(ctx.app).get('/api/matches');
    expect(matchesRes.status).toBe(200);
    expect(Array.isArray(matchesRes.body.matches)).toBe(true);
    expect(matchesRes.body.matches[0].id).toBe('demo');

    const allBalls = await request(ctx.app).get('/api/matches/demo/balls?since=0');
    expect(allBalls.status).toBe(200);
    expect(allBalls.body.balls.length).toBeGreaterThanOrEqual(4);
    const seqs = allBalls.body.balls.map((b: any) => b.seq);
    expect(seqs).toEqual([...seqs].sort((a, b) => a - b));

    const partial = await request(ctx.app).get('/api/matches/demo/balls?since=2');
    expect(partial.status).toBe(200);
    expect(partial.body.balls.every((b: any) => b.seq > 2)).toBe(true);
  });

  it('handles M4 predictions: open over, no double prediction, locking on start, scoring 10/3/0, and leaderboard', async () => {
    // Seeded demo starts at seq 4 (over 1 in progress), so over 2 of innings 1 is open
    const pred1 = await request(ctx.app)
      .post('/api/matches/demo/predictions')
      .set('Authorization', `Bearer ${fanToken}`)
      .send({ innings: 1, over: 2, bucket: '6-10' });
    expect(pred1.status).toBe(201);

    // Double prediction for same over rejected
    const doublePred = await request(ctx.app)
      .post('/api/matches/demo/predictions')
      .set('Authorization', `Bearer ${fanToken}`)
      .send({ innings: 1, over: 2, bucket: '0-5' });
    expect(doublePred.status).toBe(409);

    // Over 1 already started -> locked
    const lockedPred = await request(ctx.app)
      .post('/api/matches/demo/predictions')
      .set('Authorization', `Bearer ${fanToken}`)
      .send({ innings: 1, over: 1, bucket: '0-5' });
    expect(lockedPred.status).toBe(409);

    // Finish over 1 (legal balls remaining to 6)
    await request(ctx.app)
      .post('/api/matches/demo/simulate')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ action: 'over' });

    // Bowl 6 balls of 1 run each in over 2 -> total 6 runs -> bucket '6-10' -> exact 10 points!
    for (let i = 0; i < 6; i++) {
      await request(ctx.app)
        .post('/api/matches/demo/simulate')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ batterRuns: 1, extraType: null, isWicket: false });
    }

    const lb = await request(ctx.app).get('/api/matches/demo/leaderboard');
    expect(lb.status).toBe(200);
    expect(lb.body.leaderboard.length).toBeGreaterThanOrEqual(1);
    const fanEntry = lb.body.leaderboard.find((e: any) => e.name === 'Contract Fan');
    expect(fanEntry).toBeTruthy();
    expect(fanEntry.points).toBe(10);
    expect(fanEntry.exactHits).toBe(1);
  });

  it('enforces M3 WebSocket reconnect replay in strict order before live balls', async () => {
    const initialBalls = await request(ctx.app).get('/api/matches/demo/balls?since=0');
    const latestSeq = initialBalls.body.balls[initialBalls.body.balls.length - 1].seq;

    // Simulate 3 balls while client is disconnected
    for (let i = 0; i < 3; i++) {
      await request(ctx.app)
        .post('/api/matches/demo/simulate')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ batterRuns: 2, extraType: null, isWicket: false });
    }

    // Reconnect with since=latestSeq, then immediately trigger 2 more live balls
    const { ws, messages } = await connectWs(`${wsBase}/ws?matchId=demo&since=${latestSeq}`);

    await request(ctx.app)
      .post('/api/matches/demo/simulate')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ batterRuns: 4, extraType: null, isWicket: false });
    await request(ctx.app)
      .post('/api/matches/demo/simulate')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ batterRuns: 6, extraType: null, isWicket: false });

    await waitForCondition(() => messages.filter((m) => m.type === 'ball').length >= 5);
    ws.close();

    const receivedBallSeqs = messages.filter((m) => m.type === 'ball').map((m) => m.seq);
    expect(receivedBallSeqs).toEqual([
      latestSeq + 1,
      latestSeq + 2,
      latestSeq + 3,
      latestSeq + 4,
      latestSeq + 5,
    ]);
  });

  it('enforces M5 fan chat rate limit (5/10s -> 429) and AI moderation (abuse/adult/spam -> 422)', async () => {
    // Abusive message, shortened profanity, adult content & spam links -> 422
    for (const bad of ['You are an idiot shut up moron', 'fk u', 'check out porn nudes', 'https://spam-bet.xyz']) {
      const abuseRes = await request(ctx.app)
        .post('/api/matches/demo/chat')
        .set('Authorization', `Bearer ${fanToken}`)
        .send({ text: bad });
      expect(abuseRes.status).toBe(422);
    }

    // 5 valid messages succeed (including cricket banter & emojis!)
    for (let i = 1; i <= 5; i++) {
      const okRes = await request(ctx.app)
        .post('/api/matches/demo/chat')
        .set('Authorization', `Bearer ${fanToken}`)
        .send({ text: `Message ${i}: What a killer yorker! 🔥🏏` });
      expect(okRes.status).toBe(201);
    }

    // 6th message within 10s -> 429
    const rateRes = await request(ctx.app)
      .post('/api/matches/demo/chat')
      .set('Authorization', `Bearer ${fanToken}`)
      .send({ text: 'Message 6 should hit rate limit' });
    expect(rateRes.status).toBe(429);
  });

  it('enforces M6 Ask the match grounding and G2 AI innings summary on innings end', async () => {
    const askTop = await request(ctx.app)
      .post('/api/matches/demo/ask')
      .send({ question: 'Who is the top scorer?' });
    expect(askTop.status).toBe(200);
    expect(askTop.body.answer).toBeTypeOf('string');
    expect(askTop.body.refused).toBe(false);

    const askWeather = await request(ctx.app)
      .post('/api/matches/demo/ask')
      .send({ question: 'What is the weather forecast tomorrow?' });
    expect(askWeather.status).toBe(200);
    expect(askWeather.body.refused).toBe(true);

    // Finish innings 1 (3 overs max in this test server) -> triggers G2 summary with 3 highlights
    await request(ctx.app)
      .post('/api/matches/demo/simulate')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ action: 'over' });
    await request(ctx.app)
      .post('/api/matches/demo/simulate')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ action: 'over' });

    await waitForCondition(async () => {
      const mRes = await fetch(`${baseUrl}/api/matches/demo`);
      const mJson = (await mRes.json()) as any;
      return Array.isArray(mJson.inningsSummaries) && mJson.inningsSummaries.length >= 1;
    }, 3000);

    const matchDetails = await request(ctx.app).get('/api/matches/demo');
    expect(matchDetails.body.inningsSummaries[0].highlights).toHaveLength(3);
  });

  it('supports Bonus Web Push subscription API', async () => {
    const keyRes = await request(ctx.app).get('/api/push/vapid-public-key');
    expect(keyRes.status).toBe(200);
    expect(keyRes.body.publicKey).toBeTypeOf('string');

    const subRes = await request(ctx.app)
      .post('/api/push/subscribe')
      .send({
        matchId: 'demo',
        subscription: {
          endpoint: 'https://push.example.test/sub/123',
          keys: { p256dh: 'test-p256dh', auth: 'test-auth' },
        },
      });
    expect(subRes.status).toBe(201);
  });

  it('auto-simulates always-live demo match at configured interval <= 3s', async () => {
    const autoCtx = await createKrikbuzzServer({
      port: 0,
      sqlitePath: ':memory:',
      simulatorEnabled: true,
      simulatorIntervalMs: 250,
      demoMatchOvers: 2,
      aiProvider: 'fallback',
    });
    const autoPort = await autoCtx.startListening(0);
    const { ws, messages } = await connectWs(`ws://127.0.0.1:${autoPort}/ws?matchId=demo`);

    await waitForCondition(() => messages.filter((m) => m.type === 'ball').length >= 2, 2000);
    ws.close();
    await autoCtx.shutdown();

    const seqs = messages.filter((m) => m.type === 'ball').map((m) => m.seq);
    expect(seqs.length).toBeGreaterThanOrEqual(2);
    expect(seqs[1]).toBeGreaterThan(seqs[0]);
  });

  it('enforces admin-only server diagnostics, match creation, and live fan reactions', async () => {
    // Diagnostics blocked for unauthenticated & fan users
    const unauthDiag = await request(ctx.app).get('/api/diagnostics');
    expect(unauthDiag.status).toBe(401);

    const fanDiag = await request(ctx.app)
      .get('/api/diagnostics')
      .set('Authorization', `Bearer ${fanToken}`);
    expect(fanDiag.status).toBe(403);

    // Record a sample diagnostic incident and verify file location mapping is returned to admin
    ctx.diagnostics.recordError({
      category: 'ai',
      message: 'Sample API quota test warning',
    });

    const adminDiag = await request(ctx.app)
      .get('/api/diagnostics')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(adminDiag.status).toBe(200);
    expect(Array.isArray(adminDiag.body.checks)).toBe(true);
    expect(adminDiag.body.checks.some((c: any) => typeof c.fileToCheck === 'string')).toBe(true);
    expect(adminDiag.body.recentErrors[0].sourceFile).toBe('server/src/ai/llmClient.ts');

    // Admin can create a new custom match; fan cannot
    const fanCreate = await request(ctx.app)
      .post('/api/matches')
      .set('Authorization', `Bearer ${fanToken}`)
      .send({ teamA: 'Team One', teamB: 'Team Two', venue: 'Eden Gardens', maxOvers: 5 });
    expect(fanCreate.status).toBe(403);

    const adminCreate = await request(ctx.app)
      .post('/api/matches')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ teamA: 'Delhi Daredevils', teamB: 'Punjab Kings', venue: 'Kotla', maxOvers: 5, status: 'upcoming' });
    expect(adminCreate.status).toBe(201);
    expect(adminCreate.body.match.status).toBe('upcoming');

    // Fan live reaction broadcasts over WS
    const { ws, messages } = await connectWs(`${wsBase}/ws?matchId=demo`);
    const reactRes = await request(ctx.app)
      .post('/api/matches/demo/react')
      .set('Authorization', `Bearer ${fanToken}`)
      .send({ emoji: '🔥' });
    expect(reactRes.status).toBe(200);
    await waitForCondition(() => messages.some((m) => m.type === 'reaction' && m.emoji === '🔥'));
    ws.close();
  });
});
