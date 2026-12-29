import type { NextFunction, Request, Response } from 'express';
import { eq } from 'drizzle-orm';
import { getDb } from '../db/index.js';
import { users } from '../db/schema.js';
import {
  clearSessionCookie,
  SESSION_COOKIE_NAME,
  verifySessionToken,
} from '../utils/jwt.js';
import type { AuthorizedRole } from '../../shared/types.js';
import { AppError } from './errorHandler.js';

export interface AuthenticatedOwner {
  id: string;
  fullName: string;
  email: string;
  role: AuthorizedRole;
  lastLoginAt: Date | null;
  passwordChangedAt: Date | null;
  createdAt: Date;
}

declare global {
  namespace Express {
    interface Request {
      owner?: AuthenticatedOwner;
    }
  }
}

// Per-user short-lived in-memory cache so ADMIN & OWNER sessions stay completely isolated
interface CachedUserRecord {
  user: AuthenticatedOwner & { isActive: boolean };
  expiresAt: number;
}

const USER_CACHE_TTL_MS = 30_000;
const cachedUsers = new Map<string, CachedUserRecord>();

export function invalidateOwnerCache(userId?: string): void {
  if (userId) {
    cachedUsers.delete(userId);
    return;
  }
  cachedUsers.clear();
}

function isAuthorizedRole(role: string): role is AuthorizedRole {
  return role === 'ADMIN' || role === 'OWNER';
}

async function fetchAuthorizedUserById(userId: string) {
  const hit = cachedUsers.get(userId);
  if (hit && hit.expiresAt > Date.now()) {
    return hit.user;
  }

  const db = getDb();
  const rows = await db
    .select({
      id: users.id,
      fullName: users.fullName,
      email: users.email,
      role: users.role,
      isActive: users.isActive,
      lastLoginAt: users.lastLoginAt,
      passwordChangedAt: users.passwordChangedAt,
      createdAt: users.createdAt,
    })
    .from(users)
    .where(eq(users.id, userId))
    .limit(1);

  const row = rows[0];
  if (!row || !isAuthorizedRole(row.role)) {
    return null;
  }

  const record = {
    id: row.id,
    fullName: row.fullName,
    email: row.email,
    role: row.role,
    isActive: row.isActive,
    lastLoginAt: row.lastLoginAt,
    passwordChangedAt: row.passwordChangedAt,
    createdAt: row.createdAt,
  };

  cachedUsers.set(userId, { user: record, expiresAt: Date.now() + USER_CACHE_TTL_MS });
  return record;
}

export async function resolveOwnerFromRequest(req: Request): Promise<AuthenticatedOwner | null> {
  const token = req.cookies?.[SESSION_COOKIE_NAME];
  if (!token || typeof token !== 'string') {
    return null;
  }

  try {
    const payload = verifySessionToken(token);
    const user = await fetchAuthorizedUserById(payload.sub);

    if (!user || !user.isActive || !isAuthorizedRole(user.role)) {
      return null;
    }

    // Revoke any token issued prior to the last password change/reset for THIS user only
    if (user.passwordChangedAt && payload.iat) {
      const changedAtSec = Math.floor(user.passwordChangedAt.getTime() / 1000);
      if (payload.iat < changedAtSec - 1) {
        return null;
      }
    }

    return {
      id: user.id,
      fullName: user.fullName,
      email: user.email,
      role: user.role,
      lastLoginAt: user.lastLoginAt,
      passwordChangedAt: user.passwordChangedAt,
      createdAt: user.createdAt,
    };
  } catch {
    return null;
  }
}

export async function requireOwner(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const user = await resolveOwnerFromRequest(req);
    if (!user) {
      clearSessionCookie(res);
      next(
        new AppError(
          401,
          'Authentication required. Please sign in with an authorized account.',
          'UNAUTHORIZED'
        )
      );
      return;
    }
    req.owner = user;
    next();
  } catch (err) {
    next(err);
  }
}

export const requireAuthorizedUser = requireOwner;

export async function requireAdmin(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const user = await resolveOwnerFromRequest(req);
    if (!user) {
      clearSessionCookie(res);
      next(
        new AppError(
          401,
          'Authentication required. Please sign in as Administrator.',
          'UNAUTHORIZED'
        )
      );
      return;
    }
    if (user.role !== 'ADMIN') {
      next(
        new AppError(
          403,
          'Administrator privileges are required for this action.',
          'FORBIDDEN_ADMIN_ONLY'
        )
      );
      return;
    }
    req.owner = user;
    next();
  } catch (err) {
    next(err);
  }
}
