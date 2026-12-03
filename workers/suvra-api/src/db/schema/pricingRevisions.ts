import { sql } from 'drizzle-orm';
import { check, index, integer, sqliteTable, text, uniqueIndex } from 'drizzle-orm/sqlite-core';
import { adminIdentities } from './adminIdentities';
import { pricingConfigs } from './pricingConfigs';

export const pricingRevisions = sqliteTable(
  'pricing_revisions',
  {
    id: text('id').primaryKey(),
    serviceId: text('service_id')
      .notNull()
      .references(() => pricingConfigs.serviceId, { onDelete: 'cascade' }),
    revisionNumber: integer('revision_number').notNull(),
    parentRevisionId: text('parent_revision_id'),
    pricingType: text('pricing_type').notNull(),
    /** Whole Indian Rupees (INR); strictly positive integer when numeric pricing is configured. */
    startingPrice: integer('starting_price'),
    currency: text('currency').notNull().default('INR'),
    locale: text('locale').notNull().default('en-IN'),
    billingInterval: text('billing_interval').notNull(),
    estimatedDuration: text('estimated_duration'),
    includedDeliverablesJson: text('included_deliverables_json').notNull().default('[]'),
    exclusionsJson: text('exclusions_json').notNull().default('[]'),
    reviewStatus: text('review_status').notNull().default('draft'),
    changeSummary: text('change_summary').notNull(),
    contentHash: text('content_hash').notNull(),
    createdByIdentityId: text('created_by_identity_id').references(() => adminIdentities.id, {
      onDelete: 'set null',
    }),
    createdByActor: text('created_by_actor').notNull(),
    submittedByIdentityId: text('submitted_by_identity_id').references(() => adminIdentities.id, {
      onDelete: 'set null',
    }),
    submittedByActor: text('submitted_by_actor'),
    submittedAt: text('submitted_at'),
    approvedByIdentityId: text('approved_by_identity_id').references(() => adminIdentities.id, {
      onDelete: 'set null',
    }),
    approvedByActor: text('approved_by_actor'),
    approvedAt: text('approved_at'),
    approvalNote: text('approval_note'),
    rejectedByIdentityId: text('rejected_by_identity_id').references(() => adminIdentities.id, {
      onDelete: 'set null',
    }),
    rejectedReason: text('rejected_reason'),
    rejectedAt: text('rejected_at'),
    publishedByIdentityId: text('published_by_identity_id').references(() => adminIdentities.id, {
      onDelete: 'set null',
    }),
    publishedAt: text('published_at'),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
  },
  (table) => [
    uniqueIndex('uq_pricing_revisions_service_rev').on(table.serviceId, table.revisionNumber),
    index('idx_pricing_revisions_service_status').on(table.serviceId, table.reviewStatus),
    index('idx_pricing_revisions_created').on(table.serviceId, table.createdAt),
    check('chk_pr_rev_number_pos', sql`${table.revisionNumber} >= 1`),
    check(
      'chk_pr_rev_pricing_type',
      sql`${table.pricingType} IN ('starting_price', 'fixed_project', 'monthly_retainer', 'annual_maintenance', 'custom_quotation', 'unpublished')`
    ),
    check(
      'chk_pr_rev_price_bounds',
      sql`${table.startingPrice} IS NULL OR (${table.startingPrice} >= 1 AND ${table.startingPrice} <= 100000000)`
    ),
    check('chk_pr_rev_currency_inr', sql`${table.currency} = 'INR'`),
    check('chk_pr_rev_locale_en_in', sql`${table.locale} = 'en-IN'`),
    check(
      'chk_pr_rev_billing_interval',
      sql`${table.billingInterval} IN ('one_time', 'monthly', 'annual', 'custom')`
    ),
    check(
      'chk_pr_rev_billing_compat',
      sql`(${table.pricingType} = 'monthly_retainer' AND ${table.billingInterval} = 'monthly')
        OR (${table.pricingType} = 'annual_maintenance' AND ${table.billingInterval} = 'annual')
        OR (${table.pricingType} IN ('starting_price', 'fixed_project') AND ${table.billingInterval} IN ('one_time', 'custom'))
        OR (${table.pricingType} IN ('custom_quotation', 'unpublished') AND ${table.billingInterval} IN ('one_time', 'monthly', 'annual', 'custom'))`
    ),
    check(
      'chk_pr_rev_review_status',
      sql`${table.reviewStatus} IN ('draft', 'submitted_for_review', 'approved', 'rejected')`
    ),
    check(
      'chk_pr_rev_deliverables_json',
      sql`json_valid(${table.includedDeliverablesJson}) = 1 AND json_type(${table.includedDeliverablesJson}) = 'array'`
    ),
    check(
      'chk_pr_rev_exclusions_json',
      sql`json_valid(${table.exclusionsJson}) = 1 AND json_type(${table.exclusionsJson}) = 'array'`
    ),
    check(
      'chk_pr_rev_change_summary_len',
      sql`length(${table.changeSummary}) BETWEEN 3 AND 300`
    ),
    check('chk_pr_rev_content_hash_len', sql`length(${table.contentHash}) = 64`),
    check(
      'chk_pr_rev_approval_evidence',
      sql`${table.reviewStatus} != 'approved' OR (${table.approvedAt} IS NOT NULL AND ${table.approvedByActor} IS NOT NULL)`
    ),
    check('chk_pr_rev_created_utc', sql`${table.createdAt} GLOB '????-??-??T??:??:??*Z'`),
    check('chk_pr_rev_updated_utc', sql`${table.updatedAt} GLOB '????-??-??T??:??:??*Z'`),
  ]
);
