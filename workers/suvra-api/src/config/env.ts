import { z } from 'zod';
import { ApiError } from '../lib/errors';
import type { AppEnvironment, RuntimeConfig, WorkerBindings } from '../types/api';

const DEFAULT_LOCAL_ORIGINS = ['http://localhost:3000', 'http://127.0.0.1:3000'] as const;
const DEFAULT_LOCAL_PRIVACY_NOTICE_VERSIONS = ['b04-local-test-v1', 'v0.2.0-local-test'] as const;
const DEFAULT_MAX_BODY_BYTES = 65_536;
const MIN_BODY_BYTES = 1_024;
const MAX_ALLOWED_BODY_BYTES = 1_048_576;
let isolateFallbackSalt: string | undefined;

function getIsolateFallbackSalt(): string {
  if (!isolateFallbackSalt) {
    isolateFallbackSalt = crypto.randomUUID();
  }
  return isolateFallbackSalt;
}

const RawEnvSchema = z.object({
  APP_ENV: z.enum(['local', 'staging', 'production']).default('local'),
  APP_NAME: z.string().trim().min(1).max(64).default('suvra-api'),
  APP_VERSION: z.string().trim().min(1).max(40).default('0.5.0-b05'),
  ALLOWED_ORIGINS: z.string().optional(),
  ADMIN_ALLOWED_ORIGINS: z.string().optional(),
  ENABLE_ASSISTANT_AI: z.enum(['true', 'false']).default('false'),
  ENABLE_ENQUIRY_INTAKE: z.enum(['true', 'false']).default('false'),
  ENABLE_PUBLIC_CMS_API: z.enum(['true', 'false']).default('false'),
  ENABLE_PRICING_PUBLICATION: z.enum(['true', 'false']).default('false'),
  ENQUIRY_PROCESSING_BASIS: z.enum(['consent', 'pre_contractual_request']).default('consent'),
  ALLOWED_PRIVACY_NOTICE_VERSIONS: z.string().optional(),
  ENQUIRY_RETENTION_DAYS: z.string().optional(),
  MAX_BODY_BYTES: z.string().optional(),
  ENFORCE_TURNSTILE: z.enum(['true', 'false']).optional(),
  ENABLE_DEV_TURNSTILE_BYPASS: z.enum(['true', 'false']).default('false'),
  TURNSTILE_ALLOWED_HOSTNAMES: z.string().optional(),
  TURNSTILE_SECRET_KEY: z.string().optional(),
  ENFORCE_ZERO_TRUST: z.enum(['true', 'false']).optional(),
  DEV_AUTH_BYPASS: z.enum(['true', 'false']).default('false'),
  DEV_AUTH_EMAIL: z.string().optional(),
  CLOUDFLARE_ACCESS_AUD: z.string().optional(),
  CLOUDFLARE_ACCESS_TEAM_DOMAIN: z.string().optional(),
  ADMIN_OWNER_EMAILS: z.string().optional(),
  ADMIN_EDITOR_EMAILS: z.string().optional(),
  IP_HASH_SALT: z.string().optional(),
});

function parseOriginList(
  rawOrigins: string | undefined,
  appEnv: AppEnvironment,
  options: { allowDefaultLocal: boolean; label: string }
): string[] {
  const trimmed = rawOrigins?.trim() ?? '';

  if (!trimmed) {
    if (options.allowDefaultLocal && appEnv === 'local') {
      return [...DEFAULT_LOCAL_ORIGINS];
    }
    if (!options.allowDefaultLocal) {
      return [];
    }
    throw new ApiError(500, 'CONFIG_ERROR', `${options.label} policy is not configured.`);
  }

  const entries = trimmed
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);

  if (entries.length === 0) {
    throw new ApiError(500, 'CONFIG_ERROR', `${options.label} policy is empty.`);
  }

  const validated: string[] = [];
  for (const entry of entries) {
    if (entry === '*') {
      throw new ApiError(500, 'CONFIG_ERROR', `Wildcard CORS origins are prohibited for ${options.label}.`);
    }

    let parsed: URL;
    try {
      parsed = new URL(entry);
    } catch {
      throw new ApiError(500, 'CONFIG_ERROR', `Invalid origin configured in ${options.label}.`);
    }

    const expectedProtocol = appEnv === 'local' ? /^https?:$/ : /^https:$/;
    if (!expectedProtocol.test(parsed.protocol) || parsed.origin !== entry) {
      throw new ApiError(
        500,
        'CONFIG_ERROR',
        `Configured origin in ${options.label} violates protocol or canonical format.`
      );
    }

    validated.push(parsed.origin);
  }

  return Array.from(new Set(validated));
}

