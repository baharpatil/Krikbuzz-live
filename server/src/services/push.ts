import crypto from 'node:crypto';
import webpush from 'web-push';
import { AppConfig } from '../config.js';
import { StorageAdapter } from '../db/adapter.js';
import { BallRecord, PushSubscriptionRecord } from '../types.js';

export class PushNotificationService {
  public readonly publicKey: string;
  private readonly enabled: boolean;

  constructor(
    private db: StorageAdapter,
    config: AppConfig,
  ) {
    if (config.vapidPublicKey && config.vapidPrivateKey) {
      this.publicKey = config.vapidPublicKey;
      webpush.setVapidDetails(config.vapidSubject, config.vapidPublicKey, config.vapidPrivateKey);
      this.enabled = true;
    } else {
      const generated = webpush.generateVAPIDKeys();
      this.publicKey = generated.publicKey;
      webpush.setVapidDetails(config.vapidSubject, generated.publicKey, generated.privateKey);
      this.enabled = true;
    }
  }

  async subscribe(params: {
    userId: string | null;
    matchId: string;
    endpoint: string;
    keys: { p256dh: string; auth: string };
  }): Promise<PushSubscriptionRecord> {
    return this.db.savePushSubscription({
      id: crypto.randomUUID(),
      userId: params.userId,
      matchId: params.matchId,
      endpoint: params.endpoint,
      keys: params.keys,
      createdAt: new Date().toISOString(),
    });
  }

  async unsubscribe(endpoint: string): Promise<void> {
    await this.db.deletePushSubscription(endpoint);
  }

  async notifyWicket(matchId: string, ball: BallRecord): Promise<{ sent: number }> {
    if (!this.enabled || !ball.isWicket) return { sent: 0 };
    const subs = await this.db.listPushSubscriptions(matchId);
    if (subs.length === 0) return { sent: 0 };

    const payload = JSON.stringify({
      title: `WICKET! ${ball.batter} OUT`,
      body: `${ball.bowler} strikes (${ball.wicketType ?? 'out'}) — Score: ${ball.scoreSnapshot.runs}/${ball.scoreSnapshot.wickets} (${ball.scoreSnapshot.overs} ov)`,
      matchId,
      seq: ball.seq,
      tag: `wicket-${matchId}-${ball.seq}`,
    });

    let sent = 0;
    await Promise.all(
      subs.map(async (sub) => {
        try {
          await webpush.sendNotification(
            {
              endpoint: sub.endpoint,
              keys: sub.keys,
            },
            payload,
          );
          sent += 1;
        } catch (err: unknown) {
          const status = (err as { statusCode?: number })?.statusCode;
          if (status === 404 || status === 410) {
            await this.db.deletePushSubscription(sub.endpoint).catch(() => {});
          }
        }
      }),
    );

    return { sent };
  }
}
