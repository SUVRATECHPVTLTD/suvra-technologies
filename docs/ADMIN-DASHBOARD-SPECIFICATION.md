# Admin Dashboard Specification — Suvra Technologies

**Status**: `BACKEND ADMIN APIs IMPLEMENTED LOCALLY (B04–B07); VISUAL ADMIN CONSOLE UI DEFERRED TO B08+`  
**Security Boundary**: Hosted separately (`admin.<official-domain>` or protected route) behind **Cloudflare Zero Trust Access** (`CF-Access-Jwt-Assertion` + explicit RBAC + `ADMIN_ALLOWED_ORIGINS` + cross-site CSRF checks). Zero admin UI routes exist inside the public `dist/` bundle today.

---

## 1. MVP Phase 1 vs. Phase 2 Module Scope

| Module | Phase | Capabilities & Guardrails |
|---|---|---|
| **Enquiry & Lead Triage Inbox** | **Phase 1 (`B04 API Implemented`)** | Filterable table (`new`, `reviewing`, `contacted`, `archived`, `spam`), reference code lookup, `sourceChannel` tag, internal notes, optimistic version locking, CSV export (audit-logged). |
| **Service Pricing & Publication Manager** | **Phase 1 (`B05 API Implemented`)** | Edit all `14` services exclusively in `INR` (`₹`, `en-IN`), manage immutable `pricing_revisions`, two-stage `draft -> submit-review -> owner approve -> owner publish -> unpublish -> restore`, and `ENABLE_PRICING_PUBLICATION` gate. **Defaults all `14` rows to unpublished.** |
| **Suvra AI Assistant & Cost Control Panel** | **Phase 1 (`B07 API Implemented Locally`)** | Master kill-switch (`POST /api/admin/assistant/kill-switch`, `aiBackendEnabled = 0`), live daily Neuron/request usage meter (`GET /api/admin/assistant/usage`), approved Workers AI model catalog, `maxInputChars`, `maxOutputTokens`, and copy editor (`PATCH /api/admin/assistant`). |
| **Security & Audit Log Viewer** | **Phase 1 (`B05/B06/B07 API Implemented`)** | Owner-only read-only chronological log (`GET /api/admin/audit-logs`) covering pricing, CMS, media, assistant, authorization, auth, and enquiry audit events with masked emails and redacted metadata. |
| **Case Studies & Portfolio CMS** | **Phase 2 (`B05/B06 API Implemented`)** | Versioned `cms_case_studies` & `cms_case_study_revisions` + `client_authorizations` + verified `media_asset_id`. **Mandatory Guard**: Non-concept client case studies cannot publish without active verified `client_authorizations`; revocation auto-unpublishes live studies. |
| **Blog & Editorial Manager** | **Phase 2 (`B05/B06 API Implemented`)** | Versioned structured section editor (`Architecture`, `Cloud Strategy`, `AI & Automation`, `Product Engineering`), verified `media_asset_id`, revision restore, SEO metadata governance. |
| **R2 Media Upload & Governance Manager** | **Phase 2 (`B06 API Implemented Locally`)** | Three-step quarantine upload (`POST uploads` -> `PUT content` -> `POST complete`) for verified `public_cms` images (`PNG`, `JPEG`, `WebP`, `<= 5 MiB`) and Owner-only `private_attachments` (`<= 10 MiB` PDF/image), approval/withdrawal, private signed downloads, and bounded quota reconciliation (`suvraApi.*AdminMedia*` client ready). |
| **AI Grounded Knowledge Editor** | **Phase 2 (`B07 API Implemented Locally`)** | Versioned CRUD (`/api/admin/ai-knowledge*`) for `ai_knowledge_entries` & `ai_knowledge_revisions` (English / Hindi / Hinglish). Owner-only approve/publish/unpublish/archive gates isolate unpublished drafts from `POST /api/chat`. |
| **Refund & Cancellation Request Triage** | **Phase 2 (`Deferred`)** | Structured review queue (`submitted -> verifying_milestone -> approved_settlement | declined`) with dual confirmation before external settlement. |
| **Legal Policy Publication Manager** | **Phase 2 (`Deferred`)** | Tracks review transitions (`draft -> pending_review -> approved -> published`) and `effectiveDate` for legal policy pages; enforces `noindex` until `owner` explicitly publishes reviewed text. |

---

## 2. Role-Based Access Control (RBAC) Matrix & Precedence

Identity resolution checks active `admin_identities` records in D1 first (deactivated `is_active = 0` accounts are immediately blocked with `403 FORBIDDEN`), then falls back to `ADMIN_OWNER_EMAILS` / `ADMIN_EDITOR_EMAILS` when no DB row exists:

| Action | `owner` (Founder & CEO) | `editor` (Content / Ops) |
|---|---|---|
| View & triage enquiries (`new -> contacted -> archived`) | Allowed | Allowed |
| Export enquiries CSV (audit-logged) | Allowed | Denied (`403`) |
| Read pricing/CMS drafts & submit revisions for review | Allowed | Allowed |
| Inspect `client_authorizations` (`internalEvidenceRef`) | Allowed (Full) | Redacted (`[OWNER_RESTRICTED]`) |
| Approve, reject, publish, unpublish, or restore/publish INR pricing | **Allowed (Exclusive)** | Denied (`403`) |
| Approve, reject, publish, unpublish, archive articles & case studies | **Allowed (Exclusive)** | Denied (`403`) |
| Create/verify/revoke `client_authorizations` | **Allowed (Exclusive)** | Denied (`403`) |
| Toggle AI Assistant kill-switch (`aiBackendEnabled`) & daily cap | **Allowed (Exclusive)** | Denied (`403`) |
| Upload/edit/submit `public_cms` images & read `public_cms` list | Allowed | Allowed (`public_cms` text only; governance fields blocked) |
| Upload/read/download `private_attachments`, approve/withdraw/delete media, run `/reconcile` | **Allowed (Exclusive)** | Denied (`403`) |
| View `GET /api/admin/audit-logs` | **Allowed (Exclusive)** | Denied (`403`) |

---

## 3. Mandatory Content & Privacy Rules inside Admin CMS

1. **Founder Profile Policy**: If a future leadership editor is added, `optionalMedia.enabled` MUST default strictly to `false` (`null` URL), preserving the photo-free typography-based executive layout unless the Founder explicitly changes policy.
2. **Exclusive INR Enforcement**: Currency input selects are locked to `INR` (`₹`, `en-IN` formatting). Attempting to submit USD/`$` currency codes fails server-side Zod validation (`400 Bad Request`).
3. **Price Leak Prevention**: Admin UI clearly displays two distinct states—`"Draft / Hidden from Public (shows Custom Pricing)"` vs `"Approved & Live Publicly"`—with an explicit confirmation dialog before making any INR figure public.
4. **Zero Unverified Marketing Claims**: CMS forms validate that case study `label` defaults to `'Concept Demonstration' | 'Architecture Blueprint'` unless `clientAuthorized === true`.
