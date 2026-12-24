import crypto from 'node:crypto';
import path from 'node:path';
import dotenv from 'dotenv';

// Resolves cleanly to <repo-root> from both server/src/config.ts and server/dist/config.js
export const REPO_ROOT = path.resolve(import.meta.dirname, '../..');

dotenv.config({ path: path.join(REPO_ROOT, '.env') });
dotenv.config();

const DEFAULT_DEV_JWT_SECRET = 'krikbuzz-dev-secret-change-in-prod';

export interface AppConfig {
  port: number;
  nodeEnv: string;
  instanceId: string;
  jwtSecret: string;
  usingDefaultJwtSecret: boolean;
  databaseUrl: string | undefined;
  sqlitePath: string;
  redisUrl: string | undefined;
  simulatorEnabled: boolean;
  simulatorIntervalMs: number;
  demoMatchOvers: number;
  cricApiKey: string | undefined;
  aiProvider: 'auto' | 'gemini' | 'groq' | 'openrouter' | 'fallback';
  geminiApiKey: string | undefined;
  geminiModel: string;
  groqApiKey: string | undefined;
  groqModel: string;
  openrouterApiKey: string | undefined;
  openrouterModel: string;
  vapidPublicKey: string | undefined;
  vapidPrivateKey: string | undefined;
  hasStaticVapidKeys: boolean;
  vapidSubject: string;
  corsOrigins: string[];
}

function resolveSqlitePath(rawPath: string | undefined): string {
  const trimmed = rawPath?.trim();
  if (!trimmed) {
    return path.join(REPO_ROOT, 'data', 'krikbuzz.db');
  }
  if (trimmed === ':memory:' || path.isAbsolute(trimmed)) {
    return trimmed;
  }
  return path.resolve(REPO_ROOT, trimmed);
}

function cleanDatabaseUrl(raw: string | undefined): string | undefined {
  if (!raw) return undefined;
  let cleaned = raw.trim();
  cleaned = cleaned.replace(/^DATABASE_URL\s*=\s*/i, '').trim();
  cleaned = cleaned.replace(/^psql\s+/i, '').trim();
  cleaned = cleaned.replace(/^['"]|['"]$/g, '').trim();
  return cleaned || undefined;
}

export function loadConfig(overrides: Partial<AppConfig> = {}): AppConfig {
  const intervalRaw = Number(process.env.SIMULATOR_INTERVAL_MS ?? '2500');
  const simulatorIntervalMs = Number.isFinite(intervalRaw)
    ? Math.max(250, Math.min(3000, intervalRaw))
    : 2500;

  const oversRaw = Number(process.env.DEMO_MATCH_OVERS ?? '5');
  const demoMatchOvers = Number.isFinite(oversRaw) && oversRaw >= 2 && oversRaw <= 20 ? Math.floor(oversRaw) : 5;

  const corsRaw = process.env.CORS_ORIGIN ?? 'http://localhost:5173,http://localhost:3000';
  const rawJwtSecret = process.env.JWT_SECRET?.trim();
  const jwtSecret = rawJwtSecret || DEFAULT_DEV_JWT_SECRET;
  const vapidPublicKey = process.env.VAPID_PUBLIC_KEY?.trim() || undefined;
  const vapidPrivateKey = process.env.VAPID_PRIVATE_KEY?.trim() || undefined;

  const cfg: AppConfig = {
    port: Number(process.env.PORT ?? '3000'),
    nodeEnv: process.env.NODE_ENV ?? 'development',
    instanceId: process.env.INSTANCE_ID ?? `inst-${crypto.randomUUID().slice(0, 8)}`,
    jwtSecret,
    usingDefaultJwtSecret: !rawJwtSecret || rawJwtSecret === 'change-me-to-a-long-random-secret-in-production' || rawJwtSecret === DEFAULT_DEV_JWT_SECRET,
    databaseUrl: cleanDatabaseUrl(process.env.DATABASE_URL ?? process.env.database_url),
    sqlitePath: resolveSqlitePath(process.env.SQLITE_PATH),
    redisUrl: process.env.REDIS_URL?.trim() || undefined,
    simulatorEnabled: process.env.SIMULATOR_ENABLED !== 'false',
    simulatorIntervalMs,
    demoMatchOvers,
    cricApiKey: process.env.CRICAPI_KEY?.trim() || undefined,
    aiProvider: (process.env.AI_PROVIDER as AppConfig['aiProvider']) ?? 'auto',
    geminiApiKey: process.env.GEMINI_API_KEY?.trim() || undefined,
    geminiModel: process.env.GEMINI_MODEL?.trim() || 'gemini-flash-latest',
    groqApiKey: process.env.GROQ_API_KEY?.trim() || undefined,
    groqModel: process.env.GROQ_MODEL?.trim() || 'llama-3.1-8b-instant',
    openrouterApiKey: process.env.OPENROUTER_API_KEY?.trim() || undefined,
    openrouterModel: process.env.OPENROUTER_MODEL?.trim() || 'google/gemini-2.0-flash-001',
    vapidPublicKey,
    vapidPrivateKey,
    hasStaticVapidKeys: Boolean(vapidPublicKey && vapidPrivateKey),
    vapidSubject: process.env.VAPID_SUBJECT?.trim() || 'mailto:admin@krikbuzz.live',
    corsOrigins: corsRaw.split(',').map((s) => s.trim()).filter(Boolean),
    ...overrides,
  };

  return cfg;
}
