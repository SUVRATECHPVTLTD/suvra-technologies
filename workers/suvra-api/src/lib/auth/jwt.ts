import { z } from 'zod';
import { ApiError } from '../errors';
import type { RuntimeConfig } from '../../types/api';

const MAX_JWT_LENGTH = 8_192;
const CLOCK_SKEW_SECONDS = 30;
const JWKS_CACHE_TTL_MS = 5 * 60 * 1_000;
const ALLOWED_ALGS = new Set(['RS256', 'ES256']);

const JwtHeaderSchema = z.object({
  alg: z.string(),
  kid: z.string().min(1).max(128),
  typ: z.string().optional(),
});

const JwtPayloadSchema = z.object({
  iss: z.string().min(1),
  aud: z.union([z.string().min(1), z.array(z.string().min(1)).min(1)]),
  exp: z.number().finite(),
  nbf: z.number().finite().optional(),
  iat: z.number().finite().optional(),
  sub: z.string().optional(),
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

function decodeBase64UrlToBytes(input: string): Uint8Array {
  if (!/^[A-Za-z0-9_-]+$/.test(input)) {
    throw new ApiError(401, 'UNAUTHORIZED', 'Malformed JWT segment encoding.');
  }
  const padded = input + '='.repeat((4 - (input.length % 4)) % 4);
  const base64 = padded.replace(/-/g, '+').replace(/_/g, '/');
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function decodeJsonSegment<T>(segment: string, schema: z.ZodType<T>, label: string): T {
  let rawText: string;
  try {
    const bytes = decodeBase64UrlToBytes(segment);
    rawText = new TextDecoder('utf-8', { fatal: true, ignoreBOM: false }).decode(bytes);
  } catch {
    throw new ApiError(401, 'UNAUTHORIZED', `Invalid ${label} encoding in access token.`);
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    throw new ApiError(401, 'UNAUTHORIZED', `Invalid ${label} JSON in access token.`);
  }

  const result = schema.safeParse(parsed);
  if (!result.success) {
    throw new ApiError(401, 'UNAUTHORIZED', `Access token ${label} failed validation.`);
  }

  return result.data;
}

async function defaultJwksFetcher(jwksUrl: string): Promise<JwksDocument> {
  const parsed = new URL(jwksUrl);
  if (parsed.protocol !== 'https:' || !parsed.hostname.endsWith('.cloudflareaccess.com')) {
    throw new ApiError(500, 'CONFIG_ERROR', 'JWKS endpoint URL violates Cloudflare Access allowlist.');
  }

  const response = await fetch(jwksUrl, {
    method: 'GET',
    headers: { Accept: 'application/json' },
    signal: AbortSignal.timeout(5_000),
  });

  if (!response.ok) {
    throw new ApiError(401, 'UNAUTHORIZED', 'Unable to fetch identity verification keys.');
  }

  const body = (await response.json()) as Partial<JwksDocument>;
  if (!body || !Array.isArray(body.keys)) {
    throw new ApiError(401, 'UNAUTHORIZED', 'Invalid JWKS document returned by identity provider.');
  }

  return { keys: body.keys };
}

async function importVerificationKey(jwk: JwkKeyRecord, alg: string): Promise<CryptoKey> {
  if (alg === 'RS256') {
    if (jwk.kty !== 'RSA') {
      throw new ApiError(401, 'UNAUTHORIZED', 'Signing key type does not match RS256 algorithm.');
    }
    return crypto.subtle.importKey(
      'jwk',
      jwk,
      { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
      false,
      ['verify']
    );
  }

  if (alg === 'ES256') {
    if (jwk.kty !== 'EC' || jwk.crv !== 'P-256') {
      throw new ApiError(401, 'UNAUTHORIZED', 'Signing key curve does not match ES256 algorithm.');
    }
    return crypto.subtle.importKey(
      'jwk',
      jwk,
      { name: 'ECDSA', namedCurve: 'P-256' },
      false,
      ['verify']
    );
  }

  throw new ApiError(401, 'UNAUTHORIZED', 'Unsupported JWT signature algorithm.');
}

async function verifySignatureBytes(
  key: CryptoKey,
  alg: string,
  signatureBytes: Uint8Array,
  signingInputBytes: Uint8Array
): Promise<boolean> {
  const signatureBuffer = new Uint8Array(signatureBytes).buffer;
  const inputBuffer = new Uint8Array(signingInputBytes).buffer;

  if (alg === 'RS256') {
    return crypto.subtle.verify('RSASSA-PKCS1-v1_5', key, signatureBuffer, inputBuffer);
  }
  if (alg === 'ES256') {
    return crypto.subtle.verify(
      { name: 'ECDSA', hash: 'SHA-256' },
      key,
      signatureBuffer,
      inputBuffer
    );
  }
  return false;
}

export function createZeroTrustJwtVerifier(
  jwksFetcher: JwksFetcher = defaultJwksFetcher
): ZeroTrustJwtVerifier {
  const jwksCache = new Map<string, { fetchedAtMs: number; keys: JwkKeyRecord[] }>();

  async function resolveKeyByKid(
    jwksUrl: string,
    kid: string,
    forceRefresh: boolean
  ): Promise<JwkKeyRecord | undefined> {
    const now = Date.now();
    const cached = jwksCache.get(jwksUrl);

    if (!forceRefresh && cached && now - cached.fetchedAtMs < JWKS_CACHE_TTL_MS) {
      const hit = cached.keys.find((k) => k.kid === kid);
      if (hit) {
        return hit;
      }
    }

    const freshDoc = await jwksFetcher(jwksUrl);
    jwksCache.set(jwksUrl, { fetchedAtMs: now, keys: freshDoc.keys });
    return freshDoc.keys.find((k) => k.kid === kid);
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

      const [encodedHeader, encodedPayload, encodedSignature] = parts;
      const header = decodeJsonSegment(encodedHeader, JwtHeaderSchema, 'header');

      if (!ALLOWED_ALGS.has(header.alg)) {
        throw new ApiError(401, 'UNAUTHORIZED', 'Unsupported or disallowed access token algorithm.');
      }

      if (!config.cloudflareAccessTeamDomain || !config.cloudflareAccessAud) {
        throw new ApiError(
          500,
          'CONFIG_ERROR',
          'Zero Trust JWT verifier requires team domain and audience configuration.'
        );
      }

      const jwksUrl = `${config.cloudflareAccessTeamDomain}/cdn-cgi/access/certs`;
      let matchingJwk = await resolveKeyByKid(jwksUrl, header.kid, false);
      if (!matchingJwk) {
        matchingJwk = await resolveKeyByKid(jwksUrl, header.kid, true);
      }

      if (!matchingJwk) {
        throw new ApiError(401, 'UNAUTHORIZED', 'No matching verification key found for access token.');
      }

      if (matchingJwk.alg && matchingJwk.alg !== header.alg) {
        throw new ApiError(401, 'UNAUTHORIZED', 'Verification key algorithm mismatch.');
      }

      const cryptoKey = await importVerificationKey(matchingJwk, header.alg);
      const signatureBytes = decodeBase64UrlToBytes(encodedSignature);
      const signingInputBytes = new TextEncoder().encode(`${encodedHeader}.${encodedPayload}`);

      const signatureValid = await verifySignatureBytes(
        cryptoKey,
        header.alg,
        signatureBytes,
        signingInputBytes
      );

      if (!signatureValid) {
        throw new ApiError(401, 'UNAUTHORIZED', 'Access token cryptographic signature is invalid.');
      }

      const payload = decodeJsonSegment(encodedPayload, JwtPayloadSchema, 'payload');

      if (payload.iss !== config.cloudflareAccessTeamDomain) {
        throw new ApiError(401, 'UNAUTHORIZED', 'Access token issuer mismatch.');
      }

      const audiences = Array.isArray(payload.aud) ? payload.aud : [payload.aud];
      if (!audiences.includes(config.cloudflareAccessAud)) {
        throw new ApiError(401, 'UNAUTHORIZED', 'Access token audience mismatch.');
      }

      if (payload.exp + CLOCK_SKEW_SECONDS <= nowSeconds) {
        throw new ApiError(401, 'UNAUTHORIZED', 'Access token has expired.');
      }

      if (payload.nbf !== undefined && payload.nbf - CLOCK_SKEW_SECONDS > nowSeconds) {
        throw new ApiError(401, 'UNAUTHORIZED', 'Access token is not active yet.');
      }

      return {
        email: payload.email.toLowerCase(),
        iss: payload.iss,
        aud: payload.aud,
        exp: payload.exp,
        ...(payload.sub ? { sub: payload.sub } : {}),
        ...(payload.iat !== undefined ? { iat: payload.iat } : {}),
      };
    },
  };
}
