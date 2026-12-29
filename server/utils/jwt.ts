import jwt, { type SignOptions } from 'jsonwebtoken';
import type { CookieOptions, Response } from 'express';
import { env, getJwtSecret } from '../config/env.js';

import type { AuthorizedRole } from '../../shared/types.js';

export const SESSION_COOKIE_NAME = 'siri_owner_session';

export interface SessionPayload {
  sub: string;
  email: string;
  role: AuthorizedRole;
  iat?: number;
  exp?: number;
}

export function signSessionToken(payload: Omit<SessionPayload, 'iat' | 'exp'>): string {
  const options: SignOptions = {
    expiresIn: env.JWT_EXPIRES_IN as SignOptions['expiresIn'],
  };
  return jwt.sign(payload, getJwtSecret(), options);
}

export function verifySessionToken(token: string): SessionPayload {
  const decoded = jwt.verify(token, getJwtSecret()) as SessionPayload;
  if (!decoded || !decoded.sub || (decoded.role !== 'OWNER' && decoded.role !== 'ADMIN')) {
    throw new Error('Invalid session token');
  }
  return decoded;
}

export function getSessionCookieOptions(): CookieOptions {
  const isHttpsProd =
    env.NODE_ENV === 'production' &&
    (Boolean(process.env.VERCEL || process.env.VERCEL_ENV) || env.APP_URL.startsWith('https://'));
  return {
    httpOnly: true,
    secure: isHttpsProd,
    sameSite: 'lax',
    path: '/',
    maxAge: 7 * 24 * 60 * 60 * 1000, // 7 days
  };
}

export function setSessionCookie(res: Response, token: string): void {
  res.cookie(SESSION_COOKIE_NAME, token, getSessionCookieOptions());
}

export function clearSessionCookie(res: Response): void {
  const opts = getSessionCookieOptions();
  res.clearCookie(SESSION_COOKIE_NAME, {
    httpOnly: opts.httpOnly,
    secure: opts.secure,
    sameSite: opts.sameSite,
    path: opts.path,
  });
}
