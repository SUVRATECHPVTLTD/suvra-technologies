import type { SuvraDatabase } from '../../db/client';
import {
  PRICING_CURRENCY,
  PRICING_LOCALE,
  type AuditCategory,
  type AuditTargetCategory,
} from '../../db/constants';
import type { SecurityAuditEventType } from '../security/audit';
import { maskEmailForAudit } from '../security/audit';
import { sanitizeLogMeta } from '../logger';
import {
  isBillingIntervalCompatible,
  isPricingValueConsistent,
} from './contentValidation';
import { validateMediaAssetForCmsBinding } from '../media/cmsMediaBinding';
import type { BillingInterval, PricingType, ProjectClassification } from '../../db/constants';

export interface AuditActorContext {
  requestId: string;
  identityId?: string;
  email: string;
  role: 'owner' | 'editor';
  ipHash?: string;
}

export interface MandatoryAuditRecord {
  eventCategory: AuditCategory;
  eventType: SecurityAuditEventType;
  targetCategory: AuditTargetCategory;
  targetId: string;
  outcome?: 'allow' | 'deny' | 'error';
  reasonCode?: string | null;
  metadata?: Record<string, unknown>;
}

export interface PublicationBatchOutcome<T> {
  ok: boolean;
  code?: 'NOT_FOUND' | 'VERSION_CONFLICT' | 'PRECONDITION_FAILED' | 'DB_ERROR';
  message?: string;
  result?: T;
}

/**
 * Builds a conditional SQLite audit insertion statement (`WHERE (SELECT changes()) = 1`)
 * so that if an optimistic-lock UPDATE matched 0 rows in the same D1 batch, zero
 * misleading business audit entries are committed.
 */
export function buildConditionalAuditInsertStatement(
  d1: D1Database,
  actor: AuditActorContext,
  audit: MandatoryAuditRecord,
  nowIso: string
): D1PreparedStatement {
  const sanitized = audit.metadata ? sanitizeLogMeta(audit.metadata) : undefined;
  const serializedMeta =
    sanitized && Object.keys(sanitized).length > 0
      ? JSON.stringify(sanitized).slice(0, 2048)
      : null;

  return d1
    .prepare(
      `INSERT INTO audit_logs (
        id, request_id, event_category, event_type,
        actor_identity_id, actor_email_masked, actor_role,
        target_category, target_id, outcome, reason_code,
        ip_hash_prefix, metadata_json, created_at
      )
      SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?
      WHERE (SELECT changes()) = 1`
    )
    .bind(
      crypto.randomUUID(),
      actor.requestId,
      audit.eventCategory,
      audit.eventType,
      actor.identityId ?? null,
      maskEmailForAudit(actor.email),
      actor.role,
      audit.targetCategory,
      audit.targetId.slice(0, 128),
      audit.outcome ?? 'allow',
      audit.reasonCode ?? null,
      actor.ipHash ? actor.ipHash.slice(0, 12) : null,
      serializedMeta,
      nowIso
    );
}

