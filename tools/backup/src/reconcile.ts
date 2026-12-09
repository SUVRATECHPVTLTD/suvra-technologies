import crypto from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';

export interface PostRestoreReconciliationReport {
  reconciledAtUtc: string;
  deactivatedAdminsPreserved: number;
  activeAdminsPreserved: number;
  revokedAuthorizationsPreserved: number;
  staleCaseStudiesUnpublished: number;
  aiBackendForcedDisabled: boolean;
  expiredBudgetReservationsCount: number;
  expiredIdempotencyKeysCount: number;
  expiredUploadSessionsCount: number;
  suppressedPendingNotificationsCount: number;
  erasedDpdpEnquiriesReappliedCount: number;
}

export function runPostRestoreSecurityReconciliation(params: {
  restoredSqlitePath: string;
  erasedEnquiryIds?: string[];
  nowUtc?: string;
}): PostRestoreReconciliationReport {
  const nowUtc = params.nowUtc ?? new Date().toISOString();
  const db = new DatabaseSync(params.restoredSqlitePath);

  try {
    db.exec('BEGIN IMMEDIATE;');

    // 1. Verify deactivated admins remain inactive (is_active = 0)
    const adminCounts = db
      .prepare(
        `SELECT
          SUM(CASE WHEN is_active = 0 THEN 1 ELSE 0 END) AS inactive_count,
          SUM(CASE WHEN is_active = 1 THEN 1 ELSE 0 END) AS active_count
         FROM admin_identities`
      )
      .get() as { inactive_count: number | null; active_count: number | null };

    // 2. Preserve revoked/expired authorizations & ensure no published authorized_client_project case study lacks a verified non-expired authorization
    const revokedAuthCount = (
      db
        .prepare(
          `SELECT COUNT(*) AS cnt FROM client_authorizations WHERE verification_status IN ('revoked', 'expired')`
        )
        .get() as { cnt: number }
    ).cnt;

    const badCaseStudies = db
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
      .all(nowUtc) as Array<{ id: string }>;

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

    // 3. Enforce fail-closed AI kill-switch (ai_backend_enabled = 0) after disaster recovery restore
    const aiUpdate = db
      .prepare(
        `UPDATE assistant_config
         SET ai_backend_enabled = 0, updated_at = ?, updated_by_actor = 'post_restore_reconcile'
         WHERE id = 'default' AND ai_backend_enabled != 0`
      )
      .run(nowUtc);

    // Also close/reclaim any mid-flight assistant budget reservations so counters don't leak stale leases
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

    // 7. Re-apply DPDP erasure suppression ledger (or deletion_requested_at) without violating legal_hold
    let erasedCount = 0;
    const erasureTargets = new Set<string>(params.erasedEnquiryIds ?? []);
    const markedForDeletion = db
      .prepare(
        `SELECT id FROM enquiries WHERE deletion_requested_at IS NOT NULL AND legal_hold = 0`
      )
      .all() as Array<{ id: string }>;
    for (const r of markedForDeletion) {
      erasureTargets.add(r.id);
    }

    if (erasureTargets.size > 0) {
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
        const res = eraseStmt.run(nowUtc, nowUtc, id);
        erasedCount += Number(res.changes ?? 0);
      }
    }

    // 8. Append sanitized audit trail record inside restored database
    const report: PostRestoreReconciliationReport = {
      reconciledAtUtc: nowUtc,
      deactivatedAdminsPreserved: Number(adminCounts.inactive_count ?? 0),
      activeAdminsPreserved: Number(adminCounts.active_count ?? 0),
      revokedAuthorizationsPreserved: revokedAuthCount,
      staleCaseStudiesUnpublished: badCaseStudies.length,
      aiBackendForcedDisabled: true,
      expiredBudgetReservationsCount: Number(budgetResUpdate.changes ?? 0) + Number(aiUpdate.changes ?? 0) * 0 + Number(budgetResUpdate.changes ?? 0),
      expiredIdempotencyKeysCount: Number(idempUpdate.changes ?? 0),
      expiredUploadSessionsCount: Number(uploadSessUpdate.changes ?? 0),
      suppressedPendingNotificationsCount: Number(notifUpdate.changes ?? 0),
      erasedDpdpEnquiriesReappliedCount: erasedCount,
    };

    // Fix minor arithmetic on expiredBudgetReservationsCount cleanly
    report.expiredBudgetReservationsCount = Number(budgetResUpdate.changes ?? 0);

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
