import crypto from 'node:crypto';
import { Router } from 'express';
import { ChatModerationService } from '../ai/moderation.js';
import { AskMatchService } from '../ai/qa.js';
import { AuthenticatedRequest } from '../auth/middleware.js';
import { SimulatedDeliveryInput } from '../cricket/rosters.js';
import { MatchSimulator } from '../cricket/simulator.js';
import { StorageAdapter } from '../db/adapter.js';
import { DuplicateError } from '../db/sqlite.js';
import { PubSubBus } from '../pubsub/bus.js';
import { isValidBucket, OverLockedError, PredictionService } from '../services/predictions.js';
import { ChatRateLimiter } from '../services/rateLimit.js';
import { BallRecord, ExtraType } from '../types.js';

const ALLOWED_REACTION_EMOJIS = new Set(['👏', '🔥', '🏏', '🎉', '😱']);
const reactionCooldowns = new Map<string, number>();

export function createMatchesRouter(deps: {
  db: StorageAdapter;
  pubsub: PubSubBus;
  simulator: MatchSimulator;
  predictions: PredictionService;
  rateLimiter: ChatRateLimiter;
  moderation: ChatModerationService;
  askService: AskMatchService;
  cricApiKey?: string;
  requireAuth: ReturnType<typeof import('../auth/middleware.js').createAuthMiddleware>['requireAuth'];
  optionalAuth: ReturnType<typeof import('../auth/middleware.js').createAuthMiddleware>['optionalAuth'];
  requireRole: ReturnType<typeof import('../auth/middleware.js').createAuthMiddleware>['requireRole'];
}): Router {
  const {
    db,
    pubsub,
    simulator,
    predictions,
    rateLimiter,
    moderation,
    askService,
    cricApiKey,
    requireAuth,
    optionalAuth,
    requireRole,
  } = deps;

  const router = Router();

  router.get('/', async (_req, res, next) => {
    try {
      const matches = await db.listMatches();
      res.json({ matches });
    } catch (err) {
      next(err);
    }
  });

  // Optional real-world live matches feed via CricketData.org (CricAPI) when CRICAPI_KEY is configured
  router.get('/real-live', async (_req, res) => {
    if (!cricApiKey) {
      res.json({ configured: false, matches: [] });
      return;
    }
    try {
      const apiRes = await fetch(
        `https://api.cricapi.com/v1/currentMatches?apikey=${encodeURIComponent(cricApiKey)}&offset=0`,
        { signal: AbortSignal.timeout(4500) },
      );
      if (!apiRes.ok) {
        res.status(502).json({ configured: true, error: `CricAPI returned HTTP ${apiRes.status}`, matches: [] });
        return;
      }
      const json = (await apiRes.json()) as { status?: string; data?: Array<Record<string, unknown>> };
      const list = Array.isArray(json.data) ? json.data.slice(0, 12) : [];
      res.json({ configured: true, matches: list });
    } catch {
      res.status(502).json({ configured: true, error: 'Failed to reach CricAPI', matches: [] });
    }
  });

  // Admin: create a custom live or upcoming match
  router.post('/', requireAuth, requireRole('admin'), async (req: AuthenticatedRequest, res, next) => {
    try {
      const teamA = typeof req.body?.teamA === 'string' ? req.body.teamA.trim() : '';
      const teamB = typeof req.body?.teamB === 'string' ? req.body.teamB.trim() : '';
      const venue = typeof req.body?.venue === 'string' ? req.body.venue.trim() : 'International Stadium';
      const maxOversRaw = Number(req.body?.maxOvers ?? 5);
      const maxOvers = Number.isInteger(maxOversRaw) && maxOversRaw >= 2 && maxOversRaw <= 20 ? maxOversRaw : 5;
      const status = req.body?.status === 'upcoming' ? 'upcoming' : 'live';
      const simulatorRunning = req.body?.simulatorRunning !== false;

      if (teamA.length < 2 || teamB.length < 2 || teamA.toLowerCase() === teamB.toLowerCase()) {
        res.status(400).json({ error: 'Two distinct team names (min 2 chars each) are required' });
        return;
      }

      const match = await simulator.createMatch({
        teamA,
        teamB,
        venue,
        maxOvers,
        status,
        simulatorRunning,
      });
      res.status(201).json({ match });
    } catch (err) {
      next(err);
    }
  });

  router.get('/:id', async (req, res, next) => {
    try {
      const match = await db.getMatch(String(req.params.id));
      if (!match) {
        res.status(404).json({ error: 'Match not found' });
        return;
      }
      const inningsSummaries = await db.listInningsSummaries(match.id, match.currentRound);
      res.json({ match, scorecard: match.scorecard, inningsSummaries });
    } catch (err) {
      next(err);
    }
  });

  router.get('/:id/balls', async (req, res, next) => {
    try {
      const match = await db.getMatch(String(req.params.id));
      if (!match) {
        res.status(404).json({ error: 'Match not found' });
        return;
      }
      const sinceRaw = req.query.since;
      const since = sinceRaw !== undefined && sinceRaw !== '' ? Number(sinceRaw) : 0;
      if (!Number.isFinite(since) || !Number.isInteger(since) || since < 0) {
        res.status(400).json({ error: 'Query param since must be a non-negative integer' });
        return;
      }
      const balls = await db.getBallsAfter(match.id, since);
      res.json({ balls });
    } catch (err) {
      next(err);
    }
  });

  router.post('/:id/react', optionalAuth, async (req: AuthenticatedRequest, res, next) => {
    try {
      const match = await db.getMatch(String(req.params.id));
      if (!match) {
        res.status(404).json({ error: 'Match not found' });
        return;
      }
      const emoji = typeof req.body?.emoji === 'string' ? req.body.emoji.trim() : '';
      if (!ALLOWED_REACTION_EMOJIS.has(emoji)) {
        res.status(400).json({ error: 'Unsupported reaction emoji' });
        return;
      }

      const actorKey = req.user?.id ?? req.ip ?? 'anon';
      const now = Date.now();
      const last = reactionCooldowns.get(actorKey) ?? 0;
      if (now - last < 300) {
        res.status(200).json({ ok: true, throttled: true });
        return;
      }
      reactionCooldowns.set(actorKey, now);

      await pubsub.publish({
        type: 'reaction',
        matchId: match.id,
        emoji,
        userName: req.user?.name ?? 'Stadium Fan',
        timestamp: new Date().toISOString(),
      });
      res.json({ ok: true });
    } catch (err) {
      next(err);
    }
  });

  router.post('/:id/predictions', requireAuth, async (req: AuthenticatedRequest, res, next) => {
    try {
      const match = await db.getMatch(String(req.params.id));
      if (!match) {
        res.status(404).json({ error: 'Match not found' });
        return;
      }
      const innings = Number(req.body?.innings);
      const over = Number(req.body?.over);
      const bucket = req.body?.bucket;

      if (innings !== 1 && innings !== 2) {
        res.status(400).json({ error: 'innings must be 1 or 2' });
        return;
      }
      if (!Number.isInteger(over) || over < 1 || over > match.maxOvers) {
        res.status(400).json({ error: `over must be an integer between 1 and ${match.maxOvers}` });
        return;
      }
      if (!isValidBucket(bucket)) {
        res.status(400).json({ error: 'bucket must be one of "0-5", "6-10", or "11+"' });
        return;
      }

      const prediction = await predictions.submitPrediction({
        match,
        userId: req.user!.id,
        userName: req.user!.name,
        innings,
        over,
        bucket,
      });

      res.status(201).json({ prediction });
    } catch (err) {
      if (err instanceof OverLockedError || err instanceof DuplicateError) {
        res.status(409).json({ error: err.message });
        return;
      }
      next(err);
    }
  });

  router.get('/:id/predictions/me', requireAuth, async (req: AuthenticatedRequest, res, next) => {
    try {
      const match = await db.getMatch(String(req.params.id));
      if (!match) {
        res.status(404).json({ error: 'Match not found' });
        return;
      }
      const list = await db.getUserPredictions(match.id, match.currentRound, req.user!.id);
      res.json({ predictions: list, round: match.currentRound });
    } catch (err) {
      next(err);
    }
  });

  router.get('/:id/leaderboard', async (req, res, next) => {
    try {
      const match = await db.getMatch(String(req.params.id));
      if (!match) {
        res.status(404).json({ error: 'Match not found' });
        return;
      }
      const leaderboard = await db.getLeaderboard(match.id, match.currentRound);
      res.json({ leaderboard, round: match.currentRound });
    } catch (err) {
      next(err);
    }
  });

  router.get('/:id/chat', async (req, res, next) => {
    try {
      const match = await db.getMatch(String(req.params.id));
      if (!match) {
        res.status(404).json({ error: 'Match not found' });
        return;
      }
      const messages = await db.listChatMessages(match.id, 60);
      res.json({ messages });
    } catch (err) {
      next(err);
    }
  });

  router.post('/:id/chat', requireAuth, async (req: AuthenticatedRequest, res, next) => {
    try {
      const match = await db.getMatch(String(req.params.id));
      if (!match) {
        res.status(404).json({ error: 'Match not found' });
        return;
      }
      const text = typeof req.body?.text === 'string' ? req.body.text.trim() : '';
      if (!text || text.length > 500) {
        res.status(400).json({ error: 'text must be between 1 and 500 characters' });
        return;
      }

      const rate = await rateLimiter.checkAllowed(req.user!.id);
      if (!rate.allowed) {
        res.setHeader('Retry-After', String(rate.retryAfterSeconds));
        res.status(429).json({
          error: 'Rate limit exceeded: max 5 messages per 10 seconds',
          retryAfterSeconds: rate.retryAfterSeconds,
        });
        return;
      }

      const mod = await moderation.moderate(text);
      if (!mod.allowed) {
        res.status(422).json({
          error: 'Message blocked by AI moderation',
          category: mod.category,
          reason: mod.reason,
        });
        return;
      }

      if (rateLimiter.isDuplicateSpam(req.user!.id, text)) {
        res.status(422).json({
          error: 'Message blocked by AI moderation',
          category: 'spam',
          reason: 'Please do not repeat the exact same message as spam.',
        });
        return;
      }

      rateLimiter.recordAccepted(req.user!.id, text);

      const message = await db.createChatMessage({
        id: crypto.randomUUID(),
        matchId: match.id,
        userId: req.user!.id,
        userName: req.user!.name,
        userRole: req.user!.role,
        text,
        createdAt: new Date().toISOString(),
      });

      await pubsub.publish({
        type: 'chat',
        matchId: match.id,
        message,
      });

      res.status(201).json({ message });
    } catch (err) {
      next(err);
    }
  });

  router.post('/:id/ask', optionalAuth, async (req, res, next) => {
    try {
      const match = await db.getMatch(String(req.params.id));
      if (!match) {
        res.status(404).json({ error: 'Match not found' });
        return;
      }
      const question = typeof req.body?.question === 'string' ? req.body.question.trim() : '';
      if (!question || question.length > 500) {
        res.status(400).json({ error: 'question must be between 1 and 500 characters' });
        return;
      }

      const roundBalls = await db.getBallsByRound(match.id, match.currentRound);
      const response = await askService.ask(question, match, roundBalls);
      res.json(response);
    } catch (err) {
      next(err);
    }
  });

  router.post(
    '/:id/simulate',
    requireAuth,
    requireRole('admin'),
    async (req: AuthenticatedRequest, res, next) => {
      try {
        const match = await db.getMatch(String(req.params.id));
        if (!match) {
          res.status(404).json({ error: 'Match not found' });
          return;
        }

        const action = typeof req.body?.action === 'string' ? req.body.action.toLowerCase() : null;

        if (action === 'stop' || action === 'pause') {
          const updated = await db.updateMatchState(match.id, { simulatorRunning: false });
          await pubsub.publish({ type: 'match_updated', matchId: match.id, match: updated });
          res.json({ ok: true, match: updated, scorecard: updated.scorecard, balls: [] });
          return;
        }

        if (action === 'start' || action === 'resume' || action === 'start_match') {
          const updated = await db.updateMatchState(match.id, {
            status: 'live',
            simulatorRunning: true,
            scheduledAt: null,
          });
          await pubsub.publish({ type: 'match_updated', matchId: match.id, match: updated });
          res.json({ ok: true, match: updated, scorecard: updated.scorecard, balls: [] });
          return;
        }

        if (action === 'reset') {
          const updated = await simulator.resetMatchRound(match.id);
          res.json({ ok: true, match: updated, scorecard: updated.scorecard, balls: [] });
          return;
        }

        if (action === 'over') {
          const simulated: BallRecord[] = [];
          let latestMatch = match;
          const startInn = match.currentInnings;
          const startOverCount = Math.floor(
            (startInn === 1 ? match.scorecard.innings1 : (match.scorecard.innings2 ?? match.scorecard.innings1))
              .legalBalls / 6,
          );
          for (let i = 0; i < 18; i++) {
            const out = await simulator.simulateNextBall(match.id);
            simulated.push(out.ball);
            latestMatch = out.match;
            if (latestMatch.currentInnings !== startInn || latestMatch.status === 'completed') break;
            const activeInn =
              latestMatch.currentInnings === 1
                ? latestMatch.scorecard.innings1
                : latestMatch.scorecard.innings2!;
            if (Math.floor(activeInn.legalBalls / 6) > startOverCount) break;
          }
          res.json({
            ok: true,
            ball: simulated[simulated.length - 1] ?? null,
            balls: simulated,
            match: latestMatch,
            scorecard: latestMatch.scorecard,
          });
          return;
        }

        const countRaw = req.body?.count ?? req.body?.balls ?? 1;
        const count = Number.isInteger(Number(countRaw)) ? Math.max(1, Math.min(120, Number(countRaw))) : 1;

        const deliveryInput: SimulatedDeliveryInput | undefined =
          req.body?.batterRuns !== undefined ||
          req.body?.runs !== undefined ||
          req.body?.isWicket !== undefined ||
          req.body?.extraType !== undefined
            ? {
                batterRuns:
                  req.body?.batterRuns !== undefined
                    ? Number(req.body.batterRuns)
                    : req.body?.runs !== undefined
                      ? Number(req.body.runs)
                      : undefined,
                isWicket: req.body?.isWicket !== undefined ? Boolean(req.body.isWicket) : undefined,
                wicketType: typeof req.body?.wicketType === 'string' ? req.body.wicketType : undefined,
                extraType:
                  req.body?.extraType === 'wide' || req.body?.extraType === 'noball'
                    ? (req.body.extraType as ExtraType)
                    : req.body?.extraType === null
                      ? null
                      : undefined,
              }
            : undefined;

        const simulated: BallRecord[] = [];
        let latestMatch = match;
        for (let i = 0; i < count; i++) {
          const out = await simulator.simulateNextBall(match.id, deliveryInput);
          simulated.push(out.ball);
          latestMatch = out.match;
        }

        res.json({
          ok: true,
          ball: simulated[simulated.length - 1] ?? null,
          balls: simulated,
          match: latestMatch,
          scorecard: latestMatch.scorecard,
        });
      } catch (err) {
        next(err);
      }
    },
  );

  return router;
}
