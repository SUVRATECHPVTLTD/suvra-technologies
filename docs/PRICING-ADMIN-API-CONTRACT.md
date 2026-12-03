# Pricing Public & Admin API Contract — Suvra Technologies

**Routes**: `workers/suvra-api/src/routes/publicPricing.ts`, `workers/suvra-api/src/routes/adminPricing.ts`  
**Currency & Locale Lock**: Strictly `INR` (`₹`) and `en-IN`  
**Default Public Feature Flags**: `ENABLE_PRICING_PUBLICATION="false"`, `VITE_ENABLE_PRICING_API="false"`

---

## 1. Public Endpoints (`Cache-Control: no-store`, Rate Limit: `publicContent`)

### `GET /api/pricing`
- **When `ENABLE_PRICING_PUBLICATION !== "true"`** (`200 OK` fail-closed):
  ```json
  {
    "success": true,
    "data": {
      "publicationEnabled": false,
      "mode": "published_only",
      "currency": "INR",
      "locale": "en-IN",
      "services": []
    }
  }
  ```
- **When `ENABLE_PRICING_PUBLICATION === "true"`**:
  Queries only `pricing_configs` where `pricing_status = 'approved' AND is_published = 1 AND currency = 'INR'`, preferring verified `published_snapshot_json` fields.
  - Draft (`internal_draft`), rejected, or `unpublished` rows are **never** included.
  - Internal actor IDs/emails/revision notes are excluded.

### `GET /api/pricing/:serviceId`
- Validates `:serviceId` against the `14` `VERIFIED_SERVICE_SLUGS` (`404 NOT_FOUND` otherwise).
- Returns `{ publicationEnabled: true, published: true, ...snapshot }` when published, or `{ publicationEnabled, published: false, serviceId, pricingType: "unpublished", startingPrice: null, currency: "INR", locale: "en-IN", displayLabel: "Custom Pricing" }` when unpublished or flag-disabled.

---

## 2. Protected Admin Endpoints (`/api/admin/pricing*`)

Protected by Zero Trust JWT auth, isolated `ADMIN_ALLOWED_ORIGINS` CORS, cross-site CSRF blocking on mutations, RBAC permission checks, `admin` rate limiting, and `Cache-Control: no-store`.

| Method & Path | Permission | Request Body / Rules | Response `200 OK` Data |
|---|---|---|---|
| `GET /api/admin/pricing` | `pricing:read` | Lists all `14` services (including drafts/unpublished) | `{ items: PricingConfigRow[] }` |
| `GET /api/admin/pricing/:serviceId` | `pricing:read` | Single service detail + active draft/published snapshots | `{ config, currentDraftRevision, publishedRevision }` |
| `GET /api/admin/pricing/:serviceId/revisions` | `pricing:history` | Paginated (`limit <= 50`, `offset >= 0`) revision history | `{ items: PricingRevisionRow[], limit, offset, hasMore }` |
| `PATCH /api/admin/pricing/:serviceId/draft` | `pricing:draft_write` | Strict INR Zod schema (`PricingDraftPayloadSchema`) + `expectedVersion` | `{ config, revision, createdNewRevision }` |
| `POST /api/admin/pricing/:serviceId/submit-review` | `pricing:submit_review` | `{ expectedVersion, revisionId? }` | `{ config, revision }` |
| `POST /api/admin/pricing/:serviceId/approve` | `pricing:approve` (`owner`) | `{ revisionId, expectedVersion, approvalNote? }` | `{ config, revision }` |
| `POST /api/admin/pricing/:serviceId/reject` | `pricing:approve` (`owner`) | `{ revisionId, expectedVersion, reason }` | `{ config, revision }` |
| `POST /api/admin/pricing/:serviceId/publish` | `pricing:publish` (`owner`) | `{ revisionId, expectedVersion }`; requires `ENABLE_PRICING_PUBLICATION="true"` | `{ config, revision }` |
| `POST /api/admin/pricing/:serviceId/unpublish` | `pricing:unpublish` (`owner`) | `{ expectedVersion, reason? }`; clears public snapshot & reverts to `Custom Pricing` | `{ config }` |
| `POST /api/admin/pricing/:serviceId/revisions/:rev/restore` | `pricing:draft_write` | `{ expectedVersion }`; copies historical revision into a **new draft** (`reviewStatus: 'draft'`) | `{ config, revision }` |

### Pricing Validation & Immutability Rules (`PricingDraftPayloadSchema`)
- `currency` MUST equal `"INR"`; `locale` MUST equal `"en-IN"`.
- `startingPrice` must be an integer `1..100000000` for `'starting_price' | 'fixed_project' | 'monthly_retainer' | 'annual_maintenance'`, and strictly `null` for `'custom_quotation' | 'unpublished'`.
- `billingInterval` compatibility enforced: `monthly_retainer -> monthly`, `annual_maintenance -> annual`, `starting_price | fixed_project -> one_time | custom`.
- Editing a service while `isPublished === 1` updates ONLY `current_draft_revision_id` and `version`, leaving live `starting_price` and `published_snapshot_json` untouched until a new revision is explicitly approved & published.
- Updating `PATCH /draft` on an already `submitted_for_review`, `approved`, `rejected`, or live `published` revision automatically forks a fresh `draft` revision (`revision_number + 1`) so approved/published history remains immutable.
