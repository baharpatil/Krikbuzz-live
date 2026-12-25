import crypto from 'node:crypto';
import { AppConfig } from '../config.js';
import { StorageAdapter } from '../db/adapter.js';
import { PubSubBus } from '../pubsub/bus.js';

export type DiagnosticSeverity = 'error' | 'warn';
export type DiagnosticCategory =
  | 'database'
  | 'websocket'
  | 'pubsub'
  | 'simulator'
  | 'ai'
  | 'push'
  | 'http'
  | 'security'
  | 'process';

export interface DiagnosticIncident {
  id: string;
  severity: DiagnosticSeverity;
  category: DiagnosticCategory;
  message: string;
  sourceFile: string;
  line: number | null;
  suggestedFix: string;
  stackSnippet: string | null;
  count: number;
  firstOccurredAt: string;
  lastOccurredAt: string;
}

export interface SubsystemCheck {
  id: string;
  name: string;
  status: 'ok' | 'warn' | 'error';
  summary: string;
  fileToCheck: string;
  suggestedFix: string | null;
}

export interface DiagnosticsReport {
  overallStatus: 'healthy' | 'attention' | 'degraded';
  checkedAt: string;
  uptimeSeconds: number;
  instanceId: string;
  nodeVersion: string;
  nodeEnv: string;
  memoryMb: {
    rss: number;
    heapUsed: number;
    heapTotal: number;
  };
  metrics: {
    connectedWsClients: number;
    slowConsumerDrops: number;
    totalSimTicks: number;
    lastSimTickAt: string | null;
    lastAiProvider: string;
    lastAiOk: boolean | null;
    lastAiMessage: string | null;
    matchesCount: number;
    liveMatchesCount: number;
    upcomingMatchesCount: number;
  };
  checks: SubsystemCheck[];
  recentErrors: DiagnosticIncident[];
  hostingChecklist: Array<{ item: string; ready: boolean; fileOrEnv: string; note: string }>;
}

const DEFAULT_FIX_HINTS: Record<DiagnosticCategory, { file: string; fix: string }> = {
  database: {
    file: 'server/src/db/sqlite.ts (or server/src/db/postgres.ts)',
    fix: 'Verify DATABASE_URL or SQLITE_PATH permissions, connection pool limits, and schema migrations.',
  },
  websocket: {
    file: 'server/src/ws/hub.ts',
    fix: 'Check /ws upgrade handler, client reconnect since=<seq> replay, and slow consumer buffer limits.',
  },
  pubsub: {
    file: 'server/src/pubsub/redis.ts',
    fix: 'Confirm REDIS_URL is reachable and Redis server is healthy for multi-instance fan-out.',
  },
  simulator: {
    file: 'server/src/cricket/simulator.ts',
    fix: 'Inspect simulator tick loop, SIMULATOR_INTERVAL_MS (<=3000ms), or Redis leader lock.',
  },
  ai: {
    file: 'server/src/ai/llmClient.ts',
    fix: 'Verify GEMINI_API_KEY / GROQ_API_KEY / OPENROUTER_API_KEY and quota in .env. Grounded fallback remains active.',
  },
  push: {
    file: 'server/src/services/push.ts',
    fix: 'Ensure VAPID_PUBLIC_KEY / VAPID_PRIVATE_KEY are set in .env and clients run over HTTPS (or localhost).',
  },
  http: {
    file: 'server/src/routes/matches.ts',
    fix: 'Check request validation, error middleware in server/src/app.ts, and client API call payloads.',
  },
  security: {
    file: 'server/src/config.ts & .env',
    fix: 'Set a strong random JWT_SECRET (32+ chars) in .env before deploying publicly.',
  },
  process: {
    file: 'server/src/index.ts',
    fix: 'Inspect unhandled promise rejections or uncaught exceptions in server logs.',
  },
};

function extractSourceLocation(err: unknown): { file: string | null; line: number | null; stackSnippet: string | null } {
  if (!(err instanceof Error) || !err.stack) {
    return { file: null, line: null, stackSnippet: null };
  }
  const lines = err.stack.split('\n').slice(0, 6);
  const stackSnippet = lines.join('\n');

  for (const frame of lines) {
    const match = frame.match(/(server[\\/](?:src|dist)[\\/][^:)\s]+):(\d+):(\d+)/i);
    if (match) {
      const normalizedFile = match[1].replace(/\\/g, '/').replace('server/dist/', 'server/src/').replace(/\.js$/, '.ts');
      return {
        file: normalizedFile,
        line: Number(match[2]),
        stackSnippet,
      };
    }
  }
  return { file: null, line: null, stackSnippet };
}

