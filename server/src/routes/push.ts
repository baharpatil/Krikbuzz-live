import { Router } from 'express';
import { AuthenticatedRequest } from '../auth/middleware.js';
import { PushNotificationService } from '../services/push.js';

export function createPushRouter(
  pushService: PushNotificationService,
  optionalAuth: ReturnType<typeof import('../auth/middleware.js').createAuthMiddleware>['optionalAuth'],
): Router {
  const router = Router();

  router.get('/vapid-public-key', (_req, res) => {
    res.json({ publicKey: pushService.publicKey });
  });

  router.post('/subscribe', optionalAuth, async (req: AuthenticatedRequest, res, next) => {
    try {
      const matchId = typeof req.body?.matchId === 'string' ? req.body.matchId.trim() : 'demo';
      const subscription = req.body?.subscription ?? req.body;
      const endpoint = typeof subscription?.endpoint === 'string' ? subscription.endpoint : '';
      const p256dh = typeof subscription?.keys?.p256dh === 'string' ? subscription.keys.p256dh : '';
      const auth = typeof subscription?.keys?.auth === 'string' ? subscription.keys.auth : '';

      if (!endpoint || !p256dh || !auth) {
        res.status(400).json({ error: 'Valid push subscription (endpoint, keys.p256dh, keys.auth) required' });
        return;
      }

      const saved = await pushService.subscribe({
        userId: req.user?.id ?? null,
        matchId,
        endpoint,
        keys: { p256dh, auth },
      });

      res.status(201).json({ subscribed: true, id: saved.id });
    } catch (err) {
      next(err);
    }
  });

  router.delete('/subscribe', async (req, res, next) => {
    try {
      const endpoint = typeof req.body?.endpoint === 'string' ? req.body.endpoint : '';
      if (!endpoint) {
        res.status(400).json({ error: 'endpoint required' });
        return;
      }
      await pushService.unsubscribe(endpoint);
      res.json({ unsubscribed: true });
    } catch (err) {
      next(err);
    }
  });

  return router;
}
