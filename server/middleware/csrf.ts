import type { NextFunction, Request, Response } from 'express';
import { env } from '../config/env.js';

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

function extractOrigin(raw: string | undefined): string | null {
  if (!raw) return null;
  try {
    return new URL(raw).origin.toLowerCase();
  } catch {
    return null;
  }
}

function isLocalLoopbackOrigin(origin: string): boolean {
  try {
    const parsed = new URL(origin);
    return (
      (parsed.protocol === 'http:' || parsed.protocol === 'https:') &&
      (parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1')
    );
  } catch {
    return false;
  }
}

/**
 * Defense-in-depth CSRF Origin/Referer validation for mutating API requests.
 * Works alongside SameSite=Lax HTTP-only cookies to reject cross-site state changes
 * (POST, PUT, PATCH, DELETE) from untrusted origins.
 */
export function csrfOriginGuard(req: Request, res: Response, next: NextFunction): void {
  if (SAFE_METHODS.has(req.method.toUpperCase())) {
    next();
    return;
  }

  const originHeader = typeof req.headers.origin === 'string' ? req.headers.origin.trim() : '';
  const refererHeader = typeof req.headers.referer === 'string' ? req.headers.referer.trim() : '';

  // Non-browser / direct API clients without Origin or Referer headers pass through
  if (!originHeader && !refererHeader) {
    next();
    return;
  }

  const requestOrigin = extractOrigin(originHeader || refererHeader);
  if (!requestOrigin) {
    res.status(403).json({
      error: 'Invalid request origin.',
      code: 'CSRF_ORIGIN_REJECTED',
    });
    return;
  }

  const allowedOrigins = new Set<string>();
  const configuredOrigin = extractOrigin(env.APP_URL);
  if (configuredOrigin) allowedOrigins.add(configuredOrigin);

  const host = req.headers.host;
  if (host) {
    allowedOrigins.add(`http://${host}`.toLowerCase());
    allowedOrigins.add(`https://${host}`.toLowerCase());
  }

  const isVercelCloud = Boolean(process.env.VERCEL || process.env.VERCEL_ENV);
  if (allowedOrigins.has(requestOrigin) || (!isVercelCloud && isLocalLoopbackOrigin(requestOrigin))) {
    next();
    return;
  }

  res.status(403).json({
    error: 'Cross-origin state-changing request blocked by CSRF protection.',
    code: 'CSRF_ORIGIN_REJECTED',
  });
}
