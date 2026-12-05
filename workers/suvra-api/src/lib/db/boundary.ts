import type { AppEnvironment, DatabaseProvisionState } from '../../types/api';

export interface DatabaseReadinessReport {
  state: DatabaseProvisionState;
  ready: boolean;
  provider: 'cloudflare-d1-drizzle';
  note: string;
}

export interface DatabaseBoundary {
  getReadinessState(): DatabaseReadinessReport;
}

const REQUIRED_CORE_TABLES = [
  'enquiries',
  'enquiry_notifications',
  'pricing_configs',
  'pricing_revisions',
  'cms_articles',
  'cms_article_revisions',
  'cms_case_studies',
  'cms_case_study_revisions',
  'client_authorizations',
  'admin_identities',
  'idempotency_keys',
  'audit_logs',
  'assistant_config',
  'assistant_usage_logs',
  'assistant_budget_reservations',
  'assistant_session_windows',
  'assistant_circuit_breaker',
  'ai_knowledge_entries',
  'ai_knowledge_revisions',
] as const;

export function isValidD1DatabaseBinding(candidate: unknown): candidate is D1Database {
  if (!candidate || typeof candidate !== 'object') {
    return false;
  }
  const maybeDb = candidate as Partial<D1Database>;
  return typeof maybeDb.prepare === 'function' && typeof maybeDb.batch === 'function';
}

/**
 * Probes Cloudflare D1 connectivity and core B03 schema readiness safely.
 * Returns sanitized state codes without exposing database IDs, names, or SQL details.
 */
export async function probeDatabaseReadiness(
  d1Binding: unknown,
  appEnv: AppEnvironment
): Promise<DatabaseReadinessReport> {
  if (d1Binding === undefined || d1Binding === null) {
    return {
      state: 'not_provisioned',
      ready: false,
      provider: 'cloudflare-d1-drizzle',
      note: 'D1 database binding is not provisioned for the active environment.',
    };
  }

  if (!isValidD1DatabaseBinding(d1Binding)) {
    return {
      state: 'invalid_binding',
      ready: false,
      provider: 'cloudflare-d1-drizzle',
      note: 'Configured database binding failed D1 interface verification.',
    };
  }

  try {
    const ping = await d1Binding.prepare('SELECT 1 AS ok').first<{ ok: number }>();
    if (!ping || Number(ping.ok) !== 1) {
      return {
        state: 'unavailable',
        ready: false,
        provider: 'cloudflare-d1-drizzle',
        note: 'Database connectivity probe did not return expected result.',
      };
    }

    const tableListSql = REQUIRED_CORE_TABLES.map((t) => `'${t}'`).join(', ');
    const schemaCheck = await d1Binding
      .prepare(
        `SELECT COUNT(*) AS table_count FROM sqlite_master WHERE type = 'table' AND name IN (${tableListSql})`
      )
      .first<{ table_count: number }>();

    if (
      schemaCheck &&
      typeof schemaCheck.table_count === 'number' &&
      schemaCheck.table_count < REQUIRED_CORE_TABLES.length
    ) {
      return {
        state: 'unavailable',
        ready: false,
        provider: 'cloudflare-d1-drizzle',
        note: 'Database migrations have not been applied for all core tables.',
      };
    }

    return {
      state: appEnv === 'local' ? 'local_ready' : 'provisioned_ready',
      ready: true,
      provider: 'cloudflare-d1-drizzle',
      note:
        appEnv === 'local'
          ? 'Local D1 database emulation is connected and schema-ready.'
          : 'Provisioned D1 database is connected and schema-ready.',
    };
  } catch {
    return {
      state: 'unavailable',
      ready: false,
      provider: 'cloudflare-d1-drizzle',
      note: 'Database readiness probe failed.',
    };
  }
}

/**
 * Legacy B01/B02 boundary retained for isolated non-DB unit checks.
 */
export const unprovisionedDatabaseBoundary: DatabaseBoundary = {
  getReadinessState(): DatabaseReadinessReport {
    return {
      state: 'not_provisioned',
      ready: false,
      provider: 'cloudflare-d1-drizzle',
      note: 'Cloudflare D1 binding is not provisioned in this context.',
    };
  },
};
