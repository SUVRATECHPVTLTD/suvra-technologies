import type { CanonicalRouteId, RouteScope } from '../../types/api';

export interface CanonicalRouteSpec {
  id: CanonicalRouteId;
  path: string;
  pathPattern?: RegExp;
  scope: RouteScope;
  corsProfile: 'public' | 'admin';
  allowedMethods: readonly string[];
  allowedHeaders: readonly string[];
  allowCredentials: boolean;
  localDiagnosticOnly?: boolean;
}

const ADMIN_CORS_HEADERS = [
  'Content-Type',
  'Authorization',
  'CF-Access-Jwt-Assertion',
  'X-Request-Id',
] as const;

const CANONICAL_ROUTES: readonly CanonicalRouteSpec[] = [
  {
    id: 'public.health',
    path: '/api/health',
    scope: 'public_meta',
    corsProfile: 'public',
    allowedMethods: ['GET', 'HEAD', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'X-Request-Id'],
    allowCredentials: false,
  },
  {
    id: 'public.ready',
    path: '/api/ready',
    scope: 'public_meta',
    corsProfile: 'public',
    allowedMethods: ['GET', 'HEAD', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'X-Request-Id'],
    allowCredentials: false,
  },
  {
    id: 'public.version',
    path: '/api/version',
    scope: 'public_meta',
    corsProfile: 'public',
    allowedMethods: ['GET', 'HEAD', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'X-Request-Id'],
    allowCredentials: false,
  },
  {
    id: 'public.pricing_list',
    path: '/api/pricing',
    scope: 'public_content',
    corsProfile: 'public',
    allowedMethods: ['GET', 'HEAD', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'X-Request-Id'],
    allowCredentials: false,
  },
  {
    id: 'public.pricing_detail',
    path: '/api/pricing/:serviceId',
    pathPattern: /^\/api\/pricing\/[^/]+$/,
    scope: 'public_content',
    corsProfile: 'public',
    allowedMethods: ['GET', 'HEAD', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'X-Request-Id'],
    allowCredentials: false,
  },
  {
    id: 'public.articles_list',
    path: '/api/articles',
    scope: 'public_content',
    corsProfile: 'public',
    allowedMethods: ['GET', 'HEAD', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'X-Request-Id'],
    allowCredentials: false,
  },
  {
    id: 'public.article_detail',
    path: '/api/articles/:slug',
    pathPattern: /^\/api\/articles\/[^/]+$/,
    scope: 'public_content',
    corsProfile: 'public',
    allowedMethods: ['GET', 'HEAD', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'X-Request-Id'],
    allowCredentials: false,
  },
  {
    id: 'public.case_studies_list',
    path: '/api/case-studies',
    scope: 'public_content',
    corsProfile: 'public',
    allowedMethods: ['GET', 'HEAD', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'X-Request-Id'],
    allowCredentials: false,
  },
  {
    id: 'public.case_study_detail',
    path: '/api/case-studies/:slug',
    pathPattern: /^\/api\/case-studies\/[^/]+$/,
    scope: 'public_content',
    corsProfile: 'public',
    allowedMethods: ['GET', 'HEAD', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'X-Request-Id'],
    allowCredentials: false,
  },
  {
    id: 'public.enquiries',
    path: '/api/enquiries',
    scope: 'public_intake',
    corsProfile: 'public',
    allowedMethods: ['POST', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'X-Request-Id', 'Idempotency-Key', 'CF-Turnstile-Response'],
    allowCredentials: false,
  },
  {
    id: 'public.contact',
    path: '/api/contact',
    scope: 'public_intake',
    corsProfile: 'public',
    allowedMethods: ['POST', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'X-Request-Id', 'Idempotency-Key', 'CF-Turnstile-Response'],
    allowCredentials: false,
  },
  {
    id: 'diagnostic.verify_request',
    path: '/api/security/verify-request',
    scope: 'public_intake',
    corsProfile: 'public',
    allowedMethods: ['POST', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'X-Request-Id', 'Idempotency-Key', 'CF-Turnstile-Response'],
    allowCredentials: false,
    localDiagnosticOnly: true,
  },
  {
    id: 'admin.me',
    path: '/api/admin/me',
    scope: 'admin_protected',
    corsProfile: 'admin',
    allowedMethods: ['GET', 'HEAD', 'OPTIONS'],
    allowedHeaders: ADMIN_CORS_HEADERS,
    allowCredentials: true,
  },
  {
    id: 'admin.security_context',
    path: '/api/admin/security/context',
    scope: 'admin_protected',
    corsProfile: 'admin',
    allowedMethods: ['GET', 'HEAD', 'OPTIONS'],
    allowedHeaders: ADMIN_CORS_HEADERS,
    allowCredentials: true,
  },
  {
    id: 'admin.audit_logs',
    path: '/api/admin/audit-logs',
    scope: 'admin_protected',
    corsProfile: 'admin',
    allowedMethods: ['GET', 'HEAD', 'OPTIONS'],
    allowedHeaders: ADMIN_CORS_HEADERS,
    allowCredentials: true,
  },
  {
    id: 'admin.enquiries_list',
    path: '/api/admin/enquiries',
    scope: 'admin_protected',
    corsProfile: 'admin',
    allowedMethods: ['GET', 'HEAD', 'OPTIONS'],
    allowedHeaders: ADMIN_CORS_HEADERS,
    allowCredentials: true,
  },
  {
    id: 'admin.enquiry_status',
    path: '/api/admin/enquiries/:id/status',
    pathPattern: /^\/api\/admin\/enquiries\/[^/]+\/status$/,
    scope: 'admin_protected',
    corsProfile: 'admin',
    allowedMethods: ['PATCH', 'OPTIONS'],
    allowedHeaders: ADMIN_CORS_HEADERS,
    allowCredentials: true,
  },
  {
    id: 'admin.enquiry_detail',
    path: '/api/admin/enquiries/:id',
    pathPattern: /^\/api\/admin\/enquiries\/[^/]+$/,
    scope: 'admin_protected',
    corsProfile: 'admin',
    allowedMethods: ['GET', 'HEAD', 'OPTIONS'],
    allowedHeaders: ADMIN_CORS_HEADERS,
    allowCredentials: true,
  },
  {
    id: 'admin.pricing_list',
    path: '/api/admin/pricing',
    scope: 'admin_protected',
    corsProfile: 'admin',
    allowedMethods: ['GET', 'HEAD', 'OPTIONS'],
    allowedHeaders: ADMIN_CORS_HEADERS,
    allowCredentials: true,
  },
  {
    id: 'admin.pricing_restore',
    path: '/api/admin/pricing/:serviceId/revisions/:rev/restore',
    pathPattern: /^\/api\/admin\/pricing\/[^/]+\/revisions\/[^/]+\/restore$/,
    scope: 'admin_protected',
    corsProfile: 'admin',
    allowedMethods: ['POST', 'OPTIONS'],
    allowedHeaders: ADMIN_CORS_HEADERS,
    allowCredentials: true,
  },
  {
    id: 'admin.pricing_revisions',
    path: '/api/admin/pricing/:serviceId/revisions',
    pathPattern: /^\/api\/admin\/pricing\/[^/]+\/revisions$/,
    scope: 'admin_protected',
    corsProfile: 'admin',
    allowedMethods: ['GET', 'HEAD', 'OPTIONS'],
    allowedHeaders: ADMIN_CORS_HEADERS,
    allowCredentials: true,
  },
  {
    id: 'admin.pricing_draft',
    path: '/api/admin/pricing/:serviceId/draft',
    pathPattern: /^\/api\/admin\/pricing\/[^/]+\/draft$/,
    scope: 'admin_protected',
    corsProfile: 'admin',
    allowedMethods: ['PATCH', 'OPTIONS'],
    allowedHeaders: ADMIN_CORS_HEADERS,
    allowCredentials: true,
  },
  {
    id: 'admin.pricing_submit_review',
    path: '/api/admin/pricing/:serviceId/submit-review',
    pathPattern: /^\/api\/admin\/pricing\/[^/]+\/submit-review$/,
    scope: 'admin_protected',
    corsProfile: 'admin',
    allowedMethods: ['POST', 'OPTIONS'],
    allowedHeaders: ADMIN_CORS_HEADERS,
    allowCredentials: true,
  },
  {
    id: 'admin.pricing_approve',
    path: '/api/admin/pricing/:serviceId/approve',
    pathPattern: /^\/api\/admin\/pricing\/[^/]+\/approve$/,
    scope: 'admin_protected',
    corsProfile: 'admin',
    allowedMethods: ['POST', 'OPTIONS'],
    allowedHeaders: ADMIN_CORS_HEADERS,
    allowCredentials: true,
  },
  {
    id: 'admin.pricing_reject',
    path: '/api/admin/pricing/:serviceId/reject',
    pathPattern: /^\/api\/admin\/pricing\/[^/]+\/reject$/,
    scope: 'admin_protected',
    corsProfile: 'admin',
    allowedMethods: ['POST', 'OPTIONS'],
    allowedHeaders: ADMIN_CORS_HEADERS,
    allowCredentials: true,
  },
  {
    id: 'admin.pricing_publish',
    path: '/api/admin/pricing/:serviceId/publish',
    pathPattern: /^\/api\/admin\/pricing\/[^/]+\/publish$/,
    scope: 'admin_protected',
    corsProfile: 'admin',
    allowedMethods: ['POST', 'OPTIONS'],
    allowedHeaders: ADMIN_CORS_HEADERS,
    allowCredentials: true,
  },
  {
    id: 'admin.pricing_unpublish',
    path: '/api/admin/pricing/:serviceId/unpublish',
    pathPattern: /^\/api\/admin\/pricing\/[^/]+\/unpublish$/,
    scope: 'admin_protected',
    corsProfile: 'admin',
    allowedMethods: ['POST', 'OPTIONS'],
    allowedHeaders: ADMIN_CORS_HEADERS,
    allowCredentials: true,
  },
  {
    id: 'admin.pricing_detail',
    path: '/api/admin/pricing/:serviceId',
    pathPattern: /^\/api\/admin\/pricing\/[^/]+$/,
    scope: 'admin_protected',
    corsProfile: 'admin',
    allowedMethods: ['GET', 'HEAD', 'OPTIONS'],
    allowedHeaders: ADMIN_CORS_HEADERS,
    allowCredentials: true,
  },
  {
    id: 'admin.articles_list',
    path: '/api/admin/articles',
    scope: 'admin_protected',
    corsProfile: 'admin',
    allowedMethods: ['GET', 'HEAD', 'POST', 'OPTIONS'],
    allowedHeaders: ADMIN_CORS_HEADERS,
    allowCredentials: true,
  },
  {
    id: 'admin.article_restore',
    path: '/api/admin/articles/:id/revisions/:rev/restore',
    pathPattern: /^\/api\/admin\/articles\/[^/]+\/revisions\/[^/]+\/restore$/,
    scope: 'admin_protected',
    corsProfile: 'admin',
    allowedMethods: ['POST', 'OPTIONS'],
    allowedHeaders: ADMIN_CORS_HEADERS,
    allowCredentials: true,
  },
  {
    id: 'admin.article_revisions',
    path: '/api/admin/articles/:id/revisions',
    pathPattern: /^\/api\/admin\/articles\/[^/]+\/revisions$/,
    scope: 'admin_protected',
    corsProfile: 'admin',
    allowedMethods: ['GET', 'HEAD', 'OPTIONS'],
    allowedHeaders: ADMIN_CORS_HEADERS,
    allowCredentials: true,
  },
  {
    id: 'admin.article_draft',
    path: '/api/admin/articles/:id/draft',
    pathPattern: /^\/api\/admin\/articles\/[^/]+\/draft$/,
    scope: 'admin_protected',
    corsProfile: 'admin',
    allowedMethods: ['PATCH', 'OPTIONS'],
    allowedHeaders: ADMIN_CORS_HEADERS,
    allowCredentials: true,
  },
  {
    id: 'admin.article_submit_review',
    path: '/api/admin/articles/:id/submit-review',
    pathPattern: /^\/api\/admin\/articles\/[^/]+\/submit-review$/,
    scope: 'admin_protected',
    corsProfile: 'admin',
    allowedMethods: ['POST', 'OPTIONS'],
    allowedHeaders: ADMIN_CORS_HEADERS,
    allowCredentials: true,
  },
  {
    id: 'admin.article_approve',
    path: '/api/admin/articles/:id/approve',
    pathPattern: /^\/api\/admin\/articles\/[^/]+\/approve$/,
    scope: 'admin_protected',
    corsProfile: 'admin',
    allowedMethods: ['POST', 'OPTIONS'],
    allowedHeaders: ADMIN_CORS_HEADERS,
    allowCredentials: true,
  },
  {
    id: 'admin.article_reject',
    path: '/api/admin/articles/:id/reject',
    pathPattern: /^\/api\/admin\/articles\/[^/]+\/reject$/,
    scope: 'admin_protected',
    corsProfile: 'admin',
    allowedMethods: ['POST', 'OPTIONS'],
    allowedHeaders: ADMIN_CORS_HEADERS,
    allowCredentials: true,
  },
  {
    id: 'admin.article_publish',
    path: '/api/admin/articles/:id/publish',
    pathPattern: /^\/api\/admin\/articles\/[^/]+\/publish$/,
    scope: 'admin_protected',
    corsProfile: 'admin',
    allowedMethods: ['POST', 'OPTIONS'],
    allowedHeaders: ADMIN_CORS_HEADERS,
    allowCredentials: true,
  },
  {
    id: 'admin.article_unpublish',
    path: '/api/admin/articles/:id/unpublish',
    pathPattern: /^\/api\/admin\/articles\/[^/]+\/unpublish$/,
    scope: 'admin_protected',
    corsProfile: 'admin',
    allowedMethods: ['POST', 'OPTIONS'],
    allowedHeaders: ADMIN_CORS_HEADERS,
    allowCredentials: true,
  },
  {
    id: 'admin.article_archive',
    path: '/api/admin/articles/:id/archive',
    pathPattern: /^\/api\/admin\/articles\/[^/]+\/archive$/,
    scope: 'admin_protected',
    corsProfile: 'admin',
    allowedMethods: ['POST', 'OPTIONS'],
    allowedHeaders: ADMIN_CORS_HEADERS,
    allowCredentials: true,
  },
  {
    id: 'admin.article_detail',
    path: '/api/admin/articles/:id',
    pathPattern: /^\/api\/admin\/articles\/[^/]+$/,
    scope: 'admin_protected',
    corsProfile: 'admin',
    allowedMethods: ['GET', 'HEAD', 'OPTIONS'],
    allowedHeaders: ADMIN_CORS_HEADERS,
    allowCredentials: true,
  },
  {
    id: 'admin.case_studies_list',
    path: '/api/admin/case-studies',
    scope: 'admin_protected',
    corsProfile: 'admin',
    allowedMethods: ['GET', 'HEAD', 'POST', 'OPTIONS'],
    allowedHeaders: ADMIN_CORS_HEADERS,
    allowCredentials: true,
  },
  {
    id: 'admin.case_study_authorization_revoke',
    path: '/api/admin/case-studies/:id/authorizations/:authId/revoke',
    pathPattern: /^\/api\/admin\/case-studies\/[^/]+\/authorizations\/[^/]+\/revoke$/,
    scope: 'admin_protected',
    corsProfile: 'admin',
    allowedMethods: ['POST', 'OPTIONS'],
    allowedHeaders: ADMIN_CORS_HEADERS,
    allowCredentials: true,
  },
  {
    id: 'admin.case_study_authorizations_create',
    path: '/api/admin/case-studies/:id/authorizations',
    pathPattern: /^\/api\/admin\/case-studies\/[^/]+\/authorizations$/,
    scope: 'admin_protected',
    corsProfile: 'admin',
    allowedMethods: ['POST', 'OPTIONS'],
    allowedHeaders: ADMIN_CORS_HEADERS,
    allowCredentials: true,
  },
  {
    id: 'admin.case_study_restore',
    path: '/api/admin/case-studies/:id/revisions/:rev/restore',
    pathPattern: /^\/api\/admin\/case-studies\/[^/]+\/revisions\/[^/]+\/restore$/,
    scope: 'admin_protected',
    corsProfile: 'admin',
    allowedMethods: ['POST', 'OPTIONS'],
    allowedHeaders: ADMIN_CORS_HEADERS,
    allowCredentials: true,
  },
  {
    id: 'admin.case_study_revisions',
    path: '/api/admin/case-studies/:id/revisions',
    pathPattern: /^\/api\/admin\/case-studies\/[^/]+\/revisions$/,
    scope: 'admin_protected',
    corsProfile: 'admin',
    allowedMethods: ['GET', 'HEAD', 'OPTIONS'],
    allowedHeaders: ADMIN_CORS_HEADERS,
    allowCredentials: true,
  },
  {
    id: 'admin.case_study_draft',
    path: '/api/admin/case-studies/:id/draft',
    pathPattern: /^\/api\/admin\/case-studies\/[^/]+\/draft$/,
    scope: 'admin_protected',
    corsProfile: 'admin',
    allowedMethods: ['PATCH', 'OPTIONS'],
    allowedHeaders: ADMIN_CORS_HEADERS,
    allowCredentials: true,
  },
  {
    id: 'admin.case_study_submit_review',
    path: '/api/admin/case-studies/:id/submit-review',
    pathPattern: /^\/api\/admin\/case-studies\/[^/]+\/submit-review$/,
    scope: 'admin_protected',
    corsProfile: 'admin',
    allowedMethods: ['POST', 'OPTIONS'],
    allowedHeaders: ADMIN_CORS_HEADERS,
    allowCredentials: true,
  },
  {
    id: 'admin.case_study_approve',
    path: '/api/admin/case-studies/:id/approve',
    pathPattern: /^\/api\/admin\/case-studies\/[^/]+\/approve$/,
    scope: 'admin_protected',
    corsProfile: 'admin',
    allowedMethods: ['POST', 'OPTIONS'],
    allowedHeaders: ADMIN_CORS_HEADERS,
    allowCredentials: true,
  },
  {
    id: 'admin.case_study_reject',
    path: '/api/admin/case-studies/:id/reject',
    pathPattern: /^\/api\/admin\/case-studies\/[^/]+\/reject$/,
    scope: 'admin_protected',
    corsProfile: 'admin',
    allowedMethods: ['POST', 'OPTIONS'],
    allowedHeaders: ADMIN_CORS_HEADERS,
    allowCredentials: true,
  },
  {
    id: 'admin.case_study_publish',
    path: '/api/admin/case-studies/:id/publish',
    pathPattern: /^\/api\/admin\/case-studies\/[^/]+\/publish$/,
    scope: 'admin_protected',
    corsProfile: 'admin',
    allowedMethods: ['POST', 'OPTIONS'],
    allowedHeaders: ADMIN_CORS_HEADERS,
    allowCredentials: true,
  },
  {
    id: 'admin.case_study_unpublish',
    path: '/api/admin/case-studies/:id/unpublish',
    pathPattern: /^\/api\/admin\/case-studies\/[^/]+\/unpublish$/,
    scope: 'admin_protected',
    corsProfile: 'admin',
    allowedMethods: ['POST', 'OPTIONS'],
    allowedHeaders: ADMIN_CORS_HEADERS,
    allowCredentials: true,
  },
  {
    id: 'admin.case_study_archive',
    path: '/api/admin/case-studies/:id/archive',
    pathPattern: /^\/api\/admin\/case-studies\/[^/]+\/archive$/,
    scope: 'admin_protected',
    corsProfile: 'admin',
    allowedMethods: ['POST', 'OPTIONS'],
    allowedHeaders: ADMIN_CORS_HEADERS,
    allowCredentials: true,
  },
  {
    id: 'admin.case_study_detail',
    path: '/api/admin/case-studies/:id',
    pathPattern: /^\/api\/admin\/case-studies\/[^/]+$/,
    scope: 'admin_protected',
    corsProfile: 'admin',
    allowedMethods: ['GET', 'HEAD', 'OPTIONS'],
    allowedHeaders: ADMIN_CORS_HEADERS,
    allowCredentials: true,
  },
] as const;

