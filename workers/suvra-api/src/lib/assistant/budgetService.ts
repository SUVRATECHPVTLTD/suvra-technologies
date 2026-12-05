import type { SuvraDatabase } from '../../db/client';
import {
  ASSISTANT_DEFAULT_MAX_CONCURRENT_AI,
  ASSISTANT_HARD_MAX_NEURONS_PER_DAY,
  ASSISTANT_HARD_MAX_REQUESTS_PER_DAY,
  ASSISTANT_SINGLETON_ID,
} from '../../db/constants';
import { createAssistantUsageRepository } from '../../db/repositories/assistantUsageRepository';
import type { AssistantConfigRow } from '../../db/types';
import { calculateWorstCaseReservationNeurons, resolveModelSpecStrict } from './models';

export const DEFAULT_CONCURRENCY_LEASE_BUFFER_MS = 30_000;
export const DEFAULT_CIRCUIT_BREAKER_FAILURE_THRESHOLD = 3;
export const DEFAULT_CIRCUIT_BREAKER_COOLDOWN_MS = 60_000;
export const ANONYMOUS_CHAT_COOKIE_NAME = 'suvra_chat_sid';

export interface BudgetReservationTicket {
  requestId: string;
  dayBucket: string;
  sessionKeyHash: string;
  configVersion: number;
  providerMode: 'synthetic_local' | 'workers_ai';
  modelId: string;
  reservedNeurons: number;
  leaseExpiresAt: string;
  wasHalfOpenProbe: boolean;
}

export type BudgetReservationRejectionReason =
  | 'DAILY_REQUEST_OR_NEURON_EXHAUSTED'
  | 'SESSION_QUOTA_EXHAUSTED'
  | 'CONCURRENCY_LIMIT_EXCEEDED'
  | 'KILL_SWITCH_ACTIVE'
  | 'CONFIG_VERSION_CONFLICT'
  | 'CIRCUIT_BREAKER_OPEN'
  | 'UNKNOWN_MODEL';

export type BudgetReservationResult =
  | { allowed: true; ticket: BudgetReservationTicket; reclaimedExpiredLeases: number }
  | { allowed: false; reason: BudgetReservationRejectionReason; reclaimedExpiredLeases: number };

function toHex(bytes: ArrayBuffer): string {
  return Array.from(new Uint8Array(bytes))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

function constantTimeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

async function computeHmacHex(secret: string, data: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const sig = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(data));
  return toHex(sig);
}

/**
 * Issues a server-signed anonymous cookie value (`sid.exp.sig`) containing zero PII.
 */
export async function issueAnonymousSessionCookieToken(
  secret: string,
  ttlSeconds = 86_400,
  nowMs = Date.now()
): Promise<string> {
  const sid = crypto.randomUUID().replace(/-/g, '');
  const exp = Math.floor(nowMs / 1000) + ttlSeconds;
  const payload = `${sid}.${exp}`;
  const sig = await computeHmacHex(secret, `suvra-chat-sid|${payload}`);
  return `${payload}.${sig}`;
}

export async function verifyAnonymousSessionCookieToken(
  rawToken: string | undefined,
  secret: string,
  nowMs = Date.now()
): Promise<string | null> {
  if (!rawToken || rawToken.length > 256) {
    return null;
  }
  const parts = rawToken.split('.');
  if (parts.length !== 3) {
    return null;
  }
  const [sid, expStr, providedSig] = parts;
  if (!sid || !expStr || !providedSig || !/^[a-f0-9]{32}$/.test(sid) || !/^\d+$/.test(expStr)) {
    return null;
  }
  const exp = Number.parseInt(expStr, 10);
  if (exp < Math.floor(nowMs / 1000)) {
    return null;
  }
  const expectedSig = await computeHmacHex(secret, `suvra-chat-sid|${sid}.${expStr}`);
  return constantTimeEqual(providedSig, expectedSig) ? sid : null;
}

export function extractCookieValue(cookieHeader: string | undefined, name: string): string | undefined {
  if (!cookieHeader) return undefined;
  for (const part of cookieHeader.split(';')) {
    const trimmed = part.trim();
    const eqIndex = trimmed.indexOf('=');
    if (eqIndex <= 0) continue;
    const key = trimmed.slice(0, eqIndex).trim();
    if (key === name) {
      return trimmed.slice(eqIndex + 1).trim();
    }
  }
  return undefined;
}

