import { NextFunction, Request, Response } from 'express';
import { StorageAdapter } from '../db/adapter.js';
import { PublicUser, UserRole } from '../types.js';
import { toPublicUser, verifyToken } from './crypto.js';

export interface AuthenticatedRequest extends Request {
  user?: PublicUser;
}

function extractBearerToken(req: Request): string | null {
  const header = req.headers.authorization;
  if (!header) return null;
  const [scheme, token] = header.split(' ');
  if (!scheme || scheme.toLowerCase() !== 'bearer' || !token) return null;
  return token.trim();
}

export function createAuthMiddleware(db: StorageAdapter, jwtSecret: string) {
  const resolveUser = async (req: Request): Promise<PublicUser | null> => {
    const token = extractBearerToken(req);
    if (!token) return null;
    const payload = verifyToken(token, jwtSecret);
    if (!payload) return null;
    const dbUser = await db.getUserById(payload.sub);
    if (!dbUser) return null;
    return toPublicUser(dbUser);
  };

  const requireAuth = async (req: AuthenticatedRequest, res: Response, next: NextFunction): Promise<void> => {
    try {
      const user = await resolveUser(req);
      if (!user) {
        res.status(401).json({ error: 'Authentication required' });
        return;
      }
      req.user = user;
      next();
    } catch (err) {
      next(err);
    }
  };

  const optionalAuth = async (req: AuthenticatedRequest, _res: Response, next: NextFunction): Promise<void> => {
    try {
      const user = await resolveUser(req);
      if (user) req.user = user;
      next();
    } catch (err) {
      next(err);
    }
  };

  const requireRole = (role: UserRole) => {
    return (req: AuthenticatedRequest, res: Response, next: NextFunction): void => {
      if (!req.user) {
        res.status(401).json({ error: 'Authentication required' });
        return;
      }
      if (req.user.role !== role) {
        res.status(403).json({ error: `Forbidden: ${role} role required` });
        return;
      }
      next();
    };
  };

  return { requireAuth, optionalAuth, requireRole };
}
