# Service Pricing Configuration & INR Quotation Policy — Suvra Technologies

This document specifies the independent service pricing architecture implemented in `src/types/pricing.ts`, `src/config/pricing.ts`, and `src/config/currency.ts`.

## 1. Price Approval & Bundle Confidentiality Policy (Critical Guardrail)

1. **Zero Draft Numbers in Client Bundle**: All 14 services in `src/config/pricing.ts` carry `startingPrice: null`, `pricingStatus: 'unpublished'`, and `isPublished: false`. Unapproved internal numerical placeholders are **never** hardcoded into client TypeScript or shipped in `dist/assets/*.js`.
2. **Public Display Behavior**: `getPublicServicePricing(serviceId)` strictly blocks unpublished or unapproved amounts from leaking into JSX, DOM attributes, JSON-LD, or client chat responses. Until commercial sign-off is explicitly stored in Cloudflare D1 (`pricingStatus: 'approved'` and `isPublished: true`) and served via `GET /api/pricing`, every public service card, service detail page, and AI assistant reply displays **`Custom Pricing`** / **`Request a Quote`** in Indian Rupees (`INR`, `₹`).
3. **Exclusive INR Currency**: All monetary values, formatters (`formatINR` using `en-IN` grouping), and quotation disclosures are strictly INR (`₹`). USD (`$`) pricing is forbidden.

## 2. Typed Schema (`src/types/pricing.ts`)

Each of the 14 services has an independent record keyed by `service.slug`:

| Field | Type | Description |
|---|---|---|
| `serviceId` | `string` | Matches `ServiceItem.slug` in `src/data/services.ts` |
| `pricingType` | `'starting_price' \| 'fixed_project' \| 'monthly_retainer' \| 'annual_maintenance' \| 'custom_quotation' \| 'unpublished'` | Quotation classification |
| `startingPrice` | `number \| null` | `null` in client bundle; numeric INR figure stored exclusively in backend D1 when configured |
| `currency` | `'INR'` | Locked to Indian Rupees |
| `billingInterval` | `'one_time' \| 'monthly' \| 'annual' \| 'custom'` | Engagement billing cadence |
| `pricingStatus` | `'internal_draft' \| 'approved' \| 'unpublished'` | Approval gate checked before rendering numbers |
| `estimatedDuration` | `string \| null` | Optional timeline string (also gated when `null`) |
| `includedDeliverables` | `string[]` | Core deliverables rendered on service cards & detail pages |
| `exclusions` | `string[]` | Scope exclusions for commercial clarity |
| `lastUpdated` | `string` | ISO date string |
| `isPublished` | `boolean` | Publication switch (must be `true` alongside `pricingStatus: 'approved'`) |

## 3. Configured Services (Current Status: All Unpublished / Custom Pricing)

All 14 services (`website-development`, `mobile-app-development`, `custom-software-development`, `ecommerce-development`, `ai-business-automation`, `ai-chatbots-agents`, `crm-erp-solutions`, `ui-ux-design-branding`, `digital-marketing`, `seo-local-seo`, `cloud-devops`, `it-consulting`, `api-development-integrations`, `website-maintenance-support`) have:
- Verified `includedDeliverables` exposed publicly on Home `CoreServicesSection`, `/services`, and `/services/:slug`.
- `startingPrice: null`, `isPublished: false`, and `pricingStatus: 'unpublished'`, resulting in `Custom Pricing` (`INR (₹)`) + `Request a Quote` publicly.

## 4. B05 Versioned Publication Workflow (Implemented Locally; Disabled by Default)

Implemented on Cloudflare Workers + Hono + D1 (`workers/suvra-api/`) across `pricing_configs` + `pricing_revisions` and wired opt-in via `PublicContentContext.tsx` + `resolvePublicServicePricing()`:
1. **Two-Stage Admin Governance**: Editors/Owner save confidential INR drafts (`PATCH /api/admin/pricing/:serviceId/draft`), submit for review (`POST .../submit-review`), and only the `owner` role can approve (`POST .../approve`), publish (`POST .../publish` requiring `ENABLE_PRICING_PUBLICATION="true"`), or unpublish (`POST .../unpublish`).
2. **Confidentiality & Immediate Reversion**: Public endpoints (`GET /api/pricing`, `GET /api/pricing/:serviceId`) emit `Cache-Control: no-store`, filter strictly `pricing_status = 'approved' AND is_published = 1 AND currency = 'INR'`, and fail closed (`publicationEnabled: false`, empty `services: []`) whenever `ENABLE_PRICING_PUBLICATION !== "true"`.
3. **Frontend Activation Gate (`VITE_ENABLE_PRICING_API`)**: Defaults to `"false"`, emitting zero `/api/pricing` requests on the static site. When enabled against local D1, `parsePublicPricingApiItem()` validates whole-rupee INR amounts and falls back cleanly to `Custom Pricing` on unpublished rows or outages. See [`PRICING-ADMIN-API-CONTRACT.md`](./PRICING-ADMIN-API-CONTRACT.md).

