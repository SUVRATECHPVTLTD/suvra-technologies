import type { SuvraDatabase } from '../../db/client';
import { createAssistantUsageRepository } from '../../db/repositories/assistantUsageRepository';
import type { AssistantConfigRow } from '../../db/types';
import { calculateWorstCaseReservationNeurons } from './models';

export interface BudgetReservationTicket {
  requestId: string;
  dayBucket: string;
  sessionKeyHash: string;
  providerMode: 'synthetic_local' | 'workers_ai';
  modelId: string;
  reservedNeurons: number;
}

export type BudgetReservationResult =
  | { allowed: true; ticket: BudgetReservationTicket }
  | {
      allowed: false;
      reason: 'DAILY_REQUEST_OR_NEURON_EXHAUSTED' | 'SESSION_QUOTA_EXHAUSTED' | 'KILL_SWITCH_ACTIVE';
    };

function toHex(bytes: ArrayBuffer): string {
  return Array.from(new Uint8Array(bytes))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export async function deriveSessionKeyHash(params: {
  conversationId: string;
  ipHash: string | null;
  ipHashSalt: string;
}): Promise<string> {
  const material = `${params.conversationId}|${params.ipHash ?? 'anon'}|${params.ipHashSalt}`;
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(material));
  return toHex(digest);
}

export class D1AssistantBudgetService {
  private readonly d1: D1Database;
  private readonly db: SuvraDatabase;

  constructor(d1: D1Database, db: SuvraDatabase) {
    this.d1 = d1;
    this.db = db;
  }

