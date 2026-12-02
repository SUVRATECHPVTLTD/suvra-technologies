import { eq, sql } from 'drizzle-orm';
import { ApiError } from '../../lib/errors';
import {
  buildCanonicalEnquiryBusinessPayload,
  generateEnquiryReferenceCode,
  type NormalizedEnquirySubmission,
} from '../../lib/enquiries/validation';
import {
  dispatchEnquiryNotification,
  type EnquiryNotificationAdapter,
  type EnquiryNotificationPayload,
} from '../../lib/notifications/enquiryNotifier';
import {
  maskEmailForAudit,
  recordSecurityAuditEvent,
  type SecurityAuditSink,
} from '../../lib/security/audit';
import {
  computeRequestFingerprint,
  DEFAULT_IDEMPOTENCY_TTL_MS,
} from '../../lib/security/idempotency';
import type { TurnstileVerifier } from '../../lib/security/turnstile';
import type { RuntimeConfig } from '../../types/api';
import { createDatabaseClient } from '../client';
import { idempotencyKeys } from '../schema';
import type { PublicSafeEnquiryConfirmation } from '../types';

export const ENQUIRY_INTAKE_OPERATION = 'POST:enquiry_intake' as const;
const MAX_REFERENCE_COLLISION_RETRIES = 3;

export interface SubmitAtomicEnquiryParams {
  d1: D1Database;
  config: RuntimeConfig;
  requestId: string;
  idempotencyKey: string;
  normalized: NormalizedEnquirySubmission;
  turnstileExpectedAction: 'enquiry_submit' | 'contact_submit';
  remoteIp: string;
  ipHash: string | null;
  turnstileVerifier: TurnstileVerifier;
  auditSink?: SecurityAuditSink;
  notificationAdapter?: EnquiryNotificationAdapter;
  ttlMs?: number;
  nowMs?: number;
  /** Test-only hook for exercising pre-commit failures and stale reservation races cleanly */
  beforeCommitHook?: (context: { scopedKey: string; reservationToken: string }) => Promise<void>;
  /** Test-only reference code generator override for collision testing */
  generateReferenceCode?: () => string;
}

export interface SubmitAtomicEnquiryResult {
  replayed: boolean;
  confirmation: PublicSafeEnquiryConfirmation;
  enquiryId?: string;
  notificationStatus?: string;
}