function parseMaxBodyBytes(rawValue: string | undefined): number {
  if (!rawValue || rawValue.trim() === '') {
    return DEFAULT_MAX_BODY_BYTES;
  }

  if (!/^\d+$/.test(rawValue.trim())) {
    throw new ApiError(500, 'CONFIG_ERROR', 'Invalid body size limit configuration.');
  }

  const parsed = Number.parseInt(rawValue.trim(), 10);
  if (parsed < MIN_BODY_BYTES || parsed > MAX_ALLOWED_BODY_BYTES) {
    throw new ApiError(500, 'CONFIG_ERROR', 'Body size limit configuration is out of safe bounds.');
  }

  return parsed;
}

function parseEmailList(raw: string | undefined): string[] {
  if (!raw || !raw.trim()) {
    return [];
  }
  const emailSchema = z.string().trim().email().max(160);
  const emails: string[] = [];
  for (const item of raw.split(',')) {
    const trimmed = item.trim().toLowerCase();
    if (!trimmed) {
      continue;
    }
    const check = emailSchema.safeParse(trimmed);
    if (!check.success) {
      throw new ApiError(500, 'CONFIG_ERROR', 'Invalid admin RBAC email address configured.');
    }
    emails.push(check.data);
  }
  return Array.from(new Set(emails));
}

function parseHostnameList(raw: string | undefined): string[] {
  if (!raw || !raw.trim()) {
    return [];
  }
  const hostPattern = /^[a-z0-9.-]{1,253}$/;
  const hostnames: string[] = [];
  for (const item of raw.split(',')) {
    const normalized = item.trim().toLowerCase();
    if (!normalized) {
      continue;
    }
    if (!hostPattern.test(normalized) || normalized === '*') {
      throw new ApiError(500, 'CONFIG_ERROR', 'Invalid Turnstile allowed hostname configured.');
    }
    hostnames.push(normalized);
  }
  return Array.from(new Set(hostnames));
}

function parsePrivacyNoticeVersions(
  raw: string | undefined,
  appEnv: AppEnvironment
): string[] {
  const trimmed = raw?.trim() ?? '';
  if (!trimmed) {
    return appEnv === 'local' ? [...DEFAULT_LOCAL_PRIVACY_NOTICE_VERSIONS] : [];
  }

  const versionPattern = /^[a-zA-Z0-9._-]{2,40}$/;
  const versions: string[] = [];
  for (const item of trimmed.split(',')) {
    const entry = item.trim();
    if (!entry) {
      continue;
    }
    if (!versionPattern.test(entry)) {
      throw new ApiError(500, 'CONFIG_ERROR', 'Invalid privacy notice version identifier configured.');
    }
    if (appEnv !== 'local' && /(?:draft|local-test)/i.test(entry)) {
      throw new ApiError(
        500,
        'CONFIG_ERROR',
        'Draft or local-test privacy notice versions cannot be configured outside local development.'
      );
    }
    versions.push(entry);
  }
  return Array.from(new Set(versions));
}

function parseRetentionDays(raw: string | undefined): number | undefined {
  const trimmed = raw?.trim() ?? '';
  if (!trimmed) {
    return undefined;
  }
  if (!/^\d+$/.test(trimmed)) {
    throw new ApiError(500, 'CONFIG_ERROR', 'Invalid enquiry retention days configuration.');
  }
  const days = Number.parseInt(trimmed, 10);
  if (days < 1 || days > 3650) {
    throw new ApiError(500, 'CONFIG_ERROR', 'Enquiry retention days configuration is out of safe bounds.');
  }
  return days;
}

function validateAccessTeamDomain(raw: string | undefined): string | undefined {
  const trimmed = raw?.trim();
  if (!trimmed) {
    return undefined;
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed.startsWith('https://') ? trimmed : `https://${trimmed}`);
  } catch {
    throw new ApiError(500, 'CONFIG_ERROR', 'Invalid Cloudflare Access team domain configuration.');
  }

  if (parsed.protocol !== 'https:' || !parsed.hostname.endsWith('.cloudflareaccess.com')) {
    throw new ApiError(
      500,
      'CONFIG_ERROR',
      'Cloudflare Access team domain must use an HTTPS *.cloudflareaccess.com hostname.'
    );
  }

  return parsed.origin;
}

