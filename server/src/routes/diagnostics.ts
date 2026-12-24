import { Router } from 'express';
import { LlmClient } from '../ai/llmClient.js';
import { AppConfig } from '../config.js';
import { StorageAdapter } from '../db/adapter.js';
import { PubSubBus } from '../pubsub/bus.js';
import { DiagnosticsService } from '../services/diagnostics.js';

export function createDiagnosticsRouter(deps: {
  config: AppConfig;
  db: StorageAdapter;
  pubsub: PubSubBus;
  llm: LlmClient;
  diagnostics: DiagnosticsService;
  getConnectedClients: () => number;
  requireAuth: ReturnType<typeof import('../auth/middleware.js').createAuthMiddleware>['requireAuth'];
  requireRole: ReturnType<typeof import('../auth/middleware.js').createAuthMiddleware>['requireRole'];
}): Router {
  const { config, db, pubsub, llm, diagnostics, getConnectedClients, requireAuth, requireRole } = deps;
  const router = Router();

  router.use(requireAuth, requireRole('admin'));

  router.get('/', async (_req, res, next) => {
    try {
      const report = await diagnostics.buildReport({
        config,
        db,
        pubsub,
        getConnectedWsClients: getConnectedClients,
        activeAiProvider: llm.getActiveProvider(),
      });
      res.json(report);
    } catch (err) {
      next(err);
    }
  });

  router.post('/test-ai', async (_req, res, next) => {
    try {
      const probe = await llm.probeConnection();
      res.json(probe);
    } catch (err) {
      next(err);
    }
  });

  router.post('/clear-errors', (_req, res) => {
    diagnostics.clearErrors();
    res.json({ cleared: true });
  });

  router.get('/export', async (_req, res, next) => {
    try {
      const matches = await db.listMatches();
      const report = await diagnostics.buildReport({
        config,
        db,
        pubsub,
        getConnectedWsClients: getConnectedClients,
        activeAiProvider: llm.getActiveProvider(),
      });
      res.json({
        exportedAt: new Date().toISOString(),
        diagnostics: report,
        matches,
      });
    } catch (err) {
      next(err);
    }
  });

  return router;
}
