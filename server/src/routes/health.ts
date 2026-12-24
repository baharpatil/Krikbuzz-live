import { Router } from 'express';
import { AppConfig } from '../config.js';
import { StorageAdapter } from '../db/adapter.js';
import { PubSubBus } from '../pubsub/bus.js';

export function createHealthRouter(
  db: StorageAdapter,
  pubsub: PubSubBus,
  config: AppConfig,
  getConnectedClients: () => number,
  getActiveAiProvider: () => string,
): Router {
  const router = Router();

  // Exact contract endpoint: GET /api/health -> { "status": "ok" }
  router.get('/health', (_req, res) => {
    res.json({ status: 'ok' });
  });

  // Detailed non-secret operational summary for monitoring & readiness checks
  router.get('/health/details', (_req, res) => {
    res.json({
      status: 'ok',
      instanceId: config.instanceId,
      db: db.kind,
      pubsub: pubsub.kind,
      aiProvider: getActiveAiProvider(),
      simulatorEnabled: config.simulatorEnabled,
      connectedClients: getConnectedClients(),
      uptimeSeconds: Math.floor(process.uptime()),
      timestamp: new Date().toISOString(),
    });
  });

  return router;
}