export class DiagnosticsService {
  private readonly startedAt = Date.now();
  private incidents = new Map<string, DiagnosticIncident>();
  private slowConsumerDrops = 0;
  private totalSimTicks = 0;
  private lastSimTickAt: string | null = null;
  private lastAiOk: boolean | null = null;
  private lastAiMessage: string | null = null;
  private lastAiProvider = 'fallback';

  recordError(params: {
    severity?: DiagnosticSeverity;
    category: DiagnosticCategory;
    message: string;
    error?: unknown;
    sourceFile?: string;
    suggestedFix?: string;
  }): void {
    const severity = params.severity ?? 'error';
    const extracted = extractSourceLocation(params.error);
    const defaults = DEFAULT_FIX_HINTS[params.category];
    const sourceFile = params.sourceFile ?? extracted.file ?? defaults.file;
    const suggestedFix = params.suggestedFix ?? defaults.fix;
    const errDetail = params.error instanceof Error ? params.error.message : '';
    const fullMessage = errDetail && !params.message.includes(errDetail)
      ? `${params.message}: ${errDetail}`
      : params.message;

    const dedupeKey = `${params.category}:${sourceFile}:${fullMessage.slice(0, 120)}`;
    const now = new Date().toISOString();
    const existing = this.incidents.get(dedupeKey);

    if (existing) {
      existing.count += 1;
      existing.lastOccurredAt = now;
      if (extracted.stackSnippet) existing.stackSnippet = extracted.stackSnippet;
      return;
    }

    if (this.incidents.size >= 60) {
      const oldestKey = this.incidents.keys().next().value;
      if (oldestKey) this.incidents.delete(oldestKey);
    }

    this.incidents.set(dedupeKey, {
      id: crypto.randomUUID(),
      severity,
      category: params.category,
      message: fullMessage,
      sourceFile,
      line: extracted.line,
      suggestedFix,
      stackSnippet: extracted.stackSnippet,
      count: 1,
      firstOccurredAt: now,
      lastOccurredAt: now,
    });
  }

  markSimulatorTick(): void {
    this.totalSimTicks += 1;
    this.lastSimTickAt = new Date().toISOString();
  }

  markSlowConsumerDrop(matchId: string): void {
    this.slowConsumerDrops += 1;
    this.recordError({
      severity: 'warn',
      category: 'websocket',
      message: `Dropped stalled WebSocket client buffer on match "${matchId}" (>2MB queued)`,
      sourceFile: 'server/src/ws/hub.ts',
      suggestedFix: 'Client connection stalled; check client network or adjust bufferedAmount threshold in server/src/ws/hub.ts.',
    });
  }

  recordAiStatus(provider: string, ok: boolean, detail?: string): void {
    this.lastAiProvider = provider;
    this.lastAiOk = ok;
    this.lastAiMessage = detail ?? (ok ? `${provider} responded cleanly` : `${provider} call failed`);
    if (!ok) {
      this.recordError({
        severity: 'warn',
        category: 'ai',
        message: `AI provider (${provider}) fallback activated: ${this.lastAiMessage}`,
        sourceFile: 'server/src/ai/llmClient.ts',
        suggestedFix:
          'Check API key validity, model name, network egress, or rate limits in .env and server/src/ai/llmClient.ts. Deterministic grounded engine continues running without interruption.',
      });
    }
  }

  clearErrors(): void {
    this.incidents.clear();
  }

