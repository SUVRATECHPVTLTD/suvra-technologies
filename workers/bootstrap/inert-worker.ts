export const INERT_BOOTSTRAP_MODE_HEADER = 'X-Suvra-Bootstrap-Mode';
export const INERT_BOOTSTRAP_MODE_VALUE = 'inert-503';

export const INERT_BOOTSTRAP_SECURITY_HEADERS: ReadonlyArray<readonly [string, string]> = [
  ['Content-Type', 'application/json; charset=utf-8'],
  ['X-Robots-Tag', 'noindex, nofollow, noarchive'],
  ['Cache-Control', 'no-store, no-cache, must-revalidate'],
  ['Pragma', 'no-cache'],
  ['Expires', '0'],
  ['X-Content-Type-Options', 'nosniff'],
  ['X-Frame-Options', 'DENY'],
  ['Referrer-Policy', 'no-referrer'],
  [INERT_BOOTSTRAP_MODE_HEADER, INERT_BOOTSTRAP_MODE_VALUE],
];

const INERT_BOOTSTRAP_BODY = JSON.stringify({
  ok: false,
  status: 'bootstrap_inert',
  message: 'Staging service is provisioned in inert bootstrap mode.',
});

export function handleInertBootstrapRequest(request: Request): Response {
  const headers = new Headers();
  for (const [key, value] of INERT_BOOTSTRAP_SECURITY_HEADERS) {
    headers.set(key, value);
  }

  const isHead = request.method.toUpperCase() === 'HEAD';
  return new Response(isHead ? null : INERT_BOOTSTRAP_BODY, {
    status: 503,
    statusText: 'Service Unavailable',
    headers,
  });
}

export default {
  async fetch(request: Request): Promise<Response> {
    return handleInertBootstrapRequest(request);
  },
};