  /**
   * Atomically enforces:
   * 1. Active kill switch (`ai_backend_enabled === 1`)
   * 2. Daily request cap AND daily Neuron ceiling using conditional SQL UPDATE
   * 3. Per-session sliding window request cap using SHA-256 hashed session key
   * Zero raw conversation IDs, IP addresses, prompts, or transcripts are stored.
   */
  async reserveBudgetAndSession(params: {
    requestId: string;
    configRow: AssistantConfigRow;
    providerMode: 'synthetic_local' | 'workers_ai';
    modelId: string;
    estimatedInputTokens: number;
    maxOutputTokens: number;
    sessionKeyHash: string;
    maxDailyRequestsCap: number;
    maxDailyNeuronsCap: number;
    maxSessionRequestsCap: number;
    sessionWindowSecondsCap: number;
    nowIso?: string;
  }): Promise<BudgetReservationResult> {
    const nowIso = params.nowIso ?? new Date().toISOString();
    const dayBucket = nowIso.slice(0, 10);

    if (params.configRow.enabled !== 1 || params.configRow.aiBackendEnabled !== 1) {
      return { allowed: false, reason: 'KILL_SWITCH_ACTIVE' };
    }

    const effectiveDailyRequestsCap = Math.min(
      params.configRow.dailyAiBudgetRequests,
      params.maxDailyRequestsCap
    );
    const effectiveDailyNeuronsCap = Math.min(
      params.configRow.dailyNeuronBudget,
      params.maxDailyNeuronsCap
    );
    const effectiveSessionRequestsCap = Math.min(
      params.configRow.maxSessionAiRequests,
      params.maxSessionRequestsCap
    );
    const effectiveSessionWindowSeconds = Math.min(
      params.configRow.sessionWindowSeconds,
      params.sessionWindowSecondsCap
    );

    const reservedNeurons = calculateWorstCaseReservationNeurons(
      params.modelId,
      params.estimatedInputTokens,
      params.maxOutputTokens
    );

    if (effectiveDailyRequestsCap <= 0 || reservedNeurons > effectiveDailyNeuronsCap) {
      await createAssistantUsageRepository(this.db).incrementAtomicCounters(
        { dayBucket, quotaRejectedDelta: 1 },
        nowIso
      );
      return { allowed: false, reason: 'DAILY_REQUEST_OR_NEURON_EXHAUSTED' };
    }

    // Step 1: Ensure today's daily row exists
    await this.d1
      .prepare(
        `INSERT OR IGNORE INTO assistant_usage_logs (
           day_bucket, ai_request_count, faq_intercept_count, quota_rejected_count,
           neurons_estimated, neurons_reserved, ai_failure_count, ai_timeout_count,
           prompt_injection_blocked_count, tokens_input_estimated, tokens_output_estimated, updated_at
         ) VALUES (?, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, ?)`
      )
      .bind(dayBucket, nowIso)
      .run();

    // Step 2: Atomic conditional daily quota + Neuron reservation
    const dailyReserveResult = await this.d1
      .prepare(
        `UPDATE assistant_usage_logs
         SET ai_request_count = ai_request_count + 1,
             neurons_reserved = neurons_reserved + ?,
             updated_at = ?
         WHERE day_bucket = ?
           AND (ai_request_count + 1) <= ?
           AND (neurons_reserved + ?) <= ?`
      )
      .bind(
        reservedNeurons,
        nowIso,
        dayBucket,
        effectiveDailyRequestsCap,
        reservedNeurons,
        effectiveDailyNeuronsCap
      )
      .run();

    if ((dailyReserveResult.meta.changes ?? 0) !== 1) {
      await createAssistantUsageRepository(this.db).incrementAtomicCounters(
        { dayBucket, quotaRejectedDelta: 1 },
        nowIso
      );
      return { allowed: false, reason: 'DAILY_REQUEST_OR_NEURON_EXHAUSTED' };
    }

    // Step 3: Atomic per-session sliding window enforcement
    const windowExpiresIso = new Date(
      Date.parse(nowIso) + effectiveSessionWindowSeconds * 1_000
    ).toISOString();

    const sessionResult = await this.d1
      .prepare(
        `INSERT INTO assistant_session_windows (
           session_key_hash, ai_request_count, window_started_at, window_expires_at, updated_at
         ) VALUES (?, 1, ?, ?, ?)
         ON CONFLICT(session_key_hash) DO UPDATE SET
           ai_request_count = CASE
             WHEN assistant_session_windows.window_expires_at <= excluded.window_started_at THEN 1
             ELSE assistant_session_windows.ai_request_count + 1
           END,
           window_started_at = CASE
             WHEN assistant_session_windows.window_expires_at <= excluded.window_started_at THEN excluded.window_started_at
             ELSE assistant_session_windows.window_started_at
           END,
           window_expires_at = CASE
             WHEN assistant_session_windows.window_expires_at <= excluded.window_started_at THEN excluded.window_expires_at
             ELSE assistant_session_windows.window_expires_at
           END,
           updated_at = excluded.updated_at
         WHERE assistant_session_windows.window_expires_at <= excluded.window_started_at
            OR (assistant_session_windows.ai_request_count + 1) <= ?`
      )
      .bind(
        params.sessionKeyHash,
        nowIso,
        windowExpiresIso,
        nowIso,
        effectiveSessionRequestsCap
      )
      .run();

    if ((sessionResult.meta.changes ?? 0) !== 1) {
      // Roll back the daily request/neuron reservation since session cap blocked invocation
      await this.d1
        .prepare(
          `UPDATE assistant_usage_logs
           SET ai_request_count = MAX(0, ai_request_count - 1),
               neurons_reserved = MAX(0, neurons_reserved - ?),
               quota_rejected_count = quota_rejected_count + 1,
               updated_at = ?
           WHERE day_bucket = ?`
        )
        .bind(reservedNeurons, nowIso, dayBucket)
        .run();

      return { allowed: false, reason: 'SESSION_QUOTA_EXHAUSTED' };
    }

    // Step 4: Record reservation ledger row (zero chat content)
    await this.d1
      .prepare(
        `INSERT INTO assistant_budget_reservations (
           request_id, day_bucket, provider_mode, model_id, reserved_requests,
           reserved_neurons, status, created_at
         ) VALUES (?, ?, ?, ?, 1, ?, 'reserved', ?)`
      )
      .bind(
        params.requestId,
        dayBucket,
        params.providerMode,
        params.modelId,
        reservedNeurons,
        nowIso
      )
      .run();

    return {
      allowed: true,
      ticket: {
        requestId: params.requestId,
        dayBucket,
        sessionKeyHash: params.sessionKeyHash,
        providerMode: params.providerMode,
        modelId: params.modelId,
        reservedNeurons,
      },
    };
  }

