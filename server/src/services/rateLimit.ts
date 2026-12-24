import { StorageAdapter } from '../db/adapter.js';

/**
 * Sliding-window rate limiter (5 accepted chat messages per 10 seconds) per user,
 * plus duplicate-spam protection and an anti-flood burst guard.
 */
export class ChatRateLimiter {
  private readonly maxMessages: number;
  private readonly maxAttempts: number;
  private readonly windowMs: number;
  private acceptedBuckets = new Map<string, number[]>();
  private attemptBuckets = new Map<string, number[]>();
  private lastMessageByUser = new Map<string, { text: string; at: number }>();

  constructor(
    private db: StorageAdapter,
    maxMessages = 5,
    windowMs = 10_000,
    maxAttempts = 30,
  ) {
    this.maxMessages = maxMessages;
    this.windowMs = windowMs;
    this.maxAttempts = maxAttempts;
  }

  isDuplicateSpam(userId: string, text: string): boolean {
    const normalized = text.trim().toLowerCase().replace(/\s+/g, ' ');
    const prev = this.lastMessageByUser.get(userId);
    if (!prev) return false;
    return prev.text === normalized && Date.now() - prev.at < 30_000;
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

  recordAccepted(userId: string, text?: string): void {
    const now = Date.now();
    const cutoff = now - this.windowMs;
    const recentAccepted = (this.acceptedBuckets.get(userId) ?? []).filter((ts) => ts > cutoff);
    recentAccepted.push(now);
    this.acceptedBuckets.set(userId, recentAccepted);
    if (text) {
      this.lastMessageByUser.set(userId, {
        text: text.trim().toLowerCase().replace(/\s+/g, ' '),
        at: now,
      });
    }
  }
}
