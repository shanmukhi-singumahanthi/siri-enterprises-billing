import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import Database from 'better-sqlite3';
import { getOfflineBackupDir, getOfflineDbPath } from './paths.js';
import { checkOfflineDbHealth, closeOfflineDb, openOfflineDb } from './db.js';
import { AppError } from '../middleware/errorHandler.js';

/**
 * Ensures a backup file path supplied over an API endpoint strictly resides inside
 * the configured local backups directory and targets a .db file (blocks path traversal).
 */
export function assertBackupPathWithinDir(backupPath: string, backupDir?: string): string {
  const allowedDir = path.resolve(getOfflineBackupDir(backupDir));
  const resolved = path.resolve(backupPath);
  const rel = path.relative(allowedDir, resolved);
  const insideDir = rel.length > 0 && !rel.startsWith('..') && !path.isAbsolute(rel);

  if (!insideDir || !resolved.toLowerCase().endsWith('.db')) {
    throw new AppError(
      400,
      'Invalid backup path. Backups must be .db files located inside the SIRI backups directory.',
      'INVALID_BACKUP_PATH'
    );
  }
  return resolved;
}

export interface OfflineBackupResult {
  backupPath: string;
  checksumPath: string;
  sha256: string;
  sizeBytes: number;
  integrityOk: boolean;
  createdAt: string;
}

export interface OfflineBackupVerification {
  backupPath: string;
  exists: boolean;
  sizeBytes: number;
  sha256: string | null;
  expectedSha256: string | null;
  checksumMatched: boolean | null;
  integrityOk: boolean;
  valid: boolean;
  error?: string;
}

export interface OfflineRestoreResult {
  restoredFrom: string;
  targetDbPath: string;
  preRestoreBackupPath: string | null;
  health: ReturnType<typeof checkOfflineDbHealth>;
}

export function computeFileSha256(filePath: string): string {
  const hash = crypto.createHash('sha256');
  const fd = fs.openSync(filePath, 'r');
  try {
    const buffer = Buffer.allocUnsafe(64 * 1024);
    let bytesRead = 0;
    while ((bytesRead = fs.readSync(fd, buffer, 0, buffer.length, null)) > 0) {
      hash.update(buffer.subarray(0, bytesRead));
    }
  } finally {
    fs.closeSync(fd);
  }
  return hash.digest('hex');
}

function sanitizeLabel(label?: string): string {
  if (!label) return '';
  const clean = label.trim().replace(/[^a-zA-Z0-9_-]/g, '-').slice(0, 32);
  return clean ? `-${clean}` : '';
}

function makeBackupTimestamp(): string {
  const iso = new Date().toISOString();
  return iso.replace(/[:.]/g, '-');
}

function checkSqliteFileIntegrity(filePath: string): boolean {
  const ro = new Database(filePath, { readonly: true, fileMustExist: true });
  try {
    const result = ro.pragma('integrity_check', { simple: true }) as string;
    return result === 'ok';
  } finally {
    ro.close();
  }
}

/**
 * Creates a crash-safe, hot online backup of the local SQLite database using
 * SQLite's native Backup API (safe while WAL is active and transactions occur).
 * Verifies PRAGMA integrity_check on the destination and writes a .sha256 sidecar.
 */
export async function createOfflineBackup(options?: {
  sourceDbPath?: string;
  backupDir?: string;
  label?: string;
}): Promise<OfflineBackupResult> {
  const { sqlite } = openOfflineDb(options?.sourceDbPath);
  const backupDir = getOfflineBackupDir(options?.backupDir);
  const createdAt = new Date().toISOString();
  const filename = `siri-offline-${makeBackupTimestamp()}${sanitizeLabel(options?.label)}.db`;
  const backupPath = path.join(backupDir, filename);

  await sqlite.backup(backupPath);

  try {
    fs.chmodSync(backupPath, 0o600);
  } catch {
    // Windows ACLs handle user profile security
  }

  const integrityOk = checkSqliteFileIntegrity(backupPath);
  if (!integrityOk) {
    try {
      fs.unlinkSync(backupPath);
    } catch {
      // ignore cleanup error
    }
    throw new Error(`Backup integrity check failed for ${backupPath}`);
  }

  const sha256 = computeFileSha256(backupPath);
  const checksumPath = `${backupPath}.sha256`;
  fs.writeFileSync(checksumPath, `${sha256}  ${path.basename(backupPath)}\n`, {
    encoding: 'utf8',
    mode: 0o600,
  });

  const stat = fs.statSync(backupPath);
  return {
    backupPath,
    checksumPath,
    sha256,
    sizeBytes: stat.size,
    integrityOk,
    createdAt,
  };
}

/**
 * Independently verifies a backup file's SHA-256 sidecar (when present)
 * and runs SQLite PRAGMA integrity_check in read-only mode.
 */
