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
    allowedHeaders: ['Content-Type', 'Authorization', 'CF-Access-Jwt-Assertion', 'X-Request-Id'],
    allowCredentials: true,
  },
  {
    id: 'admin.security_context',
    path: '/api/admin/security/context',
    scope: 'admin_protected',
    corsProfile: 'admin',
    allowedMethods: ['GET', 'HEAD', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization', 'CF-Access-Jwt-Assertion', 'X-Request-Id'],
    allowCredentials: true,
  },
  {
    id: 'admin.enquiries_list',
    path: '/api/admin/enquiries',
    scope: 'admin_protected',
    corsProfile: 'admin',
    allowedMethods: ['GET', 'HEAD', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization', 'CF-Access-Jwt-Assertion', 'X-Request-Id'],
    allowCredentials: true,
  },
  {
    id: 'admin.enquiry_status',
    path: '/api/admin/enquiries/:id/status',
    pathPattern: /^\/api\/admin\/enquiries\/[^/]+\/status$/,
    scope: 'admin_protected',
    corsProfile: 'admin',
    allowedMethods: ['PATCH', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization', 'CF-Access-Jwt-Assertion', 'X-Request-Id'],
    allowCredentials: true,
  },
  {
    id: 'admin.enquiry_detail',
    path: '/api/admin/enquiries/:id',
    pathPattern: /^\/api\/admin\/enquiries\/[^/]+$/,
    scope: 'admin_protected',
    corsProfile: 'admin',
    allowedMethods: ['GET', 'HEAD', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization', 'CF-Access-Jwt-Assertion', 'X-Request-Id'],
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
    pathname.startsWith('/api/security') ||
    pathname.startsWith('/api/enquiries') ||
    pathname.startsWith('/api/contact') ||
    pathname.startsWith('/api/chat') ||
    pathname.startsWith('/api/pricing')
  ) {
    return 'public_intake';
  }
  return 'unknown';
}
