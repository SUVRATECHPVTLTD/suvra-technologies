import {
  BLOG_ARTICLES,
  CONCEPT_PROJECTS,
  LOCATIONS_DATA,
} from '../data/company.ts';
import { INDUSTRIES_DATA } from '../data/industries.ts';
import { getIndexableLegalPolicies, LEGAL_POLICY_LIST } from '../data/legalPolicies.ts';
import { SERVICES_DATA } from '../data/services.ts';
import {
  isApprovedPublicOrigin,
  isNonIndexablePreviewOrigin,
  type PublicOriginApprovalOptions,
} from './site.ts';

export { isApprovedPublicOrigin, isNonIndexablePreviewOrigin, type PublicOriginApprovalOptions };

export interface SitemapRouteEntry {
  path: string;
  /** Optional genuine ISO-8601 date (`YYYY-MM-DD`). Omitted unless content modification tracking exists. */
  lastModified?: string;
}

export const CORE_PUBLIC_ROUTES: SitemapRouteEntry[] = [
  { path: '/' },
  { path: '/services' },
  { path: '/industries' },
  { path: '/products' },
  { path: '/portfolio' },
  { path: '/case-studies' },
  { path: '/about' },
  { path: '/founder' },
  { path: '/team' },
  { path: '/careers' },
  { path: '/locations' },
  { path: '/blog' },
  { path: '/faq' },
  { path: '/contact' },
  { path: '/start-a-project' },
  { path: '/sitemap' },
];

export const SERVICE_SLUGS = SERVICES_DATA.map((service) => service.slug);
export const INDUSTRY_SLUGS = INDUSTRIES_DATA.map((industry) => industry.slug);
export const LOCATION_SLUGS = LOCATIONS_DATA.map((location) => location.slug);
export const CASE_STUDY_SLUGS = CONCEPT_PROJECTS.map((project) => project.slug);
export const BLOG_SLUGS = BLOG_ARTICLES.map((article) => article.slug);
export const LEGAL_ROUTES = LEGAL_POLICY_LIST.map((policy) => policy.route);

function normalizeRoutePath(routePath: string): string {
  const withoutHash = routePath.split('#')[0].split('?')[0].trim();
  if (!withoutHash || withoutHash === '/') return '/';
  return withoutHash.replace(/\/+$/, '');
}

export function getAllSitemapRoutes(): SitemapRouteEntry[] {
  const rawEntries: SitemapRouteEntry[] = [
    ...CORE_PUBLIC_ROUTES,
    ...SERVICE_SLUGS.map((slug) => ({ path: `/services/${slug}` })),
    ...INDUSTRY_SLUGS.map((slug) => ({ path: `/industries/${slug}` })),
    ...LOCATION_SLUGS.map((slug) => ({ path: `/locations/${slug}` })),
    ...CASE_STUDY_SLUGS.map((slug) => ({ path: `/case-studies/${slug}` })),
    ...BLOG_SLUGS.map((slug) => ({ path: `/blog/${slug}` })),
    ...getIndexableLegalPolicies().map((policy) => ({
      path: policy.route,
      ...(policy.lastModifiedIso ? { lastModified: policy.lastModifiedIso } : {}),
    })),
  ];

  const deduped = new Map<string, SitemapRouteEntry>();
  for (const entry of rawEntries) {
    const cleanPath = normalizeRoutePath(entry.path);
    if (!deduped.has(cleanPath)) {
      deduped.set(cleanPath, { ...entry, path: cleanPath });
    }
  }

  return Array.from(deduped.values());
}

export function getAllKnownPublicRoutes(): string[] {
  const indexable = getAllSitemapRoutes().map((entry) => entry.path);
  const combined = new Set([...indexable, ...LEGAL_ROUTES]);
  return Array.from(combined);
}

export function buildRobotsTxt(
  siteOrigin: string,
  allowIndexing: boolean,
  originOptions?: PublicOriginApprovalOptions
): string {
  const cleanOrigin = siteOrigin.replace(/\/$/, '');
  const canIndex =
    allowIndexing && Boolean(cleanOrigin) && isApprovedPublicOrigin(cleanOrigin, originOptions);

  if (!canIndex) {
    return [
      '# Search engine indexing disabled for development, preview, and staging environments.',
      'User-agent: *',
      'Disallow: /',
      '',
    ].join('\n');
  }

  // Note: Legal draft routes use page-level <meta name="robots" content="noindex, nofollow" />
  // so crawlers are not blocked by robots.txt from reading the noindex directive, and automatically
  // index cleanly once marked approved/published.
  return [
    '# Production crawl directives for Suvra Technologies',
    'User-agent: *',
    'Allow: /',
    'Disallow: /admin/',
    'Disallow: /api/',
    '',
    `Sitemap: ${cleanOrigin}/sitemap.xml`,
    '',
  ].join('\n');
}

function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

export function buildSitemapXml(siteOrigin: string, isPreview: boolean): string {
  const cleanOrigin = siteOrigin.replace(/\/$/, '');
  const urls = getAllSitemapRoutes()
    .map((entry) => {
      const fullLoc = entry.path === '/' ? `${cleanOrigin}/` : `${cleanOrigin}${entry.path}`;
      const lastmodLine = entry.lastModified
        ? `\n    <lastmod>${escapeXml(entry.lastModified)}</lastmod>`
        : '';
      return `  <url>\n    <loc>${escapeXml(fullLoc)}</loc>${lastmodLine}\n  </url>`;
    })
    .join('\n');

  const comment = isPreview
    ? '<!-- Dynamic preview/staging sitemap generated without a production domain. Indexing remains disabled via robots.txt and noindex. -->'
    : '<!-- Authoritative production sitemap derived from src/config/seoRoutes.ts -->';

  return `<?xml version="1.0" encoding="UTF-8"?>\n${comment}\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls}\n</urlset>\n`;
}

export function validateSitemapRoutes(): {
  ok: boolean;
  errors: string[];
  indexableCount: number;
  legalRouteCount: number;
} {
  const errors: string[] = [];
  const routes = getAllSitemapRoutes();
  const seen = new Set<string>();

  for (const entry of routes) {
    if (seen.has(entry.path)) {
      errors.push(`Duplicate sitemap route detected: ${entry.path}`);
    }
    seen.add(entry.path);
    if (entry.path.includes('#')) {
      errors.push(`Fragment route forbidden in sitemap.xml: ${entry.path}`);
    }
    if (entry.path.startsWith('/admin') || entry.path.startsWith('/api')) {
      errors.push(`Private/internal route forbidden in sitemap.xml: ${entry.path}`);
    }
  }

  for (const policy of LEGAL_POLICY_LIST) {
    const inSitemap = seen.has(policy.route);
    const shouldBeInSitemap =
      policy.isIndexable && (policy.reviewStatus === 'approved' || policy.reviewStatus === 'published');
    if (inSitemap !== shouldBeInSitemap) {
      errors.push(
        `Legal route parity mismatch for ${policy.route}: inSitemap=${inSitemap}, shouldBeInSitemap=${shouldBeInSitemap}`
      );
    }
  }

  return {
    ok: errors.length === 0,
    errors,
    indexableCount: routes.length,
    legalRouteCount: LEGAL_POLICY_LIST.length,
  };
}