  async buildReport(deps: {
    config: AppConfig;
    db: StorageAdapter;
    pubsub: PubSubBus;
    getConnectedWsClients: () => number;
    activeAiProvider: string;
  }): Promise<DiagnosticsReport> {
    const { config, db, pubsub, getConnectedWsClients, activeAiProvider } = deps;
    const checks: SubsystemCheck[] = [];

    // 1. Database check
    let matchesCount = 0;
    let liveMatchesCount = 0;
    let upcomingMatchesCount = 0;
    let anyAutoSimRunning = false;
    try {
      const t0 = performance.now();
      const matches = await db.listMatches();
      const dbMs = performance.now() - t0;
      matchesCount = matches.length;
      liveMatchesCount = matches.filter((m) => m.status === 'live').length;
      upcomingMatchesCount = matches.filter((m) => m.status === 'upcoming').length;
      anyAutoSimRunning = matches.some((m) => m.simulatorRunning && m.status !== 'upcoming');

      const sqliteInProd = config.nodeEnv === 'production' && db.kind === 'sqlite';
      const suspectedDbEnvTypo = Object.keys(process.env).find(
        (k) => k !== 'DATABASE_URL' && k !== 'database_url' && /database/i.test(k),
      );
      checks.push({
        id: 'database',
        name: `Persistence (${db.kind.toUpperCase()})`,
        status: sqliteInProd ? 'warn' : 'ok',
        summary: sqliteInProd
          ? suspectedDbEnvTypo
            ? `Using SQLite in production — found env key "${suspectedDbEnvTypo}" instead of exact "DATABASE_URL"!`
            : `Connected in ${dbMs.toFixed(1)}ms, but SQLite is single-node only in production.`
          : `Connected (${db.kind}) · query ${dbMs.toFixed(1)}ms · ${matchesCount} matches tracked.`,
        fileToCheck: db.kind === 'postgres' ? 'server/src/db/postgres.ts' : 'server/src/db/sqlite.ts',
        suggestedFix: sqliteInProd
          ? suspectedDbEnvTypo
            ? `Rename "${suspectedDbEnvTypo}" to exact "DATABASE_URL" (all caps with underscore) in Render Environment.`
            : 'Set DATABASE_URL=postgresql://... in .env / host environment for multi-instance persistence.'
          : null,
      });
    } catch (err) {
      this.recordError({ category: 'database', message: 'Database health check failed', error: err });
      checks.push({
        id: 'database',
        name: 'Persistence',
        status: 'error',
        summary: err instanceof Error ? err.message : 'Database unreachable',
        fileToCheck: 'server/src/db/index.ts',
        suggestedFix: 'Check SQLITE_PATH file permissions or DATABASE_URL connection string in .env.',
      });
    }

    // 2. PubSub / Redis check
    const redisMissingInProd = config.nodeEnv === 'production' && pubsub.kind === 'local';
    checks.push({
      id: 'pubsub',
      name: `Event Bus (${pubsub.kind})`,
      status: redisMissingInProd ? 'warn' : 'ok',
      summary:
        pubsub.kind === 'redis'
          ? 'Redis Pub/Sub active for horizontal multi-instance WebSocket scaling.'
          : redisMissingInProd
            ? 'In-memory pub/sub active (fine for 1 instance; set REDIS_URL to scale across 2+ instances).'
            : 'Local in-memory pub/sub active (zero-config mode).',
      fileToCheck: pubsub.kind === 'redis' ? 'server/src/pubsub/redis.ts' : 'server/src/pubsub/bus.ts',
      suggestedFix: redisMissingInProd ? 'Set REDIS_URL in .env to enable multi-instance G1 fan-out.' : null,
    });

    // 3. Simulator heartbeat check
    const simStale =
      config.simulatorEnabled &&
      anyAutoSimRunning &&
      this.lastSimTickAt !== null &&
      Date.now() - Date.parse(this.lastSimTickAt) > Math.max(10_000, config.simulatorIntervalMs * 4);

    checks.push({
      id: 'simulator',
      name: 'Ball Simulator',
      status: simStale ? 'warn' : 'ok',
      summary: !config.simulatorEnabled
        ? 'Simulator disabled via SIMULATOR_ENABLED=false (manual admin mode).'
        : simStale
          ? `Simulator tick delayed >10s (last tick ${this.lastSimTickAt}).`
          : `Healthy · interval ${config.simulatorIntervalMs}ms · ${this.totalSimTicks} ticks this boot.`,
      fileToCheck: 'server/src/cricket/simulator.ts',
      suggestedFix: simStale
        ? 'Inspect tick() loop or Redis leader lease in server/src/cricket/simulator.ts.'
        : null,
    });

    // 4. AI Provider check
    const aiIsFallback = activeAiProvider === 'fallback';
    checks.push({
      id: 'ai',
      name: `AI Engine (${activeAiProvider})`,
      status: this.lastAiOk === false ? 'warn' : 'ok',
      summary: aiIsFallback
        ? 'Deterministic grounded stats & moderation engine active (add GEMINI_API_KEY, GROQ_API_KEY, or OPENROUTER_API_KEY in .env for LLM prose).'
        : this.lastAiOk === false
          ? `Configured ${activeAiProvider} hit a fallback: ${this.lastAiMessage}`
          : `Live LLM provider "${activeAiProvider}" configured with deterministic numeric guardrail.`,
      fileToCheck: 'server/src/ai/llmClient.ts',
      suggestedFix: aiIsFallback
        ? 'Optional: set GEMINI_API_KEY / GROQ_API_KEY in .env for richer LLM commentary.'
        : this.lastAiOk === false
          ? 'Verify your API key, model ID, or quota in .env and server/src/ai/llmClient.ts.'
          : null,
    });

    // 5. Security & VAPID Push check
    checks.push({
      id: 'security',
      name: 'Auth & Security',
      status: config.usingDefaultJwtSecret ? 'warn' : 'ok',
      summary: config.usingDefaultJwtSecret
        ? 'Using default development JWT_SECRET — replace before public production launch.'
        : 'Custom JWT_SECRET configured; scrypt salted password hashing & server-side RBAC active.',
      fileToCheck: 'server/src/config.ts',
      suggestedFix: config.usingDefaultJwtSecret
        ? 'Generate a strong 32+ char JWT_SECRET in .env (and your hosting provider dashboard).'
        : null,
    });

    checks.push({
      id: 'push',
      name: 'Wicket Push Alerts (VAPID)',
      status: config.hasStaticVapidKeys ? 'ok' : 'warn',
      summary: config.hasStaticVapidKeys
        ? 'Static VAPID keys configured for persistent Web Push subscriptions.'
        : 'Ephemeral VAPID keys generated for this boot (browser subscriptions reset on server restart).',
      fileToCheck: 'server/src/services/push.ts',
      suggestedFix: config.hasStaticVapidKeys
        ? null
        : 'Run `npx web-push generate-vapid-keys` and set VAPID_PUBLIC_KEY + VAPID_PRIVATE_KEY in .env.',
    });

    const mem = process.memoryUsage();
    const recentErrors = Array.from(this.incidents.values()).sort((a, b) =>
      b.lastOccurredAt.localeCompare(a.lastOccurredAt),
    );
    const hasError = checks.some((c) => c.status === 'error') || recentErrors.some((e) => e.severity === 'error');
    const hasWarn = checks.some((c) => c.status === 'warn') || recentErrors.length > 0;

    return {
      overallStatus: hasError ? 'degraded' : hasWarn ? 'attention' : 'healthy',
      checkedAt: new Date().toISOString(),
      uptimeSeconds: Math.floor((Date.now() - this.startedAt) / 1000),
      instanceId: config.instanceId,
      nodeVersion: process.version,
      nodeEnv: config.nodeEnv,
      memoryMb: {
        rss: Math.round(mem.rss / 1024 / 1024),
        heapUsed: Math.round(mem.heapUsed / 1024 / 1024),
        heapTotal: Math.round(mem.heapTotal / 1024 / 1024),
      },
      metrics: {
        connectedWsClients: getConnectedWsClients(),
        slowConsumerDrops: this.slowConsumerDrops,
        totalSimTicks: this.totalSimTicks,
        lastSimTickAt: this.lastSimTickAt,
        lastAiProvider: this.lastAiProvider || activeAiProvider,
        lastAiOk: this.lastAiOk,
        lastAiMessage: this.lastAiMessage,
        matchesCount,
        liveMatchesCount,
        upcomingMatchesCount,
      },
      checks,
      recentErrors,
      hostingChecklist: [
        {
          item: 'Strong JWT_SECRET set in environment',
          ready: !config.usingDefaultJwtSecret,
          fileOrEnv: '.env -> JWT_SECRET',
          note: 'Required so user session tokens cannot be forged.',
        },
        {
          item: 'Persistent PostgreSQL database (recommended for cloud hosts)',
          ready: db.kind === 'postgres',
          fileOrEnv: '.env -> DATABASE_URL (server/src/db/postgres.ts)',
          note: 'Cloud containers reset local files on redeploy unless mounted to persistent storage.',
        },
        {
          item: 'Static VAPID keys for Web Push wicket notifications',
          ready: config.hasStaticVapidKeys,
          fileOrEnv: '.env -> VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY',
          note: 'Keeps mobile/browser push subscriptions valid across server restarts.',
        },
        {
          item: 'Redis Pub/Sub for 2+ app replicas',
          ready: pubsub.kind === 'redis',
          fileOrEnv: '.env -> REDIS_URL (docker-compose.yml)',
          note: 'Needed only when scaling horizontally across multiple server instances.',
        },
      ],
    };
  }
}
