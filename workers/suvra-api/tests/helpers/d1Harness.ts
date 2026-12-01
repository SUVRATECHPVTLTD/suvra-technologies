import { applyD1Migrations, reset, type D1Migration } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { createDatabaseClient, type SuvraDatabase } from '../../src/db/client';
import { seedBaselineDatabase } from '../../src/db/seed';

interface TestEnvWithMigrations {
  DB?: D1Database;
  TEST_MIGRATIONS?: D1Migration[];
}

export function getTestMigrations(): D1Migration[] {
  const migrations = (env as unknown as TestEnvWithMigrations).TEST_MIGRATIONS;
  if (!migrations || migrations.length === 0) {
    throw new Error('TEST_MIGRATIONS binding is unavailable in Vitest worker pool.');
  }
  return migrations;
}

export function getTestD1Binding(): D1Database {
  const db = (env as unknown as TestEnvWithMigrations).DB;
  if (!db) {
    throw new Error('DB binding is unavailable in Vitest worker pool.');
  }
  return db;
}

export async function resetAndMigrateTestD1(options?: { seed?: boolean }): Promise<{
  d1: D1Database;
  db: SuvraDatabase;
}> {
  await reset();
  const d1 = getTestD1Binding();
  await applyD1Migrations(d1, getTestMigrations());
  const db = createDatabaseClient(d1);

  if (options?.seed) {
    await seedBaselineDatabase(db);
  }

  return { d1, db };
}
