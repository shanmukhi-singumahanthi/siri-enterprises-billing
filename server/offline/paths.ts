import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PROJECT_ROOT = path.resolve(__dirname, '../..');

/**
 * Resolves the local offline SQLite directory and database file path.
 * Stored outside client/ and excluded by .gitignore so business data is never exposed or committed.
 */
export function getOfflineDataDir(): string {
  const configuredDir = process.env.SIRI_OFFLINE_DATA_DIR?.trim();
  const dir = configuredDir ? path.resolve(configuredDir) : path.join(PROJECT_ROOT, 'data');
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  }
  return dir;
}

export function getOfflineDbPath(explicitPath?: string): string {
  if (explicitPath && explicitPath.trim().length > 0) {
    const resolved = path.resolve(explicitPath);
    const parent = path.dirname(resolved);
    if (!fs.existsSync(parent)) {
      fs.mkdirSync(parent, { recursive: true, mode: 0o700 });
    }
    return resolved;
  }
  const envPath = process.env.SIRI_OFFLINE_DB_PATH?.trim();
  if (envPath) {
    const resolved = path.resolve(envPath);
    const parent = path.dirname(resolved);
    if (!fs.existsSync(parent)) {
      fs.mkdirSync(parent, { recursive: true, mode: 0o700 });
    }
    return resolved;
  }
  return path.join(getOfflineDataDir(), 'siri-offline.db');
}

export function getOfflineBackupDir(explicitDir?: string): string {
  const dir = explicitDir
    ? path.resolve(explicitDir)
    : path.join(getOfflineDataDir(), 'backups');
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  }
  return dir;
}
