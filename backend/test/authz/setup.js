import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { beforeAll } from 'vitest';

const testDatabaseUrl = process.env.AUTHZ_TEST_DATABASE_URL;
if (!testDatabaseUrl) {
  throw new Error('Set AUTHZ_TEST_DATABASE_URL to a dedicated PostgreSQL test database before running the authorization suite.');
}

process.env.NODE_ENV = 'test';
process.env.DATABASE_URL = testDatabaseUrl;
process.env.JWT_SECRET = 'authz-suite-only-secret-not-for-deployment';

const { pool } = await import('../../dist/db.js');

beforeAll(async () => {
  const migrationDirectory = join(process.cwd(), 'migrations');
  const migrations = (await readdir(migrationDirectory))
    .filter((name) => /^\d+_[a-z0-9_]+\.sql$/.test(name))
    .sort();
  const client = await pool.connect();
  try {
    await client.query('CREATE TABLE IF NOT EXISTS schema_migrations (version text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())');
    for (const file of migrations) {
      const version = file.replace(/\.sql$/, '');
      const applied = await client.query('SELECT 1 FROM schema_migrations WHERE version=$1', [version]);
      if (applied.rowCount) continue;
      const sql = await readFile(join(migrationDirectory, file), 'utf8');
      await client.query('BEGIN');
      try {
        await client.query(sql);
        await client.query('INSERT INTO schema_migrations(version) VALUES($1)', [version]);
        await client.query('COMMIT');
      } catch (error) {
        await client.query('ROLLBACK');
        throw error;
      }
    }
  } finally {
    client.release();
  }
}, 30_000);
