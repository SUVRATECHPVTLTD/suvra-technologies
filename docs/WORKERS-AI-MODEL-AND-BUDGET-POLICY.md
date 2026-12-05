# Cloudflare Workers AI Model & Budget Policy — Suvra Technologies

This policy defines verified Cloudflare Workers AI free-tier allowances, approved model selection rules, pre-invocation Neuron reservation accounting, and operational circuit breakers (`workers/suvra-api/src/lib/assistant/models.ts` & `budgetService.ts`).

---

## 1. Free-Tier Ceiling & Model Catalog

- **Official Cloudflare Free Tier Allowance**: `10,000` Neurons/day (resets at `00:00 UTC`).
- **Suvra Hard Operational Circuit Breaker**: **`8,000` Neurons/day** and **`500` AI requests/day** maximum ceiling (`80%` safety margin below free tier).

| Model ID | Input Neurons / 1M Tokens | Output Neurons / 1M Tokens | Default Role |
|---|---:|---:|---|
| `@cf/meta/llama-3.1-8b-instruct-fp8-fast` | `4,119` | `34,868` | **Recommended Default** (balanced EN/HI/Hinglish reasoning) |
| `@cf/meta/llama-3.2-3b-instruct` | `4,625` | `30,475` | Compact fallback candidate |
| `@cf/meta/llama-3.2-1b-instruct` | `2,457` | `18,252` | Ultra-low-Neuron emergency budget option |

- Only models listed in `VERIFIED_WORKERS_AI_MODELS` are accepted by `assistant_config.active_model_id` and `UpdateAssistantConfigSchema`.

---

## 2. Request & Token Guardrails

| Parameter | Baseline Default | Enforced Cap Range | Layer |
|---|---:|---|---|
| `maxInputChars` | `500` | `100 .. 2000` (bounded by env ceiling) | Client (`AssistantProvider`) + Zod/route check |
| `maxContextTurns` | `4` | `0 .. 8` | Client + server slice `limitedConversationContext` |
| `maxOutputTokens` | `450` | `64 .. 1000` | Worker -> `ai.run({ max_tokens })` |
| `maxSessionAiRequests` | `10` per `600s` | `1 .. 50` per `60 .. 3600s` | `assistant_session_windows` D1 sliding window |
| `dailyAiBudgetRequests` | `500` / day | `0 .. 10000` (`min(db, env)`) | `assistant_usage_logs` atomic SQL reservation |
| `dailyNeuronBudget` | `8000` / day | `0 .. 10000` (`min(db, env)`) | `assistant_usage_logs` atomic SQL reservation |
| `requestTimeoutMs` | `12000` ms | `1000 .. 15000` ms | `AbortController` + `Promise.race` |

---

## 3. Atomic Reservation & Conservative Settlement

1. **Deterministic FAQ Short-Circuit First (`0` Neurons)**: Greetings, brand facts, founder/SUVRIXA distinction, headquarters/contact lookup, single-service specs, and general INR pricing policy never invoke `env.AI.run()` or touch Neuron quotas.
2. **Pre-Invocation Reservation (`D1AssistantBudgetService.reserveBudgetAndSession`)**:
   - Computes worst-case `reservedNeurons` using `1.15x` padded UTF-8 estimated input tokens (`~bytes/3`, accounting for Devanagari overhead) plus full `maxOutputTokens`.
   - Executes conditional SQL `UPDATE assistant_usage_logs ... WHERE (ai_request_count + 1) <= cap AND (neurons_reserved + reservedNeurons) <= neuronCap`.
   - Enforces hashed per-session window limit (`SHA-256(conversationId|ipHash|salt)`), automatically rolling back daily capacity if the session quota rejects the turn.
3. **Post-Completion Settlement**:
   - **Success**: Reclaims unused reservation margin in `neurons_reserved` and records actual estimated Neurons (`tokens_input_estimated`, `tokens_output_estimated`).
   - **Timeout or Provider Error (`settleTimeoutOrFailure`)**: Retains full worst-case `reservedNeurons` against `neurons_estimated` so failing or timing-out retries cannot leak free-tier Neuron allowances undetected, while returning a grounded deterministic fallback response to the visitor.
4. **Quota Exhaustion (`HTTP 429 AI_QUOTA_EXHAUSTED`)**: `assistantClient.ts` transparently marks the session quota-exhausted and routes subsequent turns to local `faqEngine.ts` without breaking UI UX.
