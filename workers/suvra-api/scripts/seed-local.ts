import { spawnSync } from 'node:child_process';
import { unlinkSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  buildBaselineAssistantSeedRow,
  buildBaselineCmsSeedRows,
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

async function buildLocalSeedSql(nowIso: string): Promise<string> {
  const pricingRows = buildBaselinePricingSeedRows(nowIso);
  const assistantRow = buildBaselineAssistantSeedRow(nowIso);
  const cmsRows = await buildBaselineCmsSeedRows(nowIso);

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
  ${row.isPublished ?? 0}, ${row.version ?? 1}, ${sqlNullableString(row.updatedByIdentityId)},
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

  return (
    [
      ...pricingStatements,
      assistantStatement,
      ...articleStatements,
      ...articleRevisionStatements,
      ...csStatements,
      ...csRevisionStatements,
    ].join('\n\n') + '\n'
  );
}

async function main() {
  const nowIso = new Date().toISOString();
  const tempSqlPath = path.join(os.tmpdir(), `suvra-local-seed-${process.pid}.sql`);

  try {
    const sqlText = await buildLocalSeedSql(nowIso);
    writeFileSync(tempSqlPath, sqlText, 'utf8');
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
}

void main();
