import { EventEmitter } from 'node:events';
import { WsBroadcastEvent } from '../types.js';

export type PubSubHandler = (event: WsBroadcastEvent) => void;

export interface PubSubBus {
  readonly kind: 'local' | 'redis';
  init(): Promise<void>;
  publish(event: WsBroadcastEvent): Promise<void>;
  subscribe(handler: PubSubHandler): () => void;
  tryAcquireLeaderLock?(key: string, instanceId: string, ttlMs: number): Promise<boolean>;
  close(): Promise<void>;
}

export class LocalPubSubBus implements PubSubBus {
  public readonly kind = 'local' as const;
  private emitter = new EventEmitter();

  constructor() {
    this.emitter.setMaxListeners(100);
  }

  async init(): Promise<void> {
    // No external connection required
  }

  async publish(event: WsBroadcastEvent): Promise<void> {
    this.emitter.emit('event', event);
  }

  subscribe(handler: PubSubHandler): () => void {
    this.emitter.on('event', handler);
    return () => {
      this.emitter.off('event', handler);
    };
  }

  async close(): Promise<void> {
    this.emitter.removeAllListeners();
  }
}
