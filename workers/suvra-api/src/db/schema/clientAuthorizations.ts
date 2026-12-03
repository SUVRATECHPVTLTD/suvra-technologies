import { sql } from 'drizzle-orm';
import { check, index, sqliteTable, text } from 'drizzle-orm/sqlite-core';
import { adminIdentities } from './adminIdentities';
import { cmsCaseStudies } from './cmsCaseStudies';

export const clientAuthorizations = sqliteTable(
  'client_authorizations',
  {
    id: text('id').primaryKey(),
    caseStudyId: text('case_study_id')
      .notNull()
      .references(() => cmsCaseStudies.id, { onDelete: 'cascade' }),
    clientReference: text('client_reference').notNull(),
    authorizationScope: text('authorization_scope').notNull(),
    verificationStatus: text('verification_status').notNull().default('pending'),
    verifiedByIdentityId: text('verified_by_identity_id').references(() => adminIdentities.id, {
      onDelete: 'set null',
    }),
    verifiedByActor: text('verified_by_actor'),
    verifiedAt: text('verified_at'),
    expiresAt: text('expires_at'),
    revokedByIdentityId: text('revoked_by_identity_id').references(() => adminIdentities.id, {
      onDelete: 'set null',
    }),
    revokedByActor: text('revoked_by_actor'),
    revokedAt: text('revoked_at'),
    revocationReason: text('revocation_reason'),
    /** Restricted internal evidence identifier; NEVER projected onto any public API response. */
    internalEvidenceRef: text('internal_evidence_ref').notNull(),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
  },
  (table) => [
    index('idx_client_auth_cs_status').on(table.caseStudyId, table.verificationStatus),
    check('chk_client_auth_ref_len', sql`length(${table.clientReference}) BETWEEN 3 AND 160`),
    check('chk_client_auth_scope_len', sql`length(${table.authorizationScope}) BETWEEN 5 AND 500`),
    check(
      'chk_client_auth_status',
      sql`${table.verificationStatus} IN ('pending', 'verified', 'expired', 'revoked')`
    ),
    check(
      'chk_client_auth_verified_evidence',
      sql`${table.verificationStatus} != 'verified' OR (${table.verifiedAt} IS NOT NULL AND ${table.verifiedByActor} IS NOT NULL)`
    ),
    check(
      'chk_client_auth_revoked_evidence',
      sql`${table.verificationStatus} != 'revoked' OR (${table.revokedAt} IS NOT NULL AND ${table.revocationReason} IS NOT NULL)`
    ),
    check('chk_client_auth_evidence_len', sql`length(${table.internalEvidenceRef}) BETWEEN 4 AND 240`),
    check('chk_client_auth_created_utc', sql`${table.createdAt} GLOB '????-??-??T??:??:??*Z'`),
    check('chk_client_auth_updated_utc', sql`${table.updatedAt} GLOB '????-??-??T??:??:??*Z'`),
  ]
);
