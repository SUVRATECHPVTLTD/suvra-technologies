export interface RateLimitPolicy {
  routeGroup: string;
  limit: number;
  windowSeconds: number;
}

export interface RateLimitDecision {
  allowed: boolean;
  limit: number;
  remaining: number;
  resetEpochSeconds: number;
  retryAfterSeconds: number;
}

export interface RateLimiterAdapter {
  consume(key: string, policy: RateLimitPolicy, nowMs?: number): Promise<RateLimitDecision>;
}

export const RATE_LIMIT_POLICIES = {
  health: { routeGroup: 'health', limit: 60, windowSeconds: 60 },
  publicContent: { routeGroup: 'public_content', limit: 120, windowSeconds: 60 },
  securityCheck: { routeGroup: 'security_check', limit: 10, windowSeconds: 60 },
  enquiry: { routeGroup: 'enquiry', limit: 5, windowSeconds: 900 },
  chat: { routeGroup: 'chat', limit: 10, windowSeconds: 600 },
  admin: { routeGroup: 'admin', limit: 300, windowSeconds: 60 },
} as const satisfies Record<string, RateLimitPolicy>;

function toHex(bytes: ArrayBuffer): string {
  return Array.from(new Uint8Array(bytes))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export function extractClientIp(headers: Headers): string {
  const cfIp = headers.get('CF-Connecting-IP')?.trim();
  if (cfIp) {
    return cfIp;
  }
  const forwarded = headers.get('X-Forwarded-For')?.split(',')[0]?.trim();
  if (forwarded) {
    return forwarded;
  }
  return 'unknown-client';
}

/**
 * Computes a one-way daily-salted SHA-256 IP digest so raw IP addresses are never logged or stored.
 */
export async function deriveClientIpHash(
  rawIp: string,
  salt: string,
  dayBucket = new Date().toISOString().slice(0, 10)
): Promise<string> {
  const payload = new TextEncoder().encode(`${rawIp}|${salt}|${dayBucket}`);
  const digest = await crypto.subtle.digest('SHA-256', payload);
  return toHex(digest);
}

export class InMemorySlidingWindowRateLimiter implements RateLimiterAdapter {
  private readonly buckets = new Map<string, number[]>();
  private readonly maxKeys: number;

  constructor(maxKeys = 2_000) {
    this.maxKeys = maxKeys;
  }

  async consume(
    key: string,
    policy: RateLimitPolicy,
    nowMs = Date.now()
  ): Promise<RateLimitDecision> {
    const windowMs = policy.windowSeconds * 1_000;
    const cutoffMs = nowMs - windowMs;

    const existing = this.buckets.get(key) ?? [];
    const active = existing.filter((ts) => ts > cutoffMs);

    if (active.length >= policy.limit) {
      const oldestActiveMs = active[0] ?? nowMs;
      const resetMs = oldestActiveMs + windowMs;
      const retryAfterSeconds = Math.max(1, Math.ceil((resetMs - nowMs) / 1_000));

      this.buckets.set(key, active);
      return {
        allowed: false,
        limit: policy.limit,
        remaining: 0,
        resetEpochSeconds: Math.ceil(resetMs / 1_000),
        retryAfterSeconds,
      };
    }

    if (!this.buckets.has(key) && this.buckets.size >= this.maxKeys) {
      const oldestKey = this.buckets.keys().next().value;
      if (oldestKey !== undefined) {
        this.buckets.delete(oldestKey);
      }
    }

    active.push(nowMs);
    this.buckets.set(key, active);

    const oldestAfterPushMs = active[0] ?? nowMs;
    const resetMs = oldestAfterPushMs + windowMs;

    return {
      allowed: true,
      limit: policy.limit,
      remaining: Math.max(0, policy.limit - active.length),
      resetEpochSeconds: Math.ceil(resetMs / 1_000),
      retryAfterSeconds: 0,
    };
  }

  clear(): void {
    this.buckets.clear();
  }
}

/**
 * Contract wrapper for Cloudflare native Rate Limiting binding (`env.RATE_LIMITER`) or D1 backing in B03+.
 */
export interface CloudflareRateLimitBinding {
  limit(options: { key: string }): Promise<{ success: boolean }>;
}

export class CloudflareBindingRateLimiter implements RateLimiterAdapter {
  private readonly binding: CloudflareRateLimitBinding;

  constructor(binding: CloudflareRateLimitBinding) {
    this.binding = binding;
  }

  async consume(
    key: string,
    policy: RateLimitPolicy,
    nowMs = Date.now()
  ): Promise<RateLimitDecision> {
    const outcome = await this.binding.limit({ key });
    const resetEpochSeconds = Math.ceil((nowMs + policy.windowSeconds * 1_000) / 1_000);
    if (!outcome.success) {
      return {
        allowed: false,
        limit: policy.limit,
        remaining: 0,
        resetEpochSeconds,
        retryAfterSeconds: policy.windowSeconds,
      };
    }

    return {
      allowed: true,
      limit: policy.limit,
      remaining: Math.max(0, policy.limit - 1),
      resetEpochSeconds,
      retryAfterSeconds: 0,
    };
  }
}
