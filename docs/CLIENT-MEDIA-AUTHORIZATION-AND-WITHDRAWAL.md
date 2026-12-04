# Client Media Authorization & Immediate Withdrawal — Suvra Technologies

**Modules**: `workers/suvra-api/src/lib/media/cmsMediaBinding.ts`, `workers/suvra-api/src/routes/publicMedia.ts`, `workers/suvra-api/src/db/repositories/mediaRepository.ts`

---

## 1. Honest Client Authorization Safeguards

Suvra Technologies preserves strict corporate truthfulness: no client screenshots, testimonials, logos, or case study visuals are displayed publicly without verified written client authorization.

- **Schema & Binding Controls**:
  - Client-attributed media uploads mark `is_client_authorized_project = 1` and link to a valid `client_authorization_id` (`client_authorizations`).
  - Authorization evidence documents (e.g., signed PDF agreements or approval letters) reside exclusively in `PRIVATE_ATTACHMENTS_BUCKET` (`bucketScope: "private_attachments"`, `category: "client_authorization_evidence"`), accessible only to `owner` via short-lived download tokens and never exposed on `/api/media/*`.
  - CMS binding validation (`validateMediaAssetForCmsBinding`) rejects linking `is_client_authorized_project = 1` media if its linked `client_authorizations` row is missing, unverified (`verification_status !== 'verified'`), revoked, or expired (`expires_at <= now`).

---

## 2. Fail-Closed Revocation, Expiration & Asset Withdrawal

Media exposure reverses **immediately** at runtime with zero reliance on static fallbacks:

1. **Client Authorization Revoked or Expired**:
   - Even if an Owner had previously approved the media asset and published the case study, `publicMedia.ts` re-evaluates `client_authorizations.verification_status === 'verified'` and `(expires_at IS NULL OR expires_at > now)` on every `GET /api/media/:assetId`.
   - Any revoked or expired authorization immediately forces `404 NOT_FOUND` + `MEDIA_PUBLIC_ACCESS_DENIED` (`CLIENT_AUTHORIZATION_REVOKED_OR_EXPIRED`) audit logging.
2. **Owner Media Withdrawal (`POST /api/admin/media/:id/withdraw`)**:
   - Transitions `media_assets.lifecycle_status -> 'withdrawn'` with recorded actor identity and reason.
   - `GET /api/media/:assetId` immediately returns `404 NOT_FOUND`, while `buildPublicMediaProjection` returns `media: null` on `/api/articles*` and `/api/case-studies*` so no broken `<img>` tags render in Chromium.
   - Because public CMS and public media responses carry `Cache-Control: no-store`, revocation and withdrawal take effect immediately across browsers.