export function verifyOfflineBackup(backupPath: string): OfflineBackupVerification {
  const resolved = path.resolve(backupPath);
  if (!fs.existsSync(resolved)) {
    return {
      backupPath: resolved,
      exists: false,
      sizeBytes: 0,
      sha256: null,
      expectedSha256: null,
      checksumMatched: null,
      integrityOk: false,
      valid: false,
      error: 'Backup file does not exist',
    };
  }

  const stat = fs.statSync(resolved);
  const sha256 = computeFileSha256(resolved);
  const checksumPath = `${resolved}.sha256`;

  let expectedSha256: string | null = null;
  let checksumMatched: boolean | null = null;
  if (fs.existsSync(checksumPath)) {
    const raw = fs.readFileSync(checksumPath, 'utf8').trim();
    expectedSha256 = raw.split(/\s+/)[0]?.toLowerCase() || null;
    checksumMatched = expectedSha256 ? expectedSha256 === sha256.toLowerCase() : false;
  }

  let integrityOk = false;
  let error: string | undefined;
  try {
    integrityOk = checkSqliteFileIntegrity(resolved);
    if (!integrityOk) {
      error = 'SQLite PRAGMA integrity_check failed';
    }
  } catch (err) {
    integrityOk = false;
    error = err instanceof Error ? err.message : 'Unable to open backup file';
  }

  if (checksumMatched === false) {
    error = 'SHA-256 checksum mismatch — backup file may be corrupted or modified';
  }

  const valid = integrityOk && checksumMatched !== false;
  return {
    backupPath: resolved,
    exists: true,
    sizeBytes: stat.size,
    sha256,
    expectedSha256,
    checksumMatched,
    integrityOk,
    valid,
    error,
  };
}

export function listOfflineBackups(backupDir?: string): Array<{
  filename: string;
  backupPath: string;
  sizeBytes: number;
  modifiedAt: string;
  hasChecksum: boolean;
}> {
  const dir = getOfflineBackupDir(backupDir);
  if (!fs.existsSync(dir)) return [];

  return fs
    .readdirSync(dir)
    .filter((f) => f.endsWith('.db'))
    .map((filename) => {
      const fullPath = path.join(dir, filename);
      const stat = fs.statSync(fullPath);
      return {
        filename,
        backupPath: fullPath,
        sizeBytes: stat.size,
        modifiedAt: stat.mtime.toISOString(),
        hasChecksum: fs.existsSync(`${fullPath}.sha256`),
      };
    })
    .sort((a, b) => b.modifiedAt.localeCompare(a.modifiedAt));
}

/**
 * Safely restores a verified backup to the target SQLite database path:
 * 1. Verifies backup SHA-256 and PRAGMA integrity_check before touching target.
 * 2. Takes an automatic pre-restore safety snapshot of the current DB (if it exists and is readable).
 * 3. Closes active SQLite handle and clears stale -wal/-shm files.
 * 4. Atomically replaces the target database file and verifies post-restore health.
 */
export async function restoreOfflineBackup(
  backupPath: string,
  options?: {
    targetDbPath?: string;
    backupDir?: string;
  }
): Promise<OfflineRestoreResult> {
  const verification = verifyOfflineBackup(backupPath);
  if (!verification.valid) {
    throw new Error(`Refusing to restore invalid backup: ${verification.error || 'verification failed'}`);
  }

  const targetDbPath = getOfflineDbPath(options?.targetDbPath);
  let preRestoreBackupPath: string | null = null;

  if (fs.existsSync(targetDbPath)) {
    try {
      const safety = await createOfflineBackup({
        sourceDbPath: targetDbPath,
        backupDir: options?.backupDir,
        label: 'pre-restore',
      });
      preRestoreBackupPath = safety.backupPath;
    } catch {
      // Target DB might already be corrupted; keep a raw copy before replacing
      const dir = getOfflineBackupDir(options?.backupDir);
      const rawCopy = path.join(dir, `siri-offline-${makeBackupTimestamp()}-pre-restore-raw.db`);
      fs.copyFileSync(targetDbPath, rawCopy);
      preRestoreBackupPath = rawCopy;
    }
  }

  // Flush and close any open handle to release file locks (essential on Windows)
  closeOfflineDb(targetDbPath);

  for (const suffix of ['-wal', '-shm']) {
    const sidecar = `${targetDbPath}${suffix}`;
    if (fs.existsSync(sidecar)) {
      fs.unlinkSync(sidecar);
    }
  }

  const stagingPath = `${targetDbPath}.restoring-${process.pid}`;
  fs.copyFileSync(verification.backupPath, stagingPath);
  try {
    fs.chmodSync(stagingPath, 0o600);
  } catch {
    // ignore on Windows
  }

  if (fs.existsSync(targetDbPath)) {
    fs.unlinkSync(targetDbPath);
  }
  fs.renameSync(stagingPath, targetDbPath);

  const health = checkOfflineDbHealth(targetDbPath);
  if (!health.integrityOk) {
    throw new Error('Post-restore integrity check failed on target database');
  }

  return {
    restoredFrom: verification.backupPath,
    targetDbPath,
    preRestoreBackupPath,
    health,
  };
}