async function sha256Hex(value: string): Promise<string> {
  const bytes = new TextEncoder().encode(value);
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

function addDaysIso(nowMs: number, days: number): string {
  return new Date(nowMs + days * 86_400_000).toISOString();
}

function isUniqueConstraintError(err: unknown): boolean {
  const message = err instanceof Error ? err.message : String(err);
  return /UNIQUE constraint failed.*reference_code/i.test(message);
}

export class D1EnquiryTransactionService {
  async submitAtomic(params: SubmitAtomicEnquiryParams): Promise<SubmitAtomicEnquiryResult> {
    const db = createDatabaseClient(params.d1);
    const nowMs = params.nowMs ?? Date.now();
    const nowIso = new Date(nowMs).toISOString();
    const ttlMs = Math.max(1_000, params.ttlMs ?? DEFAULT_IDEMPOTENCY_TTL_MS);
    const expiresAtIso = new Date(nowMs + ttlMs).toISOString();

    // Durable email+salt scope prevents cross-customer replay while surviving midnight/IP rotation across retries
    const emailDigest = await sha256Hex(`${params.normalized.email}|${params.config.ipHashSalt}`);
    const scopeHash = `sub:${emailDigest.slice(0, 48)}`;
    const scopedKey = `${ENQUIRY_INTAKE_OPERATION}:${scopeHash}:${params.idempotencyKey}`;

    const canonicalPayload = buildCanonicalEnquiryBusinessPayload(params.normalized);
    const fingerprint = await computeRequestFingerprint(
      'POST',
      ENQUIRY_INTAKE_OPERATION,
      new TextEncoder().encode(JSON.stringify(canonicalPayload))
    );

    const reservationId = crypto.randomUUID();
    const reservationToken = crypto.randomUUID();

    // Step 1: Atomic reservation acquisition / replay inspection with reservation token ownership
    const [, selectedRows] = await db.batch([
      db
        .insert(idempotencyKeys)
        .values({
          id: reservationId,
          scopedKey,
          idempotencyKey: params.idempotencyKey,
          operation: ENQUIRY_INTAKE_OPERATION,
          scopeHash,
          requestFingerprint: fingerprint,
          status: 'in_progress',
          reservationToken,
          responseStatus: null,
          responseContentType: null,
          responseRef: null,
          responseBodyJson: null,
          reservedAt: nowIso,
          completedAt: null,
          expiresAt: expiresAtIso,
        })
        .onConflictDoUpdate({
          target: idempotencyKeys.scopedKey,
          set: {
            id: reservationId,
            idempotencyKey: params.idempotencyKey,
            operation: ENQUIRY_INTAKE_OPERATION,
            scopeHash,
            requestFingerprint: fingerprint,
            status: 'in_progress',
            reservationToken,
            responseStatus: null,
            responseContentType: null,
            responseRef: null,
            responseBodyJson: null,
            reservedAt: nowIso,
            completedAt: null,
            expiresAt: expiresAtIso,
          },
          setWhere: sql`(${idempotencyKeys.expiresAt} <= ${nowIso} OR ${idempotencyKeys.status} = 'failed')`,
        }),
      db
        .select({
          id: idempotencyKeys.id,
          requestFingerprint: idempotencyKeys.requestFingerprint,
          status: idempotencyKeys.status,
          reservationToken: idempotencyKeys.reservationToken,
          responseBodyJson: idempotencyKeys.responseBodyJson,
          responseRef: idempotencyKeys.responseRef,
        })
        .from(idempotencyKeys)
        .where(eq(idempotencyKeys.scopedKey, scopedKey))
        .limit(1),
    ]);

    const current = selectedRows[0];
    if (!current) {
      throw new ApiError(503, 'SERVICE_UNAVAILABLE', 'Unable to reserve idempotent enquiry state.');
    }

    if (current.id !== reservationId || current.reservationToken !== reservationToken) {
      if (current.requestFingerprint !== fingerprint) {
        await recordSecurityAuditEvent(params.auditSink, {
          requestId: params.requestId,
          eventCategory: 'security',
          eventType: 'IDEMPOTENCY_CONFLICT',
          targetCategory: 'idempotency',
          target: ENQUIRY_INTAKE_OPERATION,
          outcome: 'deny',
          reasonCode: 'PAYLOAD_MISMATCH',
          ...(params.ipHash ? { ipHash: params.ipHash } : {}),
        });
        throw new ApiError(
          409,
          'CONFLICT',
          'Idempotency-Key was already used for a different enquiry payload.'
        );
      }

      if (current.status === 'in_progress') {
        await recordSecurityAuditEvent(params.auditSink, {
          requestId: params.requestId,
          eventCategory: 'security',
          eventType: 'IDEMPOTENCY_CONFLICT',
          targetCategory: 'idempotency',
          target: ENQUIRY_INTAKE_OPERATION,
          outcome: 'deny',
          reasonCode: 'REQUEST_IN_PROGRESS',
          ...(params.ipHash ? { ipHash: params.ipHash } : {}),
        });
        throw new ApiError(
          409,
          'CONFLICT',
          'An identical enquiry submission is currently in progress.'
        );
      }

      if (current.status === 'completed' && current.responseBodyJson) {
        let parsedConfirmation: PublicSafeEnquiryConfirmation | null = null;
        try {
          const parsedEnvelope = JSON.parse(current.responseBodyJson) as {
            success?: boolean;
            data?: PublicSafeEnquiryConfirmation;
          };
          if (parsedEnvelope?.data?.referenceCode) {
            parsedConfirmation = parsedEnvelope.data;
          }
        } catch {
          parsedConfirmation = null;
        }

        if (parsedConfirmation) {
          await recordSecurityAuditEvent(params.auditSink, {
            requestId: params.requestId,
            eventCategory: 'security',
            eventType: 'IDEMPOTENCY_REPLAYED',
            targetCategory: 'idempotency',
            target: ENQUIRY_INTAKE_OPERATION,
            outcome: 'allow',
            reasonCode: 'REPLAY_CACHE_HIT',
            ...(params.ipHash ? { ipHash: params.ipHash } : {}),
            metadata: {
              referenceCode: parsedConfirmation.referenceCode,
            },
          });

          await recordSecurityAuditEvent(params.auditSink, {
            requestId: params.requestId,
            eventCategory: 'commercial',
            eventType: 'ENQUIRY_DUPLICATE_REPLAYED',
            targetCategory: 'enquiry',
            target: current.responseRef ?? parsedConfirmation.referenceCode,
            outcome: 'allow',
            reasonCode: 'IDEMPOTENCY_REPLAY',
            ...(params.ipHash ? { ipHash: params.ipHash } : {}),
            metadata: {
              referenceCode: parsedConfirmation.referenceCode,
              sourceChannel: params.normalized.sourceChannel,
            },
          });

          return {
            replayed: true,
            confirmation: parsedConfirmation,
          };
        }
      }

      throw new ApiError(
        409,
        'CONFLICT',
        'Idempotency state is no longer valid for this request.'
      );
    }

    const releaseReservation = async (reason: 'failed' | 'aborted') => {
      try {
        await params.d1
          .prepare(
            `UPDATE idempotency_keys
             SET status = 'failed',
                 response_status = NULL,
                 response_content_type = NULL,
                 response_ref = ?,
                 response_body_json = NULL
             WHERE scoped_key = ?
               AND reservation_token = ?
               AND status = 'in_progress'`
          )
          .bind(reason, scopedKey, reservationToken)
          .run();
      } catch {
        // Best-effort cleanup of failed reservation
      }
    };

    // Step 2: Verify Turnstile after replay check (so legitimate replays do not re-consume tokens)
    try {
      const outcome = await params.turnstileVerifier.verify(
        {
          token: params.normalized.turnstileToken,
          expectedAction: params.turnstileExpectedAction,
          remoteIp: params.remoteIp,
          idempotencyKey: params.idempotencyKey,
        },
        params.config
      );

      await recordSecurityAuditEvent(params.auditSink, {
        requestId: params.requestId,
        eventCategory: 'security',
        eventType: 'TURNSTILE_VERIFIED',
        targetCategory: 'route',
        target: ENQUIRY_INTAKE_OPERATION,
        outcome: 'allow',
        reasonCode: outcome.mode.toUpperCase(),
        ...(params.ipHash ? { ipHash: params.ipHash } : {}),
      });
    } catch (err) {
      await releaseReservation('failed');
      await recordSecurityAuditEvent(params.auditSink, {
        requestId: params.requestId,
        eventCategory: 'security',
        eventType: 'TURNSTILE_REJECTED',
        targetCategory: 'route',
        target: ENQUIRY_INTAKE_OPERATION,
        outcome: 'deny',
        reasonCode: err instanceof ApiError ? err.code : 'TURNSTILE_FAILED',
        ...(params.ipHash ? { ipHash: params.ipHash } : {}),
      });
      throw err;
    }

    // Step 3: Optional pre-commit hook (for isolated test simulation of transient pre-commit failure)
    if (params.beforeCommitHook) {
      try {
        await params.beforeCommitHook({ scopedKey, reservationToken });
      } catch (err) {
        await releaseReservation('failed');
        throw err;
      }
    }

    // Step 4: Server-determined compliance metadata & atomic D1 batch commit
    const enquiryId = crypto.randomUUID();
    const notificationId = crypto.randomUUID();
    const auditLogId = crypto.randomUUID();
    const lawfulBasis = params.config.enquiryProcessingBasis;
    const retentionUntil =
      params.config.enquiryRetentionDays !== undefined
        ? addDaysIso(nowMs, params.config.enquiryRetentionDays)
        : null;
    const maskedEmail = maskEmailForAudit(params.normalized.email);
    const ipHashPrefix = params.ipHash ? params.ipHash.slice(0, 12) : null;
    const servicesJson = JSON.stringify(params.normalized.services);
    const auditMetadataJson = JSON.stringify({
      sourceChannel: params.normalized.sourceChannel,
      serviceCount: params.normalized.services.length,
      lawfulBasis,
      privacyNoticeVersion: params.normalized.privacyNoticeVersion,
      processingConsent: params.normalized.processingConsent,
      marketingConsent: params.normalized.marketingConsent,
    });

    let committedConfirmation: PublicSafeEnquiryConfirmation | null = null;

    for (let attempt = 0; attempt < MAX_REFERENCE_COLLISION_RETRIES; attempt += 1) {
      const referenceCode = params.generateReferenceCode
        ? params.generateReferenceCode()
        : generateEnquiryReferenceCode(new Date(nowMs));

      const confirmation: PublicSafeEnquiryConfirmation = {
        mode: 'submitted',
        referenceCode,
        status: 'new',
        timestampIso: nowIso,
        notice:
          'Your enquiry has been received and recorded by Suvra Technologies.',
      };

      const serializedEnvelope = JSON.stringify({
        success: true,
        data: confirmation,
      });

      const dedupeKey = `enq:${enquiryId}:email_founder`;

      const stmtInsertEnquiry = params.d1
        .prepare(
          `INSERT INTO enquiries (
             id, reference_code, source_channel, full_name, email, phone, company_name,
             services_json, project_description, budget_range, timeline, lawful_basis,
             enquiry_notice_acknowledged, processing_consent, marketing_consent,
             privacy_notice_version, consent_recorded_at, status, internal_notes,
             ip_hash, notification_status, version, retention_until,
             deletion_requested_at, legal_hold, created_at, updated_at
           )
           SELECT
             ?, ?, ?, ?, ?, ?, ?,
             ?, ?, ?, ?, ?,
             ?, ?, ?,
             ?, ?, 'new', NULL,
             ?, 'pending', 1, ?,
             NULL, 0, ?, ?
           FROM idempotency_keys
           WHERE scoped_key = ?
             AND reservation_token = ?
             AND status = 'in_progress'
             AND request_fingerprint = ?
             AND expires_at > ?
           LIMIT 1`
        )
        .bind(
          enquiryId,
          referenceCode,
          params.normalized.sourceChannel,
          params.normalized.fullName,
          params.normalized.email,
          params.normalized.phone,
          params.normalized.companyName,
          servicesJson,
          params.normalized.projectDescription,
          params.normalized.budgetRange,
          params.normalized.timeline,
          lawfulBasis,
          params.normalized.enquiryNoticeAcknowledged ? 1 : 0,
          params.normalized.processingConsent ? 1 : 0,
          params.normalized.marketingConsent ? 1 : 0,
          params.normalized.privacyNoticeVersion,
          nowIso,
          params.ipHash,
          retentionUntil,
          nowIso,
          nowIso,
          scopedKey,
          reservationToken,
          fingerprint,
          nowIso
        );

      const stmtCompleteIdempotency = params.d1
        .prepare(
          `UPDATE idempotency_keys
           SET status = 'completed',
               response_status = 201,
               response_content_type = 'application/json',
               response_ref = ?,
               response_body_json = ?,
               completed_at = ?,
               expires_at = ?
           WHERE scoped_key = ?
             AND reservation_token = ?
             AND status = 'in_progress'
             AND request_fingerprint = ?
             AND EXISTS (SELECT 1 FROM enquiries WHERE id = ?)`
        )
        .bind(
          referenceCode,
          serializedEnvelope,
          nowIso,
          expiresAtIso,
          scopedKey,
          reservationToken,
          fingerprint,
          enquiryId
        );

      const stmtInsertNotification = params.d1
        .prepare(
          `INSERT INTO enquiry_notifications (
             id, enquiry_id, channel, status, attempt_count, max_attempts,
             next_retry_at, provider_ref, last_error_code, dedupe_key,
             created_at, updated_at
           )
           SELECT
             ?, ?, 'email_founder', 'pending', 0, 3,
             NULL, NULL, NULL, ?,
             ?, ?
           FROM enquiries
           WHERE id = ?
           LIMIT 1`
        )
        .bind(notificationId, enquiryId, dedupeKey, nowIso, nowIso, enquiryId);

      const stmtInsertAudit = params.d1
        .prepare(
          `INSERT INTO audit_logs (
             id, request_id, event_category, event_type, actor_identity_id,
             actor_email_masked, actor_role, target_category, target_id,
             outcome, reason_code, ip_hash_prefix, metadata_json, created_at
           )
           SELECT
             ?, ?, 'commercial', 'ENQUIRY_CREATED', NULL,
             ?, NULL, 'enquiry', ?,
             'allow', ?, ?, ?, ?
           FROM enquiries
           WHERE id = ?
           LIMIT 1`
        )
        .bind(
          auditLogId,
          params.requestId,
          maskedEmail,
          enquiryId,
          referenceCode,
          ipHashPrefix,
          auditMetadataJson,
          nowIso,
          enquiryId
        );

      try {
        const batchResults = await params.d1.batch([
          stmtInsertEnquiry,
          stmtCompleteIdempotency,
          stmtInsertNotification,
          stmtInsertAudit,
        ]);

        const enquiryChanges = batchResults[0]?.meta?.changes ?? 0;
        const idemChanges = batchResults[1]?.meta?.changes ?? 0;

        if (enquiryChanges === 0 || idemChanges === 0) {
          await releaseReservation('aborted');
          throw new ApiError(
            409,
            'CONFLICT',
            'Idempotency reservation expired or was superseded before commit.'
          );
        }

        committedConfirmation = confirmation;
        break;
      } catch (err) {
        if (err instanceof ApiError) {
          throw err;
        }
        if (isUniqueConstraintError(err) && attempt < MAX_REFERENCE_COLLISION_RETRIES - 1) {
          continue;
        }
        await releaseReservation('failed');
        throw new ApiError(
          503,
          'SERVICE_UNAVAILABLE',
          'Unable to persist enquiry right now. Please retry safely or use direct contact channels.'
        );
      }
    }

    if (!committedConfirmation) {
      await releaseReservation('failed');
      throw new ApiError(
        503,
        'SERVICE_UNAVAILABLE',
        'Unable to allocate unique enquiry reference right now.'
      );
    }

    // Step 5: Post-commit notification dispatch — failures NEVER roll back or negate the 201 commit
    let finalNotificationStatus = 'pending';
    try {
      const notifyPayload: EnquiryNotificationPayload = {
        notificationId,
        enquiryId,
        referenceCode: committedConfirmation.referenceCode,
        sourceChannel: params.normalized.sourceChannel,
        serviceCount: params.normalized.services.length,
        timeline: params.normalized.timeline,
        budgetRange: params.normalized.budgetRange,
        receivedAt: nowIso,
      };
      const dispatchOutcome = await dispatchEnquiryNotification(db, notifyPayload, {
        ...(params.notificationAdapter ? { adapter: params.notificationAdapter } : {}),
        ...(params.auditSink ? { auditSink: params.auditSink } : {}),
        requestId: params.requestId,
        ...(params.ipHash ? { ipHash: params.ipHash } : {}),
      });
      finalNotificationStatus = dispatchOutcome.status;
    } catch {
      finalNotificationStatus = 'failed';
    }

    return {
      replayed: false,
      confirmation: committedConfirmation,
      enquiryId,
      notificationStatus: finalNotificationStatus,
    };
  }
}