export function validateRuntimeConfig(bindings: WorkerBindings): RuntimeConfig {
  const parsed = RawEnvSchema.safeParse({
    APP_ENV: bindings.APP_ENV,
    APP_NAME: bindings.APP_NAME,
    APP_VERSION: bindings.APP_VERSION,
    ALLOWED_ORIGINS: bindings.ALLOWED_ORIGINS,
    ADMIN_ALLOWED_ORIGINS: bindings.ADMIN_ALLOWED_ORIGINS,
    ENABLE_ASSISTANT_AI: bindings.ENABLE_ASSISTANT_AI,
    ENABLE_ENQUIRY_INTAKE: bindings.ENABLE_ENQUIRY_INTAKE,
    ENABLE_PUBLIC_CMS_API: bindings.ENABLE_PUBLIC_CMS_API,
    ENABLE_PRICING_PUBLICATION: bindings.ENABLE_PRICING_PUBLICATION,
    ENQUIRY_PROCESSING_BASIS: bindings.ENQUIRY_PROCESSING_BASIS,
    ALLOWED_PRIVACY_NOTICE_VERSIONS: bindings.ALLOWED_PRIVACY_NOTICE_VERSIONS,
    ENQUIRY_RETENTION_DAYS: bindings.ENQUIRY_RETENTION_DAYS,
    MAX_BODY_BYTES: bindings.MAX_BODY_BYTES,
    ENFORCE_TURNSTILE: bindings.ENFORCE_TURNSTILE,
    ENABLE_DEV_TURNSTILE_BYPASS: bindings.ENABLE_DEV_TURNSTILE_BYPASS,
    TURNSTILE_ALLOWED_HOSTNAMES: bindings.TURNSTILE_ALLOWED_HOSTNAMES,
    TURNSTILE_SECRET_KEY: bindings.TURNSTILE_SECRET_KEY,
    ENFORCE_ZERO_TRUST: bindings.ENFORCE_ZERO_TRUST,
    DEV_AUTH_BYPASS: bindings.DEV_AUTH_BYPASS,
    DEV_AUTH_EMAIL: bindings.DEV_AUTH_EMAIL,
    CLOUDFLARE_ACCESS_AUD: bindings.CLOUDFLARE_ACCESS_AUD,
    CLOUDFLARE_ACCESS_TEAM_DOMAIN: bindings.CLOUDFLARE_ACCESS_TEAM_DOMAIN,
    ADMIN_OWNER_EMAILS: bindings.ADMIN_OWNER_EMAILS,
    ADMIN_EDITOR_EMAILS: bindings.ADMIN_EDITOR_EMAILS,
    IP_HASH_SALT: bindings.IP_HASH_SALT,
  });

  if (!parsed.success) {
    throw new ApiError(500, 'CONFIG_ERROR', 'Backend runtime configuration validation failed.');
  }

  const data = parsed.data;
  const appEnv: AppEnvironment = data.APP_ENV;
  const isNonLocal = appEnv !== 'local';

  if (data.ENABLE_ASSISTANT_AI === 'true') {
    throw new ApiError(
      500,
      'CONFIG_ERROR',
      'Live AI mode cannot be enabled before Workers AI bindings and compliance gates are provisioned.'
    );
  }

  if (isNonLocal && data.DEV_AUTH_BYPASS === 'true') {
    throw new ApiError(
      500,
      'CONFIG_ERROR',
      'Development authentication bypass is strictly prohibited outside local development.'
    );
  }

  if (isNonLocal && data.ENABLE_DEV_TURNSTILE_BYPASS === 'true') {
    throw new ApiError(
      500,
      'CONFIG_ERROR',
      'Development Turnstile bypass is strictly prohibited outside local development.'
    );
  }

  const allowedOrigins = parseOriginList(data.ALLOWED_ORIGINS, appEnv, {
    allowDefaultLocal: true,
    label: 'Public origin',
  });

  const adminAllowedOrigins =
    data.ADMIN_ALLOWED_ORIGINS && data.ADMIN_ALLOWED_ORIGINS.trim() !== ''
      ? parseOriginList(data.ADMIN_ALLOWED_ORIGINS, appEnv, {
          allowDefaultLocal: false,
          label: 'Admin origin',
        })
      : appEnv === 'local'
        ? [...DEFAULT_LOCAL_ORIGINS]
        : [];

  const maxBodyBytes = parseMaxBodyBytes(data.MAX_BODY_BYTES);
  const enableEnquiryIntake = data.ENABLE_ENQUIRY_INTAKE === 'true';
  const enablePublicCmsApi = data.ENABLE_PUBLIC_CMS_API === 'true';
  const enablePricingPublication = data.ENABLE_PRICING_PUBLICATION === 'true';
  const enquiryProcessingBasis = data.ENQUIRY_PROCESSING_BASIS;
  const allowedPrivacyNoticeVersions = parsePrivacyNoticeVersions(
    data.ALLOWED_PRIVACY_NOTICE_VERSIONS,
    appEnv
  );
  const enquiryRetentionDays = parseRetentionDays(data.ENQUIRY_RETENTION_DAYS);

  const enforceTurnstile =
    data.ENFORCE_TURNSTILE !== undefined ? data.ENFORCE_TURNSTILE === 'true' : isNonLocal;
  const enforceZeroTrust =
    data.ENFORCE_ZERO_TRUST !== undefined ? data.ENFORCE_ZERO_TRUST === 'true' : isNonLocal;

  const turnstileAllowedHostnames = parseHostnameList(data.TURNSTILE_ALLOWED_HOSTNAMES);
  const turnstileSecretKey = data.TURNSTILE_SECRET_KEY?.trim() || undefined;
  const cloudflareAccessAud = data.CLOUDFLARE_ACCESS_AUD?.trim() || undefined;
  const cloudflareAccessTeamDomain = validateAccessTeamDomain(data.CLOUDFLARE_ACCESS_TEAM_DOMAIN);
  const adminOwnerEmails = parseEmailList(data.ADMIN_OWNER_EMAILS);
  const adminEditorEmails = parseEmailList(data.ADMIN_EDITOR_EMAILS);
  const devAuthEmail = data.DEV_AUTH_EMAIL?.trim().toLowerCase() || undefined;

  if (devAuthEmail && !z.string().email().safeParse(devAuthEmail).success) {
    throw new ApiError(500, 'CONFIG_ERROR', 'Invalid local development auth email configuration.');
  }

  if (isNonLocal && enforceTurnstile) {
    if (!turnstileSecretKey || turnstileAllowedHostnames.length === 0) {
      throw new ApiError(
        500,
        'CONFIG_ERROR',
        'Turnstile secret key and allowed hostnames are required in staging and production.'
      );
    }
  }

  if (isNonLocal && enforceZeroTrust) {
    if (!cloudflareAccessAud || !cloudflareAccessTeamDomain || adminOwnerEmails.length === 0) {
      throw new ApiError(
        500,
        'CONFIG_ERROR',
        'Zero Trust audience, team domain, and owner RBAC allowlist are required in staging and production.'
      );
    }
  }

  if (isNonLocal && enableEnquiryIntake) {
    if (!enforceTurnstile || !enforceZeroTrust) {
      throw new ApiError(
        500,
        'CONFIG_ERROR',
        'Enquiry intake cannot be enabled without Turnstile and Zero Trust enforcement.'
      );
    }
    if (allowedPrivacyNoticeVersions.length === 0 || enquiryRetentionDays === undefined) {
      throw new ApiError(
        500,
        'CONFIG_ERROR',
        'Approved privacy notice versions and explicit retention configuration are required before enabling intake outside local development.'
      );
    }
  }

  if (isNonLocal && (enablePublicCmsApi || enablePricingPublication) && !enforceZeroTrust) {
    throw new ApiError(
      500,
      'CONFIG_ERROR',
      'Public CMS or pricing publication cannot be enabled outside local development without Zero Trust protection.'
    );
  }

  const rawSalt = data.IP_HASH_SALT?.trim();
  if (rawSalt !== undefined && rawSalt.length > 0 && rawSalt.length < 16) {
    throw new ApiError(500, 'CONFIG_ERROR', 'Configured client IP hashing salt must be at least 16 characters.');
  }
  const ipHashSalt =
    rawSalt && rawSalt.length >= 16
      ? rawSalt
      : appEnv === 'local'
        ? 'suvra-local-dev-salt-only'
        : getIsolateFallbackSalt();

  return {
    appEnv,
    appName: data.APP_NAME,
    appVersion: data.APP_VERSION,
    allowedOrigins,
    adminAllowedOrigins,
    enableAssistantAi: false,
    enableEnquiryIntake,
    enablePublicCmsApi,
    enablePricingPublication,
    enquiryProcessingBasis,
    allowedPrivacyNoticeVersions,
    ...(enquiryRetentionDays !== undefined ? { enquiryRetentionDays } : {}),
    maxBodyBytes,
    enforceTurnstile,
    enableDevTurnstileBypass: !isNonLocal && data.ENABLE_DEV_TURNSTILE_BYPASS === 'true',
    turnstileAllowedHostnames,
    ...(turnstileSecretKey ? { turnstileSecretKey } : {}),
    enforceZeroTrust,
    devAuthBypass: !isNonLocal && data.DEV_AUTH_BYPASS === 'true',
    ...(devAuthEmail ? { devAuthEmail } : {}),
    ...(cloudflareAccessAud ? { cloudflareAccessAud } : {}),
    ...(cloudflareAccessTeamDomain ? { cloudflareAccessTeamDomain } : {}),
    adminOwnerEmails,
    adminEditorEmails,
    ipHashSalt,
  };
}
