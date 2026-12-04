# CMS Approval & Publication Workflow — Suvra Technologies

**Applies To**: Pricing (`adminPricing.ts`), Articles (`adminArticles.ts`), Case Studies (`adminCaseStudies.ts`), & `publicationService.ts`  
**Phase**: `B05`

---

## 1. Two-Stage Governance Model (Editor Draft -> Owner Approval & Publish)

Suvra Technologies separates **content/draft authoring** (`editor` and `owner`) from **commercial sign-off and public publication** (`owner` exclusively), enforced on every HTTP route via Cloudflare Access JWT + `requirePermission(...)` + server-side repository guards.

```text
  [Editor / Owner]                    [Owner Only]                     [Owner Only]
  PATCH draft / POST  ──(submit-review)──▶  approve / reject  ──(publish)──▶  LIVE PUBLIC API
  (status: draft)       (in_review)         (approved | rejected)             (published)
                                                                                  │
                                             ◀───────────(unpublish / archive)────┘
                                             Immediate public removal (Custom Pricing / 404)
```

### Entity State Machines
- **Articles & Case Studies (`status`)**: `draft` -> `in_review` -> `approved` -> `published` -> (`unpublished` | `archived`).
  - `rejected` revisions require a new draft edit (`saveDraftRevision` or `restoreRevisionToDraft`) before re-submission.
  - `archived` entities cannot be published until restored to a fresh `draft` revision and re-approved.
- **Pricing (`pricing_status` + `is_published`)**: `unpublished` / `internal_draft` (`is_published = 0`) -> submitted revision -> `approved` (`is_published = 1` + `published_snapshot_json` populated).
  - Calling `unpublish` clears live public columns (`starting_price = NULL`, `pricing_status = 'unpublished'`, `pricing_type = 'unpublished'`, `is_published = 0`, `published_snapshot_json = NULL`) while preserving complete immutable revision history in `pricing_revisions`.

---

## 2. Precedence of Identity & Role Resolution (`zeroTrustAuth.ts` & `rbac.ts`)

1. If local `APP_ENV="local"` and `DEV_AUTH_BYPASS="true"`, `zeroTrustAuth.ts` still checks `admin_identities` by `DEV_AUTH_EMAIL`; if an explicit deactivated identity (`is_active = 0`) exists, access is denied (`403 FORBIDDEN`). Bypass is hard-blocked (`500 CONFIG_ERROR`) outside `APP_ENV="local"`.
2. In staging/production (when `ENFORCE_ZERO_TRUST="true"`), Cloudflare Access `CF-Access-Jwt-Assertion` / `CF_Authorization` cookie is cryptographically verified (`RS256`/`ES256`, `iss`, `aud`, `exp`).
3. **Directory Precedence**:
   - First, `admin_identities` is queried by `(provider='cloudflare_access', issuer, sub)`, falling back to `verified_email`. An inactive identity (`is_active = 0`) or mismatched issuer/subject is immediately rejected (`403 FORBIDDEN`)—even if the email appears in env allowlists.
   - If active in `admin_identities`, the database `role` (`owner` or `editor`) takes precedence.
   - Only when no row exists in `admin_identities` does RBAC fall back to `ADMIN_OWNER_EMAILS` -> `'owner'` or `ADMIN_EDITOR_EMAILS` -> `'editor'`. Unknown identities receive `403 FORBIDDEN`.

---

## 3. Role-Based Permission Matrix (B05 Extensions)

| Permission | `owner` | `editor` | Purpose |
|---|---|---|---|
| `pricing:read`, `pricing:draft_write`, `pricing:submit_review`, `pricing:history` | Allowed | Allowed | Read all 14 pricing rows, write confidential drafts, submit for Owner review |
| `pricing:approve`, `pricing:publish`, `pricing:unpublish` | **Allowed** | Denied (`403`) | Approve, publish (`ENABLE_PRICING_PUBLICATION="true"`), reject, or unpublish INR pricing |
| `cms:read`, `cms:draft_write`, `cms:submit_review`, `cms:history`, `seo:draft_write` | Allowed | Allowed | Create/edit article & case study drafts, view revision history, submit review |
| `cms:approve`, `cms:publish`, `cms:unpublish`, `cms:archive`, `seo:approve`, `seo:publish` | **Allowed** | Denied (`403`) | Approve/reject/publish/unpublish/archive articles & case studies; verify client authorizations |
| `audit:read` | **Allowed** | Denied (`403`) | Inspect sanitized business & security `audit_logs` |

*(Confidential Redaction Rule: On `GET /api/admin/case-studies/:id`, `editor` responses redact `internalEvidenceRef` to `"[OWNER_RESTRICTED]"`.)*

---

## 4. Client Authorization Gate & Immediate Revocation

For real client case studies (`projectClassification: 'authorized_client_project'`, `isConcept: false`):
- Publishing fails closed (`412 PRECONDITION_FAILED` / `409 CONFLICT`) unless the target approved revision references an `authorizationId` in `client_authorizations` with `verification_status = 'verified'` and `(expires_at IS NULL OR expires_at > nowIso)`.
- Executing `POST /api/admin/case-studies/:id/authorizations/:authId/revoke` (`owner` only) atomically marks the authorization `revoked` **and** automatically withdraws any live published `cms_case_studies` record referencing it (`status = 'unpublished'`, `published_revision_id = NULL`, `version = version + 1`) while recording both `CLIENT_AUTHORIZATION_REVOKED` and conditional `CONTENT_UNPUBLISHED` audit events in the same D1 batch. Any linked `public_cms` R2 `media_asset_id` simultaneously stops serving publicly (`404 NOT_FOUND` on `/api/media/:assetId`; see [`CMS-MEDIA-INTEGRATION-GUIDE.md`](./CMS-MEDIA-INTEGRATION-GUIDE.md) and [`CLIENT-MEDIA-AUTHORIZATION-AND-WITHDRAWAL.md`](./CLIENT-MEDIA-AUTHORIZATION-AND-WITHDRAWAL.md)).
