import { createLocalJWKSet, decodeProtectedHeader, jwtVerify, type JSONWebKeySet } from 'jose';
import { z } from 'zod';
import { ApiError } from '../errors';
import type { RuntimeConfig } from '../../types/api';

const MAX_JWT_LENGTH = 8_192;
const MAX_JWKS_BYTES = 65_536;
const MAX_JWKS_KEYS = 20;
const MAX_CACHED_ISSUERS = 8;
const CLOCK_SKEW_SECONDS = 30;
const JWKS_CACHE_TTL_MS = 5 * 60 * 1_000;
const JWKS_FORCED_REFRESH_COOLDOWN_MS = 10 * 1_000;
const ALLOWED_ALGS = new Set(['RS256', 'ES256']);

const JwtPayloadClaimsSchema = z.object({
  iss: z.string().min(1),
  aud: z.union([z.string().min(1), z.array(z.string().min(1)).min(1)]),
  exp: z.number().finite(),
  nbf: z.number().finite().optional(),
  iat: z.number().finite().optional(),
  sub: z.string().trim().min(1).max(255).optional(),
  email: z.string().trim().email().max(160),
});

export interface JwkKeyRecord extends JsonWebKey {
  kid?: string;
  alg?: string;
  use?: string;
  kty: string;
}

export interface JwksDocument {
  keys: JwkKeyRecord[];
}

export type JwksFetcher = (jwksUrl: string) => Promise<JwksDocument>;

export interface VerifiedJwtClaims {
  email: string;
  sub?: string;
  iss: string;
  aud: string | string[];
  iat?: number;
  exp: number;
}

export interface ZeroTrustJwtVerifier {
  verify(token: string, config: RuntimeConfig, nowSeconds?: number): Promise<VerifiedJwtClaims>;
}

function assertValidJwksUrl(jwksUrl: string): URL {
  let parsed: URL;
  try {
    parsed = new URL(jwksUrl);
  } catch {
    throw new ApiError(500, 'CONFIG_ERROR', 'JWKS endpoint URL is invalid.');
  }

  if (
    parsed.protocol !== 'https:' ||
    !parsed.hostname.endsWith('.cloudflareaccess.com') ||
    parsed.pathname !== '/cdn-cgi/access/certs' ||
    parsed.search !== '' ||
    parsed.hash !== ''
  ) {
    throw new ApiError(500, 'CONFIG_ERROR', 'JWKS endpoint URL violates Cloudflare Access allowlist.');
  }

  return parsed;
}

async function readBoundedResponseText(response: Response, maxBytes: number): Promise<string> {
  const declaredLength = response.headers.get('Content-Length');
  if (declaredLength && /^\d+$/.test(declaredLength.trim())) {
    const length = Number.parseInt(declaredLength.trim(), 10);
    if (length > maxBytes) {
      throw new ApiError(401, 'UNAUTHORIZED', 'JWKS response exceeds maximum allowed size.');
    }
  }

  if (!response.body) {
    return '';
  }

  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let totalBytes = 0;

  while (true) {
    const { done, value } = await reader.read();
    if (done) {
      break;
    }
    if (!value) {
      continue;
    }
    totalBytes += value.byteLength;
    if (totalBytes > maxBytes) {
      await reader.cancel();
      throw new ApiError(401, 'UNAUTHORIZED', 'JWKS response exceeds maximum allowed size.');
    }
    chunks.push(value);
  }

  const combined = new Uint8Array(totalBytes);
  let offset = 0;
  for (const chunk of chunks) {
    combined.set(chunk, offset);
    offset += chunk.byteLength;
  }

  return new TextDecoder('utf-8', { fatal: true, ignoreBOM: false }).decode(combined);
}

