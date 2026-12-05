import { z } from 'zod';
import { ApiError } from '../lib/errors';
import type { AppEnvironment, RuntimeConfig, WorkerBindings } from '../types/api';

const DEFAULT_LOCAL_ORIGINS = ['http://localhost:3000', 'http://127.0.0.1:3000'] as const;
const DEFAULT_LOCAL_PRIVACY_NOTICE_VERSIONS = ['b04-local-test-v1', 'v0.2.0-local-test'] as const;
const DEFAULT_MAX_BODY_BYTES = 65_536;
const MIN_BODY_BYTES = 1_024;
const MAX_ALLOWED_BODY_BYTES = 1_048_576;
const DEFAULT_MAX_IMAGE_UPLOAD_BYTES = 5_242_880;
const DEFAULT_MAX_PRIVATE_DOC_BYTES = 10_485_760;
const DEFAULT_MAX_PUBLIC_MEDIA_BUCKET_BYTES = 1_073_741_824;
const DEFAULT_MAX_PRIVATE_ATTACHMENTS_BUCKET_BYTES = 2_147_483_648;
const DEFAULT_MAX_PENDING_MEDIA_UPLOADS = 20;
const DEFAULT_MEDIA_UPLOAD_TOKEN_TTL_SECONDS = 120;
const DEFAULT_MEDIA_DOWNLOAD_TOKEN_TTL_SECONDS = 60;
let isolateFallbackSalt: string | undefined;
let isolateFallbackMediaSecret: string | undefined;

function getIsolateFallbackSalt(): string {
  if (!isolateFallbackSalt) {
    isolateFallbackSalt = crypto.randomUUID();
  }
  return isolateFallbackSalt;
}

function getIsolateFallbackMediaSecret(): string {
  if (!isolateFallbackMediaSecret) {
    isolateFallbackMediaSecret = `${crypto.randomUUID()}-${crypto.randomUUID()}`;
  }
  return isolateFallbackMediaSecret;
}

const DEFAULT_ASSISTANT_AI_MODEL = '@cf/meta/llama-3.1-8b-instruct-fp8-fast';
const DEFAULT_ASSISTANT_MAX_DAILY_REQUESTS = 500;
const DEFAULT_ASSISTANT_MAX_DAILY_NEURONS = 8_000;
const DEFAULT_ASSISTANT_MAX_CONCURRENT_AI = 5;
const DEFAULT_ASSISTANT_MAX_SESSION_REQUESTS = 10;
const DEFAULT_ASSISTANT_SESSION_WINDOW_SECONDS = 600;
const DEFAULT_ASSISTANT_REQUEST_TIMEOUT_MS = 12_000;
const DEFAULT_ASSISTANT_MAX_INPUT_CHARS = 500;
const DEFAULT_ASSISTANT_MAX_OUTPUT_TOKENS = 450;
const DEFAULT_ASSISTANT_MAX_CONTEXT_TURNS = 4;

