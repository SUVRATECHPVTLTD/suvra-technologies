# CMS Content Management Architecture — Suvra Technologies

**Applies To**: `workers/suvra-api` + React Frontend (`src/context/PublicContentContext.tsx`, `src/services/apiClient.ts`)  
**Phase**: `B05`

---

## 1. Architectural Principles

1. **Separated Canonical Content Streams**:
   - **Commercial Pricing (`pricing_configs` + `pricing_revisions`)**: Confidential INR rates (`en-IN` integers or `null`) gated independently via `ENABLE_PRICING_PUBLICATION` and `VITE_ENABLE_PRICING_API`.
   - **Technical Insights / Articles (`cms_articles` + `cms_article_revisions`)**: Structured technical articles managed by slug with multi-paragraph sections, category tags, and SEO metadata, gated via `ENABLE_PUBLIC_CMS_API` and `VITE_ENABLE_CMS_API`.
   - **Portfolio & Case Studies (`cms_case_studies` + `cms_case_study_revisions` + `client_authorizations`)**: Architecture blueprints, concept demonstrations, and future authorized client projects, gated via `ENABLE_PUBLIC_CMS_API` and `VITE_ENABLE_CMS_API`.
2. **Static vs. Dynamic Boundaries (Zero-Cost D1 Economy)**:
   - Service definitions (`14`), industry verticals (`10`), location directory entries (`22`), legal drafts (`4`), and FAQs remain static build-time TypeScript (`src/data/*`) to stay comfortably within Cloudflare D1 free-tier read quotas.
   - Pricing overrides, blog articles, and portfolio case studies hydrate dynamically only when explicitly enabled.
3. **Zero Unverified Marketing Fabrication**:
   - Case studies explicitly carry `is_concept` (`0 | 1`) and `project_classification` (`concept_demonstration | architecture_blueprint | authorized_client_project`) enforced by SQLite `CHECK (chk_cms_cs_concept_consistency)`.
   - Real client projects (`is_concept = 0`) cannot pass validation, approval, or publication without an active, verified, non-expired record in `client_authorizations`.

---

## 2. Content Validation, Sanitization & Storage Strategy

Because articles and case studies store structured JSON blocks rather than raw HTML blobs (`src/lib/cms/contentValidation.ts`):
- **Markup & URL Stripping**: `SafeTextField` rejects `<script>`, `<iframe>`, `<svg>`, `<style>`, `<object>`, event handlers (`on*=`), `javascript:`, `vbscript:`, `data:text/html`, and generic HTML tags (`<...>`).
- **Safe Media Path Contract & B06 R2 Extension**: `SafeMediaRefSchema` restricts `mediaRef` strings to verified relative paths (`/assets/*.png|jpg|jpeg|webp`, `/Suvra-Technologies-Brand-Assets/*`, or `cms/*.png|jpg|jpeg|webp`) without `..` path traversal, while Phase B06 extends article and case-study revisions with nullable approved `media_asset_id` links backed by local R2 storage (`MEDIA-STORAGE-ARCHITECTURE.md` & `CMS-MEDIA-INTEGRATION-GUIDE.md`).
- **Derived Canonical Paths**: Article slugs derive `/blog/<slug>` and case study slugs derive `/case-studies/<slug>` (`STRICT_SLUG_REGEX`, excluding reserved route keywords `admin`, `api`, `new`, `edit`, `draft`, `revisions`, `approve`, `publish`, `unpublish`, `archive`).

---

## 3. Caching & Non-JS Crawler Behavior

- **B05 Cache Strategy (`Cache-Control: no-store`)**: Public B05 routes (`/api/pricing*`, `/api/articles*`, `/api/case-studies*`) and all `/api/admin/*` routes explicitly emit `Cache-Control: no-store`. Why: B05 prioritizes instantaneous publication withdrawal (`unpublish` / client authorization revocation -> immediate `404` or `Custom Pricing`) over global edge CDN caching before global purge webhooks exist.
- **Client-Side Opt-In Hydration (`PublicContentContext.tsx`)**:
  - When `VITE_ENABLE_CMS_API="false"` and `VITE_ENABLE_PRICING_API="false"` (default), zero Worker fetches execute.
  - When enabled, strict DTO validators (`parsePublicPricingApiItem`, `parsePublicArticle*`, `parsePublicCaseStudy*`) sanitize responses. If an item is withdrawn (`404`), the UI renders `NotFoundPage` (`HTTP 404`) rather than falling back to static build fixtures.
- **SPA Crawler Limitation & Pre-B10 Cutover Plan**: Because Vite builds a client-rendered SPA, search/social crawlers without JS execution rely on static build metadata (`seoRoutes.ts`) until pre-B10 adds static prerendering or a Cloudflare Worker `HTMLRewriter` + D1-backed dynamic XML sitemap generator (`sitemap.xml`).

---

## 4. Infrastructure & Free-Tier Compliance

- Local development runs strictly on Miniflare / `wrangler d1 --local` with zero external charges.
- All D1 queries apply bounded column projections and clamped pagination (`limit <= 50`) to conserve Cloudflare Workers AI/D1/OCI free-tier allowances.
