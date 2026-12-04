# CMS Media Integration Guide — Suvra Technologies

**Backend**: `workers/suvra-api/src/lib/media/cmsMediaBinding.ts`, `src/routes/adminArticles.ts`, `src/routes/adminCaseStudies.ts`, `src/db/repositories/{cmsArticlesRepository,cmsCaseStudiesRepository}.ts`  
**Frontend**: `src/types/cms.ts`, `src/services/apiClient.ts`, `src/components/ui/VerifiedCmsMedia.tsx`, `src/components/cards/DomainCards.tsx`, `src/pages/ProductsAndWorkPages.tsx`, `src/pages/ResourcesAndContactPages.tsx`

---

## 1. Backend Binding & Approval Gate Rules

1. **Creation / Draft Update (`stage: 'draft'`)**:
   - When `mediaAssetId` is supplied on an article or case study revision, `validateMediaAssetForCmsBinding()` verifies the asset exists, lives in `public_cms` (never `private_attachments`), passed structural binary validation and malware screening, is not `quarantined` / `rejected` / `withdrawn` / `delete_pending` / `deleted`, and satisfies any active `client_authorizations` requirement.
2. **CMS Approval & Publication (`stage: 'approve' | 'publish'`)**:
   - Both CMS `approve` and `publish` workflows enforce that any linked `mediaAssetId` has `lifecycle_status === 'approved'`. Drafts referencing unapproved `validated` or `in_review` media cannot be published until an Owner approves the media asset first.
3. **Public Safe Projections**:
   - Published `/api/articles` and `/api/case-studies` emit sanitized `media` objects (`{ assetId, url: '/api/media/:id', mimeType, width, height, altText, caption }`) strictly via `buildPublicMediaProjection()` — never exposing raw `objectKey`, internal IDs, R2 bucket names, or actor metadata.

---

## 2. Opt-In Frontend Integration (`VITE_ENABLE_MEDIA_API`)

- **Default Flag (`VITE_ENABLE_MEDIA_API="false"`)**:
  - `suvraApi.isMediaApiEnabled()` evaluates to `false`.
  - `parsePublicMediaProjection()` discards media objects, keeping `BlogCard` text-clean and `ProjectCard` rendering `<PortfolioSchematicVisual />` identically to B01–B05.
  - Zero requests are issued to `/api/media/*`.
- **Activated Mode (`VITE_ENABLE_MEDIA_API="true"` + `VITE_ENABLE_CMS_API="true"` + `VITE_API_BASE_URL`)**:
  - `suvraApi.resolvePublicMediaUrl(url)` strictly accepts relative `/api/media/:assetId` paths matching `/^\/?api\/media\/([a-zA-Z0-9-]{8,64})$/` and prepends `VITE_API_BASE_URL` (rejecting external URLs, `data:`, or traversal sequences).
  - `<VerifiedCmsMedia />` renders lazy-decoded `<img>` elements with explicit `width`/`height` dimensions, accessible `altText` fallback, optional `<figcaption>`, and clean `onError` fallback (restoring `<PortfolioSchematicVisual />` on `ProjectCard` or hiding withdrawn imagery without broken image icons).
  - **Immutable Corporate Assets Preserved**: `/Suvra-Technologies-Brand-Assets/`, `BrandMark.tsx`, and the typography-based Founder & CEO section remain strictly separate from dynamic CMS media.
