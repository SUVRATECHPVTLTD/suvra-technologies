import crypto from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import type { ResolvedBackupKey } from './keyManager';
import type {
  SecurityReconciliationLedger,
  SignedSecurityReconciliationLedger,
} from './types';

export class SecurityReconciliationError extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.name = 'SecurityReconciliationError';
    this.code = code;
  }
}

function stableSortJson(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map((item) => stableSortJson(item));
  }
  if (value !== null && typeof value === 'object') {
    const sorted: Record<string, unknown> = {};
    for (const key of Object.keys(value as Record<string, unknown>).sort()) {
      sorted[key] = stableSortJson((value as Record<string, unknown>)[key]);
    }
    return sorted;
  }
  return value;
}

export function signSecurityReconciliationLedger(
  ledger: SecurityReconciliationLedger,
  key: ResolvedBackupKey
): SignedSecurityReconciliationLedger {
  const canonical = `suvra-b09-reconciliation-ledger-v1|${JSON.stringify(stableSortJson(ledger))}`;
  const macHex = crypto
    .createHmac('sha256', key.manifestMacKey)
    .update(canonical, 'utf8')
    .digest('hex');

  return {
    ledger,
    auth: {
      algorithm: 'hmac-sha256',
      keyId: key.keyId,
      macHex,
    },
  };
}

export function verifySecurityReconciliationLedger(
  doc: SignedSecurityReconciliationLedger,
  resolveKey: (keyId: string) => ResolvedBackupKey
): SecurityReconciliationLedger {
  if (!doc || typeof doc !== 'object' || !doc.ledger || !doc.auth) {
    throw new SecurityReconciliationError(
      'MALFORMED_RECONCILIATION_LEDGER',
      'Signed security reconciliation ledger is incomplete.'
    );
  }
  const l = doc.ledger;
  if (
    l.ledgerFormatVersion !== '1.0.0' ||
    typeof l.ledgerId !== 'string' ||
    !l.ledgerId.trim() ||
    !Array.isArray(l.deactivatedAdminIds) ||
    !Array.isArray(l.deactivatedAdminEmails) ||
    !Array.isArray(l.explicitOwnerReauthorizedAdminIds) ||
    !Array.isArray(l.revokedClientAuthorizationIds) ||
    !Array.isArray(l.erasedEnquiryIds)
  ) {
    throw new SecurityReconciliationError(
      'INVALID_RECONCILIATION_LEDGER_SCHEMA',
      'Security reconciliation ledger schema validation failed.'
    );
  }
  if (doc.auth.algorithm !== 'hmac-sha256' || !/^[a-f0-9]{64}$/.test(doc.auth.macHex)) {
    throw new SecurityReconciliationError(
      'INVALID_LEDGER_AUTH',
      'Security reconciliation ledger authentication metadata is invalid.'
    );
  }

  const key = resolveKey(doc.auth.keyId);
  const canonical = `suvra-b09-reconciliation-ledger-v1|${JSON.stringify(stableSortJson(l))}`;
  const expectedHex = crypto
    .createHmac('sha256', key.manifestMacKey)
    .update(canonical, 'utf8')
    .digest('hex');

  const actualBuf = Buffer.from(doc.auth.macHex, 'hex');
  const expectedBuf = Buffer.from(expectedHex, 'hex');
  if (actualBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(actualBuf, expectedBuf)) {
    throw new SecurityReconciliationError(
      'LEDGER_TAMPER_DETECTED',
      'Security reconciliation ledger HMAC-SHA256 verification failed.'
    );
  }

  return l;
}

export interface PostRestoreReconciliationReport {
  reconciledAtUtc: string;
  dataRestoredIsolated: true;
  currentLedgerVerified: boolean;
  currentLedgerId?: string;
  productionActivationAllowed: boolean;
  activationBlockedReason: string | null;
  historicalActiveAdminsLockedDown: number;
  postSnapshotDeactivatedAdminsApplied: number;
  explicitlyReauthorizedAdminsCount: number;
  deactivatedAdminsPreserved: number;
  activeAdminsPreserved: number;
  revokedAuthorizationsPreserved: number;
  postSnapshotRevokedAuthorizationsApplied: number;
  staleCaseStudiesUnpublished: number;
  staleAiKnowledgeUnpublished: number;
  aiBackendForcedDisabled: boolean;
  expiredBudgetReservationsCount: number;
  expiredIdempotencyKeysCount: number;
  expiredUploadSessionsCount: number;
  suppressedPendingNotificationsCount: number;
  erasedDpdpEnquiriesReappliedCount: number;
  preservedLegalHoldEnquiriesCount: number;
}

