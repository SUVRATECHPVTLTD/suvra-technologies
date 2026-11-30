import { ApiError } from '../errors';

const IDEMPOTENCY_KEY_PATTERN = /^[a-zA-Z0-9._-]{8,64}$/;
const DEFAULT_IDEMPOTENCY_TTL_MS = 10 * 60 * 1_000;

export interface CachedIdempotentResponse {
  status: number;
  bodyText: string;
  contentType: string;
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

export interface IdempotencyAdapter {
  begin(
    scopedKey: string,
    fingerprint: string,
    ttlMs?: number,
    nowMs?: number
  ): Promise<IdempotencyBeginOutcome>;
  complete(
    scopedKey: string,
    fingerprint: string,
    response: CachedIdempotentResponse,
    ttlMs?: number,
    nowMs?: number
  ): Promise<void>;
  release(scopedKey: string, fingerprint: string): Promise<void>;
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

export async function computeRequestFingerprint(
  method: string,
  pathname: string,
  rawBodyBytes?: Uint8Array
): Promise<string> {
  const prefix = new TextEncoder().encode(`${method.toUpperCase()}:${pathname}:`);
  const body = rawBodyBytes ?? new Uint8Array(0);
  const combined = new Uint8Array(prefix.byteLength + body.byteLength);
  combined.set(prefix, 0);
  combined.set(body, prefix.byteLength);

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
