# Suvra Technologies — B10 AI Production Activation Guide

**Covered Sections**: 59–62  
**B10-A Status**: `ENABLE_ASSISTANT_AI=false`, `VITE_ENABLE_ASSISTANT_AI=false`, `ASSISTANT_PROVIDER_MODE=disabled`, `assistant_config.ai_backend_enabled=0`

---

## 1. Workers AI Model & Cost Verification (Section 59)

- **Target Model**: `@cf/meta/llama-3.1-8b-instruct-fp8-fast`
- **B10-B Required Live Verification Checks** (before activating real inference; never assume cached benchmark rates):
  1. Confirm `@cf/meta/llama-3.1-8b-instruct-fp8-fast` remains active, non-deprecated, and free-plan Neuron eligible in Cloudflare Workers AI Docs.
  2. Re-check current input and output Neuron conversion rates and maximum context length against `ASSISTANT_MAX_INPUT_CHARS=500`, `ASSISTANT_MAX_OUTPUT_TOKENS=450`, and `ASSISTANT_MAX_CONTEXT_TURNS=4`.
  3. Confirm Cloudflare Workers AI data-handling terms (zero customer PII retention/training guarantees) with legal counsel; never claim unavailable provider controls.
  4. Account for **all** other Workers AI workloads on the same Cloudflare account—free-tier daily allowances (historically `10,000` Neurons/day) apply account-wide, not per Worker.

## 2. Hard Budget & Circuit-Breaker Ceilings (Section 60)

Verified immutable application ceilings (never raise ceilings to make tests pass):
- **Max Daily AI Invocations**: `500` requests/day
- **Max Daily Neurons**: `8,000` conservatively accounted Neurons/day
- **Session Limits**: `10` requests per `600`-second window; `12,000 ms` inference timeout
- **Circuit Breaker**: Atomic D1 reservation leases (`assistant_daily_usage` & `assistant_circuit_breaker`), stale lease cancellation, exclusive half-open recovery probe, immediate fallback to local `faqEngine.ts` on timeout/429/failure, and Admin Owner instant emergency kill-switch (`ai_backend_enabled = 0`).

## 3. Ten-Step Staged AI Activation Procedure (`GATE-12`)

Public website launch does **NOT** depend on AI activation (`GATE-12`). Offline multilingual FAQ assistant functions cleanly with zero network cost. To enable live Workers AI later:
1. Legal counsel approves explicit live-AI privacy disclosure banner (`LEGAL_AI_DISCLOSURE_APPROVED=true`).
2. Re-verify `@cf/meta/llama-3.1-8b-instruct-fp8-fast` live model eligibility and Neuron rates.
3. Bind `[ai]` (`AI` binding) to staging `suvra-api` Worker (`/api/ready` confirms dependency probe).
4. Execute synthetic staging inference (`/api/chat` with Turnstile verified).
5. Confirm actual D1 `assistant_daily_usage` Neuron ledger matches conservative estimation.
6. Confirm HTTP `429` / budget exhaustion falls back transparently to deterministic local FAQ engine (`executionProvenance: "faq_fallback"`).
7. Verify instant Admin emergency kill-switch (`ai_backend_enabled = 0`) stops inference within one request.
8. Obtain explicit Owner sign-off (`OWNER_AI_ACTIVATION_APPROVED=true`).
9. Set `ENABLE_ASSISTANT_AI=true`, `ASSISTANT_PROVIDER_MODE=workers_ai`, `VITE_ENABLE_ASSISTANT_AI=true` on production.
10. Monitor daily Neuron usage vs `70%`/`90%` thresholds.