export async function defaultJwksFetcher(jwksUrl: string): Promise<JwksDocument> {
  assertValidJwksUrl(jwksUrl);

  let response: Response;
  try {
    response = await fetch(jwksUrl, {
      method: 'GET',
      headers: { Accept: 'application/json' },
      redirect: 'error',
      signal: AbortSignal.timeout(5_000),
    });
  } catch {
    throw new ApiError(401, 'UNAUTHORIZED', 'Unable to fetch identity verification keys.');
  }

  if (response.redirected || !response.ok) {
    throw new ApiError(401, 'UNAUTHORIZED', 'Unable to fetch identity verification keys.');
  }

  let body: Partial<JwksDocument>;
  try {
    const rawText = await readBoundedResponseText(response, MAX_JWKS_BYTES);
    body = JSON.parse(rawText) as Partial<JwksDocument>;
  } catch (err) {
    if (err instanceof ApiError) {
      throw err;
    }
    throw new ApiError(401, 'UNAUTHORIZED', 'Invalid JWKS document returned by identity provider.');
  }

  if (!body || !Array.isArray(body.keys) || body.keys.length === 0 || body.keys.length > MAX_JWKS_KEYS) {
    throw new ApiError(401, 'UNAUTHORIZED', 'Invalid JWKS key set returned by identity provider.');
  }

  return { keys: body.keys };
}

interface CachedJwksEntry {
  fetchedAtMs: number;
  lastForcedRefreshAtMs: number;
  keys: JwkKeyRecord[];
  localJwks: ReturnType<typeof createLocalJWKSet>;
}

