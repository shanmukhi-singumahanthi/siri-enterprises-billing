import type { NextFunction, Request, Response } from 'express';
import { ZodError } from 'zod';
import { env } from '../config/env.js';

export class AppError extends Error {
  public readonly statusCode: number;
  public readonly code: string;
  public readonly details?: unknown;

  constructor(statusCode: number, message: string, code = 'APP_ERROR', details?: unknown) {
    super(message);
    this.statusCode = statusCode;
    this.code = code;
    this.details = details;
    Object.setPrototypeOf(this, AppError.prototype);
  }
}

export function asyncHandler(
  fn: (req: Request, res: Response, next: NextFunction) => Promise<unknown>
) {
  return (req: Request, res: Response, next: NextFunction) => {
    Promise.resolve(fn(req, res, next)).catch(next);
  };
}

export function errorHandler(
  err: unknown,
  _req: Request,
  res: Response,
  _next: NextFunction
): void {
  if (err instanceof AppError) {
    res.status(err.statusCode).json({
      error: err.message,
      code: err.code,
      ...(err.details ? { details: err.details } : {}),
    });
    return;
  }

  if (err instanceof ZodError) {
    res.status(400).json({
      error: 'Validation failed. Please check the highlighted fields.',
      code: 'VALIDATION_ERROR',
      details: err.flatten().fieldErrors,
    });
    return;
  }

  // PostgreSQL error codes (unique violation, foreign key violation, etc.)
  const pgErr = err as { code?: string; constraint?: string; detail?: string; message?: string };
  if (pgErr?.code === '23505') {
    res.status(409).json({
      error: 'A record with these unique details already exists.',
      code: 'DUPLICATE_RECORD',
    });
    return;
  }
  if (pgErr?.code === '23503') {
    res.status(400).json({
      error: 'This record is referenced by other business records and cannot be modified or deleted.',
      code: 'FOREIGN_KEY_VIOLATION',
    });
    return;
  }

  console.error('[API Unhandled Error]', err);

  res.status(500).json({
    error:
      env.NODE_ENV === 'production'
        ? 'An unexpected server error occurred. Please try again.'
        : err instanceof Error
          ? err.message
          : 'Internal server error',
    code: 'INTERNAL_SERVER_ERROR',
  });
}
