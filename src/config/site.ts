export const APPROVED_PUBLIC_WORKERS_DEV_HOST = 'www.suvratech.workers.dev';
export const APPROVED_PUBLIC_WORKERS_DEV_ORIGIN = `https://${APPROVED_PUBLIC_WORKERS_DEV_HOST}`;
export const APPROVED_PUBLIC_ORIGINS: ReadonlySet<string> = new Set([
  APPROVED_PUBLIC_WORKERS_DEV_ORIGIN,
]);

export interface PublicOriginApprovalOptions {
  customDomainMigrationApproved?: boolean;
  approvedCustomOrigin?: string;
}

const ENV: Partial<ImportMetaEnv> =
  typeof import.meta !== 'undefined' && import.meta.env ? import.meta.env : {};

const CONFIGURED_SITE_URL = (
  (ENV.VITE_SITE_URL as string | undefined) || ''
).trim().replace(/\/$/, '');

const CONFIGURED_PREVIEW_URL = (
  (ENV.VITE_PREVIEW_URL as string | undefined) || ''
).trim().replace(/\/$/, '');

const CONFIGURED_CUSTOM_DOMAIN_MIGRATION_APPROVED =
  (ENV.VITE_CUSTOM_DOMAIN_MIGRATION_APPROVED as string | undefined) === 'true';

const CONFIGURED_APPROVED_CUSTOM_PUBLIC_ORIGIN = (
  (ENV.VITE_APPROVED_CUSTOM_PUBLIC_ORIGIN as string | undefined) || ''
).trim().replace(/\/$/, '');

/**
 * Canonicalizes a strict origin string without userinfo, port, path, query, or fragment.
 * Only HTTPS origins with standard default port are permitted.
 */
export function canonicalizeStrictHttpsOrigin(origin: string): string | null {
  const raw = String(origin || '').trim();
  if (!raw || raw.includes('@')) return null;
  try {
    const parsed = new URL(raw);
    if (parsed.protocol !== 'https:' || parsed.port !== '') return null;
    if (parsed.username !== '' || parsed.password !== '') return null;
    if (parsed.search !== '' || parsed.hash !== '') return null;
    if (parsed.pathname !== '' && parsed.pathname !== '/') return null;
    return parsed.origin.toLowerCase();
  } catch {
    return null;
  }
}

function isStrictCustomPublicHostname(hostname: string): boolean {
  const lower = String(hostname || '').trim().toLowerCase();
  if (!lower) return false;
  if (
    lower === 'localhost' ||
    lower === '127.0.0.1' ||
    lower === '::1' ||
    lower.endsWith('.run.app') ||
    lower.endsWith('.pages.dev') ||
    lower.endsWith('.workers.dev') ||
    lower.endsWith('.invalid') ||
    lower.endsWith('.local') ||
    lower.endsWith('.example') ||
    lower.endsWith('.test')
  ) {
    return false;
  }
  if (/^\d{1,3}(?:\.\d{1,3}){3}$/.test(lower) || lower.includes(':')) {
    return false;
  }
  return /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/.test(
    lower
  );
}

/**
 * Strict fail-closed public origin allowlist.
 * Approves ONLY exact canonical `https://www.suvratech.workers.dev`, OR an explicit
 * Owner-authorized custom HTTPS origin when `customDomainMigrationApproved` is true
 * and `approvedCustomOrigin` matches a validated public custom domain.
 * Rejects arbitrary HTTPS origins, HTTP, custom ports, staging origins, and all preview hosts.
 */
export function isApprovedPublicOrigin(
  origin: string,
  options?: PublicOriginApprovalOptions
): boolean {
  const canonical = canonicalizeStrictHttpsOrigin(origin);
  if (!canonical) return false;
  if (APPROVED_PUBLIC_ORIGINS.has(canonical)) return true;

  const migrationApproved =
    options?.customDomainMigrationApproved ?? CONFIGURED_CUSTOM_DOMAIN_MIGRATION_APPROVED;
  if (!migrationApproved) return false;

  const configuredCustom = canonicalizeStrictHttpsOrigin(
    options?.approvedCustomOrigin ?? CONFIGURED_APPROVED_CUSTOM_PUBLIC_ORIGIN
  );
  if (!configuredCustom) return false;

  const customHostname = new URL(configuredCustom).hostname.toLowerCase();
  if (!isStrictCustomPublicHostname(customHostname)) return false;

  return canonical === configuredCustom;
}

