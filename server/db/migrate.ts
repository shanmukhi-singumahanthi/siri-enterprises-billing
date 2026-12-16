import 'dotenv/config';
import path from 'node:path';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';

async function runMigrations() {
  const connectionString = process.env.DIRECT_DATABASE_URL || process.env.DATABASE_URL;
  if (!connectionString) {
    console.error('Error: DATABASE_URL (or DIRECT_DATABASE_URL) is not set in environment.');
    process.exit(1);
  }

  const useSsl =
    !connectionString.includes('sslmode=disable') &&
    (connectionString.includes('neon.tech') ||
      connectionString.includes('sslmode=require') ||
      (!connectionString.includes('localhost') && !connectionString.includes('127.0.0.1')));

  const pool = new Pool({
    connectionString,
    ssl: useSsl ? { rejectUnauthorized: false } : undefined,
    max: 1,
  });

  try {
    console.log('Running Drizzle PostgreSQL migrations...');
    const db = drizzle(pool);
    const migrationsFolder = path.resolve(process.cwd(), 'drizzle');
    await migrate(db, { migrationsFolder });
    console.log('Migrations completed successfully.');
  } finally {
    await pool.end();
  }
}

runMigrations().catch((err) => {
  console.error('Migration failed:', err);
  process.exit(1);
});
