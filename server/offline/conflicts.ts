import crypto from 'node:crypto';
import type Database from 'better-sqlite3';
import { AppError } from '../middleware/errorHandler.js';

export type ConflictEntityType =
  | 'STOCK'
  | 'PRODUCT'
  | 'BATCH'
  | 'INVOICE'
  | 'PAYMENT'
  | 'CUSTOMER'
  | 'DUPLICATE_TX';

export type ConflictResolutionAction =
  | 'KEEP_CLOUD'
  | 'KEEP_LOCAL'
  | 'APPLY_DELTA'
  | 'PRESERVE_BOTH'
  | 'DISMISS';

export interface SyncConflictView {
  id: string;
  queueId: string | null;
  clientTxId: string | null;
  entityType: string;
  localId: string;
  remoteId: string | null;
  conflictReason: string;
  recommendedResolution: ConflictResolutionAction;
  localSnapshot: Record<string, unknown>;
  remoteSnapshot: Record<string, unknown> | null;
  resolutionStatus: string;
  createdAt: string;
  resolvedAt: string | null;
}

function safeJsonParse(raw: string | null | undefined): Record<string, unknown> | null {
  if (!raw) return null;
  try {
    return JSON.parse(raw) as Record<string, unknown>;
  } catch {
    return { raw };
  }
}

export function inferRecommendedResolution(
  entityType: string,
  reason: string
): ConflictResolutionAction {
  const upper = entityType.toUpperCase();
  if (upper === 'STOCK' || upper === 'STOCK_ADJUSTMENT') return 'APPLY_DELTA';
  if (upper === 'INVOICE' || upper === 'PAYMENT') return 'PRESERVE_BOTH';
  if (reason.toLowerCase().includes('duplicate')) return 'KEEP_CLOUD';
  return 'KEEP_CLOUD';
}

export function recordSyncConflict(
  sqlite: Database.Database,
  input: {
    queueId?: string | null;
    entityType: ConflictEntityType | string;
    localId: string;
    remoteId?: string | null;
    conflictReason: string;
    recommendedResolution?: ConflictResolutionAction;
    localSnapshot: Record<string, unknown>;
    remoteSnapshot?: Record<string, unknown> | null;
  }
): string {
  const now = new Date().toISOString();
  const id = crypto.randomUUID();
  const recommended =
    input.recommendedResolution ??
    inferRecommendedResolution(input.entityType, input.conflictReason);

  const enrichedLocal = {
    ...input.localSnapshot,
    _recommendedResolution: recommended,
  };

  sqlite
    .transaction(() => {
      sqlite
        .prepare(
          `INSERT INTO sync_conflicts (
             id, queue_id, entity_type, local_id, remote_id, conflict_reason,
             local_snapshot_json, remote_snapshot_json, resolution_status, created_at
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'OPEN', ?)`
        )
        .run(
          id,
          input.queueId ?? null,
          input.entityType,
          input.localId,
          input.remoteId ?? null,
          input.conflictReason,
          JSON.stringify(enrichedLocal),
          input.remoteSnapshot ? JSON.stringify(input.remoteSnapshot) : null,
          now
        );

      if (input.queueId) {
        sqlite
          .prepare(
            `UPDATE sync_queue SET status = 'CONFLICT', last_error = ?, updated_at = ? WHERE id = ?`
          )
          .run(input.conflictReason, now, input.queueId);
      }

      sqlite
        .prepare(
          `INSERT INTO audit_logs (id, action, entity_type, entity_id, details_json, created_at)
           VALUES (?, 'SYNC_CONFLICT_DETECTED', ?, ?, ?, ?)`
        )
        .run(
          crypto.randomUUID(),
          input.entityType,
          input.localId,
          JSON.stringify({
            conflictId: id,
            queueId: input.queueId ?? null,
            reason: input.conflictReason,
            recommendedResolution: recommended,
          }),
          now
        );
    })
    .immediate();

  return id;
}

export function listSyncConflicts(
  sqlite: Database.Database,
  options?: { onlyOpen?: boolean; limit?: number }
): SyncConflictView[] {
  const limit = options?.limit ?? 50;
  const whereSql = options?.onlyOpen ? `WHERE sc.resolution_status = 'OPEN'` : '';

  const rows = sqlite
    .prepare(
      `SELECT sc.*, sq.client_tx_id AS client_tx_id
       FROM sync_conflicts sc
       LEFT JOIN sync_queue sq ON sc.queue_id = sq.id
       ${whereSql}
       ORDER BY CASE sc.resolution_status WHEN 'OPEN' THEN 0 ELSE 1 END, sc.created_at DESC
       LIMIT ?`
    )
    .all(limit) as Array<Record<string, any>>;

  return rows.map((r) => {
    const localParsed = safeJsonParse(r.local_snapshot_json) ?? {};
    const remoteParsed = safeJsonParse(r.remote_snapshot_json);
    const recommended =
      (localParsed._recommendedResolution as ConflictResolutionAction | undefined) ??
      inferRecommendedResolution(r.entity_type, r.conflict_reason);

    const { _recommendedResolution: _ignored, ...cleanLocal } = localParsed;
    return {
      id: r.id,
      queueId: r.queue_id ?? null,
      clientTxId: r.client_tx_id ?? null,
      entityType: r.entity_type,
      localId: r.local_id,
      remoteId: r.remote_id ?? null,
      conflictReason: r.conflict_reason,
      recommendedResolution: recommended,
      localSnapshot: cleanLocal,
      remoteSnapshot: remoteParsed,
      resolutionStatus: r.resolution_status,
      createdAt: r.created_at,
      resolvedAt: r.resolved_at ?? null,
    };
  });
}

