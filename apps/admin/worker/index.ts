export interface AdminGatewayFetcher {
  fetch(input: Request | URL | string): Promise<Response>;
}

export interface AdminGatewayEnv {
  ASSETS: AdminGatewayFetcher;
  API: AdminGatewayFetcher;
  ADMIN_GATEWAY_ENV?: string;
}

const ADMIN_API_PREFIX = '/api/admin';
const STRICT_ADMIN_SECURITY_HEADERS: ReadonlyArray<readonly [string, string]> = [
  ['X-Robots-Tag', 'noindex, nofollow, noarchive'],
  ['Cache-Control', 'no-store'],
  ['X-Content-Type-Options', 'nosniff'],
  ['X-Frame-Options', 'DENY'],
  ['Referrer-Policy', 'no-referrer'],
];

function isApprovedAdminApiPath(pathname: string): boolean {
  return pathname === ADMIN_API_PREFIX || pathname.startsWith(`${ADMIN_API_PREFIX}/`);
}

function isApiPath(pathname: string): boolean {
  return pathname === '/api' || pathname.startsWith('/api/');
}

function applyAdminSecurityHeaders(headers: Headers): void {
  for (const [key, value] of STRICT_ADMIN_SECURITY_HEADERS) {
    headers.set(key, value);
  }
}

function jsonGatewayError(status: number, code: string, message: string): Response {
  const headers = new Headers({
    'Content-Type': 'application/json; charset=utf-8',
  });
  applyAdminSecurityHeaders(headers);
  return new Response(
    JSON.stringify({
      success: false,
      error: { code, message },
    }),
    { status, headers }
  );
}

export async function handleAdminGatewayRequest(
  request: Request,
  env: AdminGatewayEnv
): Promise<Response> {
  const url = new URL(request.url);
  const pathname = url.pathname;

  if (isApiPath(pathname)) {
    if (!isApprovedAdminApiPath(pathname)) {
      return jsonGatewayError(
        404,
        'NOT_FOUND',
        'Only /api/admin/* routes are reachable through the Admin same-origin gateway.'
      );
    }

    if (!env.API || typeof env.API.fetch !== 'function') {
      return jsonGatewayError(
        503,
        'SERVICE_UNAVAILABLE',
        'Admin API service binding is not configured.'
      );
    }

    const forwardHeaders = new Headers(request.headers);
    const gatewayEnv = (env.ADMIN_GATEWAY_ENV || '').trim().toLowerCase();
    if (gatewayEnv !== 'local') {
      // Defense-in-depth fail-closed: strip any local dev header whenever ADMIN_GATEWAY_ENV is non-local or unset.
      forwardHeaders.delete('x-dev-auth-email');
    }

    const method = request.method.toUpperCase();
    const canHaveBody = method !== 'GET' && method !== 'HEAD';
    const forwardedRequest = new Request(url.toString(), {
      method,
      headers: forwardHeaders,
      ...(canHaveBody && request.body ? { body: request.body } : {}),
      redirect: 'manual',
    });

    const upstreamResponse = await env.API.fetch(forwardedRequest);
    const responseHeaders = new Headers(upstreamResponse.headers);
    applyAdminSecurityHeaders(responseHeaders);

    return new Response(upstreamResponse.body, {
      status: upstreamResponse.status,
      statusText: upstreamResponse.statusText,
      headers: responseHeaders,
    });
  }

  if (!env.ASSETS || typeof env.ASSETS.fetch !== 'function') {
    return jsonGatewayError(
      503,
      'SERVICE_UNAVAILABLE',
      'Admin static assets binding is not configured.'
    );
  }

  const assetResponse = await env.ASSETS.fetch(request);
  const assetHeaders = new Headers(assetResponse.headers);
  assetHeaders.set('X-Robots-Tag', 'noindex, nofollow, noarchive');
  assetHeaders.set('X-Content-Type-Options', 'nosniff');
  assetHeaders.set('Referrer-Policy', 'no-referrer');
  const contentType = (assetHeaders.get('Content-Type') || '').toLowerCase();
  if (contentType.includes('text/html') || !assetHeaders.has('Cache-Control')) {
    assetHeaders.set('Cache-Control', 'no-store');
  }
  if (!assetHeaders.has('X-Frame-Options')) {
    assetHeaders.set('X-Frame-Options', 'DENY');
  }
  return new Response(assetResponse.body, {
    status: assetResponse.status,
    statusText: assetResponse.statusText,
    headers: assetHeaders,
  });
}

export default {
  fetch(request: Request, env: AdminGatewayEnv): Promise<Response> {
    return handleAdminGatewayRequest(request, env);
  },
};
