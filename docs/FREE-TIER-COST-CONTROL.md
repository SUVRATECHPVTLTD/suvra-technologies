# Free-Tier & Cost Control Plan — Suvra Technologies

**Objective**: Operate the entire Suvra Technologies website, lead intake backend, CMS, backups, and guardrailed AI assistant strictly within verified **Cloudflare Free** and **OCI Always Free** allowances (`₹0 / $0` recurring spend) unless explicit founder approval upgrades a tier.

---

## 1. Verified Official Free-Tier Allowances vs. Paid Triggers

*(Limits verified against current Cloudflare Developer Docs and Oracle Cloud Infrastructure Always Free documentation.)*

| Service | Verified Free Allowance | Paid Threshold / Trigger | Suvra Safeguard |
|---|---|---|---|
| **Cloudflare Pages** | `500` builds/month, `1` concurrent build, **unlimited bandwidth & static requests**, `100` custom domains | Pro account / build concurrency | Trigger builds only on `main` pushes + PRs (manual/CI path filters) |
| **Cloudflare Workers** | `100,000` requests/day, `10 ms` CPU time/request, `128 MB` memory | Workers Paid (`$5/month` base) for >100k req/day or >10ms CPU | Keep static pages on Pages; Workers handles API calls only (`CORS` + edge caching) |
| **Cloudflare D1** | `5,000,000` rows read/day, `100,000` rows written/day, `5 GB` total storage (`500 MB` max/DB, `10` DBs). **Free tier blocks queries cleanly until 00:00 UTC reset (no surprise bill)** | Workers Paid (`$5/mo` base includes 25B reads/mo & 50M writes/mo + usage overages) | Keep `services`, `industries`, `locations` static; index all queries; cache `GET /api/pricing` (`60s`) |
| **Cloudflare R2** | `10 GB-month` Standard storage, `1,000,000` Class A ops/mo, `10,000,000` Class B ops/mo, **Zero egress fees** | Standard storage `$0.015/GB-mo`; Class A `$4.50/M`; Class B `$0.36/M`; Infrequent Access NOT free | **Locked to `MEDIA_STORAGE_TIER_POLICY="standard_only"`**; cap `public_cms <= 5 MiB` (`1 GiB` bucket quota) & `private_attachments <= 10 MiB` (`2 GiB` bucket quota); core brand PNGs stay in Pages `dist/` (`R2-STORAGE-COST-CONTROL.md`) |
| **Cloudflare Workers AI** | **`10,000` Neurons/day** free (resets `00:00 UTC`); select frontier models require Paid plan | Paid Neurons billing beyond free allocation / non-free models | Hard daily circuit breakers (`500` req/day & `8,000` Neurons/day via atomic SQL reservation) + FAQ interception (`0` Neurons) + approved free-tier catalog |
| **Cloudflare Turnstile** | **Unlimited verification challenges**, `20` widgets, `10` hostnames/widget, `7-day` analytics | Enterprise paid add-ons (off-label branding) | Free tier permanently covers all anti-bot intake traffic |
| **Cloudflare Zero Trust Access** | Up to **`50` users/seats free forever** (caps block >50 users rather than auto-charging), `50` apps, `24h` logs | Paid seats if `> 50` users | Strictly founder + small core team (`<= 5` seats) |
| **OCI Always Free** | Home region: `2` Ampere A1 OCPUs + `12 GB` RAM (`VM.Standard.A1.Flex`), `2` `E2.1.Micro` VMs, `2` Autonomous DBs (`20 GB` each), `200 GB` Block Volume, `20 GB` Object Storage (Standard + Archive) + `50,000` API req/mo, `10 TB/mo` egress | Pay-As-You-Go overages if usage exceeds Always Free caps or paid shapes chosen | Stay on Always Free account with Suvra internal ceilings set to `50%` (`10 GB` max storage & `25,000` req/mo via `tools/backup/`); monitor OCI idle VM reclamation rules before deploying compute |

---

## 2. Multi-Layer Suvra AI Cost Controls

1. **Layer 1 — Zero-Cost Default Mode**: `VITE_ENABLE_ASSISTANT_AI`, `ENABLE_ASSISTANT_AI`, and `assistant_config.ai_backend_enabled` all default to `"false"` / `0` (`faqEngine.ts` handles `100%` of queries client-side at `0` Neurons).
2. **Layer 2 — Client Pre-Flight Caps (`src/config/assistant.ts`)**:
   - `maxInputChars: 500`
   - `maxSessionAiRequests: 10` per browser session window (`600s`)
   - Prompt-injection & empty-query block before network `fetch()`
3. **Layer 3 — Worker FAQ Interception (`POST /api/chat`)**:
   - Before reserving quota or invoking `env.AI.run()`, deterministic `routeDeterministicFaq` handles greetings, company/founder/`SUVRIXA` facts, headquarters/contact details, service navigation, and `Custom Pricing` INR inquiries at `0` Neurons.
4. **Layer 4 — Atomic Pre-Invocation D1 Budget & Conservative Timeout Settlement (`D1AssistantBudgetService`)**:
   - Enforces `max_tokens <= 450`, truncates `limitedConversationContext` to `<= 4` turns, validates daily `SHA-256` hashed per-session caps (`10 / 600s`), and atomically reserves worst-case Neurons (`dailyAiBudgetRequests = 500`, `dailyNeuronBudget = 8000`) inside D1 before inference.
   - Timeouts (`12s`) and provider errors retain full conservative `reservedNeurons`; exhausted daily or session caps return `HTTP 429 AI_QUOTA_EXHAUSTED` and silently fall back to deterministic FAQ.
5. **Layer 5 — Instant Admin Kill-Switch**: Toggling `POST /api/admin/assistant/kill-switch` (`ai_backend_enabled = 0`) immediately transitions the header pill to `Quick Answers` and routes all visitors to deterministic FAQ mode without frontend redeployment.

---

## 3. Billing Alerts & Zero-Surprise-Charge Policy

- **No Automatic Paid Upgrades**: Do **not** upgrade Workers Paid (`$5/mo`), add paid AI Gateway credits, or create OCI paid compute shapes without explicit written approval from Ravi Ranjan (Founder & CEO).
- **Alert Thresholds**: Configure Cloudflare usage notifications at `70%` and `90%` of daily Workers requests (`70k / 90k`), D1 writes (`70k / 90k`), R2 storage (`7 GB / 9 GB`), and OCI budget alert (`₹1 / $1` threshold alert in Billing Budgets).
- **Backup Retention Pruning & Preflight (`B09`)**: Keep rolling `14` daily + `4` weekly encrypted recovery points (`< 100 MB` D1 + deduplicated R2) via `tools/backup/` (`BACKUP_MAX_STORAGE_BYTES=10000000000` `10 GB` internal safety ceiling vs `20 GB` OCI Always Free cap, `70%` warning / `90%` critical alerts, `dry-run` default pruning).