export function createZeroTrustJwtVerifier(
  jwksFetcher: JwksFetcher = defaultJwksFetcher
): ZeroTrustJwtVerifier {
  const jwksCache = new Map<string, CachedJwksEntry>();
  const inFlightFetches = new Map<string, Promise<CachedJwksEntry>>();

  async function fetchAndCacheJwks(
    jwksUrl: string,
    isForcedRefresh: boolean,
    nowMs: number
  ): Promise<CachedJwksEntry> {
    const existingFlight = inFlightFetches.get(jwksUrl);
    if (existingFlight) {
      return existingFlight;
    }

    const fetchPromise = (async () => {
      const freshDoc = await jwksFetcher(jwksUrl);
      if (!freshDoc || !Array.isArray(freshDoc.keys) || freshDoc.keys.length > MAX_JWKS_KEYS) {
        throw new ApiError(401, 'UNAUTHORIZED', 'Invalid JWKS document returned by identity provider.');
      }

      if (!jwksCache.has(jwksUrl) && jwksCache.size >= MAX_CACHED_ISSUERS) {
        const oldestKey = jwksCache.keys().next().value;
        if (oldestKey !== undefined) {
          jwksCache.delete(oldestKey);
        }
      }

      const previousEntry = jwksCache.get(jwksUrl);
      const entry: CachedJwksEntry = {
        fetchedAtMs: nowMs,
        lastForcedRefreshAtMs: isForcedRefresh
          ? nowMs
          : (previousEntry?.lastForcedRefreshAtMs ?? 0),
        keys: freshDoc.keys,
        localJwks: createLocalJWKSet({
          keys: freshDoc.keys as unknown as JSONWebKeySet['keys'],
        }),
      };
      jwksCache.set(jwksUrl, entry);
      return entry;
    })().finally(() => {
      inFlightFetches.delete(jwksUrl);
    });

    inFlightFetches.set(jwksUrl, fetchPromise);
    return fetchPromise;
  }

  async function resolveJwksSet(
    jwksUrl: string,
    kid: string,
    nowMs: number
  ): Promise<{ entry: CachedJwksEntry; keyRecord: JwkKeyRecord }> {
    let entry = jwksCache.get(jwksUrl);
    const isExpired = !entry || nowMs - entry.fetchedAtMs >= JWKS_CACHE_TTL_MS;

    if (isExpired) {
      entry = await fetchAndCacheJwks(jwksUrl, false, nowMs);
    }

    let keyRecord = entry!.keys.find((k) => k.kid === kid);
    if (!keyRecord && !isExpired) {
      const cooldownElapsed =
        nowMs - entry!.lastForcedRefreshAtMs >= JWKS_FORCED_REFRESH_COOLDOWN_MS;
      if (cooldownElapsed) {
        entry = await fetchAndCacheJwks(jwksUrl, true, nowMs);
        keyRecord = entry.keys.find((k) => k.kid === kid);
      }
    }

    if (!keyRecord) {
      throw new ApiError(401, 'UNAUTHORIZED', 'No matching verification key found for access token.');
    }

    return { entry: entry!, keyRecord };
  }

  return {
    async verify(
      token: string,
      config: RuntimeConfig,
      nowSeconds = Math.floor(Date.now() / 1_000)
    ): Promise<VerifiedJwtClaims> {
      const trimmed = token.trim();
      if (!trimmed || trimmed.length > MAX_JWT_LENGTH) {
        throw new ApiError(401, 'UNAUTHORIZED', 'Access token is missing or exceeds allowed size.');
      }

      const parts = trimmed.split('.');
      if (parts.length !== 3 || !parts[0] || !parts[1] || !parts[2]) {
        throw new ApiError(401, 'UNAUTHORIZED', 'Malformed access token structure.');
      }

      let protectedHeader: ReturnType<typeof decodeProtectedHeader>;
      try {
        protectedHeader = decodeProtectedHeader(trimmed);
      } catch {
        throw new ApiError(401, 'UNAUTHORIZED', 'Invalid protected header in access token.');
      }

      if (typeof protectedHeader.alg !== 'string' || !ALLOWED_ALGS.has(protectedHeader.alg)) {
        throw new ApiError(401, 'UNAUTHORIZED', 'Unsupported or disallowed access token algorithm.');
      }

      if (
        typeof protectedHeader.kid !== 'string' ||
        protectedHeader.kid.trim().length === 0 ||
        protectedHeader.kid.length > 128
      ) {
        throw new ApiError(401, 'UNAUTHORIZED', 'Access token header is missing a valid key identifier.');
      }

      if (
        protectedHeader.typ !== undefined &&
        (typeof protectedHeader.typ !== 'string' || protectedHeader.typ.toUpperCase() !== 'JWT')
      ) {
        throw new ApiError(401, 'UNAUTHORIZED', 'Unexpected token type in access token header.');
      }

      if (!config.cloudflareAccessTeamDomain || !config.cloudflareAccessAud) {
        throw new ApiError(
          500,
          'CONFIG_ERROR',
          'Zero Trust JWT verifier requires team domain and audience configuration.'
        );
      }

      const jwksUrl = `${config.cloudflareAccessTeamDomain}/cdn-cgi/access/certs`;
      assertValidJwksUrl(jwksUrl);

      const nowMs = nowSeconds * 1_000;
      const { entry, keyRecord } = await resolveJwksSet(jwksUrl, protectedHeader.kid, nowMs);

      if (keyRecord.alg && keyRecord.alg !== protectedHeader.alg) {
        throw new ApiError(401, 'UNAUTHORIZED', 'Verification key algorithm mismatch.');
      }

      let verifiedPayload: unknown;
      try {
        const result = await jwtVerify(trimmed, entry.localJwks, {
          issuer: config.cloudflareAccessTeamDomain,
          audience: config.cloudflareAccessAud,
          algorithms: ['RS256', 'ES256'],
          clockTolerance: CLOCK_SKEW_SECONDS,
          currentDate: new Date(nowMs),
          ...(protectedHeader.typ !== undefined ? { typ: protectedHeader.typ } : {}),
        });
        verifiedPayload = result.payload;
      } catch {
        throw new ApiError(401, 'UNAUTHORIZED', 'Access token verification failed.');
      }

      const parsedClaims = JwtPayloadClaimsSchema.safeParse(verifiedPayload);
      if (!parsedClaims.success) {
        throw new ApiError(401, 'UNAUTHORIZED', 'Access token claims failed validation.');
      }

      const claims = parsedClaims.data;
      return {
        email: claims.email.toLowerCase(),
        iss: claims.iss,
        aud: claims.aud,
        exp: claims.exp,
        ...(claims.sub ? { sub: claims.sub } : {}),
        ...(claims.iat !== undefined ? { iat: claims.iat } : {}),
      };
    },
  };
}
