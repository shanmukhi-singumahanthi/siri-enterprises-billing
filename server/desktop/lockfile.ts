import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { getOfflineDataDir } from '../offline/paths.js';

export interface DesktopLockInfo {
  pid: number;
  port: number;
  host: string;
  startedAt: string;
  dbPath: string;
  shutdownToken: string;
}

export function getDesktopLockPath(dataDir?: string): string {
  const dir = dataDir ? path.resolve(dataDir) : getOfflineDataDir();
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  }
  return path.join(dir, 'siri-desktop.lock');
}

export function isProcessAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err: any) {
    // EPERM means the process exists but belongs to another privilege context
    return err?.code === 'EPERM';
  }
}

export function readDesktopLock(lockPath = getDesktopLockPath()): DesktopLockInfo | null {
  if (!fs.existsSync(lockPath)) return null;
  try {
    const raw = fs.readFileSync(lockPath, 'utf8');
    const parsed = JSON.parse(raw) as DesktopLockInfo;
    if (typeof parsed.pid === 'number' && typeof parsed.port === 'number') {
      return parsed;
    }
    return null;
  } catch {
    return null;
  }
}

async function probeRunningInstance(host: string, port: number): Promise<boolean> {
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 1500);
    try {
      const res = await fetch(`http://${host}:${port}/api/desktop/status`, {
        signal: controller.signal,
        headers: { Connection: 'close' },
      });
      return res.ok;
    } finally {
      clearTimeout(timer);
    }
  } catch {
    return false;
  }
}

export async function acquireDesktopLock(options: {
  port: number;
  host: string;
  dbPath: string;
  dataDir?: string;
}): Promise<
  | { acquired: true; lockPath: string; lock: DesktopLockInfo }
  | { acquired: false; lockPath: string; existing: DesktopLockInfo }
> {
  const lockPath = getDesktopLockPath(options.dataDir);
  const existing = readDesktopLock(lockPath);

  if (existing) {
    const alive = isProcessAlive(existing.pid);
    const responsive = alive ? true : await probeRunningInstance(existing.host, existing.port);
    if (alive || responsive) {
      return { acquired: false, lockPath, existing };
    }
    // Stale lockfile left by power cut or abrupt kill — clean up safely
    try {
      fs.unlinkSync(lockPath);
    } catch {
      // ignore race
    }
  }

  const lock: DesktopLockInfo = {
    pid: process.pid,
    port: options.port,
    host: options.host,
    startedAt: new Date().toISOString(),
    dbPath: options.dbPath,
    shutdownToken: crypto.randomBytes(24).toString('hex'),
  };

  try {
    const fd = fs.openSync(lockPath, 'wx', 0o600);
    try {
      fs.writeFileSync(fd, JSON.stringify(lock, null, 2), 'utf8');
    } finally {
      fs.closeSync(fd);
    }
    return { acquired: true, lockPath, lock };
  } catch (err: any) {
    if (err?.code === 'EEXIST') {
      const winner = readDesktopLock(lockPath);
      if (winner) {
        return { acquired: false, lockPath, existing: winner };
      }
    }
    throw err;
  }
}

export function releaseDesktopLock(lockPath: string, expectedPid = process.pid): void {
  const current = readDesktopLock(lockPath);
  if (!current || current.pid === expectedPid) {
    try {
      if (fs.existsSync(lockPath)) {
        fs.unlinkSync(lockPath);
      }
    } catch {
      // ignore
    }
  }
}
