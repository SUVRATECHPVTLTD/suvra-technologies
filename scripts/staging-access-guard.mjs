import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { VERIFIED_OWNER_CLOUD_RESOURCES } from './validate-production-release.mjs';

export const CLOUDFLARE_API_BASE = 'https://api.cloudflare.com/client/v4';
export const VERIFIED_ACCOUNT_ID = VERIFIED_OWNER_CLOUD_RESOURCES.cloudflareAccountId;
export const VERIFIED_OWNER_POLICY_ID = VERIFIED_OWNER_CLOUD_RESOURCES.accessReusablePolicyId;
export const VERIFIED_OWNER_POLICY_NAME = VERIFIED_OWNER_CLOUD_RESOURCES.accessReusablePolicyName;
export const STAGING_ADMIN_APP_NAME = 'Suvra Staging Admin';
export const STAGING_API_ADMIN_APP_NAME = 'Suvra Staging API Admin Paths';
export const STAGING_ADMIN_WORKER_NAME = 'suvra-admin-staging';
export const STAGING_API_WORKER_NAME = 'suvra-api-staging';
export const STAGING_API_HOST = 'suvra-api-staging.suvratech.workers.dev';
export const STAGING_ADMIN_HOST = 'suvra-admin-staging.suvratech.workers.dev';
export const STAGING_ADMIN_API_EXACT_URI = `${STAGING_API_HOST}/api/admin`;
export const STAGING_ADMIN_API_WILDCARD_URI = `${STAGING_API_HOST}/api/admin/*`;

// Known public routes served by workers/suvra-api/src/app.ts that must stay reachable.
export const PUBLIC_STAGING_API_PATHS = Object.freeze([
  '/api/health',
  '/api/ready',
  '/api/version',
  '/api/enquiries',
  '/api/pricing',
  '/api/articles',
  '/api/case-studies',
  '/api/media/public-sample',
  '/api/chat',
  '/api/administrator',
]);

export const PROTECTED_STAGING_ADMIN_SAMPLE_PATHS = Object.freeze([
  '/api/admin',
  '/api/admin/',
  '/api/admin/me',
  '/api/admin/overview',
  '/api/admin/pricing/tier-001/approve',
]);

const WORKER_DESTINATION_TYPES = new Set([
  'worker',
  'preview_worker',
  'all_workers',
  'all_preview_workers',
]);

const SUPPORTED_DESTINATION_TYPES = new Set([
  'public',
  'worker',
  'preview_worker',
  'all_workers',
  'all_preview_workers',
]);

// Server-managed fields returned by GET /access/apps that must not be mutated in PUT/POST payloads.
const READ_ONLY_APP_FIELDS = new Set([
  'id',
  'uid',
  'aud',
  'created_at',
  'updated_at',
  'scim_config',
]);

// Mutable optional fields preserved verbatim when present on the remote app.
const PRESERVED_APP_CONFIG_FIELDS = Object.freeze([
  'name',
  'type',
  'session_duration',
  'app_launcher_visible',
  'auto_redirect_to_identity',
  'allowed_idps',
  'custom_deny_message',
  'custom_deny_url',
  'custom_non_identity_deny_url',
  'enable_binding_cookie',
  'http_only_cookie_attribute',
  'same_site_cookie_attribute',
  'skip_interstitial',
  'service_auth_401_redirect',
  'options_preflight_bypass',
  'path_cookie_attribute',
  'cors_headers',
  'logo_url',
  'tags',
  'read_service_tokens_from_header',
  'allow_authenticate_via_warp',
  'allow_iframe',
  'target_criteria',
]);