const RawEnvSchema = z.object({
  APP_ENV: z.enum(['local', 'staging', 'production']).default('local'),
  APP_NAME: z.string().trim().min(1).max(64).default('suvra-api'),
  APP_VERSION: z.string().trim().min(1).max(40).default('0.7.0-b07'),
  ALLOWED_ORIGINS: z.string().optional(),
  ADMIN_ALLOWED_ORIGINS: z.string().optional(),
  ENABLE_ASSISTANT_AI: z.enum(['true', 'false']).default('false'),
  ASSISTANT_PROVIDER_MODE: z.enum(['disabled', 'synthetic_local', 'workers_ai']).optional(),
  ASSISTANT_AI_MODEL: z.string().trim().min(1).max(160).optional(),
  ASSISTANT_MAX_DAILY_REQUESTS: z.string().optional(),
  ASSISTANT_MAX_DAILY_NEURONS: z.string().optional(),
  ASSISTANT_MAX_CONCURRENT_AI: z.string().optional(),
  ASSISTANT_MAX_SESSION_REQUESTS: z.string().optional(),
  ASSISTANT_SESSION_WINDOW_SECONDS: z.string().optional(),
  ASSISTANT_REQUEST_TIMEOUT_MS: z.string().optional(),
  ASSISTANT_MAX_INPUT_CHARS: z.string().optional(),
  ASSISTANT_MAX_OUTPUT_TOKENS: z.string().optional(),
  ASSISTANT_MAX_CONTEXT_TURNS: z.string().optional(),
  ENABLE_ENQUIRY_INTAKE: z.enum(['true', 'false']).default('false'),
  ENABLE_PUBLIC_CMS_API: z.enum(['true', 'false']).default('false'),
  ENABLE_PRICING_PUBLICATION: z.enum(['true', 'false']).default('false'),
  ENABLE_MEDIA_STORAGE: z.enum(['true', 'false']).default('false'),
  ENABLE_PUBLIC_MEDIA_DELIVERY: z.enum(['true', 'false']).default('false'),
  ENABLE_PRIVATE_ATTACHMENTS: z.enum(['true', 'false']).default('false'),
  ENQUIRY_PROCESSING_BASIS: z.enum(['consent', 'pre_contractual_request']).default('consent'),
  ALLOWED_PRIVACY_NOTICE_VERSIONS: z.string().optional(),
  ENQUIRY_RETENTION_DAYS: z.string().optional(),
  MAX_BODY_BYTES: z.string().optional(),
  MAX_IMAGE_UPLOAD_BYTES: z.string().optional(),
  MAX_PRIVATE_DOC_BYTES: z.string().optional(),
  MAX_PUBLIC_MEDIA_BUCKET_BYTES: z.string().optional(),
  MAX_PRIVATE_ATTACHMENTS_BUCKET_BYTES: z.string().optional(),
  MAX_PENDING_MEDIA_UPLOADS: z.string().optional(),
  MEDIA_UPLOAD_TOKEN_TTL_SECONDS: z.string().optional(),
  MEDIA_DOWNLOAD_TOKEN_TTL_SECONDS: z.string().optional(),
  MEDIA_STORAGE_TIER_POLICY: z.string().optional(),
  MEDIA_SCREENING_MODE: z.string().optional(),
  MEDIA_SIGNING_SECRET: z.string().optional(),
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

function parseBoundedInt(
  rawValue: string | undefined,
  fallback: number,
  min: number,
  max: number,
  label: string
): number {
  if (!rawValue || rawValue.trim() === '') {
    return fallback;
  }

  if (!/^\d+$/.test(rawValue.trim())) {
    throw new ApiError(500, 'CONFIG_ERROR', `Invalid ${label} configuration.`);
  }

  const parsed = Number.parseInt(rawValue.trim(), 10);
  if (parsed < min || parsed > max) {
    throw new ApiError(500, 'CONFIG_ERROR', `${label} configuration is out of safe bounds.`);
  }

  return parsed;
}

function parseMaxBodyBytes(rawValue: string | undefined): number {
  return parseBoundedInt(
    rawValue,
    DEFAULT_MAX_BODY_BYTES,
    MIN_BODY_BYTES,
    MAX_ALLOWED_BODY_BYTES,
    'body size limit'
  );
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
    ASSISTANT_PROVIDER_MODE: bindings.ASSISTANT_PROVIDER_MODE,
    ASSISTANT_AI_MODEL: bindings.ASSISTANT_AI_MODEL,
    ASSISTANT_MAX_DAILY_REQUESTS: bindings.ASSISTANT_MAX_DAILY_REQUESTS,
    ASSISTANT_MAX_DAILY_NEURONS: bindings.ASSISTANT_MAX_DAILY_NEURONS,
    ASSISTANT_MAX_CONCURRENT_AI: bindings.ASSISTANT_MAX_CONCURRENT_AI,
    ASSISTANT_MAX_SESSION_REQUESTS: bindings.ASSISTANT_MAX_SESSION_REQUESTS,
    ASSISTANT_SESSION_WINDOW_SECONDS: bindings.ASSISTANT_SESSION_WINDOW_SECONDS,
    ASSISTANT_REQUEST_TIMEOUT_MS: bindings.ASSISTANT_REQUEST_TIMEOUT_MS,
    ASSISTANT_MAX_INPUT_CHARS: bindings.ASSISTANT_MAX_INPUT_CHARS,
    ASSISTANT_MAX_OUTPUT_TOKENS: bindings.ASSISTANT_MAX_OUTPUT_TOKENS,
    ASSISTANT_MAX_CONTEXT_TURNS: bindings.ASSISTANT_MAX_CONTEXT_TURNS,
    ENABLE_ENQUIRY_INTAKE: bindings.ENABLE_ENQUIRY_INTAKE,
    ENABLE_PUBLIC_CMS_API: bindings.ENABLE_PUBLIC_CMS_API,
    ENABLE_PRICING_PUBLICATION: bindings.ENABLE_PRICING_PUBLICATION,
    ENABLE_MEDIA_STORAGE: bindings.ENABLE_MEDIA_STORAGE,
    ENABLE_PUBLIC_MEDIA_DELIVERY: bindings.ENABLE_PUBLIC_MEDIA_DELIVERY,
    ENABLE_PRIVATE_ATTACHMENTS: bindings.ENABLE_PRIVATE_ATTACHMENTS,
    ENQUIRY_PROCESSING_BASIS: bindings.ENQUIRY_PROCESSING_BASIS,
    ALLOWED_PRIVACY_NOTICE_VERSIONS: bindings.ALLOWED_PRIVACY_NOTICE_VERSIONS,
    ENQUIRY_RETENTION_DAYS: bindings.ENQUIRY_RETENTION_DAYS,
    MAX_BODY_BYTES: bindings.MAX_BODY_BYTES,
    MAX_IMAGE_UPLOAD_BYTES: bindings.MAX_IMAGE_UPLOAD_BYTES,
    MAX_PRIVATE_DOC_BYTES: bindings.MAX_PRIVATE_DOC_BYTES,
    MAX_PUBLIC_MEDIA_BUCKET_BYTES: bindings.MAX_PUBLIC_MEDIA_BUCKET_BYTES,
    MAX_PRIVATE_ATTACHMENTS_BUCKET_BYTES: bindings.MAX_PRIVATE_ATTACHMENTS_BUCKET_BYTES,
    MAX_PENDING_MEDIA_UPLOADS: bindings.MAX_PENDING_MEDIA_UPLOADS,
    MEDIA_UPLOAD_TOKEN_TTL_SECONDS: bindings.MEDIA_UPLOAD_TOKEN_TTL_SECONDS,
    MEDIA_DOWNLOAD_TOKEN_TTL_SECONDS: bindings.MEDIA_DOWNLOAD_TOKEN_TTL_SECONDS,
    MEDIA_STORAGE_TIER_POLICY: bindings.MEDIA_STORAGE_TIER_POLICY,
    MEDIA_SCREENING_MODE: bindings.MEDIA_SCREENING_MODE,
    MEDIA_SIGNING_SECRET: bindings.MEDIA_SIGNING_SECRET,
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

  const enableAssistantAi = data.ENABLE_ASSISTANT_AI === 'true';
  const assistantProviderMode = data.ASSISTANT_PROVIDER_MODE ?? 'disabled';
  const assistantAiModel = data.ASSISTANT_AI_MODEL || DEFAULT_ASSISTANT_AI_MODEL;

  if (!assistantAiModel.startsWith('@cf/')) {
    throw new ApiError(500, 'CONFIG_ERROR', 'ASSISTANT_AI_MODEL must reference a valid Workers AI @cf/ model ID.');
  }

  if (isNonLocal && assistantProviderMode === 'synthetic_local') {
    throw new ApiError(
      500,
      'CONFIG_ERROR',
      'Synthetic local assistant provider is strictly prohibited outside local development.'
    );
  }

  if (enableAssistantAi && assistantProviderMode === 'disabled') {
    throw new ApiError(
      500,
      'CONFIG_ERROR',
      'Live AI mode cannot be enabled before Workers AI provider mode and compliance gates are provisioned.'
    );
  }

  const assistantMaxDailyRequests = parseBoundedInt(
    data.ASSISTANT_MAX_DAILY_REQUESTS,
    DEFAULT_ASSISTANT_MAX_DAILY_REQUESTS,
    1,
    10_000,
    'assistant max daily requests'
  );
  const assistantMaxDailyNeurons = parseBoundedInt(
    data.ASSISTANT_MAX_DAILY_NEURONS,
    DEFAULT_ASSISTANT_MAX_DAILY_NEURONS,
    100,
    9_500,
    'assistant max daily neurons'
  );
  const assistantMaxConcurrentAi = parseBoundedInt(
    data.ASSISTANT_MAX_CONCURRENT_AI,
    DEFAULT_ASSISTANT_MAX_CONCURRENT_AI,
    1,
    20,
    'assistant max concurrent AI'
  );
  const assistantMaxSessionRequests = parseBoundedInt(
    data.ASSISTANT_MAX_SESSION_REQUESTS,
    DEFAULT_ASSISTANT_MAX_SESSION_REQUESTS,
    1,
    50,
    'assistant max session requests'
  );
  const assistantSessionWindowSeconds = parseBoundedInt(
    data.ASSISTANT_SESSION_WINDOW_SECONDS,
    DEFAULT_ASSISTANT_SESSION_WINDOW_SECONDS,
    60,
    3_600,
    'assistant session window seconds'
  );
  const assistantRequestTimeoutMs = parseBoundedInt(
    data.ASSISTANT_REQUEST_TIMEOUT_MS,
    DEFAULT_ASSISTANT_REQUEST_TIMEOUT_MS,
    2_000,
    20_000,
    'assistant request timeout ms'
  );
  const assistantMaxInputChars = parseBoundedInt(
    data.ASSISTANT_MAX_INPUT_CHARS,
    DEFAULT_ASSISTANT_MAX_INPUT_CHARS,
    50,
    1_000,
    'assistant max input chars'
  );
  const assistantMaxOutputTokens = parseBoundedInt(
    data.ASSISTANT_MAX_OUTPUT_TOKENS,
    DEFAULT_ASSISTANT_MAX_OUTPUT_TOKENS,
    64,
    800,
    'assistant max output tokens'
  );
  const assistantMaxContextTurns = parseBoundedInt(
    data.ASSISTANT_MAX_CONTEXT_TURNS,
    DEFAULT_ASSISTANT_MAX_CONTEXT_TURNS,
    0,
    8,
    'assistant max context turns'
  );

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

  const mediaStorageTierPolicy = (data.MEDIA_STORAGE_TIER_POLICY?.trim() || 'standard_only');
  if (mediaStorageTierPolicy !== 'standard_only') {
    throw new ApiError(
      500,
      'CONFIG_ERROR',
      'Only standard_only R2 storage tier policy is permitted to preserve free-tier cost boundaries.'
    );
  }

  const rawScreeningMode =
    data.MEDIA_SCREENING_MODE?.trim() ||
    (appEnv === 'local' ? 'synthetic_local' : 'fail_closed_unconfigured');
  if (
    rawScreeningMode !== 'synthetic_local' &&
    rawScreeningMode !== 'fail_closed_unconfigured' &&
    rawScreeningMode !== 'external_webhook'
  ) {
    throw new ApiError(500, 'CONFIG_ERROR', 'Unsupported media screening mode configured.');
  }

  if (isNonLocal && rawScreeningMode === 'synthetic_local') {
    throw new ApiError(
      500,
      'CONFIG_ERROR',
      'Synthetic local media screening cannot be configured outside local development.'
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
  const maxImageUploadBytes = parseBoundedInt(
    data.MAX_IMAGE_UPLOAD_BYTES,
    DEFAULT_MAX_IMAGE_UPLOAD_BYTES,
    1_024,
    5_242_880,
    'max image upload bytes'
  );
  const maxPrivateDocBytes = parseBoundedInt(
    data.MAX_PRIVATE_DOC_BYTES,
    DEFAULT_MAX_PRIVATE_DOC_BYTES,
    1_024,
    10_485_760,
    'max private document bytes'
  );
  const maxPublicMediaBucketBytes = parseBoundedInt(
    data.MAX_PUBLIC_MEDIA_BUCKET_BYTES,
    DEFAULT_MAX_PUBLIC_MEDIA_BUCKET_BYTES,
    65_536,
    9_000_000_000,
    'public media bucket quota bytes'
  );
  const maxPrivateAttachmentsBucketBytes = parseBoundedInt(
    data.MAX_PRIVATE_ATTACHMENTS_BUCKET_BYTES,
    DEFAULT_MAX_PRIVATE_ATTACHMENTS_BUCKET_BYTES,
    65_536,
    9_000_000_000,
    'private attachments bucket quota bytes'
  );
  const maxPendingMediaUploads = parseBoundedInt(
    data.MAX_PENDING_MEDIA_UPLOADS,
    DEFAULT_MAX_PENDING_MEDIA_UPLOADS,
    1,
    200,
    'max pending media uploads'
  );
  const mediaUploadTokenTtlSeconds = parseBoundedInt(
    data.MEDIA_UPLOAD_TOKEN_TTL_SECONDS,
    DEFAULT_MEDIA_UPLOAD_TOKEN_TTL_SECONDS,
    15,
    600,
    'media upload token TTL'
  );
  const mediaDownloadTokenTtlSeconds = parseBoundedInt(
    data.MEDIA_DOWNLOAD_TOKEN_TTL_SECONDS,
    DEFAULT_MEDIA_DOWNLOAD_TOKEN_TTL_SECONDS,
    10,
    300,
    'media download token TTL'
  );

  const enableEnquiryIntake = data.ENABLE_ENQUIRY_INTAKE === 'true';
  const enablePublicCmsApi = data.ENABLE_PUBLIC_CMS_API === 'true';
  const enablePricingPublication = data.ENABLE_PRICING_PUBLICATION === 'true';
  const enableMediaStorage = data.ENABLE_MEDIA_STORAGE === 'true';
  const enablePublicMediaDelivery = data.ENABLE_PUBLIC_MEDIA_DELIVERY === 'true';
  const enablePrivateAttachments = data.ENABLE_PRIVATE_ATTACHMENTS === 'true';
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

  if (isNonLocal && enableAssistantAi) {
    if (!enforceTurnstile || !enforceZeroTrust) {
      throw new ApiError(
        500,
        'CONFIG_ERROR',
        'Live AI mode cannot be enabled outside local development without Turnstile and Zero Trust enforcement.'
      );
    }
    if (assistantProviderMode !== 'workers_ai') {
      throw new ApiError(
        500,
        'CONFIG_ERROR',
        'Live AI mode outside local development must use ASSISTANT_PROVIDER_MODE=workers_ai.'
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

  const rawMediaSigningSecret = data.MEDIA_SIGNING_SECRET?.trim();
  if (rawMediaSigningSecret !== undefined && rawMediaSigningSecret.length > 0 && rawMediaSigningSecret.length < 32) {
    throw new ApiError(
      500,
      'CONFIG_ERROR',
      'Configured media signing secret must be at least 32 characters.'
    );
  }

  if (isNonLocal && (enablePublicMediaDelivery || enablePrivateAttachments) && !enableMediaStorage) {
    throw new ApiError(
      500,
      'CONFIG_ERROR',
      'Public media delivery or private attachments cannot be enabled while ENABLE_MEDIA_STORAGE is false.'
    );
  }

  if (isNonLocal && (enableMediaStorage || enablePublicMediaDelivery || enablePrivateAttachments)) {
    if (!enforceZeroTrust) {
      throw new ApiError(
        500,
        'CONFIG_ERROR',
        'Media storage cannot be enabled outside local development without Zero Trust protection.'
      );
    }
    if (!rawMediaSigningSecret || rawMediaSigningSecret.length < 32) {
      throw new ApiError(
        500,
        'CONFIG_ERROR',
        'MEDIA_SIGNING_SECRET (minimum 32 chars) is required before enabling media storage outside local development.'
      );
    }
    if (rawScreeningMode === 'fail_closed_unconfigured') {
      throw new ApiError(
        500,
        'CONFIG_ERROR',
        'Media storage cannot be enabled outside local development while malware screening is fail_closed_unconfigured.'
      );
    }
  }

  const mediaSigningSecret =
    rawMediaSigningSecret && rawMediaSigningSecret.length >= 32
      ? rawMediaSigningSecret
      : appEnv === 'local'
        ? getIsolateFallbackMediaSecret()
        : undefined;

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
    enableAssistantAi,
    assistantProviderMode,
    assistantAiModel,
    assistantMaxDailyRequests,
    assistantMaxDailyNeurons,
    assistantMaxConcurrentAi,
    assistantMaxSessionRequests,
    assistantSessionWindowSeconds,
    assistantRequestTimeoutMs,
    assistantMaxInputChars,
    assistantMaxOutputTokens,
    assistantMaxContextTurns,
    enableEnquiryIntake,
    enablePublicCmsApi,
    enablePricingPublication,
    enableMediaStorage,
    enablePublicMediaDelivery,
    enablePrivateAttachments,
    enquiryProcessingBasis,
    allowedPrivacyNoticeVersions,
    ...(enquiryRetentionDays !== undefined ? { enquiryRetentionDays } : {}),
    maxBodyBytes,
    maxImageUploadBytes,
    maxPrivateDocBytes,
    maxPublicMediaBucketBytes,
    maxPrivateAttachmentsBucketBytes,
    maxPendingMediaUploads,
    mediaUploadTokenTtlSeconds,
    mediaDownloadTokenTtlSeconds,
    mediaStorageTierPolicy: 'standard_only',
    mediaScreeningMode: rawScreeningMode,
    ...(mediaSigningSecret ? { mediaSigningSecret } : {}),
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