export function isNonIndexablePreviewOrigin(
  origin: string,
  options?: PublicOriginApprovalOptions
): boolean {
  return !isApprovedPublicOrigin(origin, options);
}

export const BRAND_ASSETS = {
  symbolLightBg: '/brand/logos/symbol-light-background.png',
  symbolDarkBg: '/brand/logos/symbol-transparent.png',
  horizontalLightBg: '/brand/logos/horizontal-light.png',
  horizontalDarkBg: '/brand/logos/horizontal-dark.png',
  stackedLightBg: '/brand/logos/stacked-light.png',
  stackedDarkBg: '/brand/logos/stacked-dark.png',
  ogImage: '/brand/social/og-image-1200x630.png',
  siteIcon512: '/google-site-icon-512.png',
} as const;

export const SITE_CONFIG = {
  companyName: 'Suvra Technologies',
  founderName: 'Ravi Ranjan',
  founderTitle: 'Founder & Chief Executive Officer',
  establishedYear: 2026,
  positioning: 'Technology & Innovation Company',
  tagline: 'Engineering Tomorrow. Empowering Today.',
  email: 'ofclsuvratech@gmail.com',
  phoneDisplay: '+91 7281921311',
  phoneHref: 'tel:+917281921311',
  whatsappHref: 'https://wa.me/917281921311',
  headquarters: 'Ramdyalu, Muzaffarpur, Bihar, India – 842002',
  founderLinkedIn: 'https://www.linkedin.com/in/ravimeranjan/',
  targetMarkets: 'India and International Markets',
  suvrixaNote:
    'Ravi Ranjan is also the Founder of SUVRIXA, an initiative helping students buy and sell second-hand books locally.',
  siteUrl: CONFIGURED_SITE_URL,
  previewUrl: CONFIGURED_PREVIEW_URL,
  allowIndexingFlag: ENV.VITE_ALLOW_INDEXING === 'true',
  customDomainMigrationApproved: CONFIGURED_CUSTOM_DOMAIN_MIGRATION_APPROVED,
  approvedCustomPublicOrigin: CONFIGURED_APPROVED_CUSTOM_PUBLIC_ORIGIN,
  googleSiteVerification: (
    (ENV.VITE_GSC_VERIFICATION as string | undefined) || ''
  ).trim(),
} as const;

/**
 * Resolves the active origin dynamically:
 * 1. Explicit production SITE_URL / VITE_SITE_URL when configured
 * 2. Runtime preview APP_URL or active browser window.location.origin during development/preview
 */
export function resolveSiteOrigin(): string {
  if (SITE_CONFIG.siteUrl) return SITE_CONFIG.siteUrl;
  if (typeof window !== 'undefined' && window.location?.origin) {
    return window.location.origin.replace(/\/$/, '');
  }
  return SITE_CONFIG.previewUrl;
}

/**
 * Indexing is strictly disabled unless VITE_ALLOW_INDEXING === "true",
 * an explicit production VITE_SITE_URL is configured, and BOTH the active origin
 * and configured siteUrl pass the strict `isApprovedPublicOrigin` allowlist check.
 */
export function isProductionIndexingAllowed(
  origin = resolveSiteOrigin(),
  options?: PublicOriginApprovalOptions
): boolean {
  return (
    SITE_CONFIG.allowIndexingFlag &&
    Boolean(SITE_CONFIG.siteUrl) &&
    isApprovedPublicOrigin(origin, options) &&
    isApprovedPublicOrigin(SITE_CONFIG.siteUrl, options)
  );
}
