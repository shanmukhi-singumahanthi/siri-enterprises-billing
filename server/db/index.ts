import { Pool } from 'pg';
import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres';
import { sql } from 'drizzle-orm';
import * as schema from './schema.js';
import { env } from '../config/env.js';

export type Database = NodePgDatabase<typeof schema>;

declare global {
  // eslint-disable-next-line no-var
  var __siriPgPool: Pool | undefined;
  // eslint-disable-next-line no-var
  var __siriDrizzleDb: Database | undefined;
}

function shouldUseSsl(connectionString: string): boolean {
  const lower = connectionString.toLowerCase();
  if (lower.includes('sslmode=disable')) return false;
  if (lower.includes('neon.tech') || lower.includes('sslmode=require')) return true;
  if (lower.includes('localhost') || lower.includes('127.0.0.1')) return false;
  return env.NODE_ENV === 'production';
}

export function getPool(): Pool {
  if (globalThis.__siriPgPool) {
    return globalThis.__siriPgPool;
  }

  const connectionString = env.DATABASE_URL;
  if (!connectionString) {
    throw new Error(
      'DATABASE_URL is not configured. Add your Neon PostgreSQL connection string to .env (see .env.example).'
    );
  }

  const pool = new Pool({
    connectionString,
    ssl: shouldUseSsl(connectionString) ? { rejectUnauthorized: false } : undefined,
    // Serverless-friendly pool limits for Neon + Vercel
    max: env.NODE_ENV === 'production' ? 5 : 10,
    idleTimeoutMillis: 20_000,
    connectionTimeoutMillis: 10_000,
  });

  pool.on('error', (err) => {
    console.error('[DB Pool Error]', err.message);
  });

  globalThis.__siriPgPool = pool;
  return pool;
}

export function getDb(): Database {
  if (globalThis.__siriDrizzleDb) {
    return globalThis.__siriDrizzleDb;
  }

  const pool = getPool();
  const db = drizzle(pool, { schema });
  globalThis.__siriDrizzleDb = db;
  return db;
}

export async function checkDatabaseHealth(): Promise<{
  connected: boolean;
  latencyMs?: number;
  error?: string;
}> {
  if (!env.DATABASE_URL) {
    return {
      connected: false,
      error: 'DATABASE_URL is not configured',
    };
  }

  const start = Date.now();
  try {
    const db = getDb();
    await db.execute(sql`SELECT 1 AS ok`);
    return {
      connected: true,
      latencyMs: Date.now() - start,
    };
  } catch (err) {
    return {
      connected: false,
      error: err instanceof Error ? err.message : 'Database connection failed',
    };
  }
}

export async function closeDb(): Promise<void> {
  if (globalThis.__siriPgPool) {
    await globalThis.__siriPgPool.end();
    globalThis.__siriPgPool = undefined;
    globalThis.__siriDrizzleDb = undefined;
  }
}
