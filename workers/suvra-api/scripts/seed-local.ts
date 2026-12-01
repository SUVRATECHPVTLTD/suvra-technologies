import { spawnSync } from 'node:child_process';
import { unlinkSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  buildBaselineAssistantSeedRow,
  buildBaselinePricingSeedRows,
} from '../src/db/seed/seedData';

function sqlString(value: string): string {
  return `'${value.replace(/'/g, "''")}'`;
}

function sqlNullableString(value: string | null | undefined): string {
  return value === null || value === undefined ? 'NULL' : sqlString(value);
}

function sqlNullableNumber(value: number | null | undefined): string {
  return value === null || value === undefined ? 'NULL' : String(Math.trunc(value));
}

function buildLocalSeedSql(nowIso: string): string {
  const pricingRows = buildBaselinePricingSeedRows(nowIso);
  const assistantRow = buildBaselineAssistantSeedRow(nowIso);

  const pricingStatements = pricingRows.map((row) => {
    return `INSERT OR IGNORE INTO pricing_configs (
  service_id, pricing_type, starting_price, currency, locale, billing_interval,
  pricing_status, estimated_duration, included_deliverables_json, exclusions_json,
  is_published, updated_by_identity_id, updated_by_actor, updated_at
) VALUES (
  ${sqlString(row.serviceId)}, ${sqlString(row.pricingType ?? 'unpublished')}, ${sqlNullableNumber(row.startingPrice)},
  ${sqlString(row.currency ?? 'INR')}, ${sqlString(row.locale ?? 'en-IN')}, ${sqlString(row.billingInterval ?? 'custom')},
  ${sqlString(row.pricingStatus ?? 'unpublished')}, ${sqlNullableString(row.estimatedDuration)},
  ${sqlString(row.includedDeliverablesJson ?? '[]')}, ${sqlString(row.exclusionsJson ?? '[]')},
  ${row.isPublished ?? 0}, ${sqlNullableString(row.updatedByIdentityId)},
  ${sqlString(row.updatedByActor ?? 'system_seed')}, ${sqlString(row.updatedAt)}
);`;
  });

  const assistantStatement = `INSERT OR IGNORE INTO assistant_config (
  id, enabled, ai_backend_enabled, max_input_chars, max_output_tokens,
  max_session_ai_requests, daily_ai_budget_requests, welcome_message, fallback_message,
  updated_by_identity_id, updated_by_actor, updated_at
) VALUES (
  ${sqlString(assistantRow.id ?? 'default')}, ${assistantRow.enabled ?? 1}, ${assistantRow.aiBackendEnabled ?? 0},
  ${assistantRow.maxInputChars ?? 500}, ${assistantRow.maxOutputTokens ?? 450},
  ${assistantRow.maxSessionAiRequests ?? 10}, ${assistantRow.dailyAiBudgetRequests ?? 500},
  ${sqlString(assistantRow.welcomeMessage)}, ${sqlString(assistantRow.fallbackMessage)},
  ${sqlNullableString(assistantRow.updatedByIdentityId)}, ${sqlString(assistantRow.updatedByActor ?? 'system_seed')},
  ${sqlString(assistantRow.updatedAt)}
);`;

  return [...pricingStatements, assistantStatement].join('\n\n') + '\n';
}

const nowIso = new Date().toISOString();
const tempSqlPath = path.join(os.tmpdir(), `suvra-local-seed-${process.pid}.sql`);

try {
  writeFileSync(tempSqlPath, buildLocalSeedSql(nowIso), 'utf8');
  const result = spawnSync(
    'wrangler',
    ['d1', 'execute', 'DB', '--local', `--file=${tempSqlPath}`],
    { stdio: 'inherit' }
  );
  if (result.status !== 0) {
    process.exit(result.status ?? 1);
  }
} finally {
  try {
    unlinkSync(tempSqlPath);
  } catch {
    // Ignore cleanup errors on non-existent temp file
  }
}