export function runPostRestoreSecurityReconciliation(params: {
  restoredSqlitePath: string;
  reconciliationLedger?: SignedSecurityReconciliationLedger;
  resolveKey?: (keyId: string) => ResolvedBackupKey;
  productionReauth?: boolean;
  erasedEnquiryIds?: string[];
  nowUtc?: string;
}): PostRestoreReconciliationReport {
  const nowUtc = params.nowUtc ?? new Date().toISOString();

  let verifiedLedger: SecurityReconciliationLedger | undefined;
  if (params.reconciliationLedger !== undefined) {
    if (!params.resolveKey) {
      throw new SecurityReconciliationError(
        'MISSING_KEY_RESOLVER',
        'Key resolver is required to authenticate the security reconciliation ledger.'
      );
    }
    verifiedLedger = verifySecurityReconciliationLedger(params.reconciliationLedger, params.resolveKey);
  }

  const currentLedgerVerified = Boolean(verifiedLedger);
  const productionReauthRequested = params.productionReauth === true;

  const deactivatedAdminIds = new Set<string>(verifiedLedger?.deactivatedAdminIds ?? []);
  const deactivatedAdminEmails = new Set<string>(
    (verifiedLedger?.deactivatedAdminEmails ?? []).map((e) => e.trim().toLowerCase())
  );
  const reauthorizedAdminIds = new Set<string>(verifiedLedger?.explicitOwnerReauthorizedAdminIds ?? []);
  const revokedAuthIds = new Set<string>(verifiedLedger?.revokedClientAuthorizationIds ?? []);

  const db = new DatabaseSync(params.restoredSqlitePath);

  try {
    db.exec('BEGIN IMMEDIATE;');

    // 1. Historical admin_identities fail-closed quarantine:
    // Never blindly trust snapshot-time is_active=1. All restored admins are deactivated unless
    // BOTH an authenticated current ledger AND explicit owner --production-reauth approve them
    // and they have NOT been deactivated by ID or email.
    const allAdmins = db
      .prepare('SELECT id, verified_email, role, is_active FROM admin_identities')
      .all() as Array<{ id: string; verified_email: string; role: string; is_active: number }>;

    let historicalActiveAdminsLockedDown = 0;
    let postSnapshotDeactivatedAdminsApplied = 0;
    let explicitlyReauthorizedAdminsCount = 0;
    let deactivatedAdminsPreserved = 0;

    const disableAdminStmt = db.prepare(
      `UPDATE admin_identities SET is_active = 0, updated_at = ? WHERE id = ?`
    );

    for (const admin of allAdmins) {
      const normalizedEmail = admin.verified_email.trim().toLowerCase();
      const explicitlyDeactivatedPostSnapshot =
        deactivatedAdminIds.has(admin.id) || deactivatedAdminEmails.has(normalizedEmail);

      if (admin.is_active === 0 && !explicitlyDeactivatedPostSnapshot) {
        deactivatedAdminsPreserved += 1;
      }

      if (explicitlyDeactivatedPostSnapshot) {
        if (admin.is_active !== 0) {
          disableAdminStmt.run(nowUtc, admin.id);
        }
        postSnapshotDeactivatedAdminsApplied += 1;
        continue;
      }

      const canRemainActive =
        currentLedgerVerified &&
        productionReauthRequested &&
        reauthorizedAdminIds.has(admin.id);

      if (canRemainActive) {
        explicitlyReauthorizedAdminsCount += 1;
      } else if (admin.is_active !== 0) {
        disableAdminStmt.run(nowUtc, admin.id);
        historicalActiveAdminsLockedDown += 1;
      }
    }

    // 2. Apply post-snapshot client authorization revocations & unpublish unauthorized case studies / AI knowledge entries
    let postSnapshotRevokedAuthorizationsApplied = 0;
    if (revokedAuthIds.size > 0) {
      const revokeCaStmt = db.prepare(
        `UPDATE client_authorizations
         SET verification_status = 'revoked',
             revoked_at = COALESCE(revoked_at, ?),
             revoked_by_actor = COALESCE(revoked_by_actor, 'post_restore_reconcile'),
             revocation_reason = COALESCE(revocation_reason, 'Revoked per authenticated post-snapshot security ledger'),
             updated_at = ?
         WHERE id = ? AND verification_status != 'revoked'`
      );
      for (const caId of revokedAuthIds) {
        const res = revokeCaStmt.run(nowUtc, nowUtc, caId);
        postSnapshotRevokedAuthorizationsApplied += Number(res.changes ?? 0);
      }
    }

    const revokedAuthCount = (
      db
        .prepare(
          `SELECT COUNT(*) AS cnt FROM client_authorizations WHERE verification_status IN ('revoked', 'expired')`
        )
        .get() as { cnt: number }
    ).cnt;

    const badCaseStudies = currentLedgerVerified
      ? (db
          .prepare(
            `SELECT cs.id
             FROM cms_case_studies cs
             LEFT JOIN cms_case_study_revisions rev ON rev.id = cs.published_revision_id
             LEFT JOIN client_authorizations ca ON ca.id = rev.client_authorization_id
             WHERE cs.status = 'published'
               AND cs.project_classification = 'authorized_client_project'
               AND (
                 ca.id IS NULL
                 OR ca.verification_status != 'verified'
                 OR (ca.expires_at IS NOT NULL AND ca.expires_at <= ?)
               )`
          )
          .all(nowUtc) as Array<{ id: string }>)
      : (db
          .prepare(
            `SELECT id
             FROM cms_case_studies
             WHERE status = 'published'
               AND project_classification = 'authorized_client_project'`
          )
          .all() as Array<{ id: string }>);

    if (badCaseStudies.length > 0) {
      const unpubStmt = db.prepare(
        `UPDATE cms_case_studies
         SET status = 'unpublished', unpublished_at = ?, updated_at = ?, updated_by_actor = 'post_restore_reconcile'
         WHERE id = ?`
      );
      for (const row of badCaseStudies) {
        unpubStmt.run(nowUtc, nowUtc, row.id);
      }
    }

    // Prevent historical AI knowledge entries linked to revoked/unverified client authorizations or unpublished case studies from staying active
    const badKnowledge = currentLedgerVerified
      ? (db
          .prepare(
            `SELECT k.id
             FROM ai_knowledge_entries k
             LEFT JOIN client_authorizations ca ON ca.id = k.client_authorization_id
             LEFT JOIN cms_case_studies cs ON (k.source_type = 'cms_case_study' AND cs.id = k.source_id)
             WHERE k.status = 'published'
               AND (
                 (k.client_authorization_id IS NOT NULL AND (ca.id IS NULL OR ca.verification_status != 'verified' OR (ca.expires_at IS NOT NULL AND ca.expires_at <= ?)))
                 OR (k.source_type = 'client_authorization' AND (ca.id IS NULL OR ca.verification_status != 'verified'))
                 OR (k.source_type = 'cms_case_study' AND (cs.id IS NULL OR cs.status != 'published'))
               )`
          )
          .all(nowUtc) as Array<{ id: string }>)
      : (db
          .prepare(
            `SELECT id
             FROM ai_knowledge_entries
             WHERE status = 'published'
               AND (client_authorization_id IS NOT NULL OR source_type IN ('client_authorization', 'cms_case_study'))`
          )
          .all() as Array<{ id: string }>);

    if (badKnowledge.length > 0) {
      const unpubKbStmt = db.prepare(
        `UPDATE ai_knowledge_entries
         SET status = 'unpublished', unpublished_at = ?, updated_at = ?, updated_by_actor = 'post_restore_reconcile'
         WHERE id = ?`
      );
      for (const row of badKnowledge) {
        unpubKbStmt.run(nowUtc, nowUtc, row.id);
      }
    }

    // 3. Enforce fail-closed AI kill-switch (ai_backend_enabled = 0) after disaster recovery restore
    db.prepare(
      `UPDATE assistant_config
       SET ai_backend_enabled = 0, updated_at = ?, updated_by_actor = 'post_restore_reconcile'
       WHERE id = 'default' AND ai_backend_enabled != 0`
    ).run(nowUtc);

    // Reclaim any mid-flight assistant budget reservations so counters don't leak stale leases
    const budgetResUpdate = db
      .prepare(
        `UPDATE assistant_budget_reservations
         SET status = 'expired_reclaimed', settled_at = COALESCE(settled_at, ?), lease_released_at = COALESCE(lease_released_at, ?)
         WHERE status = 'reserved'`
      )
      .run(nowUtc, nowUtc);

    // 4. Fail/close in-flight idempotency reservations from before crash/backup window
    const idempUpdate = db
      .prepare(
        `UPDATE idempotency_keys
         SET status = 'failed', response_ref = 'post_restore_reconciled'
         WHERE status = 'in_progress'`
      )
      .run();

    // 5. Expire pending media upload sessions from prior instance
    const uploadSessUpdate = db
      .prepare(
        `UPDATE media_upload_sessions
         SET upload_status = 'expired', failure_code = 'post_restore_reconciled', updated_at = ?
         WHERE upload_status IN ('initiated', 'uploaded_quarantine')`
      )
      .run(nowUtc);

    // 6. Suppress pending enquiry notification outbox items so restore NEVER replays outbound customer/founder emails
    const notifUpdate = db
      .prepare(
        `UPDATE enquiry_notifications
         SET status = 'skipped', last_error_code = 'post_restore_reconciled', next_retry_at = NULL, updated_at = ?
         WHERE status = 'pending'`
      )
      .run(nowUtc);

    // 7. Re-apply DPDP erasure suppression ledger (and deletion_requested_at) strictly respecting legal_hold = 1
    let erasedCount = 0;
    const erasureTargets = new Set<string>([
      ...(params.erasedEnquiryIds ?? []),
      ...(verifiedLedger?.erasedEnquiryIds ?? []),
    ]);
    const markedForDeletion = db
      .prepare(`SELECT id FROM enquiries WHERE deletion_requested_at IS NOT NULL`)
      .all() as Array<{ id: string }>;
    for (const r of markedForDeletion) {
      erasureTargets.add(r.id);
    }

    let preservedLegalHoldEnquiriesCount = 0;
    if (erasureTargets.size > 0) {
      const checkHoldStmt = db.prepare(`SELECT legal_hold FROM enquiries WHERE id = ?`);
      const eraseStmt = db.prepare(
        `UPDATE enquiries
         SET full_name = 'REDACTED',
             email = 'redacted@erased.invalid',
             phone = NULL,
             company_name = NULL,
             project_description = NULL,
             internal_notes = NULL,
             ip_hash = NULL,
             status = 'archived',
             deletion_requested_at = COALESCE(deletion_requested_at, ?),
             updated_at = ?
         WHERE id = ? AND legal_hold = 0 AND email != 'redacted@erased.invalid'`
      );
      for (const id of erasureTargets) {
        const existingRow = checkHoldStmt.get(id) as { legal_hold: number } | undefined;
        if (existingRow && existingRow.legal_hold !== 0) {
          preservedLegalHoldEnquiriesCount += 1;
          continue;
        }
        const res = eraseStmt.run(nowUtc, nowUtc, id);
        erasedCount += Number(res.changes ?? 0);
      }
    }

    const activeCountAfter = (
      db
        .prepare(`SELECT COUNT(*) AS cnt FROM admin_identities WHERE is_active = 1`)
        .get() as { cnt: number }
    ).cnt;

    let activationBlockedReason: string | null = null;
    if (!currentLedgerVerified) {
      activationBlockedReason = 'CURRENT_RECONCILIATION_LEDGER_UNAVAILABLE';
    } else if (!productionReauthRequested) {
      activationBlockedReason = 'OWNER_PRODUCTION_REAUTH_REQUIRED';
    } else if (explicitlyReauthorizedAdminsCount === 0) {
      activationBlockedReason = 'NO_REAUTHORIZED_OWNER_IDENTITIES';
    }
    const productionActivationAllowed = activationBlockedReason === null;

    // 8. Append sanitized audit trail record inside restored database
    const report: PostRestoreReconciliationReport = {
      reconciledAtUtc: nowUtc,
      dataRestoredIsolated: true,
      currentLedgerVerified,
      ...(verifiedLedger ? { currentLedgerId: verifiedLedger.ledgerId } : {}),
      productionActivationAllowed,
      activationBlockedReason,
      historicalActiveAdminsLockedDown,
      postSnapshotDeactivatedAdminsApplied,
      explicitlyReauthorizedAdminsCount,
      deactivatedAdminsPreserved,
      activeAdminsPreserved: Number(activeCountAfter ?? 0),
      revokedAuthorizationsPreserved: revokedAuthCount,
      postSnapshotRevokedAuthorizationsApplied,
      staleCaseStudiesUnpublished: badCaseStudies.length,
      staleAiKnowledgeUnpublished: badKnowledge.length,
      aiBackendForcedDisabled: true,
      expiredBudgetReservationsCount: Number(budgetResUpdate.changes ?? 0),
      expiredIdempotencyKeysCount: Number(idempUpdate.changes ?? 0),
      expiredUploadSessionsCount: Number(uploadSessUpdate.changes ?? 0),
      suppressedPendingNotificationsCount: Number(notifUpdate.changes ?? 0),
      erasedDpdpEnquiriesReappliedCount: erasedCount,
      preservedLegalHoldEnquiriesCount,
    };

    db.prepare(
      `INSERT INTO audit_logs (
        id, request_id, event_category, event_type, actor_identity_id,
        actor_email_masked, actor_role, target_category, target_id,
        outcome, reason_code, ip_hash_prefix, metadata_json, created_at
      ) VALUES (?, ?, 'security', 'SECURITY_STATUS_INSPECTED', NULL, NULL, 'owner', 'database', 'restored_db', 'allow', 'POST_RESTORE_RECONCILED', NULL, ?, ?)`
    ).run(
      crypto.randomUUID(),
      crypto.randomUUID(),
      JSON.stringify(report),
      nowUtc
    );

    db.exec('COMMIT;');
    return report;
  } catch (err) {
    try {
      db.exec('ROLLBACK;');
    } catch {
      // Ignore rollback errors
    }
    throw err;
  } finally {
    db.close();
  }
}
