# Suvra Technologies — B10 Operational Monitoring & Incident Response Guide

**Covered Sections**: 64, 72  
**Mandate**: Zero paid monitoring SaaS (`₹0/month`); sanitized structured logging only (zero raw PII/IP/tokens); external alert delivery disabled until staging-verified.

---

## 1. Zero-Cost Telemetry & Health Checks

| Surface / Metric | Monitoring Source | Warning / Critical Threshold |
|---|---|---|
| **Public Site (`www`) & API Availability** | Free Cloudflare Analytics + manual/GitHub Actions cron check against `/api/health` & `/api/ready` (post-launch) | `status !== 200` on `/api/ready` or 5xx burst |
| **Worker Request & Error Rate** | Cloudflare Workers Free Observability (sampled within free plan limits) | 5xx > 1% or unexpected 403/401 burst |
| **D1 Row/Storage Quota** | Cloudflare D1 Dashboard + Admin Overview KPIs | > 70% Free Tier reads/writes/storage |
| **R2 Storage & Pending Uploads** | Admin Media Quota Panel (`storage_quota_buckets`) | > 70% (`1 GiB` public / `2 GiB` private) |
| **Workers AI Neuron & Budget** | Admin Assistant Cost Panel (`assistant_daily_usage`, `assistant_circuit_breaker`) | `> 70%` (`5,600` Neurons) warning; `8,000` hard cap / auto FAQ fallback |
| **OCI Off-Site Backups** | Single backup host local telemetry + OCI Billing Budget alert (`₹1`/`$1`) + Admin context (when configured) | Backup age `> 36h`, > `70%` (`7 GB`) warning, > `90%` (`9 GB`) critical block |
| **Auth / RBAC / Abuse** | D1 `audit_logs` (`AUTH_FAILURE`, `RBAC_DENIED`, `TURNSTILE_REJECTED`, `RATE_LIMIT_EXCEEDED`) | Sustained `AUTH_FAILURE` or unexpected `RBAC_DENIED` spike |

- **Sanitization Policy**: `workers/suvra-api/src/lib/logger.ts` and `tools/backup/src/logger.ts` strip Bearer tokens, signed URLs, Turnstile tokens, emails, and raw IPs (`IP_HASH_SALT` daily salted digest prefix only).

## 2. Nine-Step Security & Operational Incident Response Procedure (Section 64)

1. **Detection & Triage**: Identify anomaly via `/api/ready`, `audit_logs`, Cloudflare Access logs, or OCI billing alert; preserve current UTC/IST (`Asia/Kolkata`) timestamps.
2. **Immediate Containment**: Trigger emergency disable switches without deleting D1 records:
   - AI runaway -> Admin kill switch (`ai_backend_enabled = 0`) or Worker var `ENABLE_ASSISTANT_AI="false"`.
   - Intake spam/breach -> `ENABLE_ENQUIRY_INTAKE="false"`.
   - R2 abuse -> `ENABLE_MEDIA_STORAGE="false"`, `ENABLE_PUBLIC_MEDIA_DELIVERY="false"`.
   - Admin suspected compromise -> Revoke Cloudflare Zero Trust session + set `is_active = 0` on compromised admin.
3. **Evidence Preservation**: Snapshot audit logs, Worker telemetry, and pre-recovery D1/R2 state (`DISASTER-RECOVERY-RUNBOOK.md`) before cleanup.
4. **Credential Rotation**: Rotate compromised Cloudflare API tokens, `MEDIA_SIGNING_SECRET`, `TURNSTILE_SECRET_KEY`, `IP_HASH_SALT`, OCI Customer Secret Keys, and/or signing/encryption keystores (retaining retired decryption keys for historical backups).
5. **Owner Escalation**: Escalate immediately to Founder & CEO (`Ravi Ranjan`, `ofclsuvratech@gmail.com`).
6. **Regulatory Reporting Assessment**: Consult Indian legal counsel immediately to evaluate mandatory reporting timelines (including CERT-In 6-hour cyber-incident applicability & Data Protection Board requirements under DPDP commencement status).
7. **Affected Party Notification Assessment**: Legal counsel + Owner evaluate factual impact before any customer/enquiry notice; never auto-replay historical notification queues after recovery.
8. **Isolated Recovery Verification**: If restoration is needed, verify clean isolated restore + reconciliation ledger (`--production-reauth`) before re-opening traffic.
9. **Post-Incident Review**: Document root cause, missing guardrails, and permanent tests cleanly in repo docs.