  /**
   * Reconciles estimated actual Neurons on successful AI completion.
   * Reclaims unused reservation margin while counting actual consumed Neurons.
   */
  async settleSuccess(params: {
    ticket: BudgetReservationTicket;
    actualNeurons: number;
    inputTokensEstimated: number;
    outputTokensEstimated: number;
    nowIso?: string;
  }): Promise<void> {
    const nowIso = params.nowIso ?? new Date().toISOString();
    const boundedActual = Math.max(1, Math.min(params.actualNeurons, params.ticket.reservedNeurons * 2));
    const delta = boundedActual - params.ticket.reservedNeurons;

    await this.d1.batch([
      this.d1
        .prepare(
          `UPDATE assistant_budget_reservations
           SET status = 'settled',
               actual_neurons = ?,
               input_tokens_estimated = ?,
               output_tokens_estimated = ?,
               settled_at = ?
           WHERE request_id = ? AND status = 'reserved'`
        )
        .bind(
          boundedActual,
          params.inputTokensEstimated,
          params.outputTokensEstimated,
          nowIso,
          params.ticket.requestId
        ),
      this.d1
        .prepare(
          `UPDATE assistant_usage_logs
           SET neurons_reserved = MAX(0, neurons_reserved + ?),
               neurons_estimated = neurons_estimated + ?,
               tokens_input_estimated = tokens_input_estimated + ?,
               tokens_output_estimated = tokens_output_estimated + ?,
               updated_at = ?
           WHERE day_bucket = ?`
        )
        .bind(
          delta,
          boundedActual,
          params.inputTokensEstimated,
          params.outputTokensEstimated,
          nowIso,
          params.ticket.dayBucket
        ),
    ]);
  }

  /**
   * Conservative settlement on provider timeout or failure:
   * Retains full reserved worst-case Neurons against the daily cap so timeouts/retries
   * cannot exhaust free-tier allocations undetected.
   */
  async settleTimeoutOrFailure(params: {
    ticket: BudgetReservationTicket;
    outcome: 'timed_out' | 'failed';
    failureCode: string;
    nowIso?: string;
  }): Promise<void> {
    const nowIso = params.nowIso ?? new Date().toISOString();
    const timeoutDelta = params.outcome === 'timed_out' ? 1 : 0;
    const failureDelta = params.outcome === 'failed' ? 1 : 0;

    await this.d1.batch([
      this.d1
        .prepare(
          `UPDATE assistant_budget_reservations
           SET status = ?,
               actual_neurons = ?,
               failure_code = ?,
               settled_at = ?
           WHERE request_id = ? AND status = 'reserved'`
        )
        .bind(
          params.outcome,
          params.ticket.reservedNeurons,
          params.failureCode.slice(0, 64),
          nowIso,
          params.ticket.requestId
        ),
      this.d1
        .prepare(
          `UPDATE assistant_usage_logs
           SET neurons_estimated = neurons_estimated + ?,
               ai_timeout_count = ai_timeout_count + ?,
               ai_failure_count = ai_failure_count + ?,
               updated_at = ?
           WHERE day_bucket = ?`
        )
        .bind(
          params.ticket.reservedNeurons,
          timeoutDelta,
          failureDelta,
          nowIso,
          params.ticket.dayBucket
        ),
    ]);
  }
}
