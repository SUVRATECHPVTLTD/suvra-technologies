import { ApiError } from '../errors';

const IDEMPOTENCY_KEY_PATTERN = /^[a-zA-Z0-9._-]{8,64}$/;
export const DEFAULT_IDEMPOTENCY_TTL_MS = 10 * 60 * 1_000;
const TRANSIENT_PROVIDER_TOKEN_KEYS = new Set(['turnstileToken', 'cfTurnstileResponse']);

export interface CachedIdempotentResponse {
  status: number;
  bodyText: string;
  contentType: string;
  responseRef?: string;
}

export type IdempotencyRecord =
  | {
      state: 'in_progress';
      fingerprint: string;
      expiresAtMs: number;
    }
  | {
      state: 'completed';
      fingerprint: string;
      expiresAtMs: number;
      response: CachedIdempotentResponse;
    };

export type IdempotencyBeginOutcome =
  | { status: 'acquired' }
  | { status: 'replay'; response: CachedIdempotentResponse }
  | { status: 'in_flight' }
  | { status: 'payload_mismatch' };

export interface IdempotencyBeginInput {
  scopedKey: string;
  operation: string;
  scopeHash: string;
  idempotencyKey: string;
  fingerprint: string;
  ttlMs?: number;
  nowMs?: number;
}

export interface IdempotencyAdapter {
  begin(
    scopedKey: string,
    fingerprint: string,
    ttlMs?: number,
    nowMs?: number,
    metadata?: { operation?: string; scopeHash?: string; idempotencyKey?: string }
  ): Promise<IdempotencyBeginOutcome>;
  complete(
    scopedKey: string,
    fingerprint: string,
    response: CachedIdempotentResponse,
    ttlMs?: number,
    nowMs?: number
  ): Promise<void>;
  release(scopedKey: string, fingerprint: string, reason?: 'failed' | 'aborted'): Promise<void>;
}

export function validateIdempotencyKey(rawKey: string | undefined): string | undefined {
  if (rawKey === undefined) {
    return undefined;
  }
  const trimmed = rawKey.trim();
  if (!IDEMPOTENCY_KEY_PATTERN.test(trimmed)) {
    throw new ApiError(
      400,
      'VALIDATION_ERROR',
      'Idempotency-Key header must be 8-64 URL-safe characters.'
    );
  }
  return trimmed;
}

function canonicalizeBusinessValue(value: unknown, isTopLevel: boolean): unknown {
  if (value === null || typeof value !== 'object') {
    return value;
  }
  if (Array.isArray(value)) {
    return value.map((item) => canonicalizeBusinessValue(item, false));
  }
  const record = value as Record<string, unknown>;
  const sortedKeys = Object.keys(record).sort();
  const out: Record<string, unknown> = {};
  for (const key of sortedKeys) {
    if (isTopLevel && TRANSIENT_PROVIDER_TOKEN_KEYS.has(key)) {
      continue;
    }
    const val = record[key];
    if (val !== undefined) {
      out[key] = canonicalizeBusinessValue(val, false);
    }
  }
  return out;
}

/**
 * Computes a deterministic SHA-256 fingerprint of the business request payload,
 * stripping single-use provider tokens (such as `turnstileToken`) so legitimate
 * retries with omitted or refreshed Turnstile tokens still match cleanly.
 */
export async function computeRequestFingerprint(
  method: string,
  operationOrPath: string,
  rawBodyBytes?: Uint8Array
): Promise<string> {
  let canonicalBodyBytes: Uint8Array = new Uint8Array(0);

  if (!rawBodyBytes || rawBodyBytes.byteLength === 0) {
    canonicalBodyBytes = new Uint8Array(0);
  } else {
    let handledAsJson = false;
    try {
      const decoded = new TextDecoder('utf-8', { fatal: true, ignoreBOM: false }).decode(
        rawBodyBytes
      );
      const parsed = JSON.parse(decoded) as unknown;
      if (parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed)) {
        const canonicalObj = canonicalizeBusinessValue(parsed, true);
        canonicalBodyBytes = new TextEncoder().encode(JSON.stringify(canonicalObj));
        handledAsJson = true;
      } else {
        canonicalBodyBytes = new TextEncoder().encode(JSON.stringify(parsed));
        handledAsJson = true;
      }
    } catch {
      handledAsJson = false;
    }

    if (!handledAsJson) {
      canonicalBodyBytes = rawBodyBytes;
    }
  }

  const prefix = new TextEncoder().encode(`${method.toUpperCase()}:${operationOrPath}:`);
  const combined = new Uint8Array(prefix.byteLength + canonicalBodyBytes.byteLength);
  combined.set(prefix, 0);
  combined.set(canonicalBodyBytes, prefix.byteLength);

  const digest = await crypto.subtle.digest('SHA-256', combined.buffer);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export class InMemoryIdempotencyAdapter implements IdempotencyAdapter {
  private readonly records = new Map<string, IdempotencyRecord>();
  private readonly maxEntries: number;

  constructor(maxEntries = 1_000) {
    this.maxEntries = maxEntries;
  }

  async begin(
    scopedKey: string,
    fingerprint: string,
    ttlMs = DEFAULT_IDEMPOTENCY_TTL_MS,
    nowMs = Date.now()
  ): Promise<IdempotencyBeginOutcome> {
    const existing = this.records.get(scopedKey);
    if (existing && existing.expiresAtMs > nowMs) {
      if (existing.fingerprint !== fingerprint) {
        return { status: 'payload_mismatch' };
      }
      if (existing.state === 'in_progress') {
        return { status: 'in_flight' };
      }
      return { status: 'replay', response: existing.response };
    }

    if (existing && existing.expiresAtMs <= nowMs) {
      this.records.delete(scopedKey);
    }

    if (this.records.size >= this.maxEntries) {
      const oldestKey = this.records.keys().next().value;
      if (oldestKey !== undefined) {
        this.records.delete(oldestKey);
      }
    }

    this.records.set(scopedKey, {
      state: 'in_progress',
      fingerprint,
      expiresAtMs: nowMs + ttlMs,
    });

    return { status: 'acquired' };
  }

  async complete(
    scopedKey: string,
    fingerprint: string,
    response: CachedIdempotentResponse,
    ttlMs = DEFAULT_IDEMPOTENCY_TTL_MS,
    nowMs = Date.now()
  ): Promise<void> {
    const existing = this.records.get(scopedKey);
    if (existing && existing.fingerprint !== fingerprint) {
      return;
    }

    this.records.set(scopedKey, {
      state: 'completed',
      fingerprint,
      expiresAtMs: nowMs + ttlMs,
      response,
    });
  }

  async release(scopedKey: string, fingerprint: string): Promise<void> {
    const existing = this.records.get(scopedKey);
    if (existing && existing.state === 'in_progress' && existing.fingerprint === fingerprint) {
      this.records.delete(scopedKey);
    }
  }

  clear(): void {
    this.records.clear();
  }
}
