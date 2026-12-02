# Lead Management & Notification Workflow — Suvra Technologies

**Scope**: Backend-only lead management foundation (`Phase B04`); full Admin Dashboard UI remains deferred to `B08`.

---

## 1. Access Control & Identity Precedence (`zeroTrustAuth.ts`)

All `/api/admin/enquiries*` routes enforce:
1. **Isolated Admin CORS (`ADMIN_ALLOWED_ORIGINS`)** + **CSRF Protection**: Rejects `Sec-Fetch-Site: cross-site` on mutating methods and requires an allowed `Origin` whenever a mutating request relies on the `CF_Authorization` cookie instead of an explicit `CF-Access-Jwt-Assertion` header.
2. **Cryptographic JWT Verification**: RS256/ES256 verification against Cloudflare Access JWKS (`iss`, `aud`, `exp`, `nbf`).
3. **Persistent Directory Precedence (`admin_identities`)**:
   - Checks `findBySubject({ provider, issuer, providerSubject })` first, then `findByEmail(claims.email)`.
   - If a persisted record exists with `is_active = 0`, access is immediately denied (`403 FORBIDDEN`) **even if** the email appears in `ADMIN_OWNER_EMAILS` / `ADMIN_EDITOR_EMAILS` fallback lists or the identity provider reissued a new `sub` claim.
   - Prevents inactive identities from retaining access through env allowlists.
4. **Least-Privilege RBAC**:
   - `owner` and `editor`: `enquiries:read` (`GET /api/admin/enquiries`, `GET /api/admin/enquiries/:id`) and `enquiries:triage` (`PATCH /api/admin/enquiries/:id/status`).
   - `editor` remains blocked from `pricing:publish` and `assistant:manage`.
5. **No-Store Caching**: Every administrative response returns `Cache-Control: no-store`.

---

## 2. Status State Machine & Optimistic Concurrency

Valid enquiry statuses (`ENQUIRY_STATUSES`) and allowed transitions (`ENQUIRY_STATUS_TRANSITIONS` in `src/db/constants.ts`):

| Current Status | Permitted Next Statuses |
|---|---|
| `new` | `new`, `reviewing`, `contacted`, `archived`, `spam` |
| `reviewing` | `reviewing`, `contacted`, `archived`, `spam` |
| `contacted` | `contacted`, `reviewing`, `archived`, `spam` |
| `archived` | `archived`, `reviewing` |
| `spam` | `spam`, `archived` |

- Disallowed jumps (for example `archived -> contacted` or `spam -> contacted`) return `400 VALIDATION_ERROR`.
- `PATCH /api/admin/enquiries/:id/status` requires `expectedVersion` (`>= 1`). The repository executes `UPDATE enquiries SET status = ?, version = version + 1, ... WHERE id = ? AND version = ? RETURNING *`. Stale updates return `409 CONFLICT` without overwriting concurrent triage notes or status edits.

---

## 3. Notification Outbox Architecture (`enquiry_notifications` & `enquiryNotifier.ts`)

1. **Outbox Persistence**: Created atomically inside the enquiry commit batch with `dedupe_key = "enq:<enquiryId>:email_founder"`, `status = 'pending'`, `max_attempts = 3`.
2. **Minimal Payload**: Dispatches only `{ notificationId, enquiryId, referenceCode, sourceChannel, serviceCount, timeline, budgetRange, receivedAt }` — no raw customer email, phone, or project body is written into notification logs.
3. **B04 Local Test Adapter**: `NoopLocalTestNotificationAdapter` records `status = 'skipped'` (`provider_ref = 'noop-local-test:<ref>'`) so local tests never send real emails/WhatsApp messages and never falsely report `'sent'`.
4. **Failure Isolation & Retry Backoff**: If an adapter throws, the enquiry remains committed (`201 Created`), `enquiry_notifications.status` becomes `'failed'` with exponential backoff `next_retry_at` (`60s * 2^(attempt-1)`, capped at `3600s`), `enquiries.notification_status` becomes `'failed'`, and a non-PII `ENQUIRY_NOTIFICATION_FAILED` audit event is recorded.
5. **Duplicate Prevention**: `dispatchEnquiryNotification` short-circuits cleanly if the job row is already `'sent'` or `'skipped'`.
