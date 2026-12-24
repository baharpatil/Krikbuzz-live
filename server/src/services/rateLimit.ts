import { StorageAdapter } from '../db/adapter.js';

/**
 * Sliding-window rate limiter (5 accepted chat messages per 10 seconds) per user,
 * plus an anti-flood burst guard (15 total requests per 10s) to protect LLM moderation quota.
 */
export class ChatRateLimiter {
  private readonly maxMessages: number;
  private readonly maxAttempts: number;
  private readonly windowMs: number;
  private acceptedBuckets = new Map<string, number[]>();
  private attemptBuckets = new Map<string, number[]>();

  constructor(
    private db: StorageAdapter,
    maxMessages = 5,
    windowMs = 10_000,
    maxAttempts = 15,
  ) {
    this.maxMessages = maxMessages;
    this.windowMs = windowMs;
    this.maxAttempts = maxAttempts;
  }

  async checkAllowed(userId: string): Promise<{ allowed: boolean; retryAfterSeconds: number }> {
    const now = Date.now();
    const cutoff = now - this.windowMs;

    const attempts = (this.attemptBuckets.get(userId) ?? []).filter((ts) => ts > cutoff);
    this.attemptBuckets.set(userId, attempts);
    if (attempts.length >= this.maxAttempts) {
      const retryAfterMs = Math.max(1000, attempts[0] + this.windowMs - now);
      return { allowed: false, retryAfterSeconds: Math.ceil(retryAfterMs / 1000) };
    }

    const recentAccepted = (this.acceptedBuckets.get(userId) ?? []).filter((ts) => ts > cutoff);
    this.acceptedBuckets.set(userId, recentAccepted);

    const dbCount = await this.db.countRecentChatMessages(userId, new Date(cutoff).toISOString());
    const effectiveCount = Math.max(recentAccepted.length, dbCount);

    if (effectiveCount >= this.maxMessages) {
      const oldest = recentAccepted[0] ?? now - Math.floor(this.windowMs / 2);
      const retryAfterMs = Math.max(1000, oldest + this.windowMs - now);
      return { allowed: false, retryAfterSeconds: Math.ceil(retryAfterMs / 1000) };
    }

    attempts.push(now);
    this.attemptBuckets.set(userId, attempts);
    return { allowed: true, retryAfterSeconds: 0 };
  }

  recordAccepted(userId: string): void {
    const now = Date.now();
    const cutoff = now - this.windowMs;
    const recentAccepted = (this.acceptedBuckets.get(userId) ?? []).filter((ts) => ts > cutoff);
    recentAccepted.push(now);
    this.acceptedBuckets.set(userId, recentAccepted);
  }
}
