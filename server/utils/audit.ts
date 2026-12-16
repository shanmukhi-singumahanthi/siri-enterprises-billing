import type { Request } from 'express';
import { getDb } from '../db/index.js';
import { auditLogs } from '../db/schema.js';

export interface AuditEntry {
  userId?: string | null;
  action: string;
  entityType: string;
  entityId?: string | null;
  details?: Record<string, unknown>;
  req?: Request;
}

export function getClientIp(req?: Request): string | null {
  if (!req) return null;
  const forwarded = req.headers['x-forwarded-for'];
  if (typeof forwarded === 'string' && forwarded.length > 0) {
    return forwarded.split(',')[0].trim().slice(0, 64);
  }
  return (req.ip || req.socket?.remoteAddress || '').slice(0, 64) || null;
}

export async function recordAuditLog(entry: AuditEntry): Promise<void> {
  try {
    const db = getDb();
    await db.insert(auditLogs).values({
      userId: entry.userId ?? null,
      action: entry.action,
      entityType: entry.entityType,
      entityId: entry.entityId ?? null,
      details: entry.details ?? null,
      ipAddress: getClientIp(entry.req),
      userAgent: entry.req?.headers['user-agent']?.slice(0, 500) ?? null,
    });
  } catch (err) {
    // Audit log failure must not crash critical user-facing auth/business flows,
    // but must always be logged for diagnostics.
    console.error('[AuditLog Error]', err instanceof Error ? err.message : err);
  }
}