export interface RouteLookupOptions {
  allowDiagnosticRoutes: boolean;
}

function matchRoute(pathname: string): CanonicalRouteSpec | undefined {
  return CANONICAL_ROUTES.find((route) =>
    route.pathPattern ? route.pathPattern.test(pathname) : route.path === pathname
  );
}

export function resolveCanonicalRoute(
  pathname: string,
  options: RouteLookupOptions
): CanonicalRouteSpec | undefined {
  const matched = matchRoute(pathname);
  if (!matched) {
    return undefined;
  }
  if (matched.localDiagnosticOnly && !options.allowDiagnosticRoutes) {
    return undefined;
  }
  return matched;
}

export function resolveCanonicalRouteId(
  pathname: string,
  options: RouteLookupOptions = { allowDiagnosticRoutes: true }
): CanonicalRouteId {
  return resolveCanonicalRoute(pathname, options)?.id ?? 'unknown_route';
}

export function resolveRouteScope(pathname: string): RouteScope {
  const exact = matchRoute(pathname);
  if (exact) {
    return exact.scope;
  }
  if (pathname.startsWith('/api/admin')) {
    return 'admin_protected';
  }
  if (
    pathname.startsWith('/api/pricing') ||
    pathname.startsWith('/api/articles') ||
    pathname.startsWith('/api/case-studies')
  ) {
    return 'public_content';
  }
  if (
    pathname.startsWith('/api/security') ||
    pathname.startsWith('/api/enquiries') ||
    pathname.startsWith('/api/contact') ||
    pathname.startsWith('/api/chat')
  ) {
    return 'public_intake';
  }
  return 'unknown';
}
