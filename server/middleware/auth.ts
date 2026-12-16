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

export async function resolveOwnerFromRequest(req: Request): Promise<AuthenticatedOwner | null> {
  const token = req.cookies?.[SESSION_COOKIE_NAME];
  if (!token || typeof token !== 'string') {
    return null;
  }

  try {
    const payload = verifySessionToken(token);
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
      .where(eq(users.id, payload.sub))
      .limit(1);

    const owner = rows[0];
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