/**
 * Derives session quota hash strictly from server-verified identity (`ipHash` when available,
 * otherwise a server-signed anonymous cookie ID or shared no-ip fallback bucket).
 * NEVER incorporates caller-supplied `conversationId` or spoofable request body fields.
 */
export async function deriveSessionKeyHash(params: {
  ipHash: string | null;
  verifiedCookieSid?: string | null;
  ipHashSalt: string;
}): Promise<string> {
  const material = params.ipHash
    ? `ip:${params.ipHash}|${params.ipHashSalt}`
    : params.verifiedCookieSid
      ? `sid:${params.verifiedCookieSid}|${params.ipHashSalt}`
      : `anon-no-ip|${params.ipHashSalt}`;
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
   * Atomically enforces inside a single D1 SQLite transaction:
   * 1. Verified model catalog validation
   * 2. Expired concurrency lease reclamation (preserving conservative reserved Neurons)
   *    AND recovery of expired/orphaned `half_open` probe locks back to `open` with cooldown
   * 3. Active kill switch (`enabled === 1 && ai_backend_enabled === 1`) and optimistic `config.version`
   * 4. Persistent `assistant_circuit_breaker` state (closed or cooled-down single half-open probe)
   * 5. Global concurrent AI lease ceiling (`max_concurrent_ai`)
   * 6. Daily request cap (<= 500) AND worst-case daily Neuron ceiling (<= 8,000)
   * 7. Server-bound per-session sliding window request cap
   */
  async reserveBudgetAndSession(params: {
    requestId: string;
    configRow: AssistantConfigRow;
    providerMode: 'synthetic_local' | 'workers_ai';
    modelId: string;
    estimatedInputTokens: number;
    upperBoundInputTokens?: number;
    maxOutputTokens: number;
    sessionKeyHash: string;
    maxDailyRequestsCap: number;
    maxDailyNeuronsCap: number;
    maxConcurrentAiCap: number;
    maxSessionRequestsCap: number;
    sessionWindowSecondsCap: number;
    leaseDurationMs?: number;
    circuitCooldownMs?: number;
    nowIso?: string;
  }): Promise<BudgetReservationResult> {
    const nowIso = params.nowIso ?? new Date().toISOString();
    const nowMs = Date.parse(nowIso);
    const dayBucket = nowIso.slice(0, 10);

    if (params.configRow.enabled !== 1 || params.configRow.aiBackendEnabled !== 1) {
      return { allowed: false, reason: 'KILL_SWITCH_ACTIVE', reclaimedExpiredLeases: 0 };
    }

    const modelSpec = resolveModelSpecStrict(params.modelId);
    if (!modelSpec) {
      return { allowed: false, reason: 'UNKNOWN_MODEL', reclaimedExpiredLeases: 0 };
    }

    const effectiveDailyRequestsCap = Math.min(
      params.configRow.dailyAiBudgetRequests,
      params.maxDailyRequestsCap,
      ASSISTANT_HARD_MAX_REQUESTS_PER_DAY
    );
    const effectiveDailyNeuronsCap = Math.min(
      params.configRow.dailyNeuronBudget,
      params.maxDailyNeuronsCap,
      ASSISTANT_HARD_MAX_NEURONS_PER_DAY
    );
    const effectiveMaxConcurrentAi = Math.min(
      params.configRow.maxConcurrentAi ?? ASSISTANT_DEFAULT_MAX_CONCURRENT_AI,
      params.maxConcurrentAiCap
    );
    const effectiveSessionRequestsCap = Math.min(
      params.configRow.maxSessionAiRequests,
      params.maxSessionRequestsCap
    );
    const effectiveSessionWindowSeconds = Math.min(
      params.configRow.sessionWindowSeconds,
      params.sessionWindowSecondsCap
    );

    const upperBoundTokens = params.upperBoundInputTokens ?? params.estimatedInputTokens;
    const reservedNeurons = calculateWorstCaseReservationNeurons(
      modelSpec.id,
      upperBoundTokens,
      params.maxOutputTokens
    );

    if (effectiveDailyRequestsCap <= 0 || reservedNeurons > effectiveDailyNeuronsCap) {
      await createAssistantUsageRepository(this.db).incrementAtomicCounters(
        { dayBucket, quotaRejectedDelta: 1 },
        nowIso
      );
      return {
        allowed: false,
        reason: 'DAILY_REQUEST_OR_NEURON_EXHAUSTED',
        reclaimedExpiredLeases: 0,
      };
    }

    const leaseDurationMs = Math.max(
      5_000,
      params.leaseDurationMs ?? params.configRow.requestTimeoutMs + DEFAULT_CONCURRENCY_LEASE_BUFFER_MS
    );
    const leaseExpiresIso = new Date(nowMs + leaseDurationMs).toISOString();
    const windowExpiresIso = new Date(nowMs + effectiveSessionWindowSeconds * 1_000).toISOString();
    const cooldownMs = params.circuitCooldownMs ?? DEFAULT_CIRCUIT_BREAKER_COOLDOWN_MS;
    const recoveredOpenUntilIso = new Date(nowMs + cooldownMs).toISOString();

    // Pre-step setup + stale lease reclamation + orphaned/expired half-open probe recovery
    // (Never refunds reserved Neurons since remote AI execution outcome is unknown)
    const setupResults = await this.d1.batch([
      this.d1
        .prepare(
          `INSERT OR IGNORE INTO assistant_usage_logs (
             day_bucket, ai_request_count, faq_intercept_count, quota_rejected_count,
             neurons_estimated, neurons_reserved, neurons_provider_confirmed,
             ai_failure_count, ai_timeout_count, prompt_injection_blocked_count,
             sensitive_data_blocked_count, accounting_overshoot_count,
             tokens_input_estimated, tokens_output_estimated, updated_at
           ) VALUES (?, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, ?)`
        )
        .bind(dayBucket, nowIso),
      this.d1
        .prepare(
          `INSERT OR IGNORE INTO assistant_circuit_breaker (
             id, state, consecutive_failures, overshoot_tripped_count, updated_at
           ) VALUES (?, 'closed', 0, 0, ?)`
        )
        .bind(ASSISTANT_SINGLETON_ID, nowIso),
      this.d1
        .prepare(
          `UPDATE assistant_budget_reservations
           SET status = 'expired_reclaimed',
               lease_released_at = ?,
               failure_code = COALESCE(failure_code, 'LEASE_EXPIRED_RECLAIMED'),
               settled_at = COALESCE(settled_at, ?)
           WHERE status = 'reserved'
             AND lease_expires_at IS NOT NULL
             AND lease_expires_at <= ?`
        )
        .bind(nowIso, nowIso, nowIso),
      this.d1
        .prepare(
          `UPDATE assistant_circuit_breaker
           SET state = 'open',
               consecutive_failures = consecutive_failures + 1,
               last_failure_code = 'HALF_OPEN_PROBE_EXPIRED',
               last_failure_at = ?,
               opened_at = ?,
               opened_until = ?,
               half_open_probe_request_id = NULL,
               updated_at = ?
           WHERE id = ?
             AND state = 'half_open'
             AND (
               half_open_probe_request_id IS NULL
               OR NOT EXISTS (
                 SELECT 1 FROM assistant_budget_reservations r
                 WHERE r.request_id = assistant_circuit_breaker.half_open_probe_request_id
                   AND r.status = 'reserved'
                   AND (r.lease_expires_at IS NULL OR r.lease_expires_at > ?)
               )
             )`
        )
        .bind(
          nowIso,
          nowIso,
          recoveredOpenUntilIso,
          nowIso,
          ASSISTANT_SINGLETON_ID,
          nowIso
        ),
    ]);

    const reclaimedExpiredLeases = setupResults[2]?.meta.changes ?? 0;

    // Single atomic SQLite transaction enforcing config version, breaker, concurrency, daily & session caps together
    const reserveBatch = await this.d1.batch([
      this.d1
        .prepare(
          `INSERT INTO assistant_budget_reservations (
             request_id, day_bucket, session_key_hash, config_version, provider_mode,
             execution_provenance, model_id, reserved_requests, reserved_neurons,
             accounting_discrepancy, status, lease_expires_at, created_at
           )
           SELECT ?, ?, ?, ?, ?, NULL, ?, 1, ?, 0, 'reserved', ?, ?
           WHERE EXISTS (
             SELECT 1 FROM assistant_config c
             WHERE c.id = ?
               AND c.enabled = 1
               AND c.ai_backend_enabled = 1
               AND c.version = ?
               AND c.active_model_id = ?
           )
           AND (
             SELECT CASE
               WHEN cb.state = 'closed' THEN 1
               WHEN cb.state = 'open' AND cb.opened_until IS NOT NULL AND cb.opened_until <= ? THEN 1
               ELSE 0
             END
             FROM assistant_circuit_breaker cb
             WHERE cb.id = ?
           ) = 1
           AND (
             SELECT COUNT(*)
             FROM assistant_budget_reservations r
             WHERE r.status = 'reserved'
               AND (r.lease_expires_at IS NULL OR r.lease_expires_at > ?)
           ) < ?
           AND EXISTS (
             SELECT 1 FROM assistant_usage_logs u
             WHERE u.day_bucket = ?
               AND (u.ai_request_count + 1) <= ?
               AND (u.neurons_reserved + ?) <= ?
           )
           AND (
             COALESCE(
               (
                 SELECT CASE
                   WHEN s.window_expires_at <= ? THEN 0
                   ELSE s.ai_request_count
                 END
                 FROM assistant_session_windows s
                 WHERE s.session_key_hash = ?
               ),
               0
             ) + 1
           ) <= ?`
        )
        .bind(
          params.requestId,
          dayBucket,
          params.sessionKeyHash,
          params.configRow.version,
          params.providerMode,
          modelSpec.id,
          reservedNeurons,
          leaseExpiresIso,
          nowIso,
          ASSISTANT_SINGLETON_ID,
          params.configRow.version,
          modelSpec.id,
          nowIso,
          ASSISTANT_SINGLETON_ID,
          nowIso,
          effectiveMaxConcurrentAi,
          dayBucket,
          effectiveDailyRequestsCap,
          reservedNeurons,
          effectiveDailyNeuronsCap,
          nowIso,
          params.sessionKeyHash,
          effectiveSessionRequestsCap
        ),
      this.d1
        .prepare(
          `UPDATE assistant_usage_logs
           SET ai_request_count = ai_request_count + 1,
               neurons_reserved = neurons_reserved + ?,
               updated_at = ?
           WHERE day_bucket = ?
             AND EXISTS (
               SELECT 1 FROM assistant_budget_reservations
               WHERE request_id = ? AND status = 'reserved'
             )`
        )
        .bind(reservedNeurons, nowIso, dayBucket, params.requestId),
      this.d1
        .prepare(
          `INSERT INTO assistant_session_windows (
             session_key_hash, ai_request_count, window_started_at, window_expires_at, updated_at
           )
           SELECT ?, 1, ?, ?, ?
           WHERE EXISTS (
             SELECT 1 FROM assistant_budget_reservations
             WHERE request_id = ? AND status = 'reserved'
           )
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
             updated_at = excluded.updated_at`
        )
        .bind(params.sessionKeyHash, nowIso, windowExpiresIso, nowIso, params.requestId),
      this.d1
        .prepare(
          `UPDATE assistant_circuit_breaker
           SET state = 'half_open',
               half_open_probe_request_id = ?,
               updated_at = ?
           WHERE id = ?
             AND state = 'open'
             AND opened_until IS NOT NULL
             AND opened_until <= ?
             AND EXISTS (
               SELECT 1 FROM assistant_budget_reservations
               WHERE request_id = ? AND status = 'reserved'
             )`
        )
        .bind(params.requestId, nowIso, ASSISTANT_SINGLETON_ID, nowIso, params.requestId),
    ]);

    if ((reserveBatch[0]?.meta.changes ?? 0) === 1) {
      return {
        allowed: true,
        reclaimedExpiredLeases,
        ticket: {
          requestId: params.requestId,
          dayBucket,
          sessionKeyHash: params.sessionKeyHash,
          configVersion: params.configRow.version,
          providerMode: params.providerMode,
          modelId: modelSpec.id,
          reservedNeurons,
          leaseExpiresAt: leaseExpiresIso,
          wasHalfOpenProbe: (reserveBatch[3]?.meta.changes ?? 0) === 1,
        },
      };
    }

    // Atomic insertion did not match; diagnose exact cause safely with zero leftover mutations
    const [cfgSnap, cbSnap, activeLeaseRow, usageSnap, sessionSnap] = await Promise.all([
      this.d1
        .prepare(
          `SELECT enabled, ai_backend_enabled, version, active_model_id FROM assistant_config WHERE id = ?`
        )
        .bind(ASSISTANT_SINGLETON_ID)
        .first<{
          enabled: number;
          ai_backend_enabled: number;
          version: number;
          active_model_id: string;
        }>(),
      this.d1
        .prepare(`SELECT state, opened_until FROM assistant_circuit_breaker WHERE id = ?`)
        .bind(ASSISTANT_SINGLETON_ID)
        .first<{ state: string; opened_until: string | null }>(),
      this.d1
        .prepare(
          `SELECT COUNT(*) AS active_count
           FROM assistant_budget_reservations
           WHERE status = 'reserved'
             AND (lease_expires_at IS NULL OR lease_expires_at > ?)`
        )
        .bind(nowIso)
        .first<{ active_count: number }>(),
      this.d1
        .prepare(`SELECT ai_request_count, neurons_reserved FROM assistant_usage_logs WHERE day_bucket = ?`)
        .bind(dayBucket)
        .first<{ ai_request_count: number; neurons_reserved: number }>(),
      this.d1
        .prepare(
          `SELECT ai_request_count, window_expires_at FROM assistant_session_windows WHERE session_key_hash = ?`
        )
        .bind(params.sessionKeyHash)
        .first<{ ai_request_count: number; window_expires_at: string }>(),
    ]);

    let reason: BudgetReservationRejectionReason = 'DAILY_REQUEST_OR_NEURON_EXHAUSTED';

    if (!cfgSnap || cfgSnap.enabled !== 1 || cfgSnap.ai_backend_enabled !== 1) {
      reason = 'KILL_SWITCH_ACTIVE';
    } else if (cfgSnap.version !== params.configRow.version || cfgSnap.active_model_id !== modelSpec.id) {
      reason = 'CONFIG_VERSION_CONFLICT';
    } else if (
      cbSnap &&
      (cbSnap.state === 'half_open' ||
        (cbSnap.state === 'open' && (!cbSnap.opened_until || cbSnap.opened_until > nowIso)))
    ) {
      reason = 'CIRCUIT_BREAKER_OPEN';
    } else if ((activeLeaseRow?.active_count ?? 0) >= effectiveMaxConcurrentAi) {
      reason = 'CONCURRENCY_LIMIT_EXCEEDED';
    } else if (
      usageSnap &&
      (usageSnap.ai_request_count + 1 > effectiveDailyRequestsCap ||
        usageSnap.neurons_reserved + reservedNeurons > effectiveDailyNeuronsCap)
    ) {
      reason = 'DAILY_REQUEST_OR_NEURON_EXHAUSTED';
    } else if (
      sessionSnap &&
      sessionSnap.window_expires_at > nowIso &&
      sessionSnap.ai_request_count + 1 > effectiveSessionRequestsCap
    ) {
      reason = 'SESSION_QUOTA_EXHAUSTED';
    }

    if (reason === 'DAILY_REQUEST_OR_NEURON_EXHAUSTED' || reason === 'SESSION_QUOTA_EXHAUSTED') {
      await createAssistantUsageRepository(this.db).incrementAtomicCounters(
        { dayBucket, quotaRejectedDelta: 1 },
        nowIso
      );
    }

    return { allowed: false, reason, reclaimedExpiredLeases };
  }

  /**
   * Re-verifies right before dispatching an AI request:
   * - Active `reserved` reservation status & matching config/model ownership
   * - Unexpired concurrency lease (`lease_expires_at > nowIso`)
   * - Circuit breaker still `closed` or explicitly owned by this active `half_open` probe
   * - Kill-switch (`enabled === 1 && ai_backend_enabled === 1`) and matching `config.version`
   */
  async verifyLivePreDispatchGate(
    ticket: BudgetReservationTicket,
    nowIso = new Date().toISOString()
  ): Promise<boolean> {
    const row = await this.d1
      .prepare(
        `SELECT 1 AS valid
         FROM assistant_config c
         JOIN assistant_budget_reservations r ON r.request_id = ?
         JOIN assistant_circuit_breaker cb ON cb.id = ?
         WHERE c.id = ?
           AND c.enabled = 1
           AND c.ai_backend_enabled = 1
           AND c.version = ?
           AND c.active_model_id = ?
           AND r.status = 'reserved'
           AND r.config_version = ?
           AND r.model_id = ?
           AND (r.lease_expires_at IS NULL OR r.lease_expires_at > ?)
           AND (
             cb.state = 'closed'
             OR (cb.state = 'half_open' AND cb.half_open_probe_request_id = ?)
           )
         LIMIT 1`
      )
      .bind(
        ticket.requestId,
        ASSISTANT_SINGLETON_ID,
        ASSISTANT_SINGLETON_ID,
        ticket.configVersion,
        ticket.modelId,
        ticket.configVersion,
        ticket.modelId,
        nowIso,
        ticket.requestId
      )
      .first<{ valid: number }>();

    return row?.valid === 1;
  }

  /**
   * Safely releases a pre-dispatch reservation cleanly (ONLY before any provider call occurs),
   * refunding daily request/neuron slots idempotently and reverting an aborted half-open probe
   * safely back to `open` (never falsely closing a tripped breaker without provider validation).
   */
  async releasePreDispatch(params: {
    ticket: BudgetReservationTicket;
    reason: string;
    nowIso?: string;
  }): Promise<{ released: boolean }> {
    const nowIso = params.nowIso ?? new Date().toISOString();

    const batch = await this.d1.batch([
      this.d1
        .prepare(
          `UPDATE assistant_budget_reservations
           SET status = 'released',
               failure_code = ?,
               lease_released_at = ?,
               settled_at = ?
           WHERE request_id = ? AND status = 'reserved'`
        )
        .bind(params.reason.slice(0, 64), nowIso, nowIso, params.ticket.requestId),
      this.d1
        .prepare(
          `UPDATE assistant_usage_logs
           SET ai_request_count = MAX(0, ai_request_count - 1),
               neurons_reserved = MAX(0, neurons_reserved - ?),
               updated_at = ?
           WHERE day_bucket = ? AND (SELECT changes()) = 1`
        )
        .bind(params.ticket.reservedNeurons, nowIso, params.ticket.dayBucket),
      this.d1
        .prepare(
          `UPDATE assistant_circuit_breaker
           SET state = CASE
                 WHEN state = 'half_open' AND half_open_probe_request_id = ? THEN 'open'
                 ELSE state
               END,
               half_open_probe_request_id = CASE
                 WHEN half_open_probe_request_id = ? THEN NULL
                 ELSE half_open_probe_request_id
               END,
               updated_at = ?
           WHERE id = ?
             AND half_open_probe_request_id = ?
             AND (SELECT changes()) = 1`
        )
        .bind(
          params.ticket.requestId,
          params.ticket.requestId,
          nowIso,
          ASSISTANT_SINGLETON_ID,
          params.ticket.requestId
        ),
    ]);

    return { released: (batch[0]?.meta.changes ?? 0) === 1 };
  }

  /**
   * Strictly idempotent completion settlement:
   * - Never refunds unused headroom unless `providerConfirmedNeurons !== null`.
   * - Records overshoots cleanly without silent `* 2` clamping and trips the circuit breaker.
   * - Only an authorized active `half_open` probe (`half_open_probe_request_id === ticket.requestId`)
   *   may close an open/half-open circuit; stale concurrent completions never close newer failures.
   * - Chains `(SELECT changes()) = 1` across reservation -> usage -> breaker so duplicate calls
   *   with identical timestamps cannot repeat circuit-breaker mutations.
   */
  async settleSuccess(params: {
    ticket: BudgetReservationTicket;
    estimatedNeurons: number;
    providerConfirmedNeurons: number | null;
    executionProvenance: 'synthetic_local' | 'workers_ai';
    inputTokensEstimated: number;
    outputTokensEstimated: number;
    nowIso?: string;
    circuitCooldownMs?: number;
  }): Promise<{
    settled: boolean;
    overshoot: boolean;
    finalChargedNeurons: number;
    circuitOpened: boolean;
  }> {
    const nowIso = params.nowIso ?? new Date().toISOString();
    const estimated = Math.max(1, Math.trunc(params.estimatedNeurons));
    const confirmed =
      params.providerConfirmedNeurons !== null
        ? Math.max(1, Math.trunc(params.providerConfirmedNeurons))
        : null;

    const overshoot =
      estimated > params.ticket.reservedNeurons ||
      (confirmed !== null && confirmed > params.ticket.reservedNeurons);

    // Only refund unused reservation headroom when exact provider telemetry confirms lower usage
    const finalChargedNeurons =
      confirmed !== null
        ? Math.max(confirmed, overshoot ? Math.max(confirmed, estimated) : confirmed)
        : overshoot
          ? estimated
          : params.ticket.reservedNeurons;

    const reservedDelta = finalChargedNeurons - params.ticket.reservedNeurons;
    const cooldownMs = params.circuitCooldownMs ?? DEFAULT_CIRCUIT_BREAKER_COOLDOWN_MS;
    const openedUntilIso = new Date(Date.parse(nowIso) + cooldownMs).toISOString();

    const breakerStmt = overshoot
      ? this.d1
          .prepare(
            `UPDATE assistant_circuit_breaker
             SET state = 'open',
                 consecutive_failures = consecutive_failures + 1,
                 last_failure_code = 'NEURON_ACCOUNTING_OVERSHOOT',
                 last_failure_at = ?,
                 opened_at = ?,
                 opened_until = ?,
                 half_open_probe_request_id = NULL,
                 overshoot_tripped_count = overshoot_tripped_count + 1,
                 updated_at = ?
             WHERE id = ?
               AND (SELECT changes()) = 1`
          )
          .bind(
            nowIso,
            nowIso,
            openedUntilIso,
            nowIso,
            ASSISTANT_SINGLETON_ID
          )
      : this.d1
          .prepare(
            `UPDATE assistant_circuit_breaker
             SET state = CASE
                   WHEN state = 'half_open' AND half_open_probe_request_id = ? THEN 'closed'
                   ELSE state
                 END,
                 consecutive_failures = 0,
                 half_open_probe_request_id = CASE
                   WHEN state = 'half_open' AND half_open_probe_request_id = ? THEN NULL
                   ELSE half_open_probe_request_id
                 END,
                 updated_at = ?
             WHERE id = ?
               AND (SELECT changes()) = 1
               AND (
                 (state = 'half_open' AND half_open_probe_request_id = ?)
                 OR (
                   state = 'closed'
                   AND consecutive_failures > 0
                   AND (
                     last_failure_at IS NULL
                     OR last_failure_at <= (
                       SELECT created_at FROM assistant_budget_reservations WHERE request_id = ?
                     )
                   )
                 )
               )`
          )
          .bind(
            params.ticket.requestId,
            params.ticket.requestId,
            nowIso,
            ASSISTANT_SINGLETON_ID,
            params.ticket.requestId,
            params.ticket.requestId
          );

    const batch = await this.d1.batch([
      this.d1
        .prepare(
          `UPDATE assistant_budget_reservations
           SET status = 'settled',
               execution_provenance = ?,
               estimated_neurons = ?,
               provider_confirmed_neurons = ?,
               actual_neurons = ?,
               accounting_discrepancy = ?,
               input_tokens_estimated = ?,
               output_tokens_estimated = ?,
               lease_released_at = ?,
               settled_at = ?
           WHERE request_id = ? AND status = 'reserved'`
        )
        .bind(
          params.executionProvenance,
          estimated,
          confirmed,
          finalChargedNeurons,
          overshoot ? 1 : 0,
          params.inputTokensEstimated,
          params.outputTokensEstimated,
          nowIso,
          nowIso,
          params.ticket.requestId
        ),
      this.d1
        .prepare(
          `UPDATE assistant_usage_logs
           SET neurons_reserved = MAX(0, neurons_reserved + ?),
               neurons_estimated = neurons_estimated + ?,
               neurons_provider_confirmed = neurons_provider_confirmed + ?,
               accounting_overshoot_count = accounting_overshoot_count + ?,
               tokens_input_estimated = tokens_input_estimated + ?,
               tokens_output_estimated = tokens_output_estimated + ?,
               updated_at = ?
           WHERE day_bucket = ? AND (SELECT changes()) = 1`
        )
        .bind(
          reservedDelta,
          estimated,
          confirmed ?? 0,
          overshoot ? 1 : 0,
          params.inputTokensEstimated,
          params.outputTokensEstimated,
          nowIso,
          params.ticket.dayBucket
        ),
      breakerStmt,
    ]);

    const settled = (batch[0]?.meta.changes ?? 0) === 1;
    return {
      settled,
      overshoot: settled && overshoot,
      finalChargedNeurons,
      circuitOpened: settled && overshoot,
    };
  }

  /**
   * Idempotent conservative settlement on local application timeout or provider failure:
   * Retains full worst-case reserved Neurons against the daily cap (because remote Workers AI
   * inference may continue asynchronously after a local timeout) and updates persistent breaker
   * strictly once per ticket (even across duplicate calls with identical timestamps).
   */
  async settleTimeoutOrFailure(params: {
    ticket: BudgetReservationTicket;
    outcome: 'timed_out' | 'failed';
    failureCode: string;
    executionProvenance?: 'synthetic_local' | 'workers_ai';
    nowIso?: string;
    failureThreshold?: number;
    circuitCooldownMs?: number;
  }): Promise<{ settled: boolean; circuitOpened: boolean }> {
    const nowIso = params.nowIso ?? new Date().toISOString();
    const timeoutDelta = params.outcome === 'timed_out' ? 1 : 0;
    const failureDelta = params.outcome === 'failed' ? 1 : 0;
    const threshold = params.failureThreshold ?? DEFAULT_CIRCUIT_BREAKER_FAILURE_THRESHOLD;
    const cooldownMs = params.circuitCooldownMs ?? DEFAULT_CIRCUIT_BREAKER_COOLDOWN_MS;
    const openedUntilIso = new Date(Date.parse(nowIso) + cooldownMs).toISOString();

    const batch = await this.d1.batch([
      this.d1
        .prepare(
          `UPDATE assistant_budget_reservations
           SET status = ?,
               execution_provenance = COALESCE(?, execution_provenance),
               estimated_neurons = ?,
               actual_neurons = ?,
               failure_code = ?,
               lease_released_at = ?,
               settled_at = ?
           WHERE request_id = ? AND status = 'reserved'`
        )
        .bind(
          params.outcome,
          params.executionProvenance ?? null,
          params.ticket.reservedNeurons,
          params.ticket.reservedNeurons,
          params.failureCode.slice(0, 64),
          nowIso,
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
           WHERE day_bucket = ? AND (SELECT changes()) = 1`
        )
        .bind(
          params.ticket.reservedNeurons,
          timeoutDelta,
          failureDelta,
          nowIso,
          params.ticket.dayBucket
        ),
      this.d1
        .prepare(
          `UPDATE assistant_circuit_breaker
           SET consecutive_failures = consecutive_failures + 1,
               last_failure_code = ?,
               last_failure_at = ?,
               state = CASE
                 WHEN (state = 'half_open' AND half_open_probe_request_id = ?)
                   OR (consecutive_failures + 1) >= ? THEN 'open'
                 ELSE state
               END,
               opened_at = CASE
                 WHEN (state = 'half_open' AND half_open_probe_request_id = ?)
                   OR (consecutive_failures + 1) >= ? THEN ?
                 ELSE opened_at
               END,
               opened_until = CASE
                 WHEN (state = 'half_open' AND half_open_probe_request_id = ?)
                   OR (consecutive_failures + 1) >= ? THEN ?
                 ELSE opened_until
               END,
               half_open_probe_request_id = CASE
                 WHEN (state = 'half_open' AND half_open_probe_request_id = ?)
                   OR (consecutive_failures + 1) >= ? THEN NULL
                 ELSE half_open_probe_request_id
               END,
               updated_at = ?
           WHERE id = ?
             AND (SELECT changes()) = 1`
        )
        .bind(
          params.failureCode.slice(0, 64),
          nowIso,
          params.ticket.requestId,
          threshold,
          params.ticket.requestId,
          threshold,
          nowIso,
          params.ticket.requestId,
          threshold,
          openedUntilIso,
          params.ticket.requestId,
          threshold,
          nowIso,
          ASSISTANT_SINGLETON_ID
        ),
    ]);

    const settled = (batch[0]?.meta.changes ?? 0) === 1;
    let circuitOpened = false;
    if (settled) {
      const cbRow = await this.d1
        .prepare(`SELECT state, opened_at FROM assistant_circuit_breaker WHERE id = ?`)
        .bind(ASSISTANT_SINGLETON_ID)
        .first<{ state: string; opened_at: string | null }>();
      circuitOpened = cbRow?.state === 'open' && cbRow?.opened_at === nowIso;
    }

    return { settled, circuitOpened };
  }
}
