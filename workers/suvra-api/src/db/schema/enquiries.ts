import { sql } from 'drizzle-orm';
import { check, index, integer, sqliteTable, text, uniqueIndex } from 'drizzle-orm/sqlite-core';

export const enquiries = sqliteTable(
  'enquiries',
  {
    id: text('id').primaryKey(),
    referenceCode: text('reference_code').notNull(),
    sourceChannel: text('source_channel').notNull().default('start_project'),
    fullName: text('full_name').notNull(),
    email: text('email').notNull(),
    phone: text('phone'),
    companyName: text('company_name'),
    servicesJson: text('services_json').notNull(),
    projectDescription: text('project_description'),
    budgetRange: text('budget_range').notNull(),
    timeline: text('timeline').notNull(),
    lawfulBasis: text('lawful_basis').notNull(),
    enquiryNoticeAcknowledged: integer('enquiry_notice_acknowledged').notNull(),
    processingConsent: integer('processing_consent').notNull().default(0),
    marketingConsent: integer('marketing_consent').notNull().default(0),
    privacyNoticeVersion: text('privacy_notice_version').notNull(),
    consentRecordedAt: text('consent_recorded_at'),
    status: text('status').notNull().default('new'),
    internalNotes: text('internal_notes'),
    ipHash: text('ip_hash'),
    notificationStatus: text('notification_status').notNull().default('pending'),
    version: integer('version').notNull().default(1),
    retentionUntil: text('retention_until'),
    deletionRequestedAt: text('deletion_requested_at'),
    legalHold: integer('legal_hold').notNull().default(0),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
  },
  (table) => [
    uniqueIndex('uidx_enquiries_reference_code').on(table.referenceCode),
    index('idx_enquiries_status_created').on(table.status, table.createdAt),
    index('idx_enquiries_email').on(table.email),
    index('idx_enquiries_retention_hold').on(table.legalHold, table.retentionUntil),
    check('chk_enquiries_id_len', sql`length(${table.id}) BETWEEN 8 AND 64`),
    check('chk_enquiries_ref_len', sql`length(${table.referenceCode}) BETWEEN 8 AND 32`),
    check(
      'chk_enquiries_source_channel',
      sql`${table.sourceChannel} IN ('start_project', 'contact_page', 'contact_quick')`
    ),
    check('chk_enquiries_full_name_len', sql`length(${table.fullName}) BETWEEN 2 AND 120`),
    check('chk_enquiries_email_len', sql`length(${table.email}) BETWEEN 5 AND 160`),
    check(
      'chk_enquiries_phone_len',
      sql`${table.phone} IS NULL OR length(${table.phone}) BETWEEN 7 AND 32`
    ),
    check(
      'chk_enquiries_company_len',
      sql`${table.companyName} IS NULL OR length(${table.companyName}) <= 160`
    ),
    check(
      'chk_enquiries_services_json',
      sql`json_valid(${table.servicesJson}) = 1 AND json_type(${table.servicesJson}) = 'array' AND ((${table.sourceChannel} IN ('contact_page', 'contact_quick') AND json_array_length(${table.servicesJson}) >= 0) OR json_array_length(${table.servicesJson}) >= 1)`
    ),
    check(
      'chk_enquiries_desc_len',
      sql`${table.projectDescription} IS NULL OR (length(${table.projectDescription}) >= 15 AND length(${table.projectDescription}) <= 4000)`
    ),
    check('chk_enquiries_budget_len', sql`length(${table.budgetRange}) BETWEEN 2 AND 120`),
    check('chk_enquiries_timeline_len', sql`length(${table.timeline}) BETWEEN 2 AND 80`),
    check(
      'chk_enquiries_lawful_basis',
      sql`${table.lawfulBasis} IN ('consent', 'pre_contractual_request', 'legitimate_interest')`
    ),
    check(
      'chk_enquiries_notice_ack',
      sql`${table.enquiryNoticeAcknowledged} IN (0, 1)`
    ),
    check(
      'chk_enquiries_processing_consent',
      sql`${table.processingConsent} IN (0, 1)`
    ),
    check('chk_enquiries_marketing_consent', sql`${table.marketingConsent} IN (0, 1)`),
    check(
      'chk_enquiries_privacy_ver_len',
      sql`length(${table.privacyNoticeVersion}) BETWEEN 1 AND 40`
    ),
    check(
      'chk_enquiries_consent_recorded_utc',
      sql`${table.consentRecordedAt} IS NULL OR ${table.consentRecordedAt} GLOB '????-??-??T??:??:??*Z'`
    ),
    check(
      'chk_enquiries_status',
      sql`${table.status} IN ('new', 'reviewing', 'contacted', 'archived', 'spam')`
    ),
    check(
      'chk_enquiries_internal_notes_len',
      sql`${table.internalNotes} IS NULL OR length(${table.internalNotes}) <= 4000`
    ),
    check(
      'chk_enquiries_ip_hash_len',
      sql`${table.ipHash} IS NULL OR length(${table.ipHash}) = 64`
    ),
    check(
      'chk_enquiries_notification_status',
      sql`${table.notificationStatus} IN ('pending', 'sent', 'failed', 'skipped')`
    ),
    check('chk_enquiries_version_pos', sql`${table.version} >= 1`),
    check(
      'chk_enquiries_retention_utc',
      sql`${table.retentionUntil} IS NULL OR ${table.retentionUntil} GLOB '????-??-??T??:??:??*Z'`
    ),
    check(
      'chk_enquiries_deletion_utc',
      sql`${table.deletionRequestedAt} IS NULL OR ${table.deletionRequestedAt} GLOB '????-??-??T??:??:??*Z'`
    ),
    check('chk_enquiries_legal_hold', sql`${table.legalHold} IN (0, 1)`),
    check(
      'chk_enquiries_created_utc',
      sql`${table.createdAt} GLOB '????-??-??T??:??:??*Z'`
    ),
    check(
      'chk_enquiries_updated_utc',
      sql`${table.updatedAt} GLOB '????-??-??T??:??:??*Z'`
    ),
  ]
);
