# CMS Revision, Concurrency & Audit Strategy — Suvra Technologies

**Applies To**: `workers/suvra-api/src/db/repositories/` & `workers/suvra-api/src/lib/cms/publicationService.ts`  
**Phase**: `B05`

---

## 1. Immutable Revision History & Forking Semantics

Every managed pricing service, article, and case study separates its **live entity pointer table** (`pricing_configs`, `cms_articles`, `cms_case_studies`) from its **append-friendly revision snapshots** (`pricing_revisions`, `cms_article_revisions`, `cms_case_study_revisions`):
- **SHA-256 Content Hashing**: Each revision computes a deterministic 64-char hex `contentHash` across canonical sorted payload fields (`computeContentHash`), preserving content provenance.
- **Immutability After Submission**:
  - Edits while `currentRevision.reviewStatus === 'draft'` AND not currently published may update the pending draft row in place.
  - Once a revision moves to `submitted_for_review`, `approved`, `rejected`, or `published`, **any subsequent edit or historical restore allocates a brand-new revision (`revision_number = MAX + 1`, `reviewStatus = 'draft'`, linked via `parent_revision_id`)**. Previously approved/published snapshots are never rewritten in place.
- **Restoring History Safely**: Calling `POST .../revisions/:rev/restore` copies an older snapshot into a brand-new `draft` revision (`reviewStatus = 'draft'`). It **never** auto-publishes stale pricing or withdrawn articles without fresh Owner review and approval.

---

## 2. Optimistic Concurrency & D1 Batch Atomicity

Because Cloudflare D1 operates over SQLite/HTTP batching without long-lived multi-round interactive `BEGIN ... COMMIT` locks inside Worker memory:
1. **Strict Optimistic Version Checks**: Every state transition (`saveDraftRevision`, `submitForReview`, `approveRevision`, `rejectRevision`, `publishRevision`, `unpublish`, `archive`, `restoreRevisionToDraft`) accepts `expectedVersion` and executes `WHERE ... AND version = ?` incrementing `version = version + 1`.
2. **D1 Atomic `d1.batch()` + `(SELECT changes()) = 1` Guard**:
   - Parent row update executes first inside `d1.batch([...])`.
   - Dependent revision updates and conditional `audit_logs` inserts use `WHERE ... AND (SELECT changes()) = 1`.
   - If two concurrent requests race with the same `expectedVersion`, the winner updates (`meta.changes = 1`) and commits its audit row, while the loser matches `0` rows (`meta.changes = 0`) and immediately returns `409 CONFLICT` (`VERSION_CONFLICT`) with zero partial mutation and zero phantom audit records.

---

## 3. Mandatory Sanitized Audit Trail (`audit_logs`)

Every pricing and CMS governance transition records an immutable business audit event inside the same atomic batch (`eventCategory: 'commercial' | 'cms'`):
- **Pricing Events**: `PRICING_DRAFT_CREATED`, `PRICING_DRAFT_UPDATED`, `PRICING_REVIEW_SUBMITTED`, `PRICING_APPROVED`, `PRICING_REJECTED`, `PRICING_PUBLISHED`, `PRICING_UNPUBLISHED`, `PRICING_REVISION_RESTORED`.
- **Content Events**: `CONTENT_DRAFT_CREATED`, `CONTENT_DRAFT_UPDATED`, `CONTENT_REVIEW_SUBMITTED`, `CONTENT_APPROVED`, `CONTENT_REJECTED`, `CONTENT_PUBLISHED`, `CONTENT_UNPUBLISHED`, `CONTENT_ARCHIVED`, `CONTENT_REVISION_RESTORED`.
- **Client Authorization Events**: `CLIENT_AUTHORIZATION_CREATED`, `CLIENT_AUTHORIZATION_VERIFIED`, `CLIENT_AUTHORIZATION_REVOKED`.

All entries bind trusted server-generated `requestId`, masked actor email (`maskEmailForAudit`), actor role (`owner` | `editor`), 12-char `ip_hash_prefix`, target ID, and `sanitizeLogMeta`-filtered metadata (max `2048` chars, zero secrets or PII leaks).
