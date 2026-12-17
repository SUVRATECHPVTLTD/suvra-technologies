import { spawnSync } from 'node:child_process';
import fs, { unlinkSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import {
  D1EvidenceError,
  readCanonicalRegularFileStrict,
  VERIFIED_CLOUDFLARE_ACCOUNT_ID,
  verifyProductionD1WritePreconditions,
  type D1VerifiedExecutionContext,
} from '../../../scripts/lib/d1ProductionEvidence.mjs';
import {
  buildBaselineAiKnowledgeSeedRows,
  buildBaselineAssistantSeedRow,
  buildBaselineCircuitBreakerSeedRow,
  buildBaselineCmsSeedRows,
  buildBaselinePricingSeedRows,
} from '../src/db/seed/seedData';

export type InitTargetEnv = 'local' | 'staging' | 'production';

export const EXPECTED_REMOTE_DB_IDS = {
  staging: '03a93673-b1ba-4b0e-8c64-c45e8660e2ac',
  production: '5cb0baf1-8fa7-4b5c-b48f-acc6c8286eff',
} as const;

export const LOCAL_SENTINEL_D1_ID = '00000000-0000-0000-0000-000000000000';

export interface InitDbExecutorResult {
  status: number | null;
  stdout?: string;
  stderr?: string;
}

export interface InitDbOptions {
  target: InitTargetEnv;
  databaseId?: string;
  dryRun?: boolean;
  executeRemote?: boolean;
  requireExecutionGates?: boolean;
  persistTo?: string | null;
  syntheticVerification?: boolean;
  devFixtures?: boolean;
  seedTestAdmin?: boolean;
  publishPricing?: boolean;
  enableAi?: boolean;
  env?: Record<string, string | undefined>;
  wranglerConfigPath?: string;
  migrationsDir?: string;
  authKeystoreFile?: string | null;
  ownerRosterFile?: string | null;
  stagingEvidenceFile?: string | null;
  backupReadinessFile?: string | null;
  productionAuthFile?: string | null;
  antiReplayStateFile?: string | null;
  nowUtc?: string;
  executor?: (invocation: {
    command: string;
    args: string[];
    cwd: string;
    env: Record<string, string | undefined>;
  }) => InitDbExecutorResult | Promise<InitDbExecutorResult>;
  beforeExecuteHook?: (() => void | Promise<void>) | null;
}

function sqlString(value: string): string {
  return `'${value.replace(/'/g, "''")}'`;
}

function sqlNullableString(value: string | null | undefined): string {
  return value === null || value === undefined ? 'NULL' : sqlString(value);
}

function sqlNullableNumber(value: number | null | undefined): string {
  return value === null || value === undefined ? 'NULL' : String(Math.trunc(value));
}

function stripJsonComments(input: string): string {
  return input.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
}

interface MigrationChainSnapshot {
  idx: number;
  tag: string;
  fileName: string;
  path: string;
  sha256: string;
}

function readDrizzleMigrationChainStrict(
  migrationsDir: string
): { ok: true; migrations: MigrationChainSnapshot[] } | { ok: false; issue: { code: string; message: string } } {
  const resolvedDir = path.resolve(migrationsDir);
  if (!fs.existsSync(resolvedDir)) {
    return {
      ok: false,
      issue: { code: 'MISSING_MIGRATIONS_DIR', message: `Migrations directory missing at ${resolvedDir}.` },
    };
  }
  const journalPath = path.join(resolvedDir, 'meta', '_journal.json');
  let journal: { entries?: Array<{ idx: number; tag: string }> };
  try {
    const snap = readCanonicalRegularFileStrict(journalPath, 'Drizzle migration journal');
    journal = JSON.parse(snap.raw) as { entries?: Array<{ idx: number; tag: string }> };
  } catch (err) {
    return {
      ok: false,
      issue: {
        code: 'INVALID_MIGRATION_JOURNAL',
        message: err instanceof Error ? err.message : String(err),
      },
    };
  }
  const entries = Array.isArray(journal.entries) ? journal.entries : [];
  if (entries.length === 0) {
    return {
      ok: false,
      issue: { code: 'EMPTY_MIGRATION_JOURNAL', message: 'Migration journal contains zero entries.' },
    };
  }
  const diskSqlFiles = fs
    .readdirSync(resolvedDir)
    .filter((f) => f.endsWith('.sql'))
    .sort();
  const seenFiles = new Set<string>();
  const migrations: MigrationChainSnapshot[] = [];
  for (let i = 0; i < entries.length; i += 1) {
    const entry = entries[i];
    if (!entry || entry.idx !== i || typeof entry.tag !== 'string' || !entry.tag.trim()) {
      return {
        ok: false,
        issue: {
          code: 'MIGRATION_ORDER_MISMATCH',
          message: `Migration journal entry at index ${i} is invalid.`,
        },
      };
    }
    const fileName = `${entry.tag}.sql`;
    seenFiles.add(fileName);
    try {
      const sqlSnap = readCanonicalRegularFileStrict(
        path.join(resolvedDir, fileName),
        `migration ${fileName}`
      );
      if (!sqlSnap.raw.trim()) {
        return {
          ok: false,
          issue: { code: 'EMPTY_MIGRATION_FILE', message: `Migration SQL file ${fileName} is empty.` },
        };
      }
      migrations.push({
        idx: i,
        tag: entry.tag,
        fileName,
        path: sqlSnap.path,
        sha256: sqlSnap.sha256,
      });
    } catch (err) {
      return {
        ok: false,
        issue: {
          code: err instanceof D1EvidenceError ? err.code : 'MISSING_MIGRATION_FILE',
          message: err instanceof Error ? err.message : String(err),
        },
      };
    }
  }
  for (const diskFile of diskSqlFiles) {
    if (!seenFiles.has(diskFile)) {
      return {
        ok: false,
        issue: {
          code: 'UNJOURNALED_MIGRATION_FILE',
          message: `Unjournaled migration SQL file ${diskFile} exists in migrations directory.`,
        },
      };
    }
  }
  return { ok: true, migrations };
}

export function validateInitializationOptions(options: InitDbOptions): {
  ok: boolean;
  issues: Array<{ code: string; message: string }>;
  verifiedContext?: D1VerifiedExecutionContext | null;
  wranglerSnapshot?: { path: string; sha256: string } | null;
  migrationChain?: MigrationChainSnapshot[];
} {
  const issues: Array<{ code: string; message: string }> = [];
  const runtimeEnv = options.env ?? process.env;

  if (options.target !== 'local' && options.target !== 'staging' && options.target !== 'production') {
    issues.push({
      code: 'INVALID_INIT_TARGET',
      message: `Initialization target must be "local", "staging", or "production" (received "${String(options.target)}").`,
    });
    return { ok: false, issues };
  }

  if (options.target === 'local' && options.executeRemote) {
    issues.push({
      code: 'LOCAL_CANNOT_TARGET_REMOTE',
      message: 'Local initialization strictly prohibits --execute-remote.',
    });
  }

  if (options.target === 'production') {
    if (options.syntheticVerification) {
      issues.push({
        code: 'FORBIDDEN_IN_PRODUCTION_BASELINE',
        message: 'Production baseline initialization strictly forbids --synthetic-verification records.',
      });
    }
    if (options.devFixtures) {
      issues.push({
        code: 'FORBIDDEN_IN_PRODUCTION_BASELINE',
        message: 'Production baseline initialization strictly forbids --dev-fixtures.',
      });
    }
    if (options.seedTestAdmin) {
      issues.push({
        code: 'FORBIDDEN_IN_PRODUCTION_BASELINE',
        message: 'Production baseline initialization strictly forbids test admin accounts.',
      });
    }
    if (options.publishPricing) {
      issues.push({
        code: 'FORBIDDEN_IN_PRODUCTION_BASELINE',
        message: 'Production baseline initialization keeps all 14 pricing records unpublished (is_published = 0).',
      });
    }
    if (options.enableAi) {
      issues.push({
        code: 'FORBIDDEN_IN_PRODUCTION_BASELINE',
        message: 'Production baseline initialization keeps assistant_config.ai_backend_enabled = 0.',
      });
    }
  }

  if (options.target === 'staging' && (options.devFixtures || options.seedTestAdmin || options.publishPricing || options.enableAi)) {
    issues.push({
      code: 'FORBIDDEN_FIXTURE_IN_STAGING',
      message: 'Staging initialization forbids dev fixtures, test admin seeding, unapproved pricing publication, or AI activation.',
    });
  }

  let verifiedContext: D1VerifiedExecutionContext | null = null;
  let wranglerSnapshot: { path: string; sha256: string } | null = null;
  let migrationChain: MigrationChainSnapshot[] = [];

  if (options.target === 'staging' || options.target === 'production') {
    const expectedId = EXPECTED_REMOTE_DB_IDS[options.target];
    const providedId = (options.databaseId ?? '').trim();
    if (!providedId) {
      issues.push({
        code: 'MISSING_INTENDED_DATABASE_ID',
        message: `Target "${options.target}" requires explicit --database-id matching ${expectedId}.`,
      });
    } else if (providedId === LOCAL_SENTINEL_D1_ID) {
      issues.push({
        code: 'LOCAL_SENTINEL_D1_ID',
        message: `Local sentinel database_id (${LOCAL_SENTINEL_D1_ID}) cannot be targeted for ${options.target}.`,
      });
    } else if (providedId !== expectedId) {
      issues.push({
        code: 'DATABASE_ID_MISMATCH',
        message: `Provided database_id "${providedId}" does not match expected ${options.target} ID "${expectedId}".`,
      });
    }

    const scriptDir = path.dirname(fileURLToPath(import.meta.url));
    const wranglerPath =
      options.wranglerConfigPath ?? path.resolve(scriptDir, '../wrangler.jsonc');
    try {
      const snap = readCanonicalRegularFileStrict(wranglerPath, 'worker wrangler configuration');
      wranglerSnapshot = { path: snap.path, sha256: snap.sha256 };
      const parsed = JSON.parse(stripJsonComments(snap.raw)) as {
        env?: Record<string, { d1_databases?: Array<{ database_id?: string; database_name?: string }> }>;
      };
      const dbEntry = parsed?.env?.[options.target]?.d1_databases?.[0];
      if (!dbEntry || dbEntry.database_id !== expectedId) {
        issues.push({
          code: 'WRANGLER_D1_PARITY_MISMATCH',
          message: `wrangler.jsonc env.${options.target}.d1_databases[0].database_id does not match "${expectedId}".`,
        });
      }
      const stEntry = parsed?.env?.staging?.d1_databases?.[0];
      const prEntry = parsed?.env?.production?.d1_databases?.[0];
      if (stEntry?.database_id && prEntry?.database_id && stEntry.database_id === prEntry.database_id) {
        issues.push({
          code: 'SHARED_STAGING_PRODUCTION_RESOURCES',
          message: 'Staging and production D1 database_id values collide in wrangler.jsonc.',
        });
      }
    } catch (err) {
      issues.push({
        code: err instanceof D1EvidenceError ? err.code : 'INVALID_WRANGLER_CONFIG',
        message: err instanceof Error ? err.message : String(err),
      });
    }

    const enforceExecutionGates = Boolean(options.executeRemote || options.requireExecutionGates);
    if (enforceExecutionGates) {
      const configuredAccountId = String(runtimeEnv.CLOUDFLARE_ACCOUNT_ID || '').trim();
      if (configuredAccountId && configuredAccountId !== VERIFIED_CLOUDFLARE_ACCOUNT_ID) {
        issues.push({
          code: 'ACCOUNT_IDENTITY_MISMATCH',
          message: `CLOUDFLARE_ACCOUNT_ID ("${configuredAccountId}") does not match verified account "${VERIFIED_CLOUDFLARE_ACCOUNT_ID}".`,
        });
      }
      if (runtimeEnv.OWNER_REMOTE_INIT_APPROVED !== 'true') {
        issues.push({
          code: 'REMOTE_INIT_NOT_APPROVED',
          message: `Remote ${options.target} initialization refused without OWNER_REMOTE_INIT_APPROVED=true.`,
        });
      }
      if (options.executeRemote && runtimeEnv.CONFIRM_EXPLICIT_REMOTE_INIT !== 'true') {
        issues.push({
          code: 'REMOTE_INIT_UNCONFIRMED',
          message: `Remote ${options.target} initialization refused without CONFIRM_EXPLICIT_REMOTE_INIT=true.`,
        });
      }
      if (options.target === 'production') {
        const migrationsDir =
          options.migrationsDir ?? path.resolve(scriptDir, '../migrations');
        const chainResult = readDrizzleMigrationChainStrict(migrationsDir);
        if (!chainResult.ok) {
          issues.push(chainResult.issue);
        } else {
          migrationChain = chainResult.migrations;
          const evidenceResult = verifyProductionD1WritePreconditions({
            operation: 'd1_production_init',
            chainMigrations: chainResult.migrations,
            env: runtimeEnv,
            authKeystoreFile: options.authKeystoreFile ?? null,
            ownerRosterFile: options.ownerRosterFile ?? null,
            stagingEvidenceFile: options.stagingEvidenceFile ?? null,
            backupReadinessFile: options.backupReadinessFile ?? null,
            productionAuthFile: options.productionAuthFile ?? null,
            antiReplayStateFile: options.antiReplayStateFile ?? null,
            ...(options.nowUtc ? { nowUtc: options.nowUtc } : {}),
          });
          if (!evidenceResult.ok) {
            for (const evIssue of evidenceResult.issues) {
              issues.push({ code: evIssue.code, message: evIssue.message });
            }
          } else {
            verifiedContext = evidenceResult.verified;
          }
        }
      }
    }
  }

  return {
    ok: issues.length === 0,
    issues,
    verifiedContext,
    wranglerSnapshot,
    migrationChain,
  };
}

export async function buildInitializationSql(options: {
  target: InitTargetEnv;
  nowIso?: string;
  includeSyntheticVerification?: boolean;
}): Promise<string> {
  const nowIso = options.nowIso ?? new Date().toISOString();
  const pricingRows = buildBaselinePricingSeedRows(nowIso);
  const assistantRow = buildBaselineAssistantSeedRow(nowIso);
  const circuitBreakerRow = buildBaselineCircuitBreakerSeedRow(nowIso);
  const cmsRows = await buildBaselineCmsSeedRows(nowIso);
  const aiKnowledgeRows = await buildBaselineAiKnowledgeSeedRows(nowIso);

  const pricingStatements = pricingRows.map((row) => {
    return `INSERT OR IGNORE INTO pricing_configs (
  service_id, pricing_type, starting_price, currency, locale, billing_interval,
  pricing_status, estimated_duration, included_deliverables_json, exclusions_json,
  is_published, version, updated_by_identity_id, updated_by_actor, updated_at
) VALUES (
  ${sqlString(row.serviceId)}, ${sqlString(row.pricingType ?? 'unpublished')}, ${sqlNullableNumber(row.startingPrice)},
  ${sqlString(row.currency ?? 'INR')}, ${sqlString(row.locale ?? 'en-IN')}, ${sqlString(row.billingInterval ?? 'custom')},
  ${sqlString(row.pricingStatus ?? 'unpublished')}, ${sqlNullableString(row.estimatedDuration)},
  ${sqlString(row.includedDeliverablesJson ?? '[]')}, ${sqlString(row.exclusionsJson ?? '[]')},
  0, ${row.version ?? 1}, ${sqlNullableString(row.updatedByIdentityId)},
  ${sqlString(row.updatedByActor ?? 'system_seed')}, ${sqlString(row.updatedAt)}
);`;
  });

  const assistantStatement = `INSERT OR IGNORE INTO assistant_config (
  id, enabled, ai_backend_enabled, active_model_id, max_input_chars, max_output_tokens,
  max_context_turns, max_session_ai_requests, session_window_seconds, daily_ai_budget_requests,
  daily_neuron_budget, max_concurrent_ai, request_timeout_ms, welcome_message, fallback_message, version,
  updated_by_identity_id, updated_by_actor, updated_at
) VALUES (
  ${sqlString(assistantRow.id ?? 'default')}, ${assistantRow.enabled ?? 1}, 0,
  ${sqlString(assistantRow.activeModelId ?? '@cf/meta/llama-3.1-8b-instruct-fp8-fast')},
  ${assistantRow.maxInputChars ?? 500}, ${assistantRow.maxOutputTokens ?? 450},
  ${assistantRow.maxContextTurns ?? 4}, ${assistantRow.maxSessionAiRequests ?? 10},
  ${assistantRow.sessionWindowSeconds ?? 600}, ${assistantRow.dailyAiBudgetRequests ?? 500},
  ${assistantRow.dailyNeuronBudget ?? 8000}, ${assistantRow.maxConcurrentAi ?? 5}, ${assistantRow.requestTimeoutMs ?? 12000},
  ${sqlString(assistantRow.welcomeMessage)}, ${sqlString(assistantRow.fallbackMessage)},
  ${assistantRow.version ?? 1}, ${sqlNullableString(assistantRow.updatedByIdentityId)},
  ${sqlString(assistantRow.updatedByActor ?? 'system_seed')}, ${sqlString(assistantRow.updatedAt)}
);`;

  const circuitBreakerStatement = `INSERT OR IGNORE INTO assistant_circuit_breaker (
  id, state, consecutive_failures, overshoot_tripped_count, updated_at
) VALUES (
  ${sqlString(circuitBreakerRow.id ?? 'default')}, ${sqlString(circuitBreakerRow.state ?? 'closed')},
  ${circuitBreakerRow.consecutiveFailures ?? 0}, ${circuitBreakerRow.overshootTrippedCount ?? 0},
  ${sqlString(circuitBreakerRow.updatedAt)}
);`;

  const storageQuotaStatements = (['public_cms', 'private_attachments'] as const).map(
    (scope) => `INSERT OR IGNORE INTO storage_usage_counters (
  bucket_scope, active_bytes, reserved_bytes, active_object_count, pending_session_count, last_reconciled_at, updated_at
) VALUES (
  ${sqlString(scope)}, 0, 0, 0, 0, NULL, ${sqlString(nowIso)}
);`
  );

  const articleStatements = cmsRows.articles.map((row) => {
    return `INSERT OR IGNORE INTO cms_articles (
  id, slug, status, version, current_revision_id, published_revision_id,
  published_at, unpublished_at, archived_at, created_by_identity_id,
  created_by_actor, updated_by_identity_id, updated_by_actor, created_at, updated_at
) VALUES (
  ${sqlString(row.id)}, ${sqlString(row.slug)}, ${sqlString(row.status ?? 'published')}, ${row.version ?? 1},
  ${sqlNullableString(row.currentRevisionId)}, ${sqlNullableString(row.publishedRevisionId)},
  ${sqlNullableString(row.publishedAt)}, ${sqlNullableString(row.unpublishedAt)}, ${sqlNullableString(row.archivedAt)},
  ${sqlNullableString(row.createdByIdentityId)}, ${sqlString(row.createdByActor)},
  ${sqlNullableString(row.updatedByIdentityId)}, ${sqlString(row.updatedByActor)},
  ${sqlString(row.createdAt)}, ${sqlString(row.updatedAt)}
);`;
  });

  const articleRevisionStatements = cmsRows.articleRevisions.map((row) => {
    return `INSERT OR IGNORE INTO cms_article_revisions (
  id, article_id, revision_number, parent_revision_id, title, category, summary,
  read_time, author_attribution, sections_json, related_slugs_json, media_ref,
  seo_title, seo_description, canonical_path, noindex, review_status, change_summary,
  content_hash, created_by_identity_id, created_by_actor, submitted_by_identity_id,
  submitted_by_actor, submitted_at, approved_by_identity_id, approved_by_actor,
  approved_at, rejected_by_identity_id, rejected_reason, rejected_at, created_at, updated_at
) VALUES (
  ${sqlString(row.id)}, ${sqlString(row.articleId)}, ${row.revisionNumber}, ${sqlNullableString(row.parentRevisionId)},
  ${sqlString(row.title)}, ${sqlString(row.category)}, ${sqlString(row.summary)}, ${sqlString(row.readTime)},
  ${sqlString(row.authorAttribution ?? 'Suvra Technologies Engineering')}, ${sqlString(row.sectionsJson)},
  ${sqlString(row.relatedSlugsJson ?? '[]')}, ${sqlNullableString(row.mediaRef)},
  ${sqlString(row.seoTitle)}, ${sqlString(row.seoDescription)}, ${sqlString(row.canonicalPath)},
  ${row.noindex ?? 0}, ${sqlString(row.reviewStatus ?? 'approved')}, ${sqlString(row.changeSummary)},
  ${sqlString(row.contentHash)}, ${sqlNullableString(row.createdByIdentityId)}, ${sqlString(row.createdByActor)},
  ${sqlNullableString(row.submittedByIdentityId)}, ${sqlNullableString(row.submittedByActor)}, ${sqlNullableString(row.submittedAt)},
  ${sqlNullableString(row.approvedByIdentityId)}, ${sqlNullableString(row.approvedByActor)}, ${sqlNullableString(row.approvedAt)},
  ${sqlNullableString(row.rejectedByIdentityId)}, ${sqlNullableString(row.rejectedReason)}, ${sqlNullableString(row.rejectedAt)},
  ${sqlString(row.createdAt)}, ${sqlString(row.updatedAt)}
);`;
  });

  const csStatements = cmsRows.caseStudies.map((row) => {
    return `INSERT OR IGNORE INTO cms_case_studies (
  id, slug, status, project_classification, is_concept, version, current_revision_id,
  published_revision_id, published_at, unpublished_at, archived_at, created_by_identity_id,
  created_by_actor, updated_by_identity_id, updated_by_actor, created_at, updated_at
) VALUES (
  ${sqlString(row.id)}, ${sqlString(row.slug)}, ${sqlString(row.status ?? 'published')},
  ${sqlString(row.projectClassification ?? 'concept_demonstration')}, ${row.isConcept ?? 1}, ${row.version ?? 1},
  ${sqlNullableString(row.currentRevisionId)}, ${sqlNullableString(row.publishedRevisionId)},
  ${sqlNullableString(row.publishedAt)}, ${sqlNullableString(row.unpublishedAt)}, ${sqlNullableString(row.archivedAt)},
  ${sqlNullableString(row.createdByIdentityId)}, ${sqlString(row.createdByActor)},
  ${sqlNullableString(row.updatedByIdentityId)}, ${sqlString(row.updatedByActor)},
  ${sqlString(row.createdAt)}, ${sqlString(row.updatedAt)}
);`;
  });

  const csRevisionStatements = cmsRows.caseStudyRevisions.map((row) => {
    return `INSERT OR IGNORE INTO cms_case_study_revisions (
  id, case_study_id, revision_number, parent_revision_id, title, category, display_label,
  summary, challenge, approach, implementation_json, intended_outcomes_json, stack_json,
  media_ref, client_authorization_id, seo_title, seo_description, canonical_path, noindex,
  review_status, change_summary, content_hash, created_by_identity_id, created_by_actor,
  submitted_by_identity_id, submitted_by_actor, submitted_at, approved_by_identity_id,
  approved_by_actor, approved_at, rejected_by_identity_id, rejected_reason, rejected_at,
  created_at, updated_at
) VALUES (
  ${sqlString(row.id)}, ${sqlString(row.caseStudyId)}, ${row.revisionNumber}, ${sqlNullableString(row.parentRevisionId)},
  ${sqlString(row.title)}, ${sqlString(row.category)}, ${sqlString(row.displayLabel)},
  ${sqlString(row.summary)}, ${sqlString(row.challenge)}, ${sqlString(row.approach)},
  ${sqlString(row.implementationJson)}, ${sqlString(row.intendedOutcomesJson)}, ${sqlString(row.stackJson)},
  ${sqlNullableString(row.mediaRef)}, ${sqlNullableString(row.clientAuthorizationId)},
  ${sqlString(row.seoTitle)}, ${sqlString(row.seoDescription)}, ${sqlString(row.canonicalPath)},
  ${row.noindex ?? 0}, ${sqlString(row.reviewStatus ?? 'approved')}, ${sqlString(row.changeSummary)},
  ${sqlString(row.contentHash)}, ${sqlNullableString(row.createdByIdentityId)}, ${sqlString(row.createdByActor)},
  ${sqlNullableString(row.submittedByIdentityId)}, ${sqlNullableString(row.submittedByActor)}, ${sqlNullableString(row.submittedAt)},
  ${sqlNullableString(row.approvedByIdentityId)}, ${sqlNullableString(row.approvedByActor)}, ${sqlNullableString(row.approvedAt)},
  ${sqlNullableString(row.rejectedByIdentityId)}, ${sqlNullableString(row.rejectedReason)}, ${sqlNullableString(row.rejectedAt)},
  ${sqlString(row.createdAt)}, ${sqlString(row.updatedAt)}
);`;
  });

  const aiKnowledgeEntryStatements = aiKnowledgeRows.entries.map((row) => {
    return `INSERT OR IGNORE INTO ai_knowledge_entries (
  id, slug, category, service_slug, title, summary_en, summary_hi, summary_hinglish,
  keywords_json, internal_route, source_type, source_id, source_revision_id, client_authorization_id,
  status, version, current_revision_id, published_revision_id,
  published_at, unpublished_at, archived_at, created_by_identity_id, created_by_actor,
  updated_by_identity_id, updated_by_actor, created_at, updated_at
) VALUES (
  ${sqlString(row.id)}, ${sqlString(row.slug)}, ${sqlString(row.category)}, ${sqlNullableString(row.serviceSlug)},
  ${sqlString(row.title)}, ${sqlString(row.summaryEn)}, ${sqlNullableString(row.summaryHi)},
  ${sqlNullableString(row.summaryHinglish)}, ${sqlString(row.keywordsJson ?? '[]')}, ${sqlNullableString(row.internalRoute)},
  ${sqlString(row.sourceType ?? 'curated')}, ${sqlNullableString(row.sourceId)}, ${sqlNullableString(row.sourceRevisionId)}, ${sqlNullableString(row.clientAuthorizationId)},
  ${sqlString(row.status ?? 'published')}, ${row.version ?? 1},
  ${sqlNullableString(row.currentRevisionId)}, ${sqlNullableString(row.publishedRevisionId)},
  ${sqlNullableString(row.publishedAt)}, ${sqlNullableString(row.unpublishedAt)}, ${sqlNullableString(row.archivedAt)},
  ${sqlNullableString(row.createdByIdentityId)}, ${sqlString(row.createdByActor)},
  ${sqlNullableString(row.updatedByIdentityId)}, ${sqlString(row.updatedByActor)},
  ${sqlString(row.createdAt)}, ${sqlString(row.updatedAt)}
);`;
  });

  const aiKnowledgeRevisionStatements = aiKnowledgeRows.revisions.map((row) => {
    return `INSERT OR IGNORE INTO ai_knowledge_revisions (
  id, entry_id, revision_number, parent_revision_id, title, category, service_slug,
  summary_en, summary_hi, summary_hinglish, keywords_json, internal_route,
  source_type, source_id, source_revision_id, client_authorization_id, review_status,
  change_summary, content_hash, created_by_identity_id, created_by_actor,
  submitted_by_identity_id, submitted_by_actor, submitted_at, approved_by_identity_id,
  approved_by_actor, approved_at, rejected_by_identity_id, rejected_reason, rejected_at,
  created_at, updated_at
) VALUES (
  ${sqlString(row.id)}, ${sqlString(row.entryId)}, ${row.revisionNumber}, ${sqlNullableString(row.parentRevisionId)},
  ${sqlString(row.title)}, ${sqlString(row.category)}, ${sqlNullableString(row.serviceSlug)},
  ${sqlString(row.summaryEn)}, ${sqlNullableString(row.summaryHi)}, ${sqlNullableString(row.summaryHinglish)},
  ${sqlString(row.keywordsJson ?? '[]')}, ${sqlNullableString(row.internalRoute)},
  ${sqlString(row.sourceType ?? 'curated')}, ${sqlNullableString(row.sourceId)}, ${sqlNullableString(row.sourceRevisionId)}, ${sqlNullableString(row.clientAuthorizationId)},
  ${sqlString(row.reviewStatus ?? 'approved')}, ${sqlString(row.changeSummary)}, ${sqlString(row.contentHash)},
  ${sqlNullableString(row.createdByIdentityId)}, ${sqlString(row.createdByActor)},
  ${sqlNullableString(row.submittedByIdentityId)}, ${sqlNullableString(row.submittedByActor)}, ${sqlNullableString(row.submittedAt)},
  ${sqlNullableString(row.approvedByIdentityId)}, ${sqlNullableString(row.approvedByActor)}, ${sqlNullableString(row.approvedAt)},
  ${sqlNullableString(row.rejectedByIdentityId)}, ${sqlNullableString(row.rejectedReason)}, ${sqlNullableString(row.rejectedAt)},
  ${sqlString(row.createdAt)}, ${sqlString(row.updatedAt)}
);`;
  });

  const extraStatements: string[] = [];
  if (options.target === 'staging' && options.includeSyntheticVerification) {
    extraStatements.push(`INSERT OR IGNORE INTO audit_logs (
  id, request_id, event_category, event_type, target_category, target_id, outcome,
  actor_identity_id, actor_email_masked, actor_role, ip_hash_prefix, metadata_json, created_at
) VALUES (
  'audit-staging-synthetic-verification-01', 'req-staging-synthetic-init', 'system', 'REQUEST_INTEGRITY_VERIFIED',
  'database', 'staging-synthetic-verification', 'allow', NULL, NULL, NULL, NULL,
  '{"mode":"staging_synthetic_verification","pii":false}', ${sqlString(nowIso)}
);`);
  }

  const sql =
    [
      ...pricingStatements,
      assistantStatement,
      circuitBreakerStatement,
      ...storageQuotaStatements,
      ...articleStatements,
      ...articleRevisionStatements,
      ...csStatements,
      ...csRevisionStatements,
      ...aiKnowledgeEntryStatements,
      ...aiKnowledgeRevisionStatements,
      ...extraStatements,
    ].join('\n\n') + '\n';

  if (options.target === 'production') {
    if (/INSERT\s+(?:OR\s+IGNORE\s+)?INTO\s+(?:enquiries|enquiry_notifications|admin_identities)\b/i.test(sql)) {
      throw new Error('PRODUCTION_SAFETY_VIOLATION: Production baseline SQL attempted to insert enquiries or admin identities.');
    }
    if (/staging-synthetic-verification|synthetic/i.test(sql)) {
      throw new Error('PRODUCTION_SAFETY_VIOLATION: Synthetic verification marker detected in production baseline SQL.');
    }
  }

  return sql;
}

function parseCliArgs(argv: string[]): InitDbOptions & { json: boolean } {
  const opts: InitDbOptions & { json: boolean } = {
    target: 'local',
    dryRun: false,
    executeRemote: false,
    requireExecutionGates: false,
    persistTo: null,
    syntheticVerification: false,
    devFixtures: false,
    seedTestAdmin: false,
    publishPricing: false,
    enableAi: false,
    authKeystoreFile: null,
    ownerRosterFile: null,
    stagingEvidenceFile: null,
    backupReadinessFile: null,
    productionAuthFile: null,
    antiReplayStateFile: null,
    json: false,
  };

  let explicitTarget = false;
  let explicitDryRun = false;

  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i]!;
    if ((token === '--env' || token === '--target') && argv[i + 1]) {
      opts.target = argv[++i] as InitTargetEnv;
      explicitTarget = true;
    } else if (token === '--database-id' && argv[i + 1]) {
      opts.databaseId = argv[++i];
    } else if (token === '--persist-to' && argv[i + 1]) {
      opts.persistTo = path.resolve(argv[++i]!);
    } else if (token.startsWith('--persist-to=')) {
      opts.persistTo = path.resolve(token.slice('--persist-to='.length).trim());
    } else if (token === '--auth-keystore' && argv[i + 1]) {
      opts.authKeystoreFile = argv[++i];
    } else if (token === '--owner-roster' && argv[i + 1]) {
      opts.ownerRosterFile = argv[++i];
    } else if (token === '--staging-evidence' && argv[i + 1]) {
      opts.stagingEvidenceFile = argv[++i];
    } else if (token === '--backup-readiness-evidence' && argv[i + 1]) {
      opts.backupReadinessFile = argv[++i];
    } else if (token === '--production-auth' && argv[i + 1]) {
      opts.productionAuthFile = argv[++i];
    } else if (token === '--anti-replay-state' && argv[i + 1]) {
      opts.antiReplayStateFile = argv[++i];
    } else if (token === '--dry-run') {
      opts.dryRun = true;
      explicitDryRun = true;
    } else if (token === '--require-execution-gates') {
      opts.requireExecutionGates = true;
    } else if (token === '--execute-remote') {
      opts.executeRemote = true;
    } else if (token === '--synthetic-verification') {
      opts.syntheticVerification = true;
    } else if (token === '--dev-fixtures') {
      opts.devFixtures = true;
    } else if (token === '--seed-test-admin') {
      opts.seedTestAdmin = true;
    } else if (token === '--publish-pricing') {
      opts.publishPricing = true;
    } else if (token === '--enable-ai') {
      opts.enableAi = true;
    } else if (token === '--json') {
      opts.json = true;
    } else {
      throw new Error(`Unsupported init-db argument "${token}".`);
    }
  }

  if (!explicitTarget) {
    opts.target = 'local';
  }
  if ((opts.target === 'staging' || opts.target === 'production') && !opts.executeRemote && !opts.persistTo) {
    opts.dryRun = true;
  } else if (explicitDryRun) {
    opts.dryRun = true;
  }

  if (!opts.persistTo && process.env.WRANGLER_PERSIST_TO?.trim()) {
    opts.persistTo = path.resolve(process.env.WRANGLER_PERSIST_TO.trim());
  }

  return opts;
}

