import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import cors from 'cors';
import express, { NextFunction, Request, Response } from 'express';
import { BallCommentaryService } from './ai/commentary.js';
import { LlmClient } from './ai/llmClient.js';
import { ChatModerationService } from './ai/moderation.js';
import { AskMatchService } from './ai/qa.js';
import { InningsSummaryService } from './ai/summary.js';
import { hashPassword } from './auth/crypto.js';
import { createAuthMiddleware } from './auth/middleware.js';
import { AppConfig, loadConfig } from './config.js';
import { MatchSimulator } from './cricket/simulator.js';
import { createStorageAdapter, StorageAdapter } from './db/index.js';
import { LocalPubSubBus, PubSubBus } from './pubsub/bus.js';
import { RedisPubSubBus } from './pubsub/redis.js';
import { createAuthRouter } from './routes/auth.js';
import { createDiagnosticsRouter } from './routes/diagnostics.js';
import { createHealthRouter } from './routes/health.js';
import { createMatchesRouter } from './routes/matches.js';
import { createPushRouter } from './routes/push.js';
import { DiagnosticsService } from './services/diagnostics.js';
import { PredictionService } from './services/predictions.js';
import { PushNotificationService } from './services/push.js';
import { ChatRateLimiter } from './services/rateLimit.js';
import { MatchWsHub } from './ws/hub.js';

export interface ServerContext {
  config: AppConfig;
  app: express.Express;
  server: http.Server;
  db: StorageAdapter;
  pubsub: PubSubBus;
  wsHub: MatchWsHub;
  simulator: MatchSimulator;
  diagnostics: DiagnosticsService;
  startListening: (port?: number) => Promise<number>;
  shutdown: () => Promise<void>;
}

async function seedDefaultUsers(db: StorageAdapter): Promise<void> {
  const defaults: Array<{ email: string; name: string; password: string; role: 'admin' | 'fan' }> = [
    {
      email: 'admin@krikbuzz.live',
      name: 'Match Director (Admin)',
      password: process.env.SEED_ADMIN_PASSWORD || 'AdminPass123!',
      role: 'admin',
    },
    {
      email: 'fan@krikbuzz.live',
      name: 'Aarav (Super Fan)',
      password: process.env.SEED_FAN_PASSWORD || 'FanPass123!',
      role: 'fan',
    },
    {
      email: 'rohit.fan@krikbuzz.live',
      name: 'Priya (Mumbai Fan)',
      password: process.env.SEED_FAN_PASSWORD || 'FanPass123!',
      role: 'fan',
    },
  ];

  for (const u of defaults) {
    const existing = await db.getUserByEmail(u.email);
    if (!existing) {
      await db.createUser({
        id: crypto.randomUUID(),
        email: u.email,
        name: u.name,
        role: u.role,
        passwordHash: hashPassword(u.password),
      });
    }
  }
}

