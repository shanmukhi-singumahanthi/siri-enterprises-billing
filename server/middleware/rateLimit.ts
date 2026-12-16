import type { NextFunction, Request, Response } from 'express';
import { getClientIp } from '../utils/audit.js';

interface Bucket {
  count: number;
  resetAt: number;
}

/**
 * Lightweight in-memory sliding-window rate limiter for auth endpoints.
 */
export function createRateLimiter(options: {
  windowMs: number;
  maxRequests: number;
  message?: string;
}) {
  const buckets = new Map<string, Bucket>();

  return (req: Request, res: Response, next: NextFunction): void => {
    const key = `${req.path}:${getClientIp(req) || 'unknown'}`;
    const now = Date.now();

    // Periodic pruning to avoid unbounded growth in long-running dev processes
    if (buckets.size > 1000) {
      for (const [k, b] of buckets.entries()) {
        if (b.resetAt <= now) buckets.delete(k);
      }
    }

    const existing = buckets.get(key);
    if (!existing || existing.resetAt <= now) {
      buckets.set(key, { count: 1, resetAt: now + options.windowMs });
      next();
      return;
    }

    existing.count += 1;
    if (existing.count > options.maxRequests) {
      const retryAfterSec = Math.ceil((existing.resetAt - now) / 1000);
      res.setHeader('Retry-After', String(retryAfterSec));
      res.status(429).json({
        error:
          options.message ||
          `Too many attempts. Please wait ${Math.ceil(retryAfterSec / 60)} minute(s) and try again.`,
        code: 'RATE_LIMITED',
      });
      return;
    }

    next();
  };
}