export function redactSecrets(input) {
  return String(input ?? '')
    .replace(/Bearer\s+[A-Za-z0-9._~+/=-]+/gi, 'Bearer [REDACTED]')
    .replace(/((?:CLOUDFLARE_API_TOKEN|api[_-]?token|authorization)\s*[:=]\s*["']?)[^\s"',}]+/gi, '$1[REDACTED]');
}

function stableNormalize(value) {
  if (Array.isArray(value)) return value.map(stableNormalize);
  if (value && typeof value === 'object') {
    const out = {};
    for (const key of Object.keys(value).sort()) {
      if (value[key] !== undefined) out[key] = stableNormalize(value[key]);
    }
    return out;
  }
  return value;
}

function stableKey(value) {
  return JSON.stringify(stableNormalize(value));
}

function sanitizeDestination(dest) {
  if (!dest || typeof dest !== 'object') return dest;
  const out = {};
  for (const key of Object.keys(dest).sort()) {
    if (dest[key] !== undefined) out[key] = stableNormalize(dest[key]);
  }
  return out;
}

function sanitizePolicyRef(policy) {
  if (typeof policy === 'string') return { id: policy };
  if (!policy || typeof policy !== 'object') return policy;
  const out = {};
  if (policy.id !== undefined && policy.id !== null) out.id = String(policy.id);
  if (policy.precedence !== undefined) out.precedence = policy.precedence;
  if (policy.name !== undefined && policy.name !== null) out.name = String(policy.name);
  if (policy.decision !== undefined && policy.decision !== null) out.decision = String(policy.decision);
  if (policy.reusable !== undefined) out.reusable = Boolean(policy.reusable);
  // Preserve inline (non-reusable) policy rule arrays so inline drift changes the state hash.
  if (out.reusable !== true) {
    if (Array.isArray(policy.include)) out.include = stableNormalize(policy.include);
    if (Array.isArray(policy.exclude)) out.exclude = stableNormalize(policy.exclude);
    if (Array.isArray(policy.require)) out.require = stableNormalize(policy.require);
  }
  return out;
}

function getEffectiveDestinations(app) {
  if (Array.isArray(app?.destinations) && app.destinations.length > 0) {
    return app.destinations.map(sanitizeDestination);
  }
  if (Array.isArray(app?.self_hosted_domains) && app.self_hosted_domains.length > 0) {
    return app.self_hosted_domains.map((uri) => sanitizeDestination({ type: 'public', uri: String(uri) }));
  }
  if (typeof app?.domain === 'string' && app.domain.trim()) {
    return [sanitizeDestination({ type: 'public', uri: app.domain.trim() })];
  }
  return [];
}

/**
 * Single canonical state projection shared by --inspect, --plan, and --snapshot-file.
 * Guarantees byte-identical SHA-256 hashes whether passed a raw Cloudflare API object,
 * a sanitized inspection record, or a round-tripped JSON snapshot.
 */
export function canonicalizeAppState(app) {
  const destinations = getEffectiveDestinations(app).sort((a, b) =>
    stableKey(a).localeCompare(stableKey(b))
  );
  const policies = (Array.isArray(app?.policies) ? app.policies.map(sanitizePolicyRef) : []).sort(
    (a, b) => {
      const pa = Number.isInteger(a?.precedence) ? a.precedence : Number.MAX_SAFE_INTEGER;
      const pb = Number.isInteger(b?.precedence) ? b.precedence : Number.MAX_SAFE_INTEGER;
      if (pa !== pb) return pa - pb;
      return String(a?.id ?? '').localeCompare(String(b?.id ?? ''));
    }
  );
  const selfHostedDomains =
    Array.isArray(app?.self_hosted_domains) && app.self_hosted_domains.length > 0
      ? [...app.self_hosted_domains].map((d) => String(d).trim()).sort()
      : null;

  return stableNormalize({
    id: app?.id ? String(app.id) : null,
    name: app?.name ? String(app.name) : null,
    aud: app?.aud ? String(app.aud) : null,
    type: app?.type ? String(app.type) : null,
    domain: app?.domain ? String(app.domain).trim() : null,
    session_duration: app?.session_duration ? String(app.session_duration) : null,
    destinations,
    self_hosted_domains: selfHostedDomains,
    policies,
  });
}

export function computeCanonicalAppStateSha256(app) {
  const canonical = JSON.stringify(canonicalizeAppState(app));
  return crypto.createHash('sha256').update(canonical, 'utf8').digest('hex');
}

function buildPolicyWriteRef(policy, fallbackPrecedence) {
  const id = typeof policy === 'string' ? policy : policy?.id;
  if (!id) return null;
  const precedence = typeof policy === 'object' && Number.isInteger(policy.precedence)
    ? policy.precedence
    : fallbackPrecedence;
  return { id: String(id), precedence };
}

function buildRemediation({ scope, includeEdit = false }) {
  const permissionLabel = includeEdit
    ? 'Account -> Access: Apps and Policies -> Read (for --inspect/--plan), Edit (only for a future Owner-approved write)'
    : 'Account -> Access: Apps and Policies -> Read';
  return [
    `Create or update a scoped Cloudflare Account API Token limited to account ${VERIFIED_ACCOUNT_ID}.`,
    `Grant permission: ${permissionLabel} (affected endpoint scope: ${scope}).`,
    'Supply the token only through the CLOUDFLARE_API_TOKEN environment variable in your local shell; never pass tokens via CLI flags, committed files, or chat logs.',
  ].join(' ');
}

export function classifyAccessApiError({ endpoint, status, errorCodes = [], message = '' }) {
  const codes = Array.isArray(errorCodes) ? errorCodes.map(Number) : [];
  const safeMsg = redactSecrets(message || 'Cloudflare API request failed.');
  const isPolicies = endpoint.includes('/access/policies');
  const scope = isPolicies ? 'Access Policies' : 'Access Apps';

  if (status === 401 || status === 403 || codes.includes(10000) || codes.includes(9109)) {
    if (codes.includes(9109)) {
      return {
        code: 'UNAUTHORIZED_ACCOUNT_SCOPE',
        endpoint,
        status,
        errorCodes: codes,
        message: `${scope} request rejected for account ${VERIFIED_ACCOUNT_ID}: ${safeMsg}`,
        remediation: buildRemediation({ scope }),
      };
    }
    return {
      code: isPolicies ? 'MISSING_ACCESS_POLICIES_PERMISSION' : 'MISSING_ACCESS_APPS_PERMISSION',
      endpoint,
      status,
      errorCodes: codes,
      message: `Missing required ${scope} Read permission (HTTP ${status}): ${safeMsg}`,
      remediation: buildRemediation({ scope }),
    };
  }

  return {
    code: 'CLOUDFLARE_API_ERROR',
    endpoint,
    status,
    errorCodes: codes,
    message: `${scope} request failed (HTTP ${status || 'network'}): ${safeMsg}`,
    remediation: 'Verify network connectivity, exact account ID, and Cloudflare API status.',
  };
}

function destinationMatchesUrl(dest, host, pathname) {
  if (!dest || typeof dest !== 'object') return false;
  if (WORKER_DESTINATION_TYPES.has(dest.type)) {
    const label = String(dest.worker_name ?? dest.name ?? dest.worker_id ?? '').toLowerCase();
    return dest.type === 'all_workers' || dest.type === 'all_preview_workers' || label === STAGING_API_WORKER_NAME;
  }
  if (dest.type !== 'public' || typeof dest.uri !== 'string') return false;
  const rawUri = dest.uri.trim().replace(/^https?:\/\//i, '');
  const slashIdx = rawUri.indexOf('/');
  const destHost = (slashIdx === -1 ? rawUri : rawUri.slice(0, slashIdx)).toLowerCase();
  const destPath = slashIdx === -1 ? '' : rawUri.slice(slashIdx);

  if (destHost !== host.toLowerCase()) return false;
  if (!destPath || destPath === '/' || destPath === '/*') return true;
  if (destPath.endsWith('/*')) {
    const prefix = destPath.slice(0, -1); // keep trailing '/'
    return pathname.startsWith(prefix);
  }
  if (destPath.endsWith('*')) {
    return pathname.startsWith(destPath.slice(0, -1));
  }
  return pathname === destPath;
}

function isApiWorkerWideDestination(dest) {
  if (!dest || typeof dest !== 'object') return false;
  if (dest.type === 'all_workers' || dest.type === 'all_preview_workers') return true;
  if (dest.type === 'worker' || dest.type === 'preview_worker') {
    const idOrName = String(dest.worker_name ?? dest.name ?? dest.worker_id ?? '').toLowerCase();
    return idOrName === STAGING_API_WORKER_NAME || idOrName.includes('suvra-api-staging');
  }
  if (dest.type === 'public' && typeof dest.uri === 'string') {
    const rawUri = dest.uri.trim().replace(/^https?:\/\//i, '');
    const slashIdx = rawUri.indexOf('/');
    const destHost = (slashIdx === -1 ? rawUri : rawUri.slice(0, slashIdx)).toLowerCase();
    const destPath = slashIdx === -1 ? '' : rawUri.slice(slashIdx);
    return destHost === STAGING_API_HOST && (!destPath || destPath === '/' || destPath === '/*');
  }
  return false;
}

function isValidAccountId(accountId) {
  return typeof accountId === 'string' && accountId.trim() === VERIFIED_ACCOUNT_ID;
}

/**
 * Validate a proposed PUT/POST /accounts/{account_id}/access/apps payload against the
 * current official Cloudflare Zero Trust Access Applications schema.
 *
 * @param {Record<string, any>} payload
 */
export function validateAccessUpdatePayload(payload) {
  const issues = [];
  const warnings = [];

  if (!payload || typeof payload !== 'object') {
    return {
      ok: false,
      destinationTypes: [],
      mixedDestinationTypes: false,
      issues: [
        {
          code: 'INVALID_ACCESS_PAYLOAD',
          message: 'Access application payload must be a JSON object.',
          remediation: 'Provide a valid Access application request body.',
        },
      ],
      warnings,
    };
  }

  for (const field of READ_ONLY_APP_FIELDS) {
    if (Object.prototype.hasOwnProperty.call(payload, field)) {
      issues.push({
        code: 'READ_ONLY_FIELD_IN_WRITE_PAYLOAD',
        message: `Server-managed read-only field "${field}" must not be sent in Access app write payloads.`,
        remediation: `Remove "${field}" from requestBody while preserving it in read-only assertions.`,
      });
    }
  }

  if (Object.prototype.hasOwnProperty.call(payload, 'self_hosted_domains')) {
    issues.push({
      code: 'DEPRECATED_SELF_HOSTED_DOMAINS_FIELD',
      message: 'Deprecated field "self_hosted_domains" must not be sent; use the unified "destinations" array.',
      remediation: 'Replace "self_hosted_domains" with destinations[] entries using type="public" and uri.',
    });
  }

  if (typeof payload.name !== 'string' || !payload.name.trim()) {
    issues.push({
      code: 'INVALID_APP_NAME',
      message: 'Access application "name" must be a non-empty string.',
      remediation: 'Preserve the existing Access application name.',
    });
  }

  if (payload.type !== 'self_hosted') {
    issues.push({
      code: 'INVALID_APP_TYPE',
      message: `Access application "type" must be "self_hosted" (received "${String(payload.type)}").`,
      remediation: 'Use type: "self_hosted".',
    });
  }

  const destinations = Array.isArray(payload.destinations) ? payload.destinations : [];
  if (destinations.length === 0) {
    issues.push({
      code: 'EMPTY_DESTINATIONS',
      message: 'Access application "destinations" array must contain at least one destination.',
      remediation: 'Include valid destination objects in destinations[].',
    });
  }

  const seenTypes = new Set();
  for (let i = 0; i < destinations.length; i += 1) {
    const dest = destinations[i];
    if (!dest || typeof dest !== 'object' || !SUPPORTED_DESTINATION_TYPES.has(dest.type)) {
      issues.push({
        code: 'INVALID_DESTINATION_TYPE',
        message: `destinations[${i}] has unsupported type "${String(dest?.type)}".`,
        remediation: 'Use a supported Cloudflare destination type (public, worker, preview_worker, all_workers, all_preview_workers).',
      });
      continue;
    }
    seenTypes.add(dest.type);

    if (dest.type === 'public') {
      if (typeof dest.uri !== 'string' || !dest.uri.trim()) {
        issues.push({
          code: 'MISSING_PUBLIC_DESTINATION_URI',
          message: `destinations[${i}] (type="public") requires a non-empty "uri" string.`,
          remediation: 'Set uri to the hostname or hostname/path (e.g. suvra-api-staging.suvratech.workers.dev/api/admin/*).',
        });
      }
      if (Object.prototype.hasOwnProperty.call(dest, 'worker_id')) {
        issues.push({
          code: 'CROSS_TYPE_DESTINATION_FIELD',
          message: `destinations[${i}] (type="public") must not include worker-only field "worker_id".`,
          remediation: 'Keep public and worker destination fields strictly separated.',
        });
      }
    } else if (dest.type === 'worker' || dest.type === 'preview_worker') {
      if (typeof dest.worker_id !== 'string' || !dest.worker_id.trim()) {
        issues.push({
          code: 'MISSING_WORKER_DESTINATION_ID',
          message: `destinations[${i}] (type="${dest.type}") requires a non-empty "worker_id".`,
          remediation: 'Preserve the verified worker_id returned by Cloudflare Access.',
        });
      }
      if (Object.prototype.hasOwnProperty.call(dest, 'uri')) {
        issues.push({
          code: 'CROSS_TYPE_DESTINATION_FIELD',
          message: `destinations[${i}] (type="${dest.type}") must not include public-only field "uri".`,
          remediation: 'Use type="public" with "uri" in a separate Access application for path-scoped API protection.',
        });
      }
    }
  }

  const destinationTypes = [...seenTypes].sort();
  const hasPublic = seenTypes.has('public');
  const hasWorker = [...seenTypes].some((t) => WORKER_DESTINATION_TYPES.has(t));
  const mixedDestinationTypes = hasPublic && hasWorker;

  if (mixedDestinationTypes) {
    issues.push({
      code: 'MIXED_DESTINATION_TYPES_BLOCKED',
      message:
        `Proposed destinations[] mixes incompatible Cloudflare destination paradigms (${destinationTypes.join(', ')}). ` +
        'Official Cloudflare Access schema treats direct Worker destinations (worker_id) and public URI destinations (uri) as distinct paradigms that cannot be assumed valid in one self_hosted app update.',
      remediation:
        `Leave "${STAGING_ADMIN_APP_NAME}" (id, aud, Worker destination, and Owner-only policy) untouched and create a separate self_hosted Access app using strictly type="public" URIs for /api/admin and /api/admin/* with reusable policy ${VERIFIED_OWNER_POLICY_NAME} (${VERIFIED_OWNER_POLICY_ID}).`,
    });
  }

  const policies = Array.isArray(payload.policies) ? payload.policies : [];
  if (policies.length === 0) {
    issues.push({
      code: 'EMPTY_POLICIES',
      message: 'Access application "policies" must include at least one policy reference.',
      remediation: `Attach reusable policy ${VERIFIED_OWNER_POLICY_NAME} (${VERIFIED_OWNER_POLICY_ID}).`,
    });
  } else {
    for (let i = 0; i < policies.length; i += 1) {
      const p = policies[i];
      if (!p || typeof p.id !== 'string' || !p.id.trim() || !Number.isInteger(p.precedence) || p.precedence < 1) {
        issues.push({
          code: 'INVALID_POLICY_REFERENCE',
          message: `policies[${i}] must contain a non-empty string "id" and integer "precedence" >= 1.`,
          remediation: 'Format each policy entry as { id: "<uuid>", precedence: <positive integer> }.',
        });
      }
    }
  }

  return {
    ok: issues.length === 0,
    destinationTypes,
    mixedDestinationTypes,
    issues,
    warnings,
  };
}

/**
 * Read-only inspection of Cloudflare Access applications and reusable policies.
 * Performs strictly HTTP GET requests and never exposes credentials in output.
 *
 * @param {object} [options]
 * @param {string} [options.accountId]
 * @param {string | null} [options.appId]
 * @param {string} [options.token]
 * @param {typeof globalThis.fetch} [options.fetchImpl]
 */
export async function inspectStagingAccessRemote({
  accountId = VERIFIED_ACCOUNT_ID,
  appId = null,
  token = process.env.CLOUDFLARE_API_TOKEN,
  fetchImpl = globalThis.fetch,
} = {}) {
  const issues = [];
  if (!isValidAccountId(accountId)) {
    return {
      ok: false,
      mode: 'inspect',
      accountId: String(accountId ?? ''),
      writesExecuted: 0,
      issues: [
        {
          code: 'ACCOUNT_ID_MISMATCH',
          message: `Refused inspection: expected exact verified account ID ${VERIFIED_ACCOUNT_ID}.`,
          remediation: `Pass --account-id ${VERIFIED_ACCOUNT_ID} or omit to use the verified default.`,
        },
      ],
      apps: [],
      policies: [],
    };
  }

  const trimmedToken = typeof token === 'string' ? token.trim() : '';
  if (!trimmedToken) {
    return {
      ok: false,
      mode: 'inspect',
      accountId: VERIFIED_ACCOUNT_ID,
      writesExecuted: 0,
      issues: [
        {
          code: 'MISSING_API_TOKEN',
          message: 'CLOUDFLARE_API_TOKEN is not set in the environment; read-only inspection cannot run.',
          remediation: buildRemediation({ scope: 'Access Apps and Access Policies' }),
        },
      ],
      apps: [],
      policies: [],
    };
  }

  const getJson = async (endpoint) => {
    const url = `${CLOUDFLARE_API_BASE}${endpoint}`;
    let res;
    try {
      res = await fetchImpl(url, {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${trimmedToken}`,
          Accept: 'application/json',
        },
      });
    } catch (err) {
      issues.push(
        classifyAccessApiError({
          endpoint,
          status: 0,
          message: err instanceof Error ? err.message : 'Network error',
        })
      );
      return null;
    }

    let body = null;
    try {
      body = await res.json();
    } catch {
      body = null;
    }

    if (!res.ok || body?.success === false) {
      const apiErrors = Array.isArray(body?.errors) ? body.errors : [];
      issues.push(
        classifyAccessApiError({
          endpoint,
          status: res.status,
          errorCodes: apiErrors.map((e) => e?.code).filter((c) => c !== undefined),
          message: apiErrors.map((e) => e?.message).filter(Boolean).join('; ') || res.statusText,
        })
      );
      return null;
    }
    return body?.result ?? null;
  };

  const appsEndpoint = `/accounts/${VERIFIED_ACCOUNT_ID}/access/apps`;
  const policiesEndpoint = `/accounts/${VERIFIED_ACCOUNT_ID}/access/policies`;

  const [listedApps, listedPolicies] = await Promise.all([
    getJson(appsEndpoint),
    getJson(policiesEndpoint),
  ]);

  let apps = Array.isArray(listedApps) ? listedApps : [];
  const policies = Array.isArray(listedPolicies) ? listedPolicies : [];

  if (appId && Array.isArray(listedApps)) {
    const detail = await getJson(`/accounts/${VERIFIED_ACCOUNT_ID}/access/apps/${encodeURIComponent(appId)}`);
    if (detail && typeof detail === 'object') {
      const idx = apps.findIndex((a) => a?.id === detail.id);
      if (idx === -1) apps = [...apps, detail];
      else apps = apps.map((a, i) => (i === idx ? detail : a));
    }
  } else if (Array.isArray(listedApps)) {
    const targetSummary = listedApps.find((a) => a?.name === STAGING_ADMIN_APP_NAME);
    if (targetSummary?.id) {
      const detail = await getJson(
        `/accounts/${VERIFIED_ACCOUNT_ID}/access/apps/${encodeURIComponent(targetSummary.id)}`
      );
      if (detail && typeof detail === 'object') {
        apps = apps.map((a) => (a?.id === detail.id ? detail : a));
      }
    }
  }

  const sanitizedApps = apps.map((app) => {
    const canonicalStateSha256 = computeCanonicalAppStateSha256(app);
    return {
      ...app,
      destinations: getEffectiveDestinations(app),
      policies: Array.isArray(app?.policies) ? app.policies.map(sanitizePolicyRef) : [],
      canonicalStateSha256,
    };
  });

  const sanitizedPolicies = policies.map((policy) => ({
    id: String(policy?.id ?? ''),
    name: String(policy?.name ?? ''),
    decision: String(policy?.decision ?? ''),
    reusable: Boolean(policy?.reusable),
    session_duration: policy?.session_duration ?? null,
    app_count: policy?.app_count ?? null,
  }));

  const stagingAdminApp = sanitizedApps.find((a) => a?.name === STAGING_ADMIN_APP_NAME) ?? null;
  const ownerPolicy = sanitizedPolicies.find((p) => p.id === VERIFIED_OWNER_POLICY_ID) ?? null;

  return {
    ok: issues.length === 0,
    mode: 'inspect',
    accountId: VERIFIED_ACCOUNT_ID,
    writesExecuted: 0,
    summary: {
      appCount: sanitizedApps.length,
      policyCount: sanitizedPolicies.length,
      stagingAdminFound: Boolean(stagingAdminApp),
      stagingAdminAppId: stagingAdminApp?.id ?? null,
      stagingAdminAud: stagingAdminApp?.aud ?? null,
      stagingAdminStateSha256: stagingAdminApp?.canonicalStateSha256 ?? null,
      ownerPolicyFound: Boolean(ownerPolicy),
      ownerPolicyId: ownerPolicy?.id ?? null,
      ownerPolicyName: ownerPolicy?.name ?? null,
    },
    apps: sanitizedApps,
    policies: sanitizedPolicies,
    issues,
  };
}

/**
 * Build a fail-closed dry-run plan preserving Suvra Staging Admin, its existing Worker
 * destination, Owner-only policy, and AUD while planning path-specific /api/admin protection.
 * Validates the proposed payload against the official Cloudflare Access Applications schema.
 *
 * @param {object} [options]
 * @param {Array<Record<string, any>>} [options.remoteApps]
 * @param {Array<Record<string, any>>} [options.remotePolicies]
 * @param {string} [options.accountId]
 * @param {string} [options.targetAppName]
 * @param {string | null} [options.appId]
 */
export function buildStagingAccessPlan({
  remoteApps = [],
  remotePolicies = [],
  accountId = VERIFIED_ACCOUNT_ID,
  targetAppName = STAGING_ADMIN_APP_NAME,
  appId = null,
} = {}) {
  const issues = [];
  const warnings = [];

  if (!isValidAccountId(accountId)) {
    issues.push({
      code: 'ACCOUNT_ID_MISMATCH',
      message: `Refused plan: expected exact verified account ID ${VERIFIED_ACCOUNT_ID}.`,
      remediation: `Use account ID ${VERIFIED_ACCOUNT_ID}.`,
    });
  }

  const matchingByName = remoteApps.filter((a) => a?.name === targetAppName);
  if (matchingByName.length === 0) {
    issues.push({
      code: 'STAGING_ADMIN_APP_NOT_FOUND',
      message: `Could not locate Access application named "${targetAppName}".`,
      remediation: 'Verify the exact remote app name via --inspect before planning any update.',
    });
  } else if (matchingByName.length > 1) {
    issues.push({
      code: 'AMBIGUOUS_STAGING_ADMIN_APP',
      message: `Found ${matchingByName.length} Access applications named "${targetAppName}".`,
      remediation: 'Pass --app-id <uuid> matching the exact intended application.',
    });
  }

  const targetApp = appId
    ? remoteApps.find((a) => a?.id === appId) ?? null
    : matchingByName.length === 1
      ? matchingByName[0]
      : null;

  if (appId && !targetApp) {
    issues.push({
      code: 'APP_ID_NOT_FOUND',
      message: `Specified --app-id "${appId}" was not found in inspected remote applications.`,
      remediation: 'Run --inspect to verify the exact Access application ID.',
    });
  } else if (appId && targetApp && targetApp.name !== targetAppName) {
    issues.push({
      code: 'APP_ID_NAME_MISMATCH',
      message: `Specified --app-id "${appId}" belongs to "${targetApp.name}", not "${targetAppName}".`,
      remediation: `Verify the ID for "${targetAppName}" before planning.`,
    });
  }

  const ownerPolicyRecord = remotePolicies.find((p) => p?.id === VERIFIED_OWNER_POLICY_ID) ?? null;
  if (!ownerPolicyRecord) {
    issues.push({
      code: 'OWNER_POLICY_NOT_FOUND',
      message: `Verified reusable policy ${VERIFIED_OWNER_POLICY_NAME} (${VERIFIED_OWNER_POLICY_ID}) was not found.`,
      remediation: 'Verify Access Policies Read permission and confirm policy ID has not changed.',
    });
  }

  if (!targetApp || issues.length > 0) {
    return {
      ok: false,
      mode: 'plan',
      dryRun: true,
      writesExecuted: 0,
      accountId: VERIFIED_ACCOUNT_ID,
      issues,
      warnings,
      plan: null,
    };
  }

  if (!targetApp.id || !targetApp.aud) {
    issues.push({
      code: 'MISSING_APP_IDENTITY_FIELDS',
      message: 'Remote app record is missing id or aud; cannot guarantee preservation.',
      remediation: 'Fetch full app details via GET /accounts/{account_id}/access/apps/{app_id}.',
    });
  }

  const existingDestinations = getEffectiveDestinations(targetApp);
  if (existingDestinations.length === 0) {
    issues.push({
      code: 'MISSING_EXISTING_DESTINATIONS',
      message: `Existing app "${targetApp.name}" has no destinations to preserve.`,
      remediation: 'Inspect the full app object before modifying destinations.',
    });
  }

  const existingWorkerDestinations = existingDestinations.filter((d) =>
    WORKER_DESTINATION_TYPES.has(d?.type)
  );
  const existingWideApiDestinations = existingDestinations.filter(isApiWorkerWideDestination);
  if (existingWideApiDestinations.length > 0) {
    issues.push({
      code: 'WORKER_WIDE_API_DESTINATION_DETECTED',
      message:
        `Existing destination covers all paths on ${STAGING_API_WORKER_NAME} / ${STAGING_API_HOST}. ` +
        'Cloudflare Worker-wide destinations are NOT path-scoped and would block public API paths.',
      remediation:
        'Remove the broad API destination only in a separate Owner-approved change and use explicit type="public" URIs for /api/admin and /api/admin/*.',
    });
  }

  const existingPolicies = Array.isArray(targetApp.policies) ? targetApp.policies : [];
  const hasOwnerPolicyAttached = existingPolicies.some(
    (p) => (typeof p === 'string' ? p : p?.id) === VERIFIED_OWNER_POLICY_ID
  );
  if (!hasOwnerPolicyAttached) {
    issues.push({
      code: 'OWNER_POLICY_NOT_ATTACHED',
      message: `Existing app "${targetApp.name}" does not currently attach ${VERIFIED_OWNER_POLICY_NAME} (${VERIFIED_OWNER_POLICY_ID}).`,
      remediation: 'Confirm the intended Owner-only policy attachment before updating this app.',
    });
  }

  const plannedAdditions = [
    { type: 'public', uri: STAGING_ADMIN_API_EXACT_URI },
    { type: 'public', uri: STAGING_ADMIN_API_WILDCARD_URI },
  ];

  const existingPublicUris = new Set(
    existingDestinations
      .filter((d) => d?.type === 'public' && typeof d.uri === 'string')
      .map((d) => d.uri.trim().replace(/^https?:\/\//i, '').toLowerCase())
  );

  const destinationsToAdd = plannedAdditions.filter((d) => !existingPublicUris.has(d.uri.toLowerCase()));
  const finalDestinations = [...existingDestinations, ...destinationsToAdd];

  const uncoveredAdminPaths = PROTECTED_STAGING_ADMIN_SAMPLE_PATHS.filter(
    (p) => !finalDestinations.some((d) => destinationMatchesUrl(d, STAGING_API_HOST, p))
  );
  if (uncoveredAdminPaths.length > 0) {
    issues.push({
      code: 'ADMIN_PATH_NOT_COVERED',
      message: `Planned destinations do not cover admin paths: ${uncoveredAdminPaths.join(', ')}.`,
      remediation: 'Ensure both /api/admin and /api/admin/* public URI destinations are included.',
    });
  }

  const interceptedPublicPaths = PUBLIC_STAGING_API_PATHS.filter((p) =>
    finalDestinations.some((d) => destinationMatchesUrl(d, STAGING_API_HOST, p))
  );
  if (interceptedPublicPaths.length > 0) {
    issues.push({
      code: 'PUBLIC_API_PATH_CONFLICT',
      message: `Planned destinations would unexpectedly protect public API paths: ${interceptedPublicPaths.join(', ')}.`,
      remediation: 'Use strictly path-scoped type="public" URIs (/api/admin and /api/admin/*); never attach suvra-api-staging as a Worker-wide destination.',
    });
  }

  const finalPolicies = existingPolicies
    .map((policy, idx) => buildPolicyWriteRef(policy, idx + 1))
    .filter(Boolean);

  // Build official PUT /accounts/{account_id}/access/apps/{app_id} body preserving existing fields.
  const putBody = {};
  for (const field of PRESERVED_APP_CONFIG_FIELDS) {
    if (!READ_ONLY_APP_FIELDS.has(field) && targetApp[field] !== undefined) {
      putBody[field] = targetApp[field];
    }
  }
  putBody.name = targetApp.name;
  putBody.type = targetApp.type || 'self_hosted';
  putBody.destinations = finalDestinations;
  putBody.policies = finalPolicies;

  const schemaValidation = validateAccessUpdatePayload(putBody);
  issues.push(...schemaValidation.issues);
  warnings.push(...schemaValidation.warnings);

  // Build separate homogeneous type="public" dry-run plan recommended when existing app uses type="worker".
  const separateAppRequestBody = {
    name: STAGING_API_ADMIN_APP_NAME,
    type: 'self_hosted',
    session_duration: targetApp.session_duration || '24h',
    app_launcher_visible: false,
    destinations: [...plannedAdditions],
    policies: [{ id: VERIFIED_OWNER_POLICY_ID, precedence: 1 }],
  };
  const separateAppSchemaValidation = validateAccessUpdatePayload(separateAppRequestBody);

  const recommendedSeparateAppPlan = schemaValidation.mixedDestinationTypes
    ? {
        operation: 'CREATE_SEPARATE_PUBLIC_PATH_ACCESS_APP_DRY_RUN',
        method: 'POST',
        endpoint: `${CLOUDFLARE_API_BASE}/accounts/${VERIFIED_ACCOUNT_ID}/access/apps`,
        leavesExistingAppUntouched: {
          appId: targetApp.id,
          appName: targetApp.name,
          aud: targetApp.aud,
          ownerPolicyId: VERIFIED_OWNER_POLICY_ID,
          existingDestinations,
        },
        audAlignmentNote:
          'A separate Access application issues its own distinct AUD. Before enabling direct browser access to suvra-api-staging/api/admin*, verify how CLOUDFLARE_ACCESS_AUD on suvra-api-staging validates tokens (Admin gateway Service Binding requests continue carrying the Suvra Staging Admin AUD unless configured otherwise).',
        schemaValidation: separateAppSchemaValidation,
        requestBody: separateAppRequestBody,
      }
    : null;

  if (targetApp.self_hosted_domains) {
    warnings.push(
      'Remote app returned legacy self_hosted_domains; proposed PUT payload uses the current official destinations array and omits deprecated self_hosted_domains.'
    );
  }
  if (existingWorkerDestinations.length > 0) {
    warnings.push(
      'Preserved existing Worker destination verbatim on Suvra Staging Admin. Cloudflare Worker destinations are Worker-wide (not path-scoped) and are NOT used for suvra-api-staging.'
    );
  }
  warnings.push(
    'Defense-in-depth reminder: keep Cf-Access-Jwt-Assertion signature, iss, aud, and email verification enabled inside suvra-api-staging /api/admin/* routes.'
  );

  const expectedRemoteStateSha256 = computeCanonicalAppStateSha256(targetApp);

  return {
    ok: issues.length === 0,
    mode: 'plan',
    dryRun: true,
    writesExecuted: 0,
    accountId: VERIFIED_ACCOUNT_ID,
    issues,
    warnings,
    plan: {
      operation: 'UPDATE_EXISTING_ACCESS_APP_DRY_RUN',
      method: 'PUT',
      endpoint: `${CLOUDFLARE_API_BASE}/accounts/${VERIFIED_ACCOUNT_ID}/access/apps/${targetApp.id}`,
      schemaNote:
        'Validated against current Cloudflare Zero Trust Access Applications schema: unified destinations[] array (type="public" with explicit path URIs for API scoping; mixed worker+public in one app is blocked fail-closed).',
      schemaValidation,
      recommendedSeparateAppPlan,
      preserved: {
        appId: targetApp.id,
        appName: targetApp.name,
        aud: targetApp.aud,
        ownerPolicyId: VERIFIED_OWNER_POLICY_ID,
        ownerPolicyName: VERIFIED_OWNER_POLICY_NAME,
        existingDestinations,
        existingWorkerDestinations,
        existingPolicies: existingPolicies.map(sanitizePolicyRef),
      },
      expectedRemoteStateSha256,
      destinationsAdded: destinationsToAdd,
      protectedApiSamplePaths: [...PROTECTED_STAGING_ADMIN_SAMPLE_PATHS],
      accessiblePublicApiSamplePaths: [...PUBLIC_STAGING_API_PATHS],
      requestBody: putBody,
      requiredForFutureWrite: [
        'OWNER_ACCESS_UPDATE_APPROVED=true',
        `--account-id ${VERIFIED_ACCOUNT_ID}`,
        `--app-id ${targetApp.id}`,
        `--expected-state-sha256 ${expectedRemoteStateSha256}`,
        'API Token permission: Account -> Access: Apps and Policies -> Edit',
      ],
    },
  };
}

/**
 * Validate prerequisites required before any future Owner-approved Access write.
 * Remote writes remain disabled in this implementation phase.
 *
 * @param {object} [options]
 * @param {string | null} [options.accountId]
 * @param {string | null} [options.appId]
 * @param {string | null} [options.expectedStateSha256]
 * @param {Record<string, string | undefined>} [options.env]
 * @param {Record<string, any> | null} [options.planResult]
 */
export function evaluateAccessWriteGate({
  accountId = null,
  appId = null,
  expectedStateSha256 = null,
  env = process.env,
  planResult = null,
} = {}) {
  const blockers = [];

  if (env.OWNER_ACCESS_UPDATE_APPROVED !== 'true') {
    blockers.push({
      code: 'OWNER_APPROVAL_REQUIRED',
      message: 'Explicit OWNER_ACCESS_UPDATE_APPROVED=true is required before any future Access write.',
    });
  }
  if (!isValidAccountId(accountId)) {
    blockers.push({
      code: 'ACCOUNT_ID_MISMATCH',
      message: `Exact verified account ID ${VERIFIED_ACCOUNT_ID} is required.`,
    });
  }
  if (!planResult?.ok || !planResult?.plan) {
    blockers.push({
      code: 'PLAN_NOT_READY',
      message: 'A passing dry-run plan with zero blockers is required before any future write.',
    });
  } else {
    if (!appId || appId !== planResult.plan.preserved.appId) {
      blockers.push({
        code: 'APP_ID_VERIFICATION_FAILED',
        message: 'Verified --app-id must exactly match the inspected Suvra Staging Admin app ID.',
      });
    }
    if (!expectedStateSha256 || expectedStateSha256 !== planResult.plan.expectedRemoteStateSha256) {
      blockers.push({
        code: 'REMOTE_STATE_DRIFT_OR_UNVERIFIED',
        message: 'Remote state SHA-256 hash is missing or does not match the inspected remote app state.',
      });
    }
  }

  // Writes are permanently disabled in this implementation phase.
  blockers.push({
    code: 'WRITE_EXECUTION_DISABLED_IN_PHASE',
    message: 'API writes are intentionally disabled; this tool operates strictly in read-only inspect and dry-run plan modes.',
  });

  return {
    allowed: false,
    writesExecuted: 0,
    blockers,
  };
}

function parseCliArgs(argv) {
  const opts = {
    mode: 'inspect',
    accountId: VERIFIED_ACCOUNT_ID,
    appId: null,
    snapshotFile: null,
    expectedStateSha256: null,
    json: false,
  };

  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (token === '--inspect') {
      opts.mode = 'inspect';
    } else if (token === '--plan') {
      opts.mode = 'plan';
    } else if (token === '--account-id' && argv[i + 1]) {
      opts.accountId = argv[++i];
    } else if (token === '--app-id' && argv[i + 1]) {
      opts.appId = argv[++i];
    } else if (token === '--snapshot-file' && argv[i + 1]) {
      opts.snapshotFile = argv[++i];
    } else if (token === '--expected-state-sha256' && argv[i + 1]) {
      opts.expectedStateSha256 = argv[++i];
    } else if (token === '--json') {
      opts.json = true;
    } else if (/^--(?:token|api-token|auth|secret)/i.test(token)) {
      throw new Error('Passing credentials via CLI flags is forbidden. Use CLOUDFLARE_API_TOKEN env var only.');
    } else if (/^--(?:apply|execute|execute-remote|write|put)$/i.test(token)) {
      throw new Error('Remote Access API writes are disabled in this phase. Use --inspect or --plan only.');
    } else {
      throw new Error(`Unsupported argument "${token}". Allowed flags: --inspect, --plan, --account-id, --app-id, --snapshot-file, --expected-state-sha256, --json.`);
    }
  }
  return opts;
}

function loadSnapshot(filePath) {
  const abs = path.resolve(filePath);
  const stat = fs.lstatSync(abs);
  if (stat.isSymbolicLink() || !stat.isFile()) {
    throw new Error('Snapshot path must be a regular file (symlinks rejected).');
  }
  const parsed = JSON.parse(fs.readFileSync(abs, 'utf8'));
  return {
    apps: Array.isArray(parsed?.apps) ? parsed.apps : [],
    policies: Array.isArray(parsed?.policies) ? parsed.policies : [],
  };
}

function formatTextReport(result) {
  const lines = [];
  if (result.mode === 'inspect') {
    lines.push(`[STAGING ACCESS INSPECT ${result.ok ? 'OK' : 'BLOCKED'}] account=${result.accountId} writesExecuted=0`);
    if (result.summary) {
      lines.push(
        `  apps=${result.summary.appCount} policies=${result.summary.policyCount} stagingAdminFound=${result.summary.stagingAdminFound} ownerPolicyFound=${result.summary.ownerPolicyFound}`
      );
      if (result.summary.stagingAdminAppId) {
        lines.push(`  appId=${result.summary.stagingAdminAppId} stateSha256=${result.summary.stagingAdminStateSha256}`);
      }
    }
  } else {
    lines.push(`[STAGING ACCESS PLAN DRY-RUN ${result.ok ? 'OK' : 'BLOCKED'}] account=${result.accountId} writesExecuted=0`);
    if (result.plan) {
      lines.push(`  ${result.plan.method} ${result.plan.endpoint}`);
      lines.push(`  preserveAppId=${result.plan.preserved.appId} preservePolicyId=${result.plan.preserved.ownerPolicyId}`);
      lines.push(`  expectedRemoteStateSha256=${result.plan.expectedRemoteStateSha256}`);
      lines.push(`  destinationsAdded=${result.plan.destinationsAdded.map((d) => d.uri).join(', ') || '(none)'}`);
      if (result.plan.recommendedSeparateAppPlan) {
        lines.push(
          `  recommendedSeparateApp=${result.plan.recommendedSeparateAppPlan.method} ${result.plan.recommendedSeparateAppPlan.endpoint} (${result.plan.recommendedSeparateAppPlan.requestBody.name})`
        );
      }
    }
  }
  for (const w of result.warnings || []) {
    lines.push(`  [WARN] ${w}`);
  }
  for (const issue of result.issues || []) {
    lines.push(`  [${issue.code}] ${redactSecrets(issue.message)}`);
    if (issue.remediation) lines.push(`    remediation: ${redactSecrets(issue.remediation)}`);
  }
  return lines.join('\n');
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  let cli;
  try {
    cli = parseCliArgs(process.argv.slice(2));
  } catch (err) {
    console.error(`[STAGING ACCESS GUARD REFUSED] ${redactSecrets(err instanceof Error ? err.message : String(err))}`);
    process.exit(1);
  }

  let result;
  if (cli.snapshotFile) {
    if (cli.mode !== 'plan') {
      console.error('[STAGING ACCESS GUARD REFUSED] --snapshot-file is supported with --plan for offline dry-run verification.');
      process.exit(1);
    }
    const snap = loadSnapshot(cli.snapshotFile);
    result = buildStagingAccessPlan({
      remoteApps: snap.apps,
      remotePolicies: snap.policies,
      accountId: cli.accountId,
      appId: cli.appId,
    });
  } else {
    const inspection = await inspectStagingAccessRemote({
      accountId: cli.accountId,
      appId: cli.appId,
    });
    if (cli.mode === 'inspect' || !inspection.ok) {
      result = inspection;
    } else {
      result = buildStagingAccessPlan({
        remoteApps: inspection.apps,
        remotePolicies: inspection.policies,
        accountId: cli.accountId,
        appId: cli.appId,
      });
    }
  }

  if (cli.json) {
    console.log(redactSecrets(JSON.stringify(result, null, 2)));
  } else {
    console.log(formatTextReport(result));
  }
  if (!result.ok) process.exit(1);
}
