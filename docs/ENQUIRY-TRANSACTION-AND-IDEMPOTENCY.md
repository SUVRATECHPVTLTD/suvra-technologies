# Enquiry Transaction Integrity & Persistent Idempotency — Suvra Technologies

**Service**: `workers/suvra-api/src/db/repositories/enquiryTransactionService.ts` (`D1EnquiryTransactionService`)  
**Database**: Cloudflare D1 (SQLite batch execution)

---

## 1. D1 Transaction Model & Honest Guarantees

Cloudflare D1 executes each `db.batch([...])` call within an atomic SQLite transaction boundary (if any statement fails with a constraint or runtime error, earlier statements in that batch roll back), while Workers do **not** provide interactive long-lived `BEGIN ... COMMIT` transactions across external network calls (such as Turnstile `siteverify`).

Accordingly, `D1EnquiryTransactionService.submitAtomic()` coordinates external verification and atomic D1 persistence in 5 deterministic stages without claiming unbounded "exactly-once" guarantees across arbitrary client keys or expired TTLs:

1. **Durable Scoped Idempotency Acquisition (`db.batch` #1)**:
   - Scope hash: `sub:<sha256(normalizedEmail + "|" + ipHashSalt).slice(0, 48)>`. Using the salt-hashed normalized email rather than a midnight-rotating IP hash preserves replay across IP changes and prevents one customer from replaying another customer's submission even with an identical `Idempotency-Key`.
   - Inserts or reclaims (`WHERE expires_at <= now OR status = 'failed'`) an `in_progress` row with a per-attempt CSPRNG `reservation_token` (UUIDv4) and a canonical business `request_fingerprint` (SHA-256 of normalized sorted business JSON excluding transient `turnstileToken` / `cfTurnstileResponse`).
   - Reads the authoritative row in the same batch:
     - Mismatched `request_fingerprint` -> `409 CONFLICT` (`PAYLOAD_MISMATCH`).
     - Active `in_progress` row held by another request -> `409 CONFLICT` (`REQUEST_IN_PROGRESS`).
     - `completed` row -> immediately returns stored minimal confirmation (`201`, `X-Idempotency-Replayed: true`), emitting `IDEMPOTENCY_REPLAYED` + `ENQUIRY_DUPLICATE_REPLAYED` audit events **without** re-consuming the single-use Turnstile token.
2. **Turnstile Verification**:
   - Executes `turnstileVerifier.verify()` only when the request owns the fresh `in_progress` reservation.
   - If verification fails or times out, `releaseReservation('failed')` marks the row `failed` (fenced by `WHERE scoped_key = ? AND reservation_token = ? AND status = 'in_progress'`) so the user can retry cleanly with a fresh Turnstile token and the **same `Idempotency-Key`**.
3. **Atomic Fenced Commit (`db.batch` #2)**:
   - Up to `3` bounded retries on `UNIQUE(reference_code)` collision:
     1. `INSERT INTO enquiries ... SELECT ... FROM idempotency_keys WHERE scoped_key = ? AND reservation_token = ? AND status = 'in_progress' AND request_fingerprint = ? AND expires_at > ? LIMIT 1`
     2. `UPDATE idempotency_keys SET status = 'completed', response_status = 201, response_body_json = ?, ... WHERE scoped_key = ? AND reservation_token = ? AND status = 'in_progress' AND request_fingerprint = ? AND EXISTS (SELECT 1 FROM enquiries WHERE id = ?)`
     3. `INSERT INTO enquiry_notifications ... FROM enquiries WHERE id = ? LIMIT 1` (outbox job with unique `dedupe_key = "enq:<enquiryId>:email_founder"`)
     4. `INSERT INTO audit_logs ... FROM enquiries WHERE id = ? LIMIT 1` (`ENQUIRY_CREATED` business audit with masked email and non-PII metadata)
   - Verifies `meta.changes > 0` on both `enquiries` and `idempotency_keys`. If a newer request superseded `reservation_token` or the reservation expired (`changes === 0`), the guarded `SELECT ... FROM idempotency_keys` inserts **zero** enquiry rows and throws `409 CONFLICT`.
4. **Post-Commit Notification Dispatch**:
   - Invokes `dispatchEnquiryNotification()` **after** the D1 batch commits. Notification failures update `enquiry_notifications` (`status = 'failed'`, exponential backoff `next_retry_at`), update `enquiries.notification_status = 'failed'`, and log `ENQUIRY_NOTIFICATION_FAILED` without rolling back or failing the `201 Created` submission.

---

## 2. Idempotency Retention Window & Limitations

- **Default Retention TTL**: `DEFAULT_IDEMPOTENCY_TTL_MS = 10 * 60 * 1000` (`10 minutes`) from reservation/completion.
- **Explicit Limitation**: Once an idempotency record expires (`expires_at <= now`) and is purged or overwritten by a subsequent request with the same key, the system cannot deduplicate a delayed retry beyond the `10`-minute window.
- **No Raw Enquiry Body Storage**: `idempotency_keys.response_body_json` caches only the minimal public confirmation envelope (`mode`, `referenceCode`, `status`, `timestampIso`, `notice`)—never the customer's name, email, phone, or project description.
