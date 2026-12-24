import { Redis } from 'ioredis';
import { WsBroadcastEvent } from '../types.js';
import { PubSubBus, PubSubHandler } from './bus.js';

const CHANNEL = 'krikbuzz:match:events';

export class RedisPubSubBus implements PubSubBus {
  public readonly kind = 'redis' as const;
  private pub: Redis;
  private sub: Redis;
  private handlers = new Set<PubSubHandler>();

  constructor(redisUrl: string) {
    this.pub = new Redis(redisUrl, { maxRetriesPerRequest: 3, lazyConnect: true });
    this.sub = new Redis(redisUrl, { maxRetriesPerRequest: 3, lazyConnect: true });
  }

  async init(): Promise<void> {
    await Promise.all([this.pub.connect(), this.sub.connect()]);
    this.sub.on('message', (channel: string, raw: string) => {
      if (channel !== CHANNEL) return;
      try {
        const parsed = JSON.parse(raw) as WsBroadcastEvent;
        for (const h of this.handlers) {
          h(parsed);
        }
      } catch {
        // Ignore malformed pub/sub message
      }
    });
    await this.sub.subscribe(CHANNEL);
  }

  async publish(event: WsBroadcastEvent): Promise<void> {
    await this.pub.publish(CHANNEL, JSON.stringify(event));
  }

  subscribe(handler: PubSubHandler): () => void {
    this.handlers.add(handler);
    return () => {
      this.handlers.delete(handler);
    };
  }

  /**
   * Lease-based leader lock so multiple instances sharing Redis/Postgres
   * only run one active demo ball simulator at a time.
   */
  async tryAcquireLeaderLock(key: string, instanceId: string, ttlMs: number): Promise<boolean> {
    const lua = `
      local cur = redis.call("GET", KEYS[1])
      if not cur then
        redis.call("SET", KEYS[1], ARGV[1], "PX", ARGV[2])
        return 1
      elseif cur == ARGV[1] then
        redis.call("PEXPIRE", KEYS[1], ARGV[2])
        return 1
      else
        return 0
      end
    `;
    const res = await this.pub.eval(lua, 1, key, instanceId, String(ttlMs));
    return Number(res) === 1;
  }

  async close(): Promise<void> {
    this.handlers.clear();
    await Promise.allSettled([this.sub.quit(), this.pub.quit()]);
  }
}