export async function runDatabaseInitialization(options: InitDbOptions) {
  const check = validateInitializationOptions(options);
  if (!check.ok) {
    return {
      ok: false,
      executed: false,
      target: options.target,
      issues: check.issues,
    };
  }

  const sql = await buildInitializationSql({
    target: options.target,
    includeSyntheticVerification: Boolean(options.syntheticVerification),
  });

  if (options.dryRun) {
    if (options.target === 'production' && options.requireExecutionGates && check.verifiedContext) {
      try {
        check.verifiedContext.reverifyAndConsume(false);
      } catch (err) {
        return {
          ok: false,
          executed: false,
          dryRun: true,
          target: options.target,
          issues: [
            {
              code: err instanceof D1EvidenceError ? err.code : 'TOCTOU_OR_REPLAY_FAILED',
              message: err instanceof Error ? err.message : String(err),
            },
          ],
        };
      }
    }
    return {
      ok: true,
      executed: false,
      dryRun: true,
      target: options.target,
      databaseId: options.databaseId ?? LOCAL_SENTINEL_D1_ID,
      statementCount: sql.split(/;\s*\n/).filter((s) => s.trim().length > 0).length,
      containsSyntheticMarkers: Boolean(options.syntheticVerification),
      containsCustomerOrAdminPii: false,
      pricingPublishedCount: 0,
      aiBackendEnabled: 0,
    };
  }

  if (typeof options.beforeExecuteHook === 'function') {
    await options.beforeExecuteHook();
  }

  // Immediate pre-execution TOCTOU integrity & anti-replay enforcement
  if (check.wranglerSnapshot) {
    const postWrangler = readCanonicalRegularFileStrict(
      check.wranglerSnapshot.path,
      'worker wrangler configuration'
    );
    if (postWrangler.sha256 !== check.wranglerSnapshot.sha256) {
      return {
        ok: false,
        executed: false,
        dryRun: false,
        target: options.target,
        issues: [
          {
            code: 'CONFIG_SWAPPED_AFTER_VALIDATION',
            message: 'wrangler.jsonc changed on disk after validation (TOCTOU blocked).',
          },
        ],
      };
    }
  }
  for (const m of check.migrationChain ?? []) {
    const postMigration = readCanonicalRegularFileStrict(m.path, `migration ${m.fileName}`);
    if (postMigration.sha256 !== m.sha256) {
      return {
        ok: false,
        executed: false,
        dryRun: false,
        target: options.target,
        issues: [
          {
            code: 'MIGRATION_SWAPPED_AFTER_VALIDATION',
            message: `Migration ${m.fileName} changed on disk after validation (TOCTOU blocked).`,
          },
        ],
      };
    }
  }

  if (options.target === 'production' && options.executeRemote) {
    if (!check.verifiedContext) {
      return {
        ok: false,
        executed: false,
        dryRun: false,
        target: options.target,
        issues: [
          {
            code: 'PRODUCTION_AUTHORIZATION_REQUIRED',
            message: 'Production remote initialization requires verified Ed25519 Owner authorization and evidence.',
          },
        ],
      };
    }
    try {
      check.verifiedContext.reverifyAndConsume(true);
    } catch (err) {
      return {
        ok: false,
        executed: false,
        dryRun: false,
        target: options.target,
        issues: [
          {
            code: err instanceof D1EvidenceError ? err.code : 'TOCTOU_OR_REPLAY_FAILED',
            message: err instanceof Error ? err.message : String(err),
          },
        ],
      };
    }
  }

  const tempSqlPath = path.join(os.tmpdir(), `suvra-init-${options.target}-${process.pid}-${Date.now()}.sql`);
  try {
    writeFileSync(tempSqlPath, sql, 'utf8');
    const wranglerArgs = ['x', 'wrangler', 'd1', 'execute', 'DB'];
    if (options.executeRemote) {
      wranglerArgs.push('--env', options.target, '--remote');
    } else {
      wranglerArgs.push('--local');
      if (options.persistTo) {
        wranglerArgs.push('--persist-to', options.persistTo);
      }
    }
    wranglerArgs.push(`--file=${tempSqlPath}`);

    const cwd = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
    const invocation = {
      command: 'bun',
      args: wranglerArgs,
      cwd,
      env: { ...process.env, ...(options.env ?? {}) },
    };
    const result = options.executor
      ? await options.executor(invocation)
      : spawnSync(invocation.command, invocation.args, {
          cwd: invocation.cwd,
          env: invocation.env,
          stdio: 'inherit',
        });

    if (result.status !== 0) {
      return {
        ok: false,
        executed: false,
        target: options.target,
        issues: [{ code: 'WRANGLER_EXECUTION_FAILED', message: `Wrangler exited with code ${result.status}` }],
      };
    }
    return {
      ok: true,
      executed: true,
      dryRun: false,
      target: options.target,
      remote: Boolean(options.executeRemote),
      authorizationId: check.verifiedContext?.authorizationId,
      approvedByOwnerId: check.verifiedContext?.approvedByOwnerId,
      statementCount: sql.split(/;\s*\n/).filter((s) => s.trim().length > 0).length,
    };
  } finally {
    try {
      unlinkSync(tempSqlPath);
    } catch {
      // ignore cleanup error
    }
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  let cli: InitDbOptions & { json: boolean };
  try {
    cli = parseCliArgs(process.argv.slice(2));
  } catch (err) {
    console.error(`[INIT-DB BLOCKED] ${err instanceof Error ? err.message : String(err)}`);
    process.exit(1);
  }

  const res = await runDatabaseInitialization(cli);
  if (cli.json) {
    console.log(JSON.stringify(res, null, 2));
  } else if (!res.ok) {
    console.error('[INIT-DB REFUSED]');
    for (const issue of res.issues ?? []) {
      console.error(` - [${issue.code}] ${issue.message}`);
    }
  } else {
    console.log(
      `[INIT-DB ${res.dryRun ? 'PLAN OK (DRY-RUN)' : 'COMPLETE'}] target=${res.target} statements=${res.statementCount}`
    );
  }

  if (!res.ok) {
    process.exit(1);
  }
}