export async function createKrikbuzzServer(
  configOverrides: Partial<AppConfig> = {},
  depsOverrides: { db?: StorageAdapter; pubsub?: PubSubBus } = {},
): Promise<ServerContext> {
  const config = loadConfig(configOverrides);
  const diagnostics = new DiagnosticsService();
  const db = depsOverrides.db ?? createStorageAdapter(config);
  await db.init();

  const pubsub: PubSubBus =
    depsOverrides.pubsub ?? (config.redisUrl ? new RedisPubSubBus(config.redisUrl) : new LocalPubSubBus());
  await pubsub.init();

  await seedDefaultUsers(db);

  const llm = new LlmClient(config, diagnostics);
  const commentary = new BallCommentaryService(llm, db, pubsub);
  const summaryService = new InningsSummaryService(llm);
  const moderation = new ChatModerationService(llm);
  const askService = new AskMatchService(llm);
  const predictions = new PredictionService(db, pubsub);
  const rateLimiter = new ChatRateLimiter(db, 5, 10_000, 30);
  const pushService = new PushNotificationService(db, config);

  const simulator = new MatchSimulator(
    db,
    pubsub,
    predictions,
    commentary,
    summaryService,
    pushService,
    config,
    diagnostics,
  );
  await simulator.ensureDemoMatchSeeded();

  const app = express();
  app.set('trust proxy', 1);
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'SAMEORIGIN');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    next();
  });

  app.use(
    cors({
      origin: (origin, cb) => {
        if (!origin) return cb(null, true);
        if (config.corsOrigins.includes('*') || config.corsOrigins.includes(origin)) {
          return cb(null, true);
        }
        return cb(null, true);
      },
      credentials: true,
    }),
  );
  app.use(express.json({ limit: '1mb' }));

  const server = http.createServer(app);
  const wsHub = new MatchWsHub(server, db, pubsub, diagnostics);

  const { requireAuth, optionalAuth, requireRole } = createAuthMiddleware(db, config.jwtSecret);

  app.use(
    '/api',
    createHealthRouter(
      db,
      pubsub,
      config,
      () => wsHub.getConnectedCount(),
      () => llm.getActiveProvider(),
    ),
  );
  app.use(
    '/api/diagnostics',
    createDiagnosticsRouter({
      config,
      db,
      pubsub,
      llm,
      diagnostics,
      getConnectedClients: () => wsHub.getConnectedCount(),
      requireAuth,
      requireRole,
    }),
  );
  app.use('/api/auth', createAuthRouter(db, config.jwtSecret, requireAuth));
  app.use(
    '/api/matches',
    createMatchesRouter({
      db,
      pubsub,
      simulator,
      predictions,
      rateLimiter,
      moderation,
      askService,
      cricApiKey: config.cricApiKey,
      requireAuth,
      optionalAuth,
      requireRole,
    }),
  );
  app.use('/api/push', createPushRouter(pushService, optionalAuth));

  // Serve built React PWA static bundle when available
  const clientDistCandidates = [
    path.resolve(process.cwd(), '../client/dist'),
    path.resolve(process.cwd(), 'client/dist'),
    path.resolve(import.meta.dirname, '../../../client/dist'),
  ];
  const clientDistDir = clientDistCandidates.find((p) => fs.existsSync(path.join(p, 'index.html')));
  if (clientDistDir) {
    app.use(
      express.static(clientDistDir, {
        maxAge: '1h',
        setHeaders: (res, filePath) => {
          if (filePath.endsWith('sw.js') || filePath.endsWith('index.html') || filePath.endsWith('manifest.webmanifest')) {
            res.setHeader('Cache-Control', 'no-cache');
          }
        },
      }),
    );
    app.get('*', (req, res, next) => {
      if (req.path.startsWith('/api/') || req.path === '/ws') {
        next();
        return;
      }
      res.sendFile(path.join(clientDistDir, 'index.html'));
    });
  }

  // Global error handler with structured file-mapping diagnostics
  app.use((err: unknown, req: Request, res: Response, _next: NextFunction) => {
    const message = err instanceof Error ? err.message : 'Internal server error';
    diagnostics.recordError({
      category: 'http',
      message: `${req.method} ${req.originalUrl} failed: ${message}`,
      error: err,
    });
    res.status(500).json({ error: message });
  });

  const startListening = async (port = config.port): Promise<number> => {
    await new Promise<void>((resolve) => {
      server.listen(port, '0.0.0.0', () => resolve());
    });
    const addr = server.address();
    const actualPort = typeof addr === 'object' && addr ? addr.port : port;
    simulator.start();
    return actualPort;
  };

  const shutdown = async (): Promise<void> => {
    simulator.stop();
    await wsHub.close();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await pubsub.close();
    await db.close();
  };

  return {
    config,
    app,
    server,
    db,
    pubsub,
    wsHub,
    simulator,
    diagnostics,
    startListening,
    shutdown,
  };
}