/**
 * Owner-approved resolution of an open sync conflict.
 * Never silently discards financial records — records complete audit trail.
 */
export function resolveSyncConflict(
  sqlite: Database.Database,
  input: {
    conflictId: string;
    action: ConflictResolutionAction;
    ownerId: string;
    notes?: string;
  }
): SyncConflictView {
  const row = sqlite
    .prepare(`SELECT * FROM sync_conflicts WHERE id = ? LIMIT 1`)
    .get(input.conflictId) as Record<string, any> | undefined;

  if (!row) {
    throw new AppError(404, 'Sync conflict record not found.', 'CONFLICT_NOT_FOUND');
  }

  if (row.resolution_status !== 'OPEN') {
    throw new AppError(
      400,
      `Conflict is already resolved (${row.resolution_status}).`,
      'CONFLICT_ALREADY_RESOLVED'
    );
  }

  const now = new Date().toISOString();
  const localSnap = safeJsonParse(row.local_snapshot_json) ?? {};
  const remoteSnap = safeJsonParse(row.remote_snapshot_json);

  const statusMap: Record<ConflictResolutionAction, string> = {
    KEEP_CLOUD: 'RESOLVED_CLOUD',
    KEEP_LOCAL: 'RESOLVED_LOCAL',
    APPLY_DELTA: 'RESOLVED_DELTA',
    PRESERVE_BOTH: 'PRESERVED_BOTH',
    DISMISS: 'DISMISSED',
  };
  const nextStatus = statusMap[input.action];

  sqlite
    .transaction(() => {
      if (input.action === 'KEEP_CLOUD') {
        // Align local copy to cloud state for non-financial master records; mark queue SYNCED
        if (row.entity_type === 'STOCK' && remoteSnap && typeof remoteSnap.currentStock === 'number') {
          const prodId = String(localSnap.productId ?? row.local_id);
          sqlite
            .prepare(`UPDATE products SET current_stock = ?, sync_status = 'SYNCED', updated_at = ? WHERE id = ?`)
            .run(remoteSnap.currentStock, now, prodId);
        } else if (row.entity_type === 'CUSTOMER' && remoteSnap) {
          sqlite
            .prepare(
              `UPDATE customers SET
                 customer_name = COALESCE(?, customer_name),
                 mobile_number = COALESCE(?, mobile_number),
                 gstin = COALESCE(?, gstin),
                 sync_status = 'SYNCED',
                 updated_at = ?
               WHERE id = ?`
            )
            .run(
              remoteSnap.customerName ?? null,
              remoteSnap.mobileNumber ?? null,
              remoteSnap.gstin ?? null,
              now,
              row.local_id
            );
        }

        if (row.queue_id) {
          sqlite
            .prepare(
              `UPDATE sync_queue SET status = 'SYNCED', last_error = NULL, synced_at = ?, updated_at = ? WHERE id = ?`
            )
            .run(now, now, row.queue_id);
        }
      } else if (input.action === 'APPLY_DELTA' || input.action === 'KEEP_LOCAL') {
        // Re-queue for forced delta/local application on next sync pass with explicit owner approval flag
        if (row.queue_id) {
          const qRow = sqlite
            .prepare(`SELECT payload_json FROM sync_queue WHERE id = ?`)
            .get(row.queue_id) as { payload_json: string } | undefined;
          const payload = safeJsonParse(qRow?.payload_json) ?? {};
          payload._conflictOverride = input.action;
          payload._approvedByOwnerId = input.ownerId;
          payload._approvedAt = now;

          sqlite
            .prepare(
              `UPDATE sync_queue
               SET status = 'PENDING', payload_json = ?, last_error = NULL, updated_at = ?
               WHERE id = ?`
            )
            .run(JSON.stringify(payload), now, row.queue_id);
        }
      } else if (input.action === 'PRESERVE_BOTH' || input.action === 'DISMISS') {
        // Preserve local record untouched and mark queue item RESOLVED_PRESERVED so it stops blocking FIFO sync
        if (row.queue_id) {
          sqlite
            .prepare(
              `UPDATE sync_queue SET status = 'SYNCED', last_error = ?, synced_at = ?, updated_at = ? WHERE id = ?`
            )
            .run(
              `Owner resolved via ${input.action}${input.notes ? `: ${input.notes}` : ''}`,
              now,
              now,
              row.queue_id
            );
        }
      }

      sqlite
        .prepare(
          `UPDATE sync_conflicts SET resolution_status = ?, resolved_at = ? WHERE id = ?`
        )
        .run(nextStatus, now, row.id);

      sqlite
        .prepare(
          `INSERT INTO audit_logs (id, user_id, action, entity_type, entity_id, details_json, created_at)
           VALUES (?, ?, 'SYNC_CONFLICT_RESOLVED', ?, ?, ?, ?)`
        )
        .run(
          crypto.randomUUID(),
          input.ownerId,
          row.entity_type,
          row.local_id,
          JSON.stringify({
            conflictId: row.id,
            action: input.action,
            resolutionStatus: nextStatus,
            notes: input.notes ?? null,
          }),
          now
        );
    })
    .immediate();

  const updated = listSyncConflicts(sqlite, { onlyOpen: false, limit: 200 }).find(
    (c) => c.id === row.id
  );
  if (!updated) throw new Error('Unable to reload resolved conflict.');
  return updated;
}
