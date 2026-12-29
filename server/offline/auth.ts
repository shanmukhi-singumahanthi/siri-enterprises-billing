import type { NextFunction, Request, Response } from 'express';
import { openOfflineDb } from './db.js';
import { offlineRuntime } from './runtime.js';
import type { AuthenticatedOwner } from '../middleware/auth.js';
import type { AuthorizedRole } from '../../shared/types.js';
import { AppError } from '../middleware/errorHandler.js';
import {
  clearSessionCookie,
  SESSION_COOKIE_NAME,
  verifySessionToken,
} from '../utils/jwt.js';

interface SqliteUserRow {
  id: string;
  full_name: string;
  email: string;
  password_hash: string;
  role: string;
  is_active: number;
  last_login_at: string | null;
  password_changed_at: string | null;
  created_at: string;
}

function isAuthorizedRole(role: string): role is AuthorizedRole {
  return role === 'ADMIN' || role === 'OWNER';
}

export function getOfflineOwnerById(userId: string): (AuthenticatedOwner & { isActive: boolean }) | null {
  const { sqlite } = openOfflineDb(offlineRuntime.getDbPathOverride());
  const row = sqlite
    .prepare(
      `SELECT id, full_name, email, role, is_active, last_login_at, password_changed_at, created_at
       FROM users
       WHERE id = ? AND role IN ('ADMIN', 'OWNER')
       LIMIT 1`
    )
    .get(userId) as Omit<SqliteUserRow, 'password_hash'> | undefined;

  if (!row || !isAuthorizedRole(row.role)) return null;

  return {
    id: row.id,
    fullName: row.full_name,
    email: row.email,
    role: row.role,
    isActive: row.is_active === 1,
    lastLoginAt: row.last_login_at ? new Date(row.last_login_at) : null,
    passwordChangedAt: row.password_changed_at ? new Date(row.password_changed_at) : null,
    createdAt: new Date(row.created_at),
  };
}

export function getOfflineOwnerByEmail(email: string): SqliteUserRow | null {
  const { sqlite } = openOfflineDb(offlineRuntime.getDbPathOverride());
  const row = sqlite
    .prepare(
      `SELECT id, full_name, email, password_hash, role, is_active,
              last_login_at, password_changed_at, created_at
       FROM users
       WHERE lower(email) = lower(?) AND role IN ('ADMIN', 'OWNER')
       LIMIT 1`
    )
    .get(email.trim()) as SqliteUserRow | undefined;

  return row ?? null;
}

/**
 * Resolves the signed HTTP-only session cookie against local SQLite users (ADMIN & OWNER).
 * Shares JWT_SECRET and user UUIDs with Neon online mode so sessions survive online <-> offline
 * transitions seamlessly without plaintext credentials.
 */
export function resolveOfflineOwnerFromRequest(req: Request): AuthenticatedOwner | null {
  const token = req.cookies?.[SESSION_COOKIE_NAME];
  if (!token || typeof token !== 'string') return null;

  try {
    const payload = verifySessionToken(token);
    const user = getOfflineOwnerById(payload.sub);
    if (!user || !user.isActive || !isAuthorizedRole(user.role)) {
      return null;
    }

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

export function requireOfflineOwner(req: Request, res: Response, next: NextFunction): void {
  const user = resolveOfflineOwnerFromRequest(req);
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
}

export function requireOfflineAdmin(req: Request, res: Response, next: NextFunction): void {
  const user = resolveOfflineOwnerFromRequest(req);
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
}