export function buildDirectAuditInsertStatement(
  d1: D1Database,
  actor: AuditActorContext,
  audit: MandatoryAuditRecord,
  nowIso: string
): D1PreparedStatement {
  const sanitized = audit.metadata ? sanitizeLogMeta(audit.metadata) : undefined;
  const serializedMeta =
    sanitized && Object.keys(sanitized).length > 0
      ? JSON.stringify(sanitized).slice(0, 2048)
      : null;

  return d1
    .prepare(
      `INSERT INTO audit_logs (
        id, request_id, event_category, event_type,
        actor_identity_id, actor_email_masked, actor_role,
        target_category, target_id, outcome, reason_code,
        ip_hash_prefix, metadata_json, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .bind(
      crypto.randomUUID(),
      actor.requestId,
      audit.eventCategory,
      audit.eventType,
      actor.identityId ?? null,
      maskEmailForAudit(actor.email),
      actor.role,
      audit.targetCategory,
      audit.targetId.slice(0, 128),
      audit.outcome ?? 'allow',
      audit.reasonCode ?? null,
      actor.ipHash ? actor.ipHash.slice(0, 12) : null,
      serializedMeta,
      nowIso
    );
}

/**
 * Centralized D1 atomic publication & withdrawal coordinator.
 * Guarantees that publication state mutations and mandatory business audit events
 * execute inside a single D1 `batch()` call, enforcing actor permissions,
 * approved-revision invariants, optimistic version checks, and authorization gates.
 */
export function createPublicationService(d1: D1Database, _db: SuvraDatabase) {
  return {
    async publishApprovedPricingRevision(params: {
      serviceId: string;
      revisionId: string;
      expectedVersion: number;
      actor: AuditActorContext;
      enablePricingPublication: boolean;
      nowIso?: string;
    }): Promise<
      PublicationBatchOutcome<{
        serviceId: string;
        publishedRevisionId: string;
        version: number;
        publishedAt: string;
      }>
    > {
      const nowIso = params.nowIso ?? new Date().toISOString();

      if (params.actor.role !== 'owner') {
        return {
          ok: false,
          code: 'PRECONDITION_FAILED',
          message: 'Only Owner role can publish approved pricing revisions.',
        };
      }

      if (!params.enablePricingPublication) {
        return {
          ok: false,
          code: 'PRECONDITION_FAILED',
          message: 'Pricing publication gate (ENABLE_PRICING_PUBLICATION) is disabled in this environment.',
        };
      }

      const configRow = await d1
        .prepare('SELECT service_id, version FROM pricing_configs WHERE service_id = ? LIMIT 1')
        .bind(params.serviceId)
        .first<{ service_id: string; version: number }>();

      if (!configRow) {
        return { ok: false, code: 'NOT_FOUND', message: 'Service pricing configuration was not found.' };
      }

      if (configRow.version !== params.expectedVersion) {
        return {
          ok: false,
          code: 'VERSION_CONFLICT',
          message: `Expected version ${params.expectedVersion}, current version is ${configRow.version}.`,
        };
      }

      const revRow = await d1
        .prepare(
          `SELECT
            id, service_id, revision_number, pricing_type, starting_price,
            currency, locale, billing_interval, estimated_duration,
            included_deliverables_json, exclusions_json, review_status, content_hash
           FROM pricing_revisions
           WHERE id = ? AND service_id = ?
           LIMIT 1`
        )
        .bind(params.revisionId, params.serviceId)
        .first<{
          id: string;
          service_id: string;
          revision_number: number;
          pricing_type: PricingType;
          starting_price: number | null;
          currency: string;
          locale: string;
          billing_interval: BillingInterval;
          estimated_duration: string | null;
          included_deliverables_json: string;
          exclusions_json: string;
          review_status: string;
          content_hash: string;
        }>();

      if (!revRow) {
        return { ok: false, code: 'NOT_FOUND', message: 'Target pricing revision was not found.' };
      }

      if (revRow.review_status !== 'approved') {
        return {
          ok: false,
          code: 'PRECONDITION_FAILED',
          message: 'Only explicitly approved pricing revisions can be published.',
        };
      }

      if (
        revRow.currency !== PRICING_CURRENCY ||
        revRow.locale !== PRICING_LOCALE ||
        revRow.pricing_type === 'unpublished' ||
        !isBillingIntervalCompatible(revRow.pricing_type, revRow.billing_interval) ||
        !isPricingValueConsistent(revRow.pricing_type, revRow.starting_price)
      ) {
        return {
          ok: false,
          code: 'PRECONDITION_FAILED',
          message: 'Pricing revision fails INR currency, pricing type, or billing compatibility checks.',
        };
      }

      const snapshotJson = JSON.stringify({
        serviceId: revRow.service_id,
        revisionId: revRow.id,
        revisionNumber: revRow.revision_number,
        pricingType: revRow.pricing_type,
        startingPrice: revRow.starting_price,
        currency: PRICING_CURRENCY,
        locale: PRICING_LOCALE,
        billingInterval: revRow.billing_interval,
        estimatedDuration: revRow.estimated_duration,
        includedDeliverables: JSON.parse(revRow.included_deliverables_json),
        exclusions: JSON.parse(revRow.exclusions_json),
        contentHash: revRow.content_hash,
        publishedAt: nowIso,
      });

      const updateConfigStmt = d1
        .prepare(
          `UPDATE pricing_configs
           SET pricing_type = ?,
               starting_price = ?,
               currency = ?,
               locale = ?,
               billing_interval = ?,
               pricing_status = 'approved',
               estimated_duration = ?,
               included_deliverables_json = ?,
               exclusions_json = ?,
               is_published = 1,
               version = version + 1,
               published_revision_id = ?,
               published_snapshot_json = ?,
               published_at = ?,
               published_by_identity_id = ?,
               unpublished_at = NULL,
               updated_by_identity_id = ?,
               updated_by_actor = ?,
               updated_at = ?
           WHERE service_id = ?
             AND version = ?
             AND EXISTS (
               SELECT 1 FROM pricing_revisions
               WHERE id = ? AND service_id = ? AND review_status = 'approved'
             )`
        )
        .bind(
          revRow.pricing_type,
          revRow.starting_price,
          PRICING_CURRENCY,
          PRICING_LOCALE,
          revRow.billing_interval,
          revRow.estimated_duration,
          revRow.included_deliverables_json,
          revRow.exclusions_json,
          revRow.id,
          snapshotJson,
          nowIso,
          params.actor.identityId ?? null,
          params.actor.identityId ?? null,
          params.actor.email,
          nowIso,
          params.serviceId,
          params.expectedVersion,
          revRow.id,
          params.serviceId
        );

      const markRevisionPublishedStmt = d1
        .prepare(
          `UPDATE pricing_revisions
           SET published_by_identity_id = ?,
               published_at = ?,
               updated_at = ?
           WHERE id = ? AND service_id = ? AND review_status = 'approved' AND (SELECT changes()) = 1`
        )
        .bind(
          params.actor.identityId ?? null,
          nowIso,
          nowIso,
          revRow.id,
          params.serviceId
        );

      const auditStmt = buildConditionalAuditInsertStatement(
        d1,
        params.actor,
        {
          eventCategory: 'commercial',
          eventType: 'PRICING_PUBLISHED',
          targetCategory: 'pricing',
          targetId: params.serviceId,
          metadata: {
            revisionId: revRow.id,
            revisionNumber: revRow.revision_number,
            pricingType: revRow.pricing_type,
            currency: PRICING_CURRENCY,
            newVersion: params.expectedVersion + 1,
          },
        },
        nowIso
      );

      const results = await d1.batch([updateConfigStmt, markRevisionPublishedStmt, auditStmt]);
      if ((results[0]?.meta.changes ?? 0) !== 1 || (results[2]?.meta.changes ?? 0) !== 1) {
        return {
          ok: false,
          code: 'VERSION_CONFLICT',
          message: 'Concurrent modification or approval state change prevented pricing publication.',
        };
      }

      return {
        ok: true,
        result: {
          serviceId: params.serviceId,
          publishedRevisionId: revRow.id,
          version: params.expectedVersion + 1,
          publishedAt: nowIso,
        },
      };
    },

    async publishApprovedArticleRevision(params: {
      articleId: string;
      revisionId: string;
      expectedVersion: number;
      actor: AuditActorContext;
      nowIso?: string;
    }): Promise<
      PublicationBatchOutcome<{
        articleId: string;
        publishedRevisionId: string;
        version: number;
        publishedAt: string;
      }>
    > {
      const nowIso = params.nowIso ?? new Date().toISOString();
      if (params.actor.role !== 'owner') {
        return {
          ok: false,
          code: 'PRECONDITION_FAILED',
          message: 'Only Owner role can publish approved articles.',
        };
      }

      const parent = await d1
        .prepare('SELECT id, status, version FROM cms_articles WHERE id = ? LIMIT 1')
        .bind(params.articleId)
        .first<{ id: string; status: string; version: number }>();

      if (!parent) {
        return { ok: false, code: 'NOT_FOUND', message: 'Article was not found.' };
      }
      if (parent.status === 'archived') {
        return {
          ok: false,
          code: 'PRECONDITION_FAILED',
          message: 'Archived articles must be restored to draft and re-approved before publication.',
        };
      }
      if (parent.version !== params.expectedVersion) {
        return {
          ok: false,
          code: 'VERSION_CONFLICT',
          message: `Expected version ${params.expectedVersion}, current version is ${parent.version}.`,
        };
      }

      const rev = await d1
        .prepare(
          'SELECT id, revision_number, review_status, media_asset_id FROM cms_article_revisions WHERE id = ? AND article_id = ? LIMIT 1'
        )
        .bind(params.revisionId, params.articleId)
        .first<{ id: string; revision_number: number; review_status: string; media_asset_id: string | null }>();

      if (!rev) {
        return { ok: false, code: 'NOT_FOUND', message: 'Target article revision was not found.' };
      }
      if (rev.review_status !== 'approved') {
        return {
          ok: false,
          code: 'PRECONDITION_FAILED',
          message: 'Only explicitly approved article revisions can be published.',
        };
      }

      const mediaCheck = await validateMediaAssetForCmsBinding(d1, {
        mediaAssetId: rev.media_asset_id,
        stage: 'publish',
        nowIso,
      });
      if (!mediaCheck.ok) {
        return mediaCheck;
      }

      const updateStmt = d1
        .prepare(
          `UPDATE cms_articles
           SET status = 'published',
               version = version + 1,
               published_revision_id = ?,
               published_at = COALESCE(published_at, ?),
               unpublished_at = NULL,
               updated_by_identity_id = ?,
               updated_by_actor = ?,
               updated_at = ?
           WHERE id = ?
             AND version = ?
             AND status != 'archived'
             AND EXISTS (
               SELECT 1 FROM cms_article_revisions
               WHERE id = ? AND article_id = ? AND review_status = 'approved'
             )
             AND (
               ? IS NULL
               OR EXISTS (
                 SELECT 1 FROM media_assets
                 WHERE id = ?
                   AND bucket_scope = 'public_cms'
                   AND lifecycle_status = 'approved'
                   AND validation_status = 'passed'
                   AND screening_status IN ('passed_synthetic_local', 'passed_external')
               )
             )`
        )
        .bind(
          rev.id,
          nowIso,
          params.actor.identityId ?? null,
          params.actor.email,
          nowIso,
          params.articleId,
          params.expectedVersion,
          rev.id,
          params.articleId,
          rev.media_asset_id,
          rev.media_asset_id
        );

      const auditStmt = buildConditionalAuditInsertStatement(
        d1,
        params.actor,
        {
          eventCategory: 'cms',
          eventType: 'CONTENT_PUBLISHED',
          targetCategory: 'article',
          targetId: params.articleId,
          metadata: {
            revisionId: rev.id,
            revisionNumber: rev.revision_number,
            newVersion: params.expectedVersion + 1,
          },
        },
        nowIso
      );

      const results = await d1.batch([updateStmt, auditStmt]);
      if ((results[0]?.meta.changes ?? 0) !== 1 || (results[1]?.meta.changes ?? 0) !== 1) {
        return {
          ok: false,
          code: 'VERSION_CONFLICT',
          message: 'Concurrent modification or approval state change prevented article publication.',
        };
      }

      const refreshed = await d1
        .prepare('SELECT published_at FROM cms_articles WHERE id = ? LIMIT 1')
        .bind(params.articleId)
        .first<{ published_at: string }>();

      return {
        ok: true,
        result: {
          articleId: params.articleId,
          publishedRevisionId: rev.id,
          version: params.expectedVersion + 1,
          publishedAt: refreshed?.published_at ?? nowIso,
        },
      };
    },

    async publishApprovedCaseStudyRevision(params: {
      caseStudyId: string;
      revisionId: string;
      expectedVersion: number;
      actor: AuditActorContext;
      nowIso?: string;
    }): Promise<
      PublicationBatchOutcome<{
        caseStudyId: string;
        publishedRevisionId: string;
        version: number;
        publishedAt: string;
      }>
    > {
      const nowIso = params.nowIso ?? new Date().toISOString();
      if (params.actor.role !== 'owner') {
        return {
          ok: false,
          code: 'PRECONDITION_FAILED',
          message: 'Only Owner role can publish approved case studies.',
        };
      }

      const parent = await d1
        .prepare(
          'SELECT id, status, project_classification, is_concept, version FROM cms_case_studies WHERE id = ? LIMIT 1'
        )
        .bind(params.caseStudyId)
        .first<{
          id: string;
          status: string;
          project_classification: ProjectClassification;
          is_concept: number;
          version: number;
        }>();

      if (!parent) {
        return { ok: false, code: 'NOT_FOUND', message: 'Case study was not found.' };
      }
      if (parent.status === 'archived') {
        return {
          ok: false,
          code: 'PRECONDITION_FAILED',
          message: 'Archived case studies cannot be published without restoration and approval.',
        };
      }
      if (parent.version !== params.expectedVersion) {
        return {
          ok: false,
          code: 'VERSION_CONFLICT',
          message: `Expected version ${params.expectedVersion}, current version is ${parent.version}.`,
        };
      }

      const rev = await d1
        .prepare(
          'SELECT id, revision_number, display_label, review_status, client_authorization_id, media_asset_id FROM cms_case_study_revisions WHERE id = ? AND case_study_id = ? LIMIT 1'
        )
        .bind(params.revisionId, params.caseStudyId)
        .first<{
          id: string;
          revision_number: number;
          display_label: string;
          review_status: string;
          client_authorization_id: string | null;
          media_asset_id: string | null;
        }>();

      if (!rev) {
        return { ok: false, code: 'NOT_FOUND', message: 'Target case study revision was not found.' };
      }
      if (rev.review_status !== 'approved') {
        return {
          ok: false,
          code: 'PRECONDITION_FAILED',
          message: 'Only explicitly approved case study revisions can be published.',
        };
      }

      const mediaCheck = await validateMediaAssetForCmsBinding(d1, {
        mediaAssetId: rev.media_asset_id,
        stage: 'publish',
        nowIso,
      });
      if (!mediaCheck.ok) {
        return mediaCheck;
      }

      // Concept demonstrations must retain explicit concept/blueprint labels and never pose as client projects.
      if (parent.is_concept === 1 && rev.display_label === 'Authorized Client Project') {
        return {
          ok: false,
          code: 'PRECONDITION_FAILED',
          message: 'Concept case studies cannot publish with an Authorized Client Project label.',
        };
      }

      // Real client projects REQUIRE an active, verified, non-expired client authorization.
      if (parent.project_classification === 'authorized_client_project' || parent.is_concept === 0) {
        if (!rev.client_authorization_id) {
          return {
            ok: false,
            code: 'PRECONDITION_FAILED',
            message: 'Real client case studies require a verified client authorization record before publication.',
          };
        }

        const authRecord = await d1
          .prepare(
            `SELECT id, verification_status, expires_at
             FROM client_authorizations
             WHERE id = ? AND case_study_id = ?
             LIMIT 1`
          )
          .bind(rev.client_authorization_id, params.caseStudyId)
          .first<{ id: string; verification_status: string; expires_at: string | null }>();

        if (!authRecord || authRecord.verification_status !== 'verified') {
          return {
            ok: false,
            code: 'PRECONDITION_FAILED',
            message: 'Referenced client authorization is not verified.',
          };
        }

        if (authRecord.expires_at && authRecord.expires_at <= nowIso) {
          return {
            ok: false,
            code: 'PRECONDITION_FAILED',
            message: 'Client authorization has expired and cannot support publication.',
          };
        }
      }

      const authExistsCondition =
        parent.project_classification === 'authorized_client_project' || parent.is_concept === 0
          ? `AND EXISTS (
               SELECT 1 FROM client_authorizations
               WHERE id = ? AND case_study_id = ? AND verification_status = 'verified'
                 AND (expires_at IS NULL OR expires_at > ?)
             )`
          : '';

      const baseBindings: unknown[] = [
        rev.id,
        nowIso,
        params.actor.identityId ?? null,
        params.actor.email,
        nowIso,
        params.caseStudyId,
        params.expectedVersion,
        rev.id,
        params.caseStudyId,
        rev.media_asset_id,
        rev.media_asset_id,
      ];
      if (parent.project_classification === 'authorized_client_project' || parent.is_concept === 0) {
        baseBindings.push(rev.client_authorization_id, params.caseStudyId, nowIso);
      }

      const updateStmt = d1
        .prepare(
          `UPDATE cms_case_studies
           SET status = 'published',
               version = version + 1,
               published_revision_id = ?,
               published_at = COALESCE(published_at, ?),
               unpublished_at = NULL,
               updated_by_identity_id = ?,
               updated_by_actor = ?,
               updated_at = ?
           WHERE id = ?
             AND version = ?
             AND status != 'archived'
             AND EXISTS (
               SELECT 1 FROM cms_case_study_revisions
               WHERE id = ? AND case_study_id = ? AND review_status = 'approved'
             )
             AND (
               ? IS NULL
               OR EXISTS (
                 SELECT 1 FROM media_assets
                 WHERE id = ?
                   AND bucket_scope = 'public_cms'
                   AND lifecycle_status = 'approved'
                   AND validation_status = 'passed'
                   AND screening_status IN ('passed_synthetic_local', 'passed_external')
               )
             )
             ${authExistsCondition}`
        )
        .bind(...baseBindings);

      const auditStmt = buildConditionalAuditInsertStatement(
        d1,
        params.actor,
        {
          eventCategory: 'cms',
          eventType: 'CONTENT_PUBLISHED',
          targetCategory: 'case_study',
          targetId: params.caseStudyId,
          metadata: {
            revisionId: rev.id,
            revisionNumber: rev.revision_number,
            classification: parent.project_classification,
            isConcept: parent.is_concept === 1,
            newVersion: params.expectedVersion + 1,
          },
        },
        nowIso
      );

      const results = await d1.batch([updateStmt, auditStmt]);
      if ((results[0]?.meta.changes ?? 0) !== 1 || (results[1]?.meta.changes ?? 0) !== 1) {
        return {
          ok: false,
          code: 'VERSION_CONFLICT',
          message: 'Concurrent modification, authorization withdrawal, or approval state change prevented case study publication.',
        };
      }

      const refreshed = await d1
        .prepare('SELECT published_at FROM cms_case_studies WHERE id = ? LIMIT 1')
        .bind(params.caseStudyId)
        .first<{ published_at: string }>();

      return {
        ok: true,
        result: {
          caseStudyId: params.caseStudyId,
          publishedRevisionId: rev.id,
          version: params.expectedVersion + 1,
          publishedAt: refreshed?.published_at ?? nowIso,
        },
      };
    },
  };
}
