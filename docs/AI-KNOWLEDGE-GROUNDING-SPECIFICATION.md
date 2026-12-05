# AI Knowledge Grounding Specification — Suvra Technologies

This specification defines how grounded facts, published pricing, and published CMS content flow into **Suvra AI Assistant** while strictly isolating confidential drafts, private attachments, and unverified claims.

---

## 1. Authorized Grounding Sources Only

`POST /api/chat` (`workers/suvra-api/src/routes/chat.ts`) constructs the system grounding bundle exclusively from **verified public-safe queries**:

| Source Table / Repository | Strict Filter Criteria | Confidential Data Excluded |
|---|---|---|
| `ai_knowledge_entries` | `status = 'published' AND is_published = 1` ordered by `priority ASC, updated_at DESC` | Draft/in-review/rejected/archived entries & revision history |
| `pricing_configs` | Only when `ENABLE_PRICING_PUBLICATION = "true"` AND `pricing_status = 'approved' AND is_published = 1 AND currency = 'INR'` | `unpublished` rows, internal draft rates, unpublished revisions |
| `cms_articles` | `status = 'published'` public-safe projection | Drafts, withdrawn posts, author/reviewer emails |
| `cms_case_studies` | `status = 'published'` + verified concept OR active non-revoked `client_authorizations` | `internalEvidenceRef`, revoked clients, unverified private case studies |

**Strictly Never Queried for Chat Grounding**: `enquiries`, `enquiry_notifications`, `admin_identities`, `audit_logs`, `media_assets` (private scope), `idempotency_keys`, environment secrets.

---

## 2. Seeded Baseline Knowledge (`20` Verified Entries)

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

## 3. Versioned Knowledge Governance (`/api/admin/ai-knowledge*`)

- Follows the B05 immutable revision model (`ai_knowledge_entries` + `ai_knowledge_revisions` + `'assistant'` entries in `audit_logs`).
- **Editors** may list entries/revisions, create drafts (`POST`), edit drafts (`PATCH /:id/draft`), submit for review (`POST /:id/submit-review`), and restore approved historical revisions into a new draft (`POST /:id/revisions/:rev/restore`).
- **Owners only** may approve (`POST /:id/approve`), reject (`POST /:id/reject`), publish live into public grounding (`POST /:id/publish`), unpublish (`POST /:id/unpublish`), or archive (`POST /:id/archive`), with optimistic `expectedVersion` concurrency protection and `409 VERSION_CONFLICT`.
