# Cloudflare Workers AI Model & Budget Policy — Suvra Technologies

This policy defines verified Cloudflare Workers AI free-tier allowances, approved model selection rules, conservative Neuron reservation accounting, concurrency leases, and operational circuit breakers (`workers/suvra-api/src/lib/assistant/models.ts` & `budgetService.ts`).

---

## 1. Free-Tier Ceiling & Model Catalog

- **Official Cloudflare Free Tier Allowance**: `10,000` Neurons/day (resets at `00:00 UTC`).
- **Suvra Hard Operational Circuit Breaker**: **`8,000` Neurons/day**, **`500` AI requests/day**, and **`3` concurrent in-flight AI invocations** maximum ceiling (`80%` safety margin below free tier).

| Model ID | Input Neurons / 1M Tokens | Output Neurons / 1M Tokens | Default Role |
|---|---:|---:|---|
| `@cf/meta/llama-3.1-8b-instruct-fp8-fast` | `4,119` | `34,868` | **Recommended Default** (balanced EN/HI/Hinglish reasoning) |
| `@cf/meta/llama-3.2-3b-instruct` | `4,625` | `30,475` | Compact fallback candidate |
| `@cf/meta/llama-3.2-1b-instruct` | `2,457` | `18,252` | Ultra-low-Neuron emergency budget option |

- Both SQLite `CHECK` constraints (`chk_assistant_config_model_id`) and runtime `resolveModelSpecStrict()` / `calculateNeuronsStrict()` reject unapproved model IDs fail-closed (no silent fallback to default model rates).

---

## 2. Request, Token & Concurrency Guardrails

| Parameter | Baseline Default | Enforced Cap Range | Layer |
|---|---:|---|---|
| `maxInputChars` | `500` | `100 .. 2000` (bounded by env ceiling) | Client (`AssistantProvider`) + Zod/route check |
| `maxContextTurns` | `4` | `0 .. 8` | Client + server slice `limitedConversationContext` |
| `maxOutputTokens` | `450` | `64 .. 1000` | Worker -> `ai.run({ max_tokens })` |
| `maxConcurrentAi` | `3` | `1 .. 10` | `assistant_config` + active D1 lease rows in `assistant_budget_reservations` |
| `maxSessionAiRequests` | `10` per `600s` | `1 .. 50` per `60 .. 3600s` | `assistant_session_windows` keyed strictly to server-bound `ipHash` / HMAC `suvra_chat_sid` cookie |
| `dailyAiBudgetRequests` | `500` / day | `0 .. 10000` (`min(db, env)`) | `assistant_usage_logs` atomic batch reservation |
| `dailyNeuronBudget` | `8000` / day | `0 .. 10000` (`min(db, env)`) | `assistant_usage_logs` atomic batch reservation |
| `requestTimeoutMs` | `12000` ms | `1000 .. 15000` ms | `AbortController` + `Promise.race` |

---

## 3. Atomic Batch Reservation, Pre-Dispatch Fencing & Circuit Breaker

1. **Deterministic Short-Circuit First (`0` Neurons)**: Sensitive-data disclosures (`detectSensitiveDataDisclosure`), prompt-injection blocks, greetings, brand facts, founder/`SUVRIXA` distinction, contact details, single-service specs, and general INR pricing inquiries return at `0` Neurons before touching quotas.
2. **Single-Transaction Reservation (`D1AssistantBudgetService.reserveBudgetAndSession`)**:
   - Computes worst-case `reservedNeurons` including `PROMPT_TEMPLATE_OVERHEAD_TOKENS` (`160`), bounded prompt UTF-8 ceiling (`MAX_TOTAL_PROMPT_BYTES = 14000`), and full `maxOutputTokens`.
   - Reclaims expired concurrency leases without refunding worst-case Neuron budget (accounting for in-flight/orphaned worker invocations).
   - Executes daily capacity, concurrency lease check, session window limit (`SHA-256` server-bound session key without caller `conversationId`), and `assistant_budget_reservations` insertion atomically inside `DB.batch()`, returning `429 RATE_LIMITED` (`Retry-After: 5`) when concurrency/session limits hit vs `429 AI_QUOTA_EXHAUSTED` when daily caps or the persistent `assistant_circuit_breaker` trip.
3. **Live Pre-Dispatch Fencing (`verifyLivePreDispatchGate`)**: Re-checks `assistant_config.ai_backend_enabled`, `assistant_config.version`, and circuit breaker state immediately before provider invocation; cleanly releases unused reservations (`releasePreDispatch`) on kill-switch/version abort.
4. **Idempotent Settlement & Overshoot Circuit Breaker**:
   - **Idempotent Ledger**: Conditional state transition (`WHERE request_id = ? AND status = 'reserved'`) ensures duplicate settlement calls cannot mutate daily `assistant_usage_logs` counters twice.
   - **Conservative Neuron Accounting**: Without provider-confirmed token counts, full `reservedNeurons` is retained (no speculative text-heuristic headroom refund). Overshoots above reserved capacity are recorded in `overshootNeurons` (`actual - reserved`), emit `ASSISTANT_NEURON_OVERSHOOT` audit logs, and increment persistent failure counters toward tripping `assistant_circuit_breaker` (default `5` consecutive failures / overshoots -> `300s` cooldown).
   - **Timeout / Failure (`settleTimeoutOrFailure`)**: Retains full `reservedNeurons`, increments `ai_failure_count` / `ai_timeout_count`, evaluates the persistent D1 circuit breaker, and degrades cleanly to grounded FAQ fallback.
