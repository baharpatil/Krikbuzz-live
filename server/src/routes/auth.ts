import crypto from 'node:crypto';
import { Router } from 'express';
import { hashPassword, signToken, toPublicUser, verifyPassword } from '../auth/crypto.js';
import { AuthenticatedRequest } from '../auth/middleware.js';
import { StorageAdapter } from '../db/adapter.js';
import { DuplicateError } from '../db/sqlite.js';

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function createAuthRouter(
  db: StorageAdapter,
  jwtSecret: string,
  requireAuth: ReturnType<typeof import('../auth/middleware.js').createAuthMiddleware>['requireAuth'],
): Router {
  const router = Router();

  router.post('/signup', async (req, res, next) => {
    try {
      const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
      const password = typeof req.body?.password === 'string' ? req.body.password : '';
      const name = typeof req.body?.name === 'string' ? req.body.name.trim() : '';

      if (!EMAIL_REGEX.test(email)) {
        res.status(400).json({ error: 'Valid email is required' });
        return;
      }
      if (password.length < 6) {
        res.status(400).json({ error: 'Password must be at least 6 characters' });
        return;
      }
      if (name.length < 1 || name.length > 80) {
        res.status(400).json({ error: 'Name is required (1-80 chars)' });
        return;
      }

      // Server strictly assigns 'fan' role regardless of any role field in body (M1)
      const created = await db.createUser({
        id: crypto.randomUUID(),
        email,
        name,
        role: 'fan',
        passwordHash: hashPassword(password),
      });

      const user = toPublicUser(created);
      const token = signToken(created, jwtSecret);
      res.status(201).json({ token, user });
    } catch (err) {
      if (err instanceof DuplicateError) {
        res.status(409).json({ error: err.message });
        return;
      }
      next(err);
    }
  });

  router.post('/login', async (req, res, next) => {
    try {
      const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
      const password = typeof req.body?.password === 'string' ? req.body.password : '';

      if (!email || !password) {
        res.status(400).json({ error: 'Email and password are required' });
        return;
      }

      const found = await db.getUserByEmail(email);
      if (!found || !verifyPassword(password, found.passwordHash)) {
        res.status(401).json({ error: 'Invalid email or password' });
        return;
      }

      const user = toPublicUser(found);
      const token = signToken(found, jwtSecret);
      res.json({ token, user });
    } catch (err) {
      next(err);
    }
  });

  router.get('/me', requireAuth, (req: AuthenticatedRequest, res) => {
    res.json({ user: req.user });
  });

  return router;
}
