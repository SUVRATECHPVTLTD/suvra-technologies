# CMS Public & Admin API Contract (Articles & Case Studies) — Suvra Technologies

**Routes**: `publicArticles.ts`, `publicCaseStudies.ts`, `adminArticles.ts`, `adminCaseStudies.ts`, `adminAudit.ts`  
**Default Public Flags**: `ENABLE_PUBLIC_CMS_API="false"`, `VITE_ENABLE_CMS_API="false"`

---

## 1. Public Read APIs (`Cache-Control: no-store`, Rate Limit: `publicContent`)

When `ENABLE_PUBLIC_CMS_API !== "true"`, all endpoints below fail closed with `503 SERVICE_UNAVAILABLE`.

| Method & Path | Query Params / Rules | Response `200 OK` Projection |
|---|---|---|
| `GET /api/articles` | `?limit<=50&offset>=0&category=...` | `{ items: PublicArticleSummary[], limit, offset, hasMore }` (published only) |
| `GET /api/articles/:slug` | Strict `SlugFieldSchema` (`404 NOT_FOUND` if missing or not `published`) | `{ article: PublicArticleDetail }` |
| `GET /api/case-studies` | `?limit<=50&offset>=0&category=...` | `{ items: PublicCaseStudySummary[], limit, offset, hasMore }` (published + valid auth for non-concept) |
| `GET /api/case-studies/:slug` | Strict `SlugFieldSchema` (`404 NOT_FOUND` if withdrawn/unauthorized) | `{ caseStudy: PublicCaseStudyDetail }` |

*(Privacy & Confidentiality Rule: Public projections NEVER return internal author identity IDs, `internalEvidenceRef`, rejected/draft revisions, or unverified client references.)*

---

## 2. Protected Admin Article APIs (`/api/admin/articles*`)

| Method & Path | Permission | Behavior |
|---|---|---|
| `GET /api/admin/articles` | `cms:read` | Lists articles filterable by `?status=...` (`limit <= 50`) |
| `POST /api/admin/articles` | `cms:draft_write` + `seo:draft_write` | Creates article + initial v1 draft revision (`201 Created`) |
| `GET /api/admin/articles/:id` | `cms:read` | Returns `{ article, currentRevision, publishedRevision }` |
| `GET /api/admin/articles/:id/revisions` | `cms:history` | Paginated immutable revision timeline |
| `PATCH /api/admin/articles/:id/draft` | `cms:draft_write` + `seo:draft_write` | Updates in-place `draft` or forks new immutable revision (`expectedVersion`) |
| `POST /api/admin/articles/:id/submit-review` | `cms:submit_review` | Submits draft revision to `submitted_for_review` (`expectedVersion`) |
| `POST /api/admin/articles/:id/approve` | `cms:approve` + `seo:approve` | Owner approves submitted revision |
| `POST /api/admin/articles/:id/reject` | `cms:approve` | Owner rejects with mandatory `reason` |
| `POST /api/admin/articles/:id/publish` | `cms:publish` + `seo:publish` | Owner atomically publishes approved revision (`publicationService`) |
| `POST /api/admin/articles/:id/unpublish` | `cms:unpublish` | Owner withdraws live article (`404` publicly) |
| `POST /api/admin/articles/:id/archive` | `cms:archive` | Owner archives entity (clears public `published_revision_id`) |
| `POST /api/admin/articles/:id/revisions/:rev/restore` | `cms:draft_write` | Restores historical revision into a brand-new `draft` revision |

---

## 3. Protected Admin Case Study & Client Authorization APIs (`/api/admin/case-studies*`)

Supports identical lifecycle endpoints (`GET/POST /api/admin/case-studies`, `GET /:id`, `GET /:id/revisions`, `PATCH /:id/draft`, `POST /:id/submit-review`, `approve`, `reject`, `publish`, `unpublish`, `archive`, `revisions/:rev/restore`), plus:
- `POST /api/admin/case-studies/:id/authorizations` (`cms:approve` — `owner` only): Registers `{ clientReference, authorizationScope, internalEvidenceRef, verifyImmediately, expiresAt? }` -> returns `{ authorization }` (`201 Created`).
- `POST /api/admin/case-studies/:id/authorizations/:authId/revoke` (`cms:unpublish` — `owner` only): Revokes client authorization (`{ revocationReason }`) and atomically unpublishes any live published case study bound to it.
- **Role Redaction**: `GET /api/admin/case-studies/:id` returns `internalEvidenceRef` to `owner` and masks it as `"[OWNER_RESTRICTED]"` for `editor`.

---

## 4. Protected Admin Audit Log Viewer (`GET /api/admin/audit-logs`)

- **Permission**: `audit:read` (`owner` role only; `editor` receives `403 FORBIDDEN`).
- **Query Params**: `?limit<=50&offset>=0&eventType=<canonical_audit_event_type>`.
- **Response**: Returns bounded `{ items, limit, offset, hasMore }` with masked emails and redacted metadata.
