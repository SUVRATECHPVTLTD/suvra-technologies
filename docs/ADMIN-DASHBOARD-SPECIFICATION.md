# Admin Dashboard Specification — Suvra Technologies

**Status**: `PLANNING SPECIFICATION — NOT YET BUILT`  
**Security Boundary**: Hosted separately (`admin.<official-domain>` or protected route) behind **Cloudflare Zero Trust Access** (`CF-Access-Jwt-Assertion` + explicit RBAC). Zero admin code or routes exist inside the public `dist/` bundle today.

---

## 1. MVP Phase 1 vs. Phase 2 Module Scope

| Module | Phase | Capabilities & Guardrails |
|---|---|---|
| **Enquiry & Lead Triage Inbox** | **Phase 1 (MVP)** | Filterable table (`new`, `reviewing`, `contacted`, `archived`), reference code lookup, `sourceChannel` tag, internal follow-up notes, CSV export (audit-logged). |
| **Service Pricing & Publication Manager** | **Phase 1 (MVP)** | Edit all 14 services exclusively in `INR` (`₹`). Controls `startingPrice`, `pricingType`, `billingInterval`, `estimatedDuration`, deliverables/exclusions, and dual publication flags (`pricingStatus: 'approved'` AND `isPublished: true`). **Defaults all rows to unpublished.** |
| **Suvra AI Assistant & Cost Control Panel** | **Phase 1 (MVP)** | Master kill-switch (`aiBackendEnabled`), live daily usage meter (`ai_request_count / daily_ai_budget_requests`), FAQ-interception hit rate, `maxInputChars`, `maxOutputTokens`, and copy editor (`welcomeMessage`, `fallbackMessage`). |
| **Security & Audit Log Viewer** | **Phase 1 (MVP)** | Read-only chronological log (`audit_logs`) showing who changed pricing, toggled AI, exported leads, or edited CMS content (`actor_email`, `action`, `target_id`, `created_at`). |
| **Case Studies & Portfolio CMS** | **Phase 2** | Manage concept blueprints and future real client engagements. **Mandatory Guard**: Non-concept client case studies cannot be published unless `clientAuthorized = true` AND client authorization documentation is confirmed. |
| **Blog & Editorial Manager** | **Phase 2** | Structured section editor matching `BlogArticle` schema (`Architecture`, `AI & Automation`, `Product Engineering`, `Cloud Strategy`) with draft preview. |
| **R2 Media Uploader** | **Phase 2** | Presigned upload flow for verified screenshots/assets (`image/png`, `image/jpeg`, `image/webp`, `<= 5 MB`) requiring explicit `altText` before saving. |
| **AI Grounded Knowledge Editor** | **Phase 2** | CRUD for `ai_knowledge_entries` (English / Hindi / Hinglish). Validation rejects any numeric pricing unless read cleanly from approved `pricing_configs`. |
| **Refund & Cancellation Request Triage** | **Phase 2** | Structured review queue (`submitted -> verifying_milestone -> approved_settlement | declined`) storing INR refund amount calculations, SOW reference, resolution audit notes, and dual confirmation before external bank/gateway refund settlement. |
| **Legal Policy Publication Manager** | **Phase 2** | Tracks review transitions (`draft -> pending_review -> approved -> published`) and `effectiveDate` for Privacy Policy, Terms & Conditions, Refund Policy, and Cookie Policy; enforces `noindex` until `owner` explicitly publishes reviewed text. |

---

## 2. Role-Based Access Control (RBAC) Matrix

Roles are resolved server-side in Hono middleware from the authenticated Cloudflare Access email claim mapped against a server-side allowlist / `admin_users` config:

| Action | `owner` (Founder & CEO) | `editor` (Content / Ops) |
|---|---|---|
| View & triage enquiries (`new -> contacted -> archived`) | Allowed | Allowed |
| Export enquiries CSV (audit-logged) | Allowed | Denied |
| View draft INR pricing (`internal_draft` / `unpublished`) | Allowed | Allowed (Read-only) |
| Edit & **approve/publish** INR pricing (`pricingStatus = 'approved'`) | **Allowed (Exclusive)** | Denied |
| Toggle AI Assistant kill-switch (`aiBackendEnabled`) & daily cap | **Allowed (Exclusive)** | Denied |
| Create/edit/publish Blog articles & authorized Case Studies | Allowed | Allowed (publish if permitted) |
| Delete Case Studies / Articles / Purge archived records | **Allowed (Exclusive)** | Denied |
| View `audit_logs` | Allowed | Denied |

---

## 3. Mandatory Content & Privacy Rules inside Admin CMS

1. **Founder Profile Policy**: If a future leadership editor is added, `optionalMedia.enabled` MUST default strictly to `false` (`null` URL), preserving the photo-free typography-based executive layout unless the Founder explicitly changes policy.
2. **Exclusive INR Enforcement**: Currency input selects are locked to `INR` (`₹`, `en-IN` formatting). Attempting to submit USD/`$` currency codes fails server-side Zod validation (`400 Bad Request`).
3. **Price Leak Prevention**: Admin UI clearly displays two distinct states—`"Draft / Hidden from Public (shows Custom Pricing)"` vs `"Approved & Live Publicly"`—with an explicit confirmation dialog before making any INR figure public.
4. **Zero Unverified Marketing Claims**: CMS forms validate that case study `label` defaults to `'Concept Demonstration' | 'Architecture Blueprint'` unless `clientAuthorized === true`.
