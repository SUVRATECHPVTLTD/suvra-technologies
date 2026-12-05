# AI Knowledge Grounding Specification — Suvra Technologies

This specification defines how grounded facts, published pricing, and published CMS content flow into **Suvra AI Assistant** while strictly isolating confidential drafts, disabled public surfaces, revoked client authorizations, private attachments, and unverified claims.

---

## 1. Authorized Grounding Sources Only (Fail-Closed Gates)

`POST /api/chat` (`workers/suvra-api/src/routes/chat.ts`) and `aiKnowledgeRepository.listPublishedForGrounding()` construct the system grounding bundle exclusively from **verified public-safe queries**:

| Source Table / Repository | Strict Filter & Gate Criteria | Confidential / Gated Data Excluded |
|---|---|---|
| `ai_knowledge_entries` | `status = 'published' AND is_published = 1` + source provenance verification: `cms_article` sources require `ENABLE_PUBLIC_CMS_API = "true"` AND live `cms_articles.status = 'published'` + `published_revision_id` match; `cms_case_study` sources require `ENABLE_PUBLIC_CMS_API = "true"`, live `cms_case_studies.status = 'published'`, and (for non-concepts) verified non-revoked non-expired `client_authorizations`; `pricing_config` sources require `ENABLE_PRICING_PUBLICATION = "true"` and approved published pricing | Draft/in-review/rejected/archived entries, stale revision bindings, revoked/expired client authorizations, gated CMS/pricing sources |
| `pricing_configs` | Only queried when `ENABLE_PRICING_PUBLICATION = "true"` AND `pricing_status = 'approved' AND is_published = 1 AND currency = 'INR'` | `unpublished` rows, internal draft rates, unpublished revisions |
| `cms_articles` | Only queried when `ENABLE_PUBLIC_CMS_API = "true"` (`status = 'published'`, public-safe projection) | Disabled CMS surface (`ENABLE_PUBLIC_CMS_API = "false"`), drafts, withdrawn posts, author/reviewer emails |
| `cms_case_studies` | Only queried when `ENABLE_PUBLIC_CMS_API = "true"` (`status = 'published'` + verified concept OR active non-revoked non-expired `client_authorizations`) | Disabled CMS surface, `internalEvidenceRef`, revoked/expired authorizations, unverified private case studies |

**Strictly Never Queried for Chat Grounding**: `enquiries`, `enquiry_notifications`, `admin_identities`, `audit_logs`, `media_assets` (private scope), `assistant_budget_reservations`, `assistant_circuit_breaker`, `idempotency_keys`, environment secrets.

---

## 2. Prompt Delimiter Isolation & Byte/Token Budgeting

- Every retrieved corporate/service/CMS/pricing entry is normalized via `escapePromptXmlDelimiters()` (neutralizing `<` / `>` tag injection from CMS titles or knowledge summaries) and enclosed inside `<verified_reference_data>...</verified_reference_data>`.
- Grounding context is truncated to `MAX_GROUNDING_PROMPT_CHARS = 7200`, and overall prompt assembly (`system + grounding + contextTurns + currentTurn`) is enforced within `MAX_TOTAL_PROMPT_TOKENS = 3600` and `MAX_TOTAL_PROMPT_BYTES = 14000` (`422 PROMPT_BUDGET_EXCEEDED` / safe deterministic FAQ fallback if overflowed).

---

## 3. Seeded Baseline Knowledge (`20` Verified Entries)

Seeded cleanly and deterministically by `workers/suvra-api/src/db/seed/seedData.ts`:
- **Corporate & Policy Entries (`6`)**:
  1. `company-profile-suvra` — Identity (`Technology & Innovation Company`), tagline (`Engineering Tomorrow. Empowering Today.`), established `2026`, India & international target markets.
  2. `company-founder-and-suvrixa` — Founder & CEO `Ravi Ranjan` (`https://www.linkedin.com/in/ravimeranjan/`), plus mandatory distinction of `SUVRIXA` strictly as his separate student-focused local second-hand book initiative (never a commercial subsidiary of Suvra Technologies).
  3. `contact-and-location` — Official email `ofclsuvratech@gmail.com`, phone/WhatsApp `+91 7281921311`, headquarters `Ramdyalu, Muzaffarpur, Bihar, India – 842002`.
  4. `pricing-policy-inr` — Exclusive INR (`₹`, `en-IN`) quotation policy, `Custom Pricing` / `Request a Quote` default when pricing publication is disabled/unapproved.
  5. `delivery-process-and-tech` — 7-phase delivery workflow and Cloudflare-first + OCI backup architecture.
  6. `privacy-security-and-drafts` — Explicit protection of privacy policies (`v0.2.0-draft`), zero chat transcript storage, and credential protection.
- **Verified Engineering & Digital Services (`14`)**: Every one of the 14 public services (`website-development` through `website-maintenance-support`) includes English (`summaryEn`), Hindi Devanagari (`summaryHi`), and Hinglish (`summaryHinglish`) summaries, approved internal routes (`/services/:slug`), and keyword indexing tags.

---

## 4. Versioned Knowledge Governance (`/api/admin/ai-knowledge*`)

- Follows the B05 immutable revision model (`ai_knowledge_entries` with optional `sourceType`/`sourceId`/`sourceRevisionId`/`clientAuthorizationId` provenance + `ai_knowledge_revisions` + `'assistant'` entries in `audit_logs`).
- **Editors** may list entries/revisions, create drafts (`POST`), edit drafts (`PATCH /:id/draft`), submit for review (`POST /:id/submit-review`), and restore approved historical revisions into a new draft (`POST /:id/revisions/:rev/restore`).
- **Owners only** may approve (`POST /:id/approve`), reject (`POST /:id/reject`), publish live into public grounding (`POST /:id/publish`), unpublish (`POST /:id/unpublish`), or archive (`POST /:id/archive`), with optimistic `expectedVersion` concurrency protection and `409 VERSION_CONFLICT`.
