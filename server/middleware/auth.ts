import type { NextFunction, Request, Response } from 'express';
import { eq } from 'drizzle-orm';
import { getDb } from '../db/index.js';
import { users } from '../db/schema.js';
import {
  clearSessionCookie,
  SESSION_COOKIE_NAME,
  verifySessionToken,
} from '../utils/jwt.js';
import { AppError } from './errorHandler.js';

export interface AuthenticatedOwner {
  id: string;
  fullName: string;
  email: string;
  role: 'OWNER';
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

// Short-lived in-memory cache for the single Owner record (eliminates 1 DB round-trip per API call)
interface CachedOwnerRecord {
  owner: AuthenticatedOwner & { isActive: boolean };
  expiresAt: number;
}

const OWNER_CACHE_TTL_MS = 30_000;
let cachedOwner: CachedOwnerRecord | null = null;

export function invalidateOwnerCache(): void {
  cachedOwner = null;
}

async function fetchOwnerById(userId: string) {
  if (cachedOwner && cachedOwner.owner.id === userId && cachedOwner.expiresAt > Date.now()) {
    return cachedOwner.owner;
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
  if (!row || row.role !== 'OWNER') {
    return null;
  }

  const record = {
    id: row.id,
    fullName: row.fullName,
    email: row.email,
    role: 'OWNER' as const,
    isActive: row.isActive,
    lastLoginAt: row.lastLoginAt,
    passwordChangedAt: row.passwordChangedAt,
    createdAt: row.createdAt,
  };

  cachedOwner = { owner: record, expiresAt: Date.now() + OWNER_CACHE_TTL_MS };
  return record;
}

export async function resolveOwnerFromRequest(req: Request): Promise<AuthenticatedOwner | null> {
  const token = req.cookies?.[SESSION_COOKIE_NAME];
  if (!token || typeof token !== 'string') {
    return null;
  }

  try {
    const payload = verifySessionToken(token);
    const owner = await fetchOwnerById(payload.sub);

    if (!owner || !owner.isActive || owner.role !== 'OWNER') {
      return null;
    }

    // Revoke any token issued prior to the last password change/reset
    if (owner.passwordChangedAt && payload.iat) {
      const changedAtSec = Math.floor(owner.passwordChangedAt.getTime() / 1000);
      if (payload.iat < changedAtSec - 1) {
        return null;
      }
    }

    return {
      id: owner.id,
      fullName: owner.fullName,
      email: owner.email,
      role: 'OWNER',
      lastLoginAt: owner.lastLoginAt,
      passwordChangedAt: owner.passwordChangedAt,
      createdAt: owner.createdAt,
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
    const owner = await resolveOwnerFromRequest(req);
    if (!owner) {
      clearSessionCookie(res);
      next(new AppError(401, 'Authentication required. Please log in as Owner.', 'UNAUTHORIZED'));
      return;
    }
    req.owner = owner;
    next();
  } catch (err) {
    next(err);
  }
}
