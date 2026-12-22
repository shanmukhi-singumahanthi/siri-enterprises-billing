import type { NextFunction, Request, Response } from 'express';
import { openOfflineDb } from './db.js';
import { offlineRuntime } from './runtime.js';
import type { AuthenticatedOwner } from '../middleware/auth.js';
import { AppError } from '../middleware/errorHandler.js';
import {
  clearSessionCookie,
  SESSION_COOKIE_NAME,
  verifySessionToken,
} from '../utils/jwt.js';

interface SqliteOwnerRow {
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

export function getOfflineOwnerById(userId: string): (AuthenticatedOwner & { isActive: boolean }) | null {
  const { sqlite } = openOfflineDb(offlineRuntime.getDbPathOverride());
  const row = sqlite
    .prepare(
      `SELECT id, full_name, email, role, is_active, last_login_at, password_changed_at, created_at
       FROM users
       WHERE id = ? AND role = 'OWNER'
       LIMIT 1`
    )
    .get(userId) as Omit<SqliteOwnerRow, 'password_hash'> | undefined;

  if (!row) return null;

  return {
    id: row.id,
    fullName: row.full_name,
    email: row.email,
    role: 'OWNER',
    isActive: row.is_active === 1,
    lastLoginAt: row.last_login_at ? new Date(row.last_login_at) : null,
    passwordChangedAt: row.password_changed_at ? new Date(row.password_changed_at) : null,
    createdAt: new Date(row.created_at),
  };
}

export function getOfflineOwnerByEmail(email: string): SqliteOwnerRow | null {
  const { sqlite } = openOfflineDb(offlineRuntime.getDbPathOverride());
  const row = sqlite
    .prepare(
      `SELECT id, full_name, email, password_hash, role, is_active,
              last_login_at, password_changed_at, created_at
       FROM users
       WHERE lower(email) = lower(?) AND role = 'OWNER'
       LIMIT 1`
    )
    .get(email.trim()) as SqliteOwnerRow | undefined;

  return row ?? null;
}

/**
 * Resolves the signed HTTP-only Owner session cookie against local SQLite users.
 * Shares the exact JWT_SECRET and owner UUID with Neon online mode so sessions
 * survive online <-> offline transitions seamlessly without plaintext credentials.
 */
export function resolveOfflineOwnerFromRequest(req: Request): AuthenticatedOwner | null {
  const token = req.cookies?.[SESSION_COOKIE_NAME];
  if (!token || typeof token !== 'string') return null;

  try {
    const payload = verifySessionToken(token);
    const owner = getOfflineOwnerById(payload.sub);
    if (!owner || !owner.isActive || owner.role !== 'OWNER') {
      return null;
    }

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

export function requireOfflineOwner(req: Request, res: Response, next: NextFunction): void {
  const owner = resolveOfflineOwnerFromRequest(req);
  if (!owner) {
    clearSessionCookie(res);
    next(new AppError(401, 'Authentication required. Please log in as Owner.', 'UNAUTHORIZED'));
    return;
  }
  req.owner = owner;
  next();
}
