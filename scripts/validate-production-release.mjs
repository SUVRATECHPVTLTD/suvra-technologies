import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

export const PRODUCTION_RELEASE_STATES = [
  'local_preparation',
  'awaiting_security_acceptance',
  'awaiting_owner_approval',
  'staging_configured',
  'staging_verified',
  'production_configured',
  'production_verified',
  'launch_approved',
  'launched',
  'rollback_required',
];

export const LOCAL_SENTINEL_D1_ID = '00000000-0000-0000-0000-000000000000';
export const ABSOLUTE_MAX_DAILY_AI_REQUESTS = 500;
export const ABSOLUTE_MAX_DAILY_AI_NEURONS = 8000;

const PLACEHOLDER_PATTERNS = [
  /^your_/i,
  /^replace_/i,
  /^my_/i,
  /^changeme$/i,
  /^placeholder/i,
  /^tbd$/i,
  /^todo$/i,
  /<[^>]+>/,
  /00000000-0000-0000-0000-000000000000/,
  /approved-domain/i,
  /suvra-d1-local/i,
  /suvra-public-media-local/i,
  /suvra-private-attachments-local/i,
  /b04-local-test/i,
  /local-test/i,
  /suvra-local-dev-salt/i,
  /\.example(?:$|[:/])/i,
  /\.invalid(?:$|[:/])/i,
  /\.local(?:$|[:/])/i,
];

export const HOSTING_LIFECYCLE_CLASSES = [
  'local_development',
  'provider_resource_provisioned',
  'preview_disabled_hosting',
  'staging_workers_dev',
  'restricted_workers_dev_deployment',
  'production_custom_domain_activation',
  'future_custom_domain_migration',
];

export const VERIFIED_OWNER_CLOUD_RESOURCES = Object.freeze({
  cloudflareAccountId: '98f006bee4385d7eb9111708b291723f',
  workersSubdomain: 'suvratech.workers.dev',
  accessTeamDomain: 'https://suvratech.cloudflareaccess.com',
  accessReusablePolicyName: 'Suvra-Owner-Only',
  accessReusablePolicyId: '58d30394-d397-4823-9043-a063ef716c15',
  stagingD1: {
    name: 'suvra-d1-staging',
    id: '03a93673-b1ba-4b0e-8c64-c45e8660e2ac',
    schemaMigrationsApplied: 6,
    schemaTables: 22,
  },
  productionD1: {
    name: 'suvra-d1-production',
    id: '5cb0baf1-8fa7-4b5c-b48f-acc6c8286eff',
    schemaMigrationsApplied: 0,
    schemaTables: 0,
  },
  productionTurnstileWidget: 'suvra-turnstile-production',
  customDomainDeferredByOwner: true,
});

export const APPROVED_PUBLIC_WORKERS_DEV_HOSTNAMES = new Set([
  'www.suvratech.workers.dev',
]);

export const APPROVED_STAGING_PUBLIC_WORKERS_DEV_HOSTNAMES = new Set([
  'suvra-staging.suvratech.workers.dev',
]);

export const APPROVED_STAGING_ADMIN_WORKERS_DEV_HOSTNAMES = new Set([
  'suvra-admin-staging.suvratech.workers.dev',
]);

export const APPROVED_STAGING_API_WORKERS_DEV_HOSTNAMES = new Set([
  'suvra-api-staging.suvratech.workers.dev',
]);

export const APPROVED_RESTRICTED_PROD_ADMIN_WORKERS_DEV_HOSTNAMES = new Set([
  'suvra-admin-prod.suvratech.workers.dev',
]);

export const APPROVED_RESTRICTED_PROD_API_WORKERS_DEV_HOSTNAMES = new Set([
  'suvra-api-prod.suvratech.workers.dev',
]);

function isPreviewOrLocalHostname(hostname) {
  const lower = String(hostname || '').trim().toLowerCase();
  return (
    !lower ||
    lower === 'localhost' ||
    lower === '127.0.0.1' ||
    lower === '::1' ||
    lower.endsWith('.workers.dev') ||
    lower.endsWith('.pages.dev') ||
    lower.endsWith('.run.app') ||
    lower.endsWith('.invalid') ||
    lower.endsWith('.local') ||
    lower.endsWith('.example') ||
    lower.endsWith('.test')
  );
}

function isApprovedCustomOrNonPreviewHostname(hostname) {
  const lower = String(hostname || '').trim().toLowerCase();
  if (!lower) return false;
  if (isPreviewOrLocalHostname(lower)) return false;
  if (/^\d{1,3}(?:\.\d{1,3}){3}$/.test(lower) || lower.includes(':')) return false;
  return /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/.test(
    lower
  );
}

function isApprovedPublicHostname(hostname) {
  const lower = String(hostname || '').trim().toLowerCase();
  if (!lower) return false;
  if (APPROVED_PUBLIC_WORKERS_DEV_HOSTNAMES.has(lower)) return true;
  return isApprovedCustomOrNonPreviewHostname(lower);
}

function isApprovedAdminHostname(hostname, target, workersDevDeferralApproved) {
  const lower = String(hostname || '').trim().toLowerCase();
  if (!lower) return false;
  // Never allow the public website origin or arbitrary preview workers.dev hosts as Admin origins
  if (APPROVED_PUBLIC_WORKERS_DEV_HOSTNAMES.has(lower)) return false;
  if (APPROVED_STAGING_PUBLIC_WORKERS_DEV_HOSTNAMES.has(lower)) return false;

  if (target === 'staging') {
    if (APPROVED_STAGING_ADMIN_WORKERS_DEV_HOSTNAMES.has(lower)) return true;
    return isApprovedCustomOrNonPreviewHostname(lower);
  }
  if (target === 'production') {
    if (workersDevDeferralApproved && APPROVED_RESTRICTED_PROD_ADMIN_WORKERS_DEV_HOSTNAMES.has(lower)) {
      return true;
    }
    return isApprovedCustomOrNonPreviewHostname(lower);
  }
  return false;
}

function isApprovedStagingPublicHostname(hostname) {
  const lower = String(hostname || '').trim().toLowerCase();
  if (!lower) return false;
  if (APPROVED_PUBLIC_WORKERS_DEV_HOSTNAMES.has(lower)) return false;
  if (APPROVED_STAGING_ADMIN_WORKERS_DEV_HOSTNAMES.has(lower)) return false;
  if (APPROVED_STAGING_PUBLIC_WORKERS_DEV_HOSTNAMES.has(lower)) return true;
  return isApprovedCustomOrNonPreviewHostname(lower);
}

function hasPlaceholderValue(val) {
  const trimmed = String(val || '').trim();
  if (!trimmed) return false;
  return PLACEHOLDER_PATTERNS.some((pattern) => pattern.test(trimmed));
}

export function stripJsonComments(input) {
  return String(input)
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/^\s*\/\/.*$/gm, '');
}

export function parseEnvText(text) {
  const result = {};
  for (const rawLine of String(text || '').split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eqIndex = line.indexOf('=');
    if (eqIndex <= 0) continue;
    const key = line.slice(0, eqIndex).trim();
    let value = line.slice(eqIndex + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    result[key] = value;
  }
  return result;
}

function addIssue(issues, code, check, message, remediation) {
  issues.push({
    code,
    check,
    severity: 'blocker',
    message,
    remediation,
  });
}

function inspectWranglerD1Status(repoRoot) {
  const workerWranglerPath = path.join(repoRoot, 'workers/suvra-api/wrangler.jsonc');
  if (!fs.existsSync(workerWranglerPath)) {
    return {
      stagingProvisioned: false,
      productionProvisioned: false,
      isolated: false,
    };
  }
  try {
    const ww = JSON.parse(stripJsonComments(fs.readFileSync(workerWranglerPath, 'utf8')));
    const stDb = Array.isArray(ww.env?.staging?.d1_databases)
      ? ww.env.staging.d1_databases.find((d) => d.binding === 'DB') ?? ww.env.staging.d1_databases[0]
      : null;
    const prDb = Array.isArray(ww.env?.production?.d1_databases)
      ? ww.env.production.d1_databases.find((d) => d.binding === 'DB') ?? ww.env.production.d1_databases[0]
      : null;

    const validEntry = (db, expectedName) =>
      Boolean(
        db &&
          db.binding === 'DB' &&
          db.database_name === expectedName &&
          isValidUuid(db.database_id) &&
          db.database_id !== LOCAL_SENTINEL_D1_ID &&
          !hasPlaceholderValue(db.database_id) &&
          db.migrations_dir === 'migrations' &&
          db.migrations_table === 'd1_migrations'
      );

    const stagingProvisioned = validEntry(stDb, 'suvra-d1-staging');
    const productionProvisioned = validEntry(prDb, 'suvra-d1-production');
    const isolated =
      Boolean(stDb && prDb) &&
      stDb.database_id !== prDb.database_id &&
      stDb.database_name !== prDb.database_name;

    return {
      stagingProvisioned,
      productionProvisioned,
      isolated,
    };
  } catch {
    return {
      stagingProvisioned: false,
      productionProvisioned: false,
      isolated: false,
    };
  }
}

export function buildCapabilityStatusMatrix(repoRoot = process.cwd(), env = {}) {
  const remoteApproved = env.OWNER_REMOTE_ACTIVATION_APPROVED === 'true';
  const d1Status = inspectWranglerD1Status(repoRoot);
  const d1Provisioned = d1Status.stagingProvisioned && d1Status.productionProvisioned && d1Status.isolated;
  return {
    websiteHosting: {
      sourceImplemented: fs.existsSync(path.join(repoRoot, 'wrangler.jsonc')),
      configurationTemplated:
        fs.existsSync(path.join(repoRoot, '.env.production.example')) ||
        fs.existsSync(path.join(repoRoot, 'config/env-templates/public-production.env.template')),
      providerProvisioned: false,
      remoteDeployed: false,
      remoteVerified: false,
      ownerAuthorized: remoteApproved,
      legalAuthorized: false,
      healthStatus: 'local_ready_preview_only',
    },
    publicDnsAndTls: {
      sourceImplemented: true,
      configurationTemplated: fs.existsSync(path.join(repoRoot, 'docs/B10-DOMAIN-DNS-TLS-GUIDE.md')),
      providerProvisioned: false,
      remoteDeployed: false,
      remoteVerified: false,
      ownerAuthorized: false,
      legalAuthorized: false,
      customDomainDeferredByOwner: true,
      temporaryWorkersDevSubdomain: 'suvratech.workers.dev',
      healthStatus: 'deferred_by_owner_temporary_workers_dev',
    },
    d1Database: {
      sourceImplemented: fs.existsSync(path.join(repoRoot, 'workers/suvra-api/migrations/0000_friendly_excalibur.sql')),
      configurationTemplated: fs.existsSync(path.join(repoRoot, 'workers/suvra-api/wrangler.jsonc')),
      providerProvisioned: d1Provisioned,
      stagingProvisioned: d1Status.stagingProvisioned,
      productionProvisioned: d1Status.productionProvisioned,
      stagingRemoteSchemasApplied: true,
      productionRemoteSchemasApplied: false,
      remoteSchemasApplied: false,
      remoteDeployed: false,
      remoteVerified: false,
      ownerAuthorized: remoteApproved,
      legalAuthorized: false,
      healthStatus: d1Provisioned ? 'provisioned_unmigrated_inactive' : 'not_provisioned',
    },
    apiWorker: {
      sourceImplemented: fs.existsSync(path.join(repoRoot, 'workers/suvra-api/src/app.ts')),
      configurationTemplated: fs.existsSync(path.join(repoRoot, 'workers/suvra-api/.dev.vars.production.example')),
      providerProvisioned: false,
      remoteDeployed: false,
      remoteVerified: false,
      ownerAuthorized: false,
      legalAuthorized: false,
      proposedStagingHost: 'suvra-api-staging.suvratech.workers.dev',
      proposedProdHost: 'suvra-api-prod.suvratech.workers.dev',
      healthStatus: 'not_provisioned',
    },
    r2StorageAndScreening: {
      sourceImplemented: fs.existsSync(path.join(repoRoot, 'workers/suvra-api/src/routes/adminMedia.ts')),
      configurationTemplated: fs.existsSync(path.join(repoRoot, 'docs/B10-R2-SCREENING-AND-ACTIVATION-GUIDE.md')),
      providerProvisioned: false,
      remoteDeployed: false,
      remoteVerified: false,
      ownerAuthorized: false,
      legalAuthorized: false,
      healthStatus: 'disabled_fail_closed',
    },
    zeroTrustAccessAndAdmin: {
      sourceImplemented: fs.existsSync(path.join(repoRoot, 'apps/admin/src/App.tsx')),
      sameOriginGatewayConfigured:
        fs.existsSync(path.join(repoRoot, 'apps/admin/wrangler.jsonc')) &&
        fs.existsSync(path.join(repoRoot, 'apps/admin/worker/index.ts')),
      configurationTemplated:
        fs.existsSync(path.join(repoRoot, 'apps/admin/.env.production.example')) ||
        fs.existsSync(path.join(repoRoot, 'config/env-templates/admin-production.env.template')),
      providerProvisioned: true,
      reusablePolicyProvisioned: true,
      reusablePolicyId: VERIFIED_OWNER_CLOUD_RESOURCES.accessReusablePolicyId,
      accessPolicyAttachedToAdminApps: false,
      remoteDeployed: false,
      remoteVerified: false,
      ownerAuthorized: false,
      legalAuthorized: false,
      proposedStagingHost: 'suvra-admin-staging.suvratech.workers.dev',
      proposedProdHost: 'suvra-admin-prod.suvratech.workers.dev',
      healthStatus: 'policy_provisioned_unattached_apps_undeployed',
    },
    turnstileAndEnquiries: {
      sourceImplemented: fs.existsSync(path.join(repoRoot, 'workers/suvra-api/src/routes/enquiries.ts')),
      configurationTemplated: fs.existsSync(path.join(repoRoot, 'workers/suvra-api/.dev.vars.production.example')),
      providerProvisioned: true,
      productionWidgetProvisioned: true,
      stagingWidgetProvisioned: false,
      remoteDeployed: false,
      remoteVerified: false,
      ownerAuthorized: false,
      legalAuthorized: false,
      healthStatus: 'disabled_fail_closed',
    },
    ociEncryptedBackups: {
      sourceImplemented: fs.existsSync(path.join(repoRoot, 'tools/backup/src/cli.ts')),
      configurationTemplated: fs.existsSync(path.join(repoRoot, 'tools/backup/.env.example')),
      providerProvisioned: false,
      remoteDeployed: false,
      remoteVerified: false,
      ownerAuthorized: false,
      legalAuthorized: false,
      healthStatus: 'disabled_fail_closed',
    },
    controlledLiveAi: {
      sourceImplemented: fs.existsSync(path.join(repoRoot, 'workers/suvra-api/src/routes/chat.ts')),
      configurationTemplated: fs.existsSync(path.join(repoRoot, 'docs/B10-AI-PRODUCTION-ACTIVATION-GUIDE.md')),
      providerProvisioned: false,
      remoteDeployed: false,
      remoteVerified: false,
      ownerAuthorized: false,
      legalAuthorized: false,
      healthStatus: 'disabled_fail_closed',
    },
    legalPolicies: {
      sourceImplemented: fs.existsSync(path.join(repoRoot, 'src/data/legalPolicies.ts')),
      configurationTemplated: fs.existsSync(path.join(repoRoot, 'docs/B10-LEGAL-AND-PRIVACY-APPROVAL-MATRIX.md')),
      providerProvisioned: false,
      remoteDeployed: false,
      remoteVerified: false,
      ownerAuthorized: false,
      legalAuthorized: false,
      healthStatus: 'draft_pending_counsel_review',
    },
    seoAndIndexing: {
      sourceImplemented: fs.existsSync(path.join(repoRoot, 'src/config/seoRoutes.ts')),
      configurationTemplated:
        fs.existsSync(path.join(repoRoot, '.env.production.example')) ||
        fs.existsSync(path.join(repoRoot, 'config/env-templates/public-production.env.template')),
      providerProvisioned: false,
      remoteDeployed: false,
      remoteVerified: false,
      ownerAuthorized: false,
      legalAuthorized: false,
      healthStatus: 'disabled_noindex_preview',
    },
  };
}

export const ALLOWED_REMOTE_AI_PROVIDER_MODES = ['disabled', 'workers_ai'];
export const ALLOWED_REMOTE_MEDIA_SCREENING_MODES = [
  'fail_closed_unconfigured',
  'external_webhook',
];
export const ALLOWED_STORAGE_TIER_POLICIES = ['standard_only'];

export const NUMERIC_LIMIT_SPECS = {
  ASSISTANT_MAX_DAILY_REQUESTS: {
    min: 1,
    max: ABSOLUTE_MAX_DAILY_AI_REQUESTS,
    issueCode: 'UNEXPECTED_AI_ACTIVATION',
    label: 'ASSISTANT_MAX_DAILY_REQUESTS',
  },
  ASSISTANT_MAX_DAILY_NEURONS: {
    min: 100,
    max: ABSOLUTE_MAX_DAILY_AI_NEURONS,
    issueCode: 'UNEXPECTED_AI_ACTIVATION',
    label: 'ASSISTANT_MAX_DAILY_NEURONS',
  },
  ASSISTANT_MAX_CONCURRENT_AI: {
    min: 1,
    max: 20,
    issueCode: 'INVALID_NUMERIC_LIMIT',
    label: 'ASSISTANT_MAX_CONCURRENT_AI',
  },
  ASSISTANT_MAX_SESSION_REQUESTS: {
    min: 1,
    max: 50,
    issueCode: 'INVALID_NUMERIC_LIMIT',
    label: 'ASSISTANT_MAX_SESSION_REQUESTS',
  },
  ASSISTANT_SESSION_WINDOW_SECONDS: {
    min: 60,
    max: 3600,
    issueCode: 'INVALID_NUMERIC_LIMIT',
    label: 'ASSISTANT_SESSION_WINDOW_SECONDS',
  },
  ASSISTANT_REQUEST_TIMEOUT_MS: {
    min: 2000,
    max: 20000,
    issueCode: 'INVALID_NUMERIC_LIMIT',
    label: 'ASSISTANT_REQUEST_TIMEOUT_MS',
  },
  ASSISTANT_MAX_INPUT_CHARS: {
    min: 50,
    max: 1000,
    issueCode: 'INVALID_NUMERIC_LIMIT',
    label: 'ASSISTANT_MAX_INPUT_CHARS',
  },
  ASSISTANT_MAX_OUTPUT_TOKENS: {
    min: 64,
    max: 800,
    issueCode: 'INVALID_NUMERIC_LIMIT',
    label: 'ASSISTANT_MAX_OUTPUT_TOKENS',
  },
  ASSISTANT_MAX_CONTEXT_TURNS: {
    min: 0,
    max: 8,
    issueCode: 'INVALID_NUMERIC_LIMIT',
    label: 'ASSISTANT_MAX_CONTEXT_TURNS',
  },
  ENQUIRY_RETENTION_DAYS: {
    min: 1,
    max: 3650,
    issueCode: 'INVALID_NUMERIC_LIMIT',
    label: 'ENQUIRY_RETENTION_DAYS',
  },
  MAX_BODY_BYTES: {
    min: 1024,
    max: 1048576,
    issueCode: 'INVALID_NUMERIC_LIMIT',
    label: 'MAX_BODY_BYTES',
  },
  MAX_IMAGE_UPLOAD_BYTES: {
    min: 1024,
    max: 5242880,
    issueCode: 'INVALID_NUMERIC_LIMIT',
    label: 'MAX_IMAGE_UPLOAD_BYTES',
  },
  MAX_PRIVATE_DOC_BYTES: {
    min: 1024,
    max: 10485760,
    issueCode: 'INVALID_NUMERIC_LIMIT',
    label: 'MAX_PRIVATE_DOC_BYTES',
  },
  MAX_PUBLIC_MEDIA_BUCKET_BYTES: {
    min: 65536,
    max: 9000000000,
    issueCode: 'INVALID_NUMERIC_LIMIT',
    label: 'MAX_PUBLIC_MEDIA_BUCKET_BYTES',
  },
  MAX_PRIVATE_ATTACHMENTS_BUCKET_BYTES: {
    min: 65536,
    max: 9000000000,
    issueCode: 'INVALID_NUMERIC_LIMIT',
    label: 'MAX_PRIVATE_ATTACHMENTS_BUCKET_BYTES',
  },
  MAX_PENDING_MEDIA_UPLOADS: {
    min: 1,
    max: 200,
    issueCode: 'INVALID_NUMERIC_LIMIT',
    label: 'MAX_PENDING_MEDIA_UPLOADS',
  },
  MEDIA_UPLOAD_TOKEN_TTL_SECONDS: {
    min: 15,
    max: 600,
    issueCode: 'INVALID_NUMERIC_LIMIT',
    label: 'MEDIA_UPLOAD_TOKEN_TTL_SECONDS',
  },
  MEDIA_DOWNLOAD_TOKEN_TTL_SECONDS: {
    min: 10,
    max: 300,
    issueCode: 'INVALID_NUMERIC_LIMIT',
    label: 'MEDIA_DOWNLOAD_TOKEN_TTL_SECONDS',
  },
};

function isValidUuid(value) {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
    String(value || '').trim()
  );
}

function isValidCloudflareAccountId(value) {
  const trimmed = String(value || '').trim();
  return /^[0-9a-f]{32}$/i.test(trimmed) && trimmed !== '0'.repeat(32);
}

function validateStrictIntegerField(env, key, spec, issues) {
  if (!Object.prototype.hasOwnProperty.call(env, key) || env[key] === undefined) {
    return undefined;
  }
  const raw = env[key];
  if (typeof raw === 'number') {
    if (!Number.isFinite(raw) || Number.isNaN(raw)) {
      addIssue(
        issues,
        'INVALID_NUMERIC_LIMIT',
        'numeric_limits',
        `${spec.label} must be a finite integer (received ${String(raw)}).`,
        `Set ${key} to an integer within [${spec.min}, ${spec.max}].`
      );
      return undefined;
    }
    if (!Number.isInteger(raw) || !Number.isSafeInteger(raw) || raw < 0) {
      addIssue(
        issues,
        'INVALID_NUMERIC_LIMIT',
        'numeric_limits',
        `${spec.label} must be a non-negative safe integer (received ${String(raw)}).`,
        `Set ${key} to an integer within [${spec.min}, ${spec.max}].`
      );
      return undefined;
    }
    if (raw < spec.min || raw > spec.max) {
      addIssue(
        issues,
        spec.issueCode,
        'numeric_limits',
        `${spec.label} (${raw}) is outside approved bounds [${spec.min}, ${spec.max}].`,
        `Set ${key} within [${spec.min}, ${spec.max}].`
      );
      return undefined;
    }
    return raw;
  }

  const trimmed = String(raw).trim();
  if (!trimmed) {
    addIssue(
      issues,
      'INVALID_NUMERIC_LIMIT',
      'numeric_limits',
      `${spec.label} is empty when specified.`,
      `Set ${key} to an integer within [${spec.min}, ${spec.max}] or omit it.`
    );
    return undefined;
  }
  if (!/^\d+$/.test(trimmed)) {
    addIssue(
      issues,
      'INVALID_NUMERIC_LIMIT',
      'numeric_limits',
      `${spec.label} ("${trimmed}") is not a valid unsigned integer (rejects NaN, Infinity, negatives, floats, and non-digits).`,
      `Set ${key} to an integer within [${spec.min}, ${spec.max}].`
    );
    return undefined;
  }
  const parsed = Number(trimmed);
  if (!Number.isSafeInteger(parsed)) {
    addIssue(
      issues,
      'INVALID_NUMERIC_LIMIT',
      'numeric_limits',
      `${spec.label} ("${trimmed}") exceeds safe integer range.`,
      `Set ${key} within [${spec.min}, ${spec.max}].`
    );
    return undefined;
  }
  if (parsed < spec.min || parsed > spec.max) {
    addIssue(
      issues,
      spec.issueCode,
      'numeric_limits',
      `${spec.label} (${parsed}) exceeds approved bounds [${spec.min}, ${spec.max}].`,
      `Enforce ${key} within [${spec.min}, ${spec.max}].`
    );
    return undefined;
  }
  return parsed;
}

export function validateRepositoryBaseline({ repoRoot = process.cwd() } = {}) {
  const issues = [];
  const rootWranglerPath = path.join(repoRoot, 'wrangler.jsonc');
  const workerWranglerPath = path.join(repoRoot, 'workers/suvra-api/wrangler.jsonc');
  const rootEnvExPath = path.join(repoRoot, '.env.example');
  const backupEnvExPath = path.join(repoRoot, 'tools/backup/.env.example');

  if (!fs.existsSync(rootWranglerPath)) {
    addIssue(issues, 'MISSING_ROOT_WRANGLER', 'repo_baseline', 'Missing root wrangler.jsonc.', 'Restore wrangler.jsonc.');
  } else {
    const rw = JSON.parse(stripJsonComments(fs.readFileSync(rootWranglerPath, 'utf8')));
    if (rw.name !== 'www') {
      addIssue(issues, 'ROOT_WORKER_NAME_MISMATCH', 'repo_baseline', 'Root wrangler.jsonc name must remain "www".', 'Set "name": "www".');
    }
    if (rw.assets?.not_found_handling !== '404-page') {
      addIssue(
        issues,
        'TRUE_404_NOT_FOUND_HANDLING_MISSING',
        'repo_baseline',
        'Root wrangler.jsonc must use native assets.not_found_handling="404-page" so unknown routes and missing assets return HTTP 404.',
        'Configure assets.not_found_handling="404-page".'
      );
    }
    if (rw.assets?.html_handling !== 'drop-trailing-slash') {
      addIssue(
        issues,
        'HTML_HANDLING_MISMATCH',
        'repo_baseline',
        'Root wrangler.jsonc must use assets.html_handling="drop-trailing-slash" to match canonical non-trailing-slash routes without redirect hops.',
        'Configure assets.html_handling="drop-trailing-slash".'
      );
    }
    if (rw.env?.staging) {
      if (rw.env.staging.name !== 'suvra-staging') {
        addIssue(
          issues,
          'ENVIRONMENT_BINDING_MISMATCH',
          'repo_baseline',
          'Root wrangler.jsonc env.staging name must be "suvra-staging".',
          'Set env.staging.name to "suvra-staging".'
        );
      }
      if (rw.env.staging.assets?.directory !== './dist-staging') {
        addIssue(
          issues,
          'WRANGLER_ASSETS_MISMATCH',
          'repo_baseline',
          'Root wrangler.jsonc env.staging assets.directory must be "./dist-staging".',
          'Configure env.staging.assets.directory="./dist-staging".'
        );
      }
      if (rw.env.staging.assets?.not_found_handling !== '404-page') {
        addIssue(
          issues,
          'TRUE_404_NOT_FOUND_HANDLING_MISSING',
          'repo_baseline',
          'Root wrangler.jsonc env.staging must preserve native assets.not_found_handling="404-page".',
          'Configure env.staging.assets.not_found_handling="404-page".'
        );
      }
    }
  }

  const adminWranglerPath = path.join(repoRoot, 'apps/admin/wrangler.jsonc');
  if (fs.existsSync(adminWranglerPath)) {
    const aw = JSON.parse(stripJsonComments(fs.readFileSync(adminWranglerPath, 'utf8')));
    if (aw.workers_dev !== false || aw.preview_urls !== false) {
      addIssue(
        issues,
        'UNSAFE_WORKERS_DEV_EXPOSURE',
        'repo_baseline',
        'Top-level apps/admin/wrangler.jsonc must keep workers_dev=false and preview_urls=false.',
        'Set top-level workers_dev=false and preview_urls=false in apps/admin/wrangler.jsonc.'
      );
    }
    const expectedAdminServices = {
      staging: { name: 'suvra-admin-staging', apiService: 'suvra-api-staging' },
      production: { name: 'suvra-admin-prod', apiService: 'suvra-api-prod' },
    };
    for (const [envName, exp] of Object.entries(expectedAdminServices)) {
      const block = aw.env?.[envName];
      const apiBinding = Array.isArray(block?.services)
        ? block.services.find((s) => s.binding === 'API')
        : null;
      if (!block || block.name !== exp.name || !apiBinding || apiBinding.service !== exp.apiService) {
        addIssue(
          issues,
          'ENVIRONMENT_BINDING_MISMATCH',
          'repo_baseline',
          `apps/admin/wrangler.jsonc env.${envName} must bind service "API" strictly to "${exp.apiService}" under worker "${exp.name}".`,
          `Bind env.${envName}.services API -> ${exp.apiService}.`
        );
      }
    }
  }

  if (fs.existsSync(path.join(repoRoot, 'public/_redirects')) || fs.existsSync(path.join(repoRoot, 'dist/_redirects'))) {
    addIssue(
      issues,
      'FORBIDDEN_REDIRECTS_FILE',
      'repo_baseline',
      'Obsolete _redirects file detected; violates Cloudflare Workers Static Assets policy (error 100324).',
      'Delete public/_redirects and dist/_redirects.'
    );
  }

  if (fs.existsSync(rootEnvExPath)) {
    const rootEnv = parseEnvText(fs.readFileSync(rootEnvExPath, 'utf8'));
    for (const flag of [
      'ALLOW_INDEXING',
      'VITE_ALLOW_INDEXING',
      'VITE_ENABLE_ENQUIRY_API',
      'VITE_ENABLE_CMS_API',
      'VITE_ENABLE_PRICING_API',
      'VITE_ENABLE_MEDIA_API',
      'VITE_ENABLE_ASSISTANT_AI',
    ]) {
      if (rootEnv[flag] === 'true') {
        addIssue(
          issues,
          'UNSAFE_DEFAULT_ACTIVATION_FLAG',
          'repo_baseline',
          `${flag} must default to "false" in .env.example.`,
          `Set ${flag}="false" in .env.example.`
        );
      }
    }
  }

  if (fs.existsSync(workerWranglerPath)) {
    const ww = JSON.parse(stripJsonComments(fs.readFileSync(workerWranglerPath, 'utf8')));
    const localDb = (ww.d1_databases || []).find((db) => db.binding === 'DB');
    if (!localDb || localDb.database_id !== LOCAL_SENTINEL_D1_ID || localDb.database_name !== 'suvra-d1-local') {
      addIssue(
        issues,
        'LOCAL_D1_SENTINEL_MISSING',
        'repo_baseline',
        'Top-level worker wrangler.jsonc must preserve suvra-d1-local with local sentinel D1 ID.',
        `Configure top-level DB binding with ${LOCAL_SENTINEL_D1_ID}.`
      );
    }

    const expectedByEnv = {
      staging: 'suvra-d1-staging',
      production: 'suvra-d1-production',
    };
    const seenIds = new Set();
    const seenNames = new Set();

    for (const envName of ['staging', 'production']) {
      const targetEnv = ww.env?.[envName];
      if (!targetEnv) {
        addIssue(issues, 'MISSING_WORKER_ENV_BLOCK', 'repo_baseline', `Missing env.${envName} in worker wrangler.jsonc.`, 'Add isolated env block.');
        continue;
      }
      const d1Entries = Array.isArray(targetEnv.d1_databases) ? targetEnv.d1_databases : [];
      if (d1Entries.some((db) => db.database_id === LOCAL_SENTINEL_D1_ID)) {
        addIssue(
          issues,
          'LOCAL_SENTINEL_D1_ID',
          'repo_baseline',
          `Local sentinel D1 ID leaked into env.${envName} in wrangler.jsonc.`,
          'Use isolated remote D1 UUIDs in staging and production.'
        );
      }
      const primaryDb = d1Entries.find((db) => db.binding === 'DB') ?? d1Entries[0];
      if (!primaryDb || primaryDb.binding !== 'DB' || !isValidUuid(primaryDb.database_id)) {
        addIssue(
          issues,
          'MISSING_D1_BINDING',
          'repo_baseline',
          `Worker env.${envName} must bind D1 database "DB" with a valid UUID.`,
          `Configure provisioned ${envName} D1 binding in wrangler.jsonc.`
        );
      } else {
        if (primaryDb.database_name !== expectedByEnv[envName]) {
          addIssue(
            issues,
            'D1_DATABASE_NAME_MISMATCH',
            'repo_baseline',
            `Worker env.${envName} D1 database_name ("${primaryDb.database_name}") must be "${expectedByEnv[envName]}".`,
            `Set database_name to "${expectedByEnv[envName]}".`
          );
        }
        if (primaryDb.migrations_dir !== 'migrations' || primaryDb.migrations_table !== 'd1_migrations') {
          addIssue(
            issues,
            'INVALID_D1_MIGRATIONS_CONFIG',
            'repo_baseline',
            `Worker env.${envName} D1 binding must declare migrations_dir="migrations" and migrations_table="d1_migrations".`,
            'Set migrations_dir and migrations_table explicitly.'
          );
        }
        if (seenIds.has(primaryDb.database_id) || seenNames.has(primaryDb.database_name)) {
          addIssue(
            issues,
            'SHARED_STAGING_PRODUCTION_RESOURCES',
            'repo_baseline',
            'Worker staging and production D1 bindings must never share database_id or database_name.',
            'Configure distinct staging and production D1 databases.'
          );
        }
        seenIds.add(primaryDb.database_id);
        seenNames.add(primaryDb.database_name);
      }
      if (targetEnv.vars?.DEV_AUTH_BYPASS === 'true' || targetEnv.vars?.ENABLE_DEV_TURNSTILE_BYPASS === 'true') {
        addIssue(
          issues,
          'UNSAFE_WORKER_DEV_BYPASS',
          'repo_baseline',
          `Dev bypass enabled in worker env.${envName} defaults.`,
          'Keep DEV_AUTH_BYPASS and ENABLE_DEV_TURNSTILE_BYPASS false.'
        );
      }
      if (targetEnv.vars?.ENABLE_ASSISTANT_AI === 'true' || targetEnv.vars?.ASSISTANT_PROVIDER_MODE !== 'disabled') {
        addIssue(
          issues,
          'UNEXPECTED_AI_ACTIVATION',
          'repo_baseline',
          `AI defaults must stay disabled in worker env.${envName}.`,
          'Keep ENABLE_ASSISTANT_AI="false" and ASSISTANT_PROVIDER_MODE="disabled".'
        );
      }
      const rateLimiters = Array.isArray(targetEnv.ratelimits) ? targetEnv.ratelimits : [];
      const rateLimiter = rateLimiters.find((rl) => rl && rl.name === 'RATE_LIMITER');
      if (!rateLimiter || !rateLimiter.namespace_id || !rateLimiter.simple?.limit || !rateLimiter.simple?.period) {
        addIssue(
          issues,
          'MISSING_RATE_LIMITER_BINDING',
          'repo_baseline',
          `Worker env.${envName} must declare distributed Cloudflare ratelimits binding "RATE_LIMITER" so staging/production requests do not fail closed with 500 CONFIG_ERROR.`,
          `Configure ratelimits entry with name: "RATE_LIMITER" under env.${envName} in workers/suvra-api/wrangler.jsonc.`
        );
      }
    }
  }

  if (fs.existsSync(backupEnvExPath)) {
    const bkEnv = parseEnvText(fs.readFileSync(backupEnvExPath, 'utf8'));
    if (
      bkEnv.BACKUP_MODE !== 'local' ||
      bkEnv.BACKUP_REMOTE_ENABLED !== 'false' ||
      bkEnv.BACKUP_SCHEDULE_ENABLED !== 'false' ||
      bkEnv.BACKUP_RETENTION_ENABLED !== 'false'
    ) {
      addIssue(
        issues,
        'UNSAFE_REMOTE_BACKUP_CONFIG',
        'repo_baseline',
        'tools/backup/.env.example must keep local mode and false remote/schedule/retention flags.',
        'Restore fail-closed backup defaults.'
      );
    }
  }

  return {
    ok: issues.length === 0,
    issues,
  };
}

/**
 * @param {{
 *   target?: string;
 *   service?: 'api' | 'public' | 'admin';
 *   env?: Record<string, unknown>;
 *   apiEnv?: Record<string, unknown> | null;
 *   peerEnv?: Record<string, unknown> | null;
 *   requirePeerEnv?: boolean;
 *   requireAccountIdentity?: boolean;
 *   wranglerConfig?: Record<string, unknown> | null;
 *   checkDeployRefusal?: boolean;
 *   previewDisabledHosting?: boolean;
 *   requireBootstrapTransitionVerified?: boolean;
 *   repoRoot?: string;
 * }} [options]
 */
const BACKEND_ONLY_SECRET_KEYS = new Set([
  'TURNSTILE_SECRET_KEY',
  'IP_HASH_SALT',
  'MEDIA_SIGNING_SECRET',
  'CLOUDFLARE_ACCESS_AUD',
  'D1_DATABASE_ID',
  'ADMIN_OWNER_EMAILS',
  'ADMIN_EDITOR_EMAILS',
  'NOTIFICATION_SIGNING_SECRET',
]);

/**
 * Validate release readiness configuration for local, preview, staging, or production targets.
 *
 * @param {object} [options]
 * @param {string} [options.target]
 * @param {string} [options.service]
 * @param {Record<string, unknown>} [options.env]
 * @param {Record<string, unknown> | null} [options.apiEnv]
 * @param {Record<string, unknown> | null} [options.peerEnv]
 * @param {boolean} [options.requirePeerEnv]
 * @param {boolean} [options.requireAccountIdentity]
 * @param {Record<string, any> | null} [options.wranglerConfig]
 * @param {boolean} [options.checkDeployRefusal]
 * @param {boolean} [options.previewDisabledHosting]
 * @param {boolean} [options.requireBootstrapTransitionVerified]
 * @param {string} [options.repoRoot]
 */
export function validateReleaseConfiguration({
  target = 'local',
  service = 'api',
  env = {},
  apiEnv = null,
  peerEnv = null,
  requirePeerEnv = false,
  requireAccountIdentity = false,
  wranglerConfig = null,
  checkDeployRefusal = false,
  previewDisabledHosting = false,
  requireBootstrapTransitionVerified = false,
  repoRoot = process.cwd(),
} = {}) {
  const issues = [];
  const warnings = [];
  const capabilities = buildCapabilityStatusMatrix(repoRoot, { ...(apiEnv || {}), ...env });

  if (target === 'local') {
    const repoResult = validateRepositoryBaseline({ repoRoot });
    issues.push(...repoResult.issues);
    const currentState =
      issues.length === 0 ? 'awaiting_owner_approval' : 'local_preparation';
    return {
      ok: issues.length === 0,
      target,
      service,
      hostingClass: 'local_development',
      releaseState: currentState,
      deployAllowed: false,
      deployBlockedReason: 'Remote deployment is blocked in local target and during B10-A without explicit B10-B approval.',
      issues,
      warnings,
      capabilities,
    };
  }

  if (target === 'preview' && previewDisabledHosting) {
    if (service !== 'public') {
      addIssue(
        issues,
        'INVALID_TARGET',
        'preview_hosting',
        `Disabled-feature preview hosting is only supported for service="public" (received "${service}").`,
        'Use --target staging|production for API/Admin deployments.'
      );
    }
    const repoResult = validateRepositoryBaseline({ repoRoot });
    issues.push(...repoResult.issues);
    if (wranglerConfig) {
      if (wranglerConfig.name !== 'www') {
        addIssue(issues, 'ROOT_WORKER_NAME_MISMATCH', 'wrangler_config', 'Preview static host wrangler name must be "www".', 'Set name: "www".');
      }
      if (wranglerConfig.assets?.directory !== './dist') {
        addIssue(issues, 'WRANGLER_ASSETS_MISMATCH', 'wrangler_config', 'Preview static host assets.directory must be "./dist".', 'Set assets.directory: "./dist".');
      }
      if (wranglerConfig.assets?.not_found_handling !== '404-page') {
        addIssue(
          issues,
          'TRUE_404_NOT_FOUND_HANDLING_MISSING',
          'wrangler_config',
          'Root assets.not_found_handling must be "404-page".',
          'Configure "404-page".'
        );
      }
    }
    for (const flag of [
      'ALLOW_INDEXING',
      'VITE_ALLOW_INDEXING',
      'VITE_ENABLE_ENQUIRY_API',
      'VITE_ENABLE_CMS_API',
      'VITE_ENABLE_PRICING_API',
      'VITE_ENABLE_MEDIA_API',
      'VITE_ENABLE_ASSISTANT_AI',
    ]) {
      if (env[flag] === 'true') {
        addIssue(
          issues,
          'UNAPPROVED_ACTIVATION_ON_PREVIEW',
          'preview_hosting',
          `Preview disabled-feature hosting forbids ${flag}=true.`,
          `Keep ${flag}="false" on workers.dev preview.`
        );
      }
    }
    const ok = issues.length === 0;
    return {
      ok,
      target: 'preview',
      service,
      hostingClass: 'preview_disabled_hosting',
      releaseState: ok ? 'awaiting_owner_approval' : 'local_preparation',
      deployAllowed: ok,
      ...(ok ? {} : { deployBlockedReason: 'Preview disabled-feature hosting validation failed.' }),
      issues,
      warnings,
      capabilities,
    };
  }

  if (target !== 'staging' && target !== 'production') {
    addIssue(
      issues,
      'INVALID_TARGET',
      'target',
      `Unsupported target "${target}". Must be local, preview (with --preview-disabled-hosting), staging, or production.`,
      'Specify --target local|staging|production.'
    );
    return {
      ok: false,
      target,
      service,
      hostingClass: 'rollback_required',
      releaseState: 'rollback_required',
      deployAllowed: false,
      issues,
      warnings,
      capabilities,
    };
  }

  // When backend API env is supplied separately (--api-env-file), enforce strict boundary:
  // frontend env files for `public` and `admin` must never carry backend secrets or private DB identifiers.
  if (apiEnv && (service === 'public' || service === 'admin')) {
    for (const [k, v] of Object.entries(env)) {
      if (BACKEND_ONLY_SECRET_KEYS.has(k) && String(v ?? '').trim() !== '') {
        addIssue(
          issues,
          'FRONTEND_ENV_BACKEND_SECRET_LEAK',
          'secret_boundary',
          `Frontend ${service} env file must never contain backend secret or private backend key "${k}". Keep backend secrets strictly in workers/suvra-api/.dev.vars.${target} / Wrangler secrets and supply --api-env-file.`,
          `Remove ${k} from frontend env file and pass backend evidence via --api-env-file.`
        );
      }
    }
  }

  // Merge Wrangler env vars (lowest precedence), optional split backend API env (middle precedence),
  // and explicit target env/overrides (highest precedence) while still validating Wrangler parity.
  const wranglerEnvBlock = wranglerConfig?.env?.[target];
  const mergedEnv = {
    ...(wranglerEnvBlock?.vars && typeof wranglerEnvBlock.vars === 'object' ? wranglerEnvBlock.vars : {}),
    ...(apiEnv && typeof apiEnv === 'object' ? apiEnv : {}),
    ...env,
  };
  const workersDevDeferralApproved = mergedEnv.OWNER_WORKERS_DEV_DEFERRAL_APPROVED === 'true';
  const customDomainMigrationApproved = mergedEnv.CUSTOM_DOMAIN_MIGRATION_APPROVED === 'true';

  // Validate Wrangler config bindings & environment parity when supplied
  if (wranglerConfig) {
    if (service === 'api') {
      if (!wranglerEnvBlock) {
        addIssue(
          issues,
          'MISSING_WORKER_ENV_BLOCK',
          'wrangler_env',
          `Wrangler config is missing required env.${target} block.`,
          `Define isolated env.${target} block in workers/suvra-api/wrangler.jsonc.`
        );
      } else {
        const effectiveWorkersDev =
          wranglerEnvBlock.workers_dev !== undefined ? wranglerEnvBlock.workers_dev : wranglerConfig.workers_dev;
        const effectivePreviewUrls =
          wranglerEnvBlock.preview_urls !== undefined ? wranglerEnvBlock.preview_urls : wranglerConfig.preview_urls;
        if (effectivePreviewUrls === true) {
          addIssue(
            issues,
            'UNSAFE_WORKERS_DEV_EXPOSURE',
            'wrangler_env',
            `API Worker ${target} must keep preview_urls=false so per-version URLs never bypass Access or hostname controls.`,
            'Set preview_urls: false.'
          );
        }
        if (effectiveWorkersDev === true && !workersDevDeferralApproved) {
          addIssue(
            issues,
            'UNSAFE_WORKERS_DEV_EXPOSURE',
            'wrangler_env',
            `API Worker ${target} sets workers_dev=true without explicit OWNER_WORKERS_DEV_DEFERRAL_APPROVED=true.`,
            'Set workers_dev: false for custom domains or provide OWNER_WORKERS_DEV_DEFERRAL_APPROVED=true for isolated workers.dev readiness.'
          );
        }
        const expectedEnvMarker = target === 'staging' ? 'staging' : 'prod';
        if (!String(wranglerEnvBlock.name || '').includes(expectedEnvMarker)) {
          addIssue(
            issues,
            'ENVIRONMENT_BINDING_MISMATCH',
            'wrangler_env',
            `Wrangler env.${target}.name ("${wranglerEnvBlock.name || ''}") does not identify ${target}.`,
            `Use isolated Worker name containing "${expectedEnvMarker}".`
          );
        }

        const d1List = Array.isArray(wranglerEnvBlock.d1_databases) ? wranglerEnvBlock.d1_databases : [];
        if (d1List.length === 0) {
          addIssue(
            issues,
            'MISSING_D1_BINDING',
            'wrangler_d1',
            `Wrangler env.${target} is missing mandatory D1 binding (d1_databases is empty).`,
            `Bind provisioned ${target} D1 database (binding: "DB").`
          );
        } else {
          const primaryDb = d1List.find((db) => db.binding === 'DB') ?? d1List[0];
          if (!primaryDb || primaryDb.binding !== 'DB') {
            addIssue(
              issues,
              'MISSING_D1_BINDING',
              'wrangler_d1',
              `Wrangler env.${target} must declare D1 binding named "DB".`,
              'Set binding: "DB" on primary D1 entry.'
            );
          }
          for (const db of d1List) {
            if (!db.database_id || db.database_id === LOCAL_SENTINEL_D1_ID || !isValidUuid(db.database_id)) {
              addIssue(
                issues,
                db.database_id === LOCAL_SENTINEL_D1_ID ? 'LOCAL_SENTINEL_D1_ID' : 'MISSING_D1_BINDING',
                'wrangler_d1',
                `Wrangler ${target} d1_databases entry uses missing, invalid, or local sentinel database_id.`,
                `Attach the provisioned ${target} D1 UUID database_id.`
              );
            }
            if (hasPlaceholderValue(db.database_id) || hasPlaceholderValue(db.database_name)) {
              addIssue(
                issues,
                'PLACEHOLDER_RESOURCE_ID',
                'wrangler_d1',
                `Wrangler ${target} D1 configuration uses placeholder values.`,
                'Replace placeholder names/IDs before remote deployment.'
              );
            }
          }
          if (primaryDb?.migrations_dir && primaryDb.migrations_dir !== 'migrations') {
            addIssue(
              issues,
              'INVALID_D1_MIGRATIONS_CONFIG',
              'wrangler_d1',
              `Wrangler env.${target} D1 migrations_dir ("${primaryDb.migrations_dir}") must be "migrations".`,
              'Set migrations_dir: "migrations".'
            );
          }
          if (primaryDb?.migrations_table && primaryDb.migrations_table !== 'd1_migrations') {
            addIssue(
              issues,
              'INVALID_D1_MIGRATIONS_CONFIG',
              'wrangler_d1',
              `Wrangler env.${target} D1 migrations_table ("${primaryDb.migrations_table}") must be "d1_migrations".`,
              'Set migrations_table: "d1_migrations".'
            );
          }
          if (primaryDb?.database_id && mergedEnv.D1_DATABASE_ID && primaryDb.database_id !== String(mergedEnv.D1_DATABASE_ID).trim()) {
            addIssue(
              issues,
              'ENVIRONMENT_BINDING_MISMATCH',
              'wrangler_d1',
              `Wrangler env.${target} D1 database_id ("${primaryDb.database_id}") does not match env D1_DATABASE_ID ("${mergedEnv.D1_DATABASE_ID}").`,
              'Align Wrangler D1 database_id and environment D1_DATABASE_ID.'
            );
          }
          const peerWranglerEnv = target === 'production' ? wranglerConfig?.env?.staging : wranglerConfig?.env?.production;
          const peerD1List = Array.isArray(peerWranglerEnv?.d1_databases) ? peerWranglerEnv.d1_databases : [];
          const peerPrimaryDb = peerD1List.find((db) => db.binding === 'DB') ?? peerD1List[0];
          if (
            primaryDb &&
            peerPrimaryDb &&
            ((primaryDb.database_id && peerPrimaryDb.database_id && primaryDb.database_id === peerPrimaryDb.database_id) ||
              (primaryDb.database_name && peerPrimaryDb.database_name && primaryDb.database_name === peerPrimaryDb.database_name))
          ) {
            addIssue(
              issues,
              'SHARED_STAGING_PRODUCTION_RESOURCES',
              'wrangler_d1',
              `Wrangler staging and production D1 configurations share identical database_id or database_name.`,
              'Keep staging and production D1 databases strictly isolated.'
            );
          }
        }

        // Check R2 bindings parity when media storage is enabled
        if (mergedEnv.ENABLE_MEDIA_STORAGE === 'true' || mergedEnv.ENABLE_PUBLIC_MEDIA_DELIVERY === 'true') {
          const r2List = Array.isArray(wranglerEnvBlock.r2_buckets) ? wranglerEnvBlock.r2_buckets : [];
          const pubR2 = r2List.find((b) => b.binding === 'PUBLIC_MEDIA_BUCKET');
          if (!pubR2 || !pubR2.bucket_name || hasPlaceholderValue(pubR2.bucket_name)) {
            addIssue(
              issues,
              'MISSING_R2_BINDING',
              'wrangler_r2',
              `Wrangler env.${target} missing valid PUBLIC_MEDIA_BUCKET binding while media storage is enabled.`,
              'Bind provisioned public media R2 bucket.'
            );
          }
          if (mergedEnv.ENABLE_PRIVATE_ATTACHMENTS === 'true') {
            const prvR2 = r2List.find((b) => b.binding === 'PRIVATE_ATTACHMENTS_BUCKET');
            if (!prvR2 || !prvR2.bucket_name || hasPlaceholderValue(prvR2.bucket_name)) {
              addIssue(
                issues,
                'MISSING_R2_BINDING',
                'wrangler_r2',
                `Wrangler env.${target} missing valid PRIVATE_ATTACHMENTS_BUCKET binding while private attachments are enabled.`,
                'Bind provisioned private attachments R2 bucket.'
              );
            }
          }
        }

        // Check Wrangler vars parity vs env.vars so safe env cannot mask unsafe Wrangler vars
        if (wranglerEnvBlock.vars) {
          for (const [vk, vv] of Object.entries(wranglerEnvBlock.vars)) {
            if (Object.prototype.hasOwnProperty.call(NUMERIC_LIMIT_SPECS, vk)) {
              validateStrictIntegerField(wranglerEnvBlock.vars, vk, NUMERIC_LIMIT_SPECS[vk], issues);
            }
            if (env[vk] !== undefined && String(env[vk]).trim() !== '' && String(vv).trim() !== '' && String(env[vk]).trim() !== String(vv).trim()) {
              addIssue(
                issues,
                'ENVIRONMENT_BINDING_MISMATCH',
                'wrangler_vars_parity',
                `Wrangler env.${target}.vars.${vk} ("${vv}") conflicts with supplied environment (${env[vk]}).`,
                `Align wrangler.jsonc env.${target}.vars.${vk} with validated configuration.`
              );
            }
          }
        }
      }
    } else if (service === 'admin') {
      if (!wranglerEnvBlock) {
        addIssue(
          issues,
          'MISSING_WORKER_ENV_BLOCK',
          'wrangler_admin',
          `Admin Wrangler config is missing required env.${target} block.`,
          `Define isolated env.${target} block in apps/admin/wrangler.jsonc.`
        );
      } else {
        const expectedAdminName = target === 'staging' ? 'suvra-admin-staging' : 'suvra-admin-prod';
        const expectedApiService = target === 'staging' ? 'suvra-api-staging' : 'suvra-api-prod';
        if (wranglerEnvBlock.name !== expectedAdminName) {
          addIssue(
            issues,
            'ENVIRONMENT_BINDING_MISMATCH',
            'wrangler_admin',
            `Admin Wrangler env.${target}.name ("${wranglerEnvBlock.name || ''}") must be "${expectedAdminName}".`,
            `Set name: "${expectedAdminName}".`
          );
        }
        const effectiveAdminWorkersDev =
          wranglerEnvBlock.workers_dev !== undefined ? wranglerEnvBlock.workers_dev : wranglerConfig.workers_dev;
        const effectiveAdminPreviewUrls =
          wranglerEnvBlock.preview_urls !== undefined ? wranglerEnvBlock.preview_urls : wranglerConfig.preview_urls;
        if (effectiveAdminPreviewUrls === true) {
          addIssue(
            issues,
            'UNSAFE_WORKERS_DEV_EXPOSURE',
            'wrangler_admin',
            `Admin Worker ${target} must keep preview_urls=false.`,
            'Set preview_urls: false.'
          );
        }
        if (effectiveAdminWorkersDev === true && !workersDevDeferralApproved) {
          addIssue(
            issues,
            'UNSAFE_WORKERS_DEV_EXPOSURE',
            'wrangler_admin',
            `Admin Worker ${target} sets workers_dev=true without OWNER_WORKERS_DEV_DEFERRAL_APPROVED=true.`,
            'Set workers_dev: false for custom domains or provide OWNER_WORKERS_DEV_DEFERRAL_APPROVED=true.'
          );
        }
        const servicesList = Array.isArray(wranglerEnvBlock.services) ? wranglerEnvBlock.services : [];
        const apiBinding = servicesList.find((s) => s.binding === 'API');
        if (!apiBinding || apiBinding.service !== expectedApiService) {
          addIssue(
            issues,
            'ENVIRONMENT_BINDING_MISMATCH',
            'wrangler_admin',
            `Admin Wrangler env.${target} must bind service "API" to "${expectedApiService}".`,
            `Configure services binding API -> ${expectedApiService}.`
          );
        }
        if (wranglerConfig.assets?.not_found_handling !== 'single-page-application') {
          addIssue(
            issues,
            'WRANGLER_ASSETS_MISMATCH',
            'wrangler_admin',
            'Admin Wrangler assets.not_found_handling must be "single-page-application".',
            'Configure assets.not_found_handling: "single-page-application".'
          );
        }
      }
    } else if (service === 'public') {
      if (target === 'staging') {
        const stagingBlock = wranglerConfig.env?.staging;
        if (!stagingBlock || stagingBlock.name !== 'suvra-staging') {
          addIssue(
            issues,
            'ENVIRONMENT_BINDING_MISMATCH',
            'wrangler_public',
            'Public staging deploy requires wrangler.jsonc env.staging with name "suvra-staging".',
            'Configure env.staging in wrangler.jsonc.'
          );
        } else if (stagingBlock.assets?.directory !== './dist-staging') {
          addIssue(
            issues,
            'WRANGLER_ASSETS_MISMATCH',
            'wrangler_public',
            'Public staging assets.directory must be "./dist-staging" so preview/www dist/ is never overwritten.',
            'Set env.staging.assets.directory: "./dist-staging".'
          );
        }
      } else {
        if (wranglerConfig.name !== 'www') {
          addIssue(issues, 'ROOT_WORKER_NAME_MISMATCH', 'wrangler_public', 'Public website wrangler config name must remain "www".', 'Set name: "www".');
        }
        if (wranglerConfig.assets?.directory !== './dist') {
          addIssue(issues, 'WRANGLER_ASSETS_MISMATCH', 'wrangler_public', 'Public website assets.directory must remain "./dist".', 'Set assets.directory: "./dist".');
        }
      }
    }
  }

  // Check Cloudflare account identity
  const hasExplicitEnvAccountId = Object.prototype.hasOwnProperty.call(mergedEnv, 'CLOUDFLARE_ACCOUNT_ID');
  const envAccountId = String(mergedEnv.CLOUDFLARE_ACCOUNT_ID ?? '').trim();
  const wranglerAccountId = String(wranglerConfig?.account_id ?? '').trim();
  const effectiveAccountId = hasExplicitEnvAccountId ? envAccountId : wranglerAccountId;
  if (hasExplicitEnvAccountId && !envAccountId) {
    addIssue(
      issues,
      'MISSING_ACCOUNT_IDENTITY',
      'account_identity',
      `CLOUDFLARE_ACCOUNT_ID is explicitly empty in ${target} configuration.`,
      'Specify verified 32-hex CLOUDFLARE_ACCOUNT_ID.'
    );
  } else if (requireAccountIdentity && !effectiveAccountId) {
    addIssue(
      issues,
      'MISSING_ACCOUNT_IDENTITY',
      'account_identity',
      `Mandatory CLOUDFLARE_ACCOUNT_ID is missing for ${target} deployment.`,
      'Specify verified 32-hex CLOUDFLARE_ACCOUNT_ID.'
    );
  }
  if (effectiveAccountId && (hasPlaceholderValue(effectiveAccountId) || !isValidCloudflareAccountId(effectiveAccountId))) {
    addIssue(
      issues,
      hasPlaceholderValue(effectiveAccountId) ? 'PLACEHOLDER_RESOURCE_ID' : 'INVALID_ACCOUNT_IDENTITY',
      'account_identity',
      `Invalid CLOUDFLARE_ACCOUNT_ID "${effectiveAccountId}". Must be a verified 32-char hexadecimal account ID.`,
      'Set verified 32-hex Cloudflare Account ID.'
    );
  }
  if (envAccountId && wranglerAccountId && envAccountId.toLowerCase() !== wranglerAccountId.toLowerCase()) {
    addIssue(
      issues,
      'ENVIRONMENT_BINDING_MISMATCH',
      'account_identity',
      `Wrangler account_id ("${wranglerAccountId}") differs from env CLOUDFLARE_ACCOUNT_ID ("${envAccountId}").`,
      'Ensure single verified account identity.'
    );
  }

  // Check 1 & 4: APP_ENV & mandatory env values
  if (mergedEnv.APP_ENV !== target) {
    addIssue(
      issues,
      'ENVIRONMENT_BINDING_MISMATCH',
      'environment_binding',
      `APP_ENV ("${mergedEnv.APP_ENV || ''}") must exactly match target "${target}".`,
      `Set APP_ENV=${target}.`
    );
  }

  const mandatoryKeys = [
    'APP_NAME',
    'APP_VERSION',
    'ALLOWED_ORIGINS',
    'ADMIN_ALLOWED_ORIGINS',
    'D1_DATABASE_ID',
    'CLOUDFLARE_ACCESS_AUD',
    'CLOUDFLARE_ACCESS_TEAM_DOMAIN',
    'ADMIN_OWNER_EMAILS',
    'TURNSTILE_ALLOWED_HOSTNAMES',
    'TURNSTILE_SECRET_KEY',
    'IP_HASH_SALT',
  ];
  if (service === 'public' || !apiEnv) {
    if (service === 'public') {
      mandatoryKeys.push('VITE_TURNSTILE_SITE_KEY');
    } else if (service === 'api') {
      // Preserve single-file validation compatibility while allowing clean .dev.vars.<env> API deploys without Vite build vars
      const apiOnlyKeysOnlyMode =
        Object.prototype.hasOwnProperty.call(env, 'APP_ENV') &&
        !Object.prototype.hasOwnProperty.call(env, 'VITE_TURNSTILE_SITE_KEY') &&
        !Object.prototype.hasOwnProperty.call(env, 'VITE_SITE_URL') &&
        Boolean(wranglerConfig);
      if (!apiOnlyKeysOnlyMode) {
        mandatoryKeys.push('VITE_TURNSTILE_SITE_KEY');
      }
    } else if (!apiEnv) {
      mandatoryKeys.push('VITE_TURNSTILE_SITE_KEY');
    }
  }
  if (target === 'production') {
    if (service === 'public' || !apiEnv) {
      const apiOnlyProdMode =
        service === 'api' &&
        Object.prototype.hasOwnProperty.call(env, 'APP_ENV') &&
        !Object.prototype.hasOwnProperty.call(env, 'VITE_SITE_URL') &&
        Boolean(wranglerConfig);
      if (!apiOnlyProdMode) {
        mandatoryKeys.push('SITE_URL', 'VITE_SITE_URL');
      }
    } else if (apiEnv) {
      mandatoryKeys.push('SITE_URL');
    }
  }

  for (const key of mandatoryKeys) {
    const val = String(mergedEnv[key] ?? '').trim();
    if (!val) {
      addIssue(
        issues,
        'MISSING_MANDATORY_ENV',
        'mandatory_values',
        `Mandatory ${target} configuration value "${key}" is missing or empty.`,
        `Provide a verified non-empty ${target} value for ${key}.`
      );
    } else if (hasPlaceholderValue(val)) {
      addIssue(
        issues,
        'PLACEHOLDER_RESOURCE_ID',
        'placeholder_check',
        `Configuration value "${key}" contains a placeholder or template marker.`,
        `Replace "${key}" with an actual provisioned ${target} identifier.`
      );
    }
  }

  // Check 2 & 3: Placeholder & Sentinel D1 IDs
  const d1Id = String(mergedEnv.D1_DATABASE_ID ?? '').trim();
  if (d1Id === LOCAL_SENTINEL_D1_ID) {
    addIssue(
      issues,
      'LOCAL_SENTINEL_D1_ID',
      'sentinel_d1',
      `Local-only sentinel D1 ID (${LOCAL_SENTINEL_D1_ID}) cannot be used in ${target}.`,
      `Provision a real remote D1 database for ${target}.`
    );
  } else if (d1Id && !hasPlaceholderValue(d1Id) && !isValidUuid(d1Id)) {
    addIssue(
      issues,
      'INVALID_RESOURCE_ID',
      'sentinel_d1',
      `D1_DATABASE_ID ("${d1Id}") is not a valid UUID.`,
      `Set provisioned ${target} D1 UUID.`
    );
  }

  // Check 5 & 13: Wildcard origins, CORS, disjoint Admin/Public origins & production hostnames
  const parsedAllowedOrigins = new Set();
  const parsedAdminAllowedOrigins = new Set();
  for (const originKey of ['ALLOWED_ORIGINS', 'ADMIN_ALLOWED_ORIGINS']) {
    const rawList = String(mergedEnv[originKey] ?? '').trim();
    if (!rawList) continue;
    for (const origin of rawList.split(',').map((s) => s.trim()).filter(Boolean)) {
      if (origin.includes('*')) {
        addIssue(
          issues,
          'UNSAFE_CORS_OR_ORIGIN',
          'origin_allowlist',
          `Wildcard origin "${origin}" is forbidden in ${originKey}.`,
          'Specify exact HTTPS origins without wildcards.'
        );
        continue;
      }
      let parsed;
      try {
        parsed = new URL(origin);
      } catch {
        addIssue(
          issues,
          'UNSAFE_CORS_OR_ORIGIN',
          'origin_allowlist',
          `Malformed origin URL "${origin}" in ${originKey}.`,
          'Provide valid https:// origins.'
        );
        continue;
      }
      if (parsed.protocol !== 'https:' || parsed.origin !== origin) {
        addIssue(
          issues,
          'UNSAFE_CORS_OR_ORIGIN',
          'origin_allowlist',
          `Non-HTTPS or non-canonical origin "${origin}" is forbidden in ${target}.`,
          'Use canonical https:// origin format.'
        );
      }
      if (originKey === 'ALLOWED_ORIGINS') {
        parsedAllowedOrigins.add(parsed.origin);
      } else {
        parsedAdminAllowedOrigins.add(parsed.origin);
      }
      const isDisallowedHost =
        originKey === 'ADMIN_ALLOWED_ORIGINS'
          ? !isApprovedAdminHostname(parsed.hostname, target, workersDevDeferralApproved)
          : target === 'staging'
            ? !isApprovedStagingPublicHostname(parsed.hostname)
            : !isApprovedPublicHostname(parsed.hostname);
      if (isDisallowedHost) {
        addIssue(
          issues,
          target === 'production' ? 'INVALID_PRODUCTION_HOSTNAME' : 'UNSAFE_CORS_OR_ORIGIN',
          'hostname_policy',
          `Hostname "${parsed.hostname}" in ${originKey} is not valid for ${target}.`,
          `Use the Owner-approved HTTPS FQDN for ${target}.`
        );
      }
    }
  }

  for (const sharedOrigin of parsedAllowedOrigins) {
    if (parsedAdminAllowedOrigins.has(sharedOrigin)) {
      addIssue(
        issues,
        'UNSAFE_CORS_OR_ORIGIN',
        'origin_disjointness',
        `Public origin "${sharedOrigin}" cannot also be listed in ADMIN_ALLOWED_ORIGINS.`,
        'Keep public frontend and Admin Console origins strictly separate.'
      );
    }
  }

  // Validate optional VITE_API_BASE_URL when supplied
  const viteApiBaseUrl = String(mergedEnv.VITE_API_BASE_URL ?? '').trim();
  if (viteApiBaseUrl) {
    let parsedApiUrl;
    try {
      parsedApiUrl = new URL(viteApiBaseUrl);
    } catch {
      parsedApiUrl = null;
    }
    if (!parsedApiUrl || parsedApiUrl.protocol !== 'https:' || parsedApiUrl.origin !== viteApiBaseUrl) {
      addIssue(
        issues,
        'UNSAFE_CORS_OR_ORIGIN',
        'api_base_url',
        `VITE_API_BASE_URL ("${viteApiBaseUrl}") must be a canonical https:// origin or empty for same-origin gateway.`,
        'Leave VITE_API_BASE_URL empty on Admin (same-origin Service Binding) or set exact https:// API origin.'
      );
    } else {
      const apiHost = parsedApiUrl.hostname.toLowerCase();
      const validApiHost =
        target === 'staging'
          ? APPROVED_STAGING_API_WORKERS_DEV_HOSTNAMES.has(apiHost) || isApprovedCustomOrNonPreviewHostname(apiHost)
          : (workersDevDeferralApproved && APPROVED_RESTRICTED_PROD_API_WORKERS_DEV_HOSTNAMES.has(apiHost)) ||
            isApprovedCustomOrNonPreviewHostname(apiHost);
      if (!validApiHost || APPROVED_PUBLIC_WORKERS_DEV_HOSTNAMES.has(apiHost) || APPROVED_STAGING_ADMIN_WORKERS_DEV_HOSTNAMES.has(apiHost) || APPROVED_RESTRICTED_PROD_ADMIN_WORKERS_DEV_HOSTNAMES.has(apiHost)) {
        addIssue(
          issues,
          target === 'production' ? 'INVALID_PRODUCTION_HOSTNAME' : 'UNSAFE_CORS_OR_ORIGIN',
          'api_base_url',
          `VITE_API_BASE_URL hostname "${apiHost}" is not an approved API Worker hostname for ${target}.`,
          'Point VITE_API_BASE_URL only to the isolated API Worker hostname or leave blank for same-origin Admin gateway.'
        );
      }
    }
  }

  // Turnstile hostname check
  const turnstileHostsRaw = String(mergedEnv.TURNSTILE_ALLOWED_HOSTNAMES ?? '').trim();
  if (turnstileHostsRaw) {
    for (const host of turnstileHostsRaw.split(',').map((h) => h.trim().toLowerCase()).filter(Boolean)) {
      if (host.includes('*') || host === 'localhost' || host === '127.0.0.1' || !/^[a-z0-9.-]{1,253}$/.test(host)) {
        addIssue(
          issues,
          'UNSAFE_TURNSTILE_HOSTNAME',
          'turnstile_config',
          `Invalid or unsafe Turnstile hostname "${host}".`,
          'Configure verified HTTPS hostnames without wildcards or localhost.'
        );
      } else if (target === 'production' && !isApprovedPublicHostname(host)) {
        addIssue(
          issues,
          'INVALID_PRODUCTION_HOSTNAME',
          'turnstile_config',
          `Production TURNSTILE_ALLOWED_HOSTNAMES cannot contain unapproved hostname "${host}".`,
          'Configure the verified production domain or allowlisted public host.'
        );
      } else if (target === 'staging' && !isApprovedStagingPublicHostname(host)) {
        addIssue(
          issues,
          'UNSAFE_TURNSTILE_HOSTNAME',
          'turnstile_config',
          `Staging TURNSTILE_ALLOWED_HOSTNAMES cannot contain production or unapproved hostname "${host}".`,
          'Use isolated staging hostname (e.g. suvra-staging.suvratech.workers.dev) with dedicated staging Turnstile widget.'
        );
      }
    }
  }

  if (target === 'production') {
    const siteUrlRaw = String(mergedEnv.SITE_URL || mergedEnv.VITE_SITE_URL || '').trim();
    if (siteUrlRaw) {
      try {
        const siteUrl = new URL(siteUrlRaw);
        if (siteUrl.protocol !== 'https:' || siteUrl.port !== '' || !isApprovedPublicHostname(siteUrl.hostname)) {
          addIssue(
            issues,
            'INVALID_PRODUCTION_HOSTNAME',
            'production_hostname',
            `Invalid production SITE_URL "${siteUrlRaw}". Must be HTTPS with an Owner-approved custom domain or exact allowlisted public origin.`,
            'Use an Owner-purchased HTTPS custom domain or exact allowlisted https://www.suvratech.workers.dev.'
          );
        }
      } catch {
        addIssue(
          issues,
          'INVALID_PRODUCTION_HOSTNAME',
          'production_hostname',
          `Malformed SITE_URL "${siteUrlRaw}".`,
          'Provide a valid https:// origin.'
        );
      }
    }
    if (mergedEnv.SITE_URL && mergedEnv.VITE_SITE_URL && mergedEnv.SITE_URL !== mergedEnv.VITE_SITE_URL) {
      addIssue(
        issues,
        'ENVIRONMENT_BINDING_MISMATCH',
        'site_url_parity',
        'SITE_URL and VITE_SITE_URL do not match in production config.',
        'Set identical canonical origins for SITE_URL and VITE_SITE_URL.'
      );
    }
  }

  // Check 6: Development auth bypass strictly forbidden remotely
  if (
    mergedEnv.DEV_AUTH_BYPASS !== 'false' ||
    (mergedEnv.VITE_ENABLE_LOCAL_DEV_AUTH !== undefined && mergedEnv.VITE_ENABLE_LOCAL_DEV_AUTH !== 'false') ||
    String(mergedEnv.DEV_AUTH_EMAIL ?? '').trim() !== ''
  ) {
    addIssue(
      issues,
      'DEV_AUTH_BYPASS_FORBIDDEN',
      'dev_auth_bypass',
      `DEV_AUTH_BYPASS must strictly be "false", VITE_ENABLE_LOCAL_DEV_AUTH must not be enabled, and DEV_AUTH_EMAIL must be empty in ${target}.`,
      'Set DEV_AUTH_BYPASS=false, VITE_ENABLE_LOCAL_DEV_AUTH=false, and clear DEV_AUTH_EMAIL.'
    );
  }

  // Check 7: Turnstile enforcement strictly required remotely
  if (mergedEnv.ENABLE_DEV_TURNSTILE_BYPASS !== 'false' || mergedEnv.ENFORCE_TURNSTILE !== 'true') {
    addIssue(
      issues,
      'DEV_TURNSTILE_BYPASS_FORBIDDEN',
      'turnstile_bypass',
      `ENFORCE_TURNSTILE must strictly be "true" and ENABLE_DEV_TURNSTILE_BYPASS must strictly be "false" in ${target}.`,
      'Set ENFORCE_TURNSTILE=true and ENABLE_DEV_TURNSTILE_BYPASS=false.'
    );
  }

  // Zero Trust strictly required remotely
  if (mergedEnv.ENFORCE_ZERO_TRUST !== 'true') {
    addIssue(
      issues,
      'UNAPPROVED_FEATURE_DEPENDENCY',
      'zero_trust',
      `ENFORCE_ZERO_TRUST must strictly equal "true" in ${target}.`,
      'Set ENFORCE_ZERO_TRUST=true.'
    );
  }

  const teamDomain = String(mergedEnv.CLOUDFLARE_ACCESS_TEAM_DOMAIN ?? '').trim();
  if (teamDomain) {
    let parsedTeam;
    try {
      parsedTeam = new URL(teamDomain);
    } catch {
      parsedTeam = null;
    }
    if (
      !parsedTeam ||
      parsedTeam.protocol !== 'https:' ||
      !parsedTeam.hostname.endsWith('.cloudflareaccess.com') ||
      parsedTeam.origin !== teamDomain
    ) {
      addIssue(
        issues,
        'ENVIRONMENT_BINDING_MISMATCH',
        'zero_trust_team',
        'CLOUDFLARE_ACCESS_TEAM_DOMAIN must be a canonical HTTPS *.cloudflareaccess.com origin.',
        'Configure your Cloudflare Zero Trust team domain.'
      );
    }
  }

  const ownerEmailsRaw = String(mergedEnv.ADMIN_OWNER_EMAILS ?? '').trim();
  if (ownerEmailsRaw) {
    const emailRe = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    for (const em of ownerEmailsRaw.split(',').map((s) => s.trim().toLowerCase()).filter(Boolean)) {
      if (!emailRe.test(em) || (target === 'production' && (em.endsWith('.example') || em.endsWith('.invalid') || em.endsWith('.local')))) {
        addIssue(
          issues,
          'INVALID_ADMIN_IDENTITY',
          'zero_trust_rbac',
          `Invalid ADMIN_OWNER_EMAILS entry "${em}" for ${target}.`,
          'Configure verified Owner email identity.'
        );
      }
    }
  }

  if (String(mergedEnv.IP_HASH_SALT ?? '').trim().length > 0 && String(mergedEnv.IP_HASH_SALT ?? '').trim().length < 16) {
    addIssue(
      issues,
      'MISSING_MANDATORY_ENV',
      'ip_hash_salt',
      'IP_HASH_SALT must be at least 16 characters.',
      'Generate a cryptographically random salt via wrangler secret put.'
    );
  }

  // Strict Numeric Limit Validation across all 18 operational bounds (rejects NaN, Infinity, negatives, floats, empty, over-ceiling)
  for (const [key, spec] of Object.entries(NUMERIC_LIMIT_SPECS)) {
    validateStrictIntegerField(mergedEnv, key, spec, issues);
  }

  // Check 8: Strict Media screening & storage allowlist
  if (!Object.prototype.hasOwnProperty.call(mergedEnv, 'MEDIA_SCREENING_MODE') || !String(mergedEnv.MEDIA_SCREENING_MODE ?? '').trim()) {
    addIssue(
      issues,
      'UNSAFE_MEDIA_SCREENING_MODE',
      'media_screening',
      `MEDIA_SCREENING_MODE must be explicitly configured in ${target} (allowed: ${ALLOWED_REMOTE_MEDIA_SCREENING_MODES.join(', ')}).`,
      'Set MEDIA_SCREENING_MODE=fail_closed_unconfigured (or external_webhook when approved).'
    );
  } else {
    const screeningMode = String(mergedEnv.MEDIA_SCREENING_MODE).trim();
    if (!ALLOWED_REMOTE_MEDIA_SCREENING_MODES.includes(screeningMode)) {
      addIssue(
        issues,
        'UNSAFE_MEDIA_SCREENING_MODE',
        'media_screening',
        `Unsupported MEDIA_SCREENING_MODE="${screeningMode}" in ${target}. Allowed modes: ${ALLOWED_REMOTE_MEDIA_SCREENING_MODES.join(', ')}.`,
        'Use fail_closed_unconfigured or external_webhook.'
      );
    }
    if (mergedEnv.ENABLE_MEDIA_STORAGE === 'true') {
      if (screeningMode !== 'external_webhook') {
        addIssue(
          issues,
          'UNSAFE_MEDIA_SCREENING_MODE',
          'media_screening',
          'ENABLE_MEDIA_STORAGE=true requires MEDIA_SCREENING_MODE=external_webhook.',
          'Provision and approve external malware screening before enabling media storage.'
        );
      }
      if (String(mergedEnv.MEDIA_SIGNING_SECRET ?? '').trim().length < 32) {
        addIssue(
          issues,
          'MISSING_MANDATORY_ENV',
          'media_signing_secret',
          'MEDIA_SIGNING_SECRET (>= 32 chars) is required when ENABLE_MEDIA_STORAGE=true.',
          'Configure a strong MEDIA_SIGNING_SECRET in Worker secrets.'
        );
      }
      if (mergedEnv.OWNER_MEDIA_ACTIVATION_APPROVED !== 'true') {
        addIssue(
          issues,
          'UNAPPROVED_FEATURE_DEPENDENCY',
          'media_approval',
          'ENABLE_MEDIA_STORAGE=true requires OWNER_MEDIA_ACTIVATION_APPROVED=true (GATE-09).',
          'Obtain explicit Owner R2 & screening approval before enabling media storage.'
        );
      }
    }
  }
  if (
    mergedEnv.MEDIA_STORAGE_TIER_POLICY !== undefined &&
    String(mergedEnv.MEDIA_STORAGE_TIER_POLICY).trim() !== 'standard_only'
  ) {
    addIssue(
      issues,
      'UNAPPROVED_FEATURE_DEPENDENCY',
      'media_tier_policy',
      `MEDIA_STORAGE_TIER_POLICY must be "standard_only" (received "${mergedEnv.MEDIA_STORAGE_TIER_POLICY}").`,
      'Set MEDIA_STORAGE_TIER_POLICY=standard_only.'
    );
  }
  if ((mergedEnv.ENABLE_PUBLIC_MEDIA_DELIVERY === 'true' || mergedEnv.ENABLE_PRIVATE_ATTACHMENTS === 'true') && mergedEnv.ENABLE_MEDIA_STORAGE !== 'true') {
    addIssue(
      issues,
      'UNAPPROVED_FEATURE_DEPENDENCY',
      'media_dependency',
      'Media delivery/attachments require ENABLE_MEDIA_STORAGE=true.',
      'Keep dependent media flags false until storage and screening are approved.'
    );
  }

  // Check 9: Strict AI provider mode allowlist & live AI approval
  if (mergedEnv.ASSISTANT_PROVIDER_MODE !== undefined) {
    const providerMode = String(mergedEnv.ASSISTANT_PROVIDER_MODE).trim();
    if (!ALLOWED_REMOTE_AI_PROVIDER_MODES.includes(providerMode)) {
      addIssue(
        issues,
        'UNEXPECTED_AI_ACTIVATION',
        'ai_provider_mode',
        `Unsupported ASSISTANT_PROVIDER_MODE="${providerMode}" in ${target}. Allowed modes: ${ALLOWED_REMOTE_AI_PROVIDER_MODES.join(', ')}.`,
        'Use disabled (or workers_ai when approved).'
      );
    }
  }
  if (mergedEnv.ENABLE_ASSISTANT_AI === 'true' || mergedEnv.VITE_ENABLE_ASSISTANT_AI === 'true') {
    if (mergedEnv.ASSISTANT_PROVIDER_MODE !== 'workers_ai') {
      addIssue(
        issues,
        'UNEXPECTED_AI_ACTIVATION',
        'ai_provider_mode',
        'Live AI activation requires ASSISTANT_PROVIDER_MODE=workers_ai.',
        'Keep AI disabled until Workers AI is explicitly authorized.'
      );
    }
    const aiModel = String(mergedEnv.ASSISTANT_AI_MODEL || '@cf/meta/llama-3.1-8b-instruct-fp8-fast').trim();
    if (!aiModel.startsWith('@cf/')) {
      addIssue(
        issues,
        'UNEXPECTED_AI_ACTIVATION',
        'ai_provider_mode',
        `ASSISTANT_AI_MODEL ("${aiModel}") must reference an approved Workers AI @cf/ model.`,
        'Keep @cf/meta/llama-3.1-8b-instruct-fp8-fast.'
      );
    }
    if (mergedEnv.OWNER_AI_ACTIVATION_APPROVED !== 'true' || mergedEnv.LEGAL_AI_DISCLOSURE_APPROVED !== 'true') {
      addIssue(
        issues,
        'UNEXPECTED_AI_ACTIVATION',
        'ai_approval',
        'Live AI activation blocked without OWNER_AI_ACTIVATION_APPROVED=true and LEGAL_AI_DISCLOSURE_APPROVED=true.',
        'Obtain Owner and legal disclosure approval before enabling AI.'
      );
    }
  }

  // Check 10: Indexing approval (including legal approval requirement)
  if (mergedEnv.ALLOW_INDEXING === 'true' || mergedEnv.VITE_ALLOW_INDEXING === 'true') {
    const siteOrigin = String(mergedEnv.SITE_URL || mergedEnv.VITE_SITE_URL || '').trim();
    if (target === 'staging') {
      addIssue(
        issues,
        'UNAPPROVED_INDEXING',
        'indexing_policy',
        'Staging environment must never enable search indexing (ALLOW_INDEXING=true).',
        'Set ALLOW_INDEXING=false and VITE_ALLOW_INDEXING=false in staging.'
      );
    } else if (!siteOrigin || !(() => {
      try {
        const u = new URL(siteOrigin);
        return u.protocol === 'https:' && u.port === '' && isApprovedPublicHostname(u.hostname);
      } catch {
        return false;
      }
    })()) {
      addIssue(
        issues,
        'UNAPPROVED_INDEXING',
        'indexing_policy',
        'Cannot enable indexing without an Owner-purchased valid custom domain or exact allowlisted public SITE_URL.',
        'Keep ALLOW_INDEXING=false on unapproved preview domains.'
      );
    } else if (mergedEnv.OWNER_INDEXING_APPROVED !== 'true' || mergedEnv.LEGAL_PRIVACY_APPROVED !== 'true') {
      addIssue(
        issues,
        'UNAPPROVED_INDEXING',
        'indexing_policy',
        'Production indexing requires explicit OWNER_INDEXING_APPROVED=true and LEGAL_PRIVACY_APPROVED=true (GATE-05 & GATE-13).',
        'Keep ALLOW_INDEXING=false until legal privacy approval and final launch approval.'
      );
    }
  }

  // Check 11: Peer-environment evidence & staging/production isolation
  if (target === 'production' && requirePeerEnv && !peerEnv) {
    addIssue(
      issues,
      'MISSING_PEER_ENV_EVIDENCE',
      'env_isolation',
      'Production deployment requires peer staging environment evidence (--peer-env-file) to verify resource isolation.',
      'Supply staging configuration via --peer-env-file.'
    );
  }
  if (peerEnv) {
    if (peerEnv.APP_ENV && peerEnv.APP_ENV !== 'staging' && target === 'production') {
      addIssue(
        issues,
        'MISSING_PEER_ENV_EVIDENCE',
        'env_isolation',
        `Peer environment evidence for production must declare APP_ENV=staging (received "${peerEnv.APP_ENV}").`,
        'Provide staging peer environment evidence.'
      );
    }
    const isolationFields = [
      'CLOUDFLARE_ACCOUNT_ID',
      'D1_DATABASE_ID',
      'PUBLIC_MEDIA_BUCKET_NAME',
      'PRIVATE_ATTACHMENTS_BUCKET_NAME',
      'CLOUDFLARE_ACCESS_AUD',
      'TURNSTILE_SITE_KEY',
      'VITE_TURNSTILE_SITE_KEY',
      'TURNSTILE_SECRET_KEY',
      'MEDIA_SIGNING_SECRET',
      'IP_HASH_SALT',
      'BACKUP_BUCKET_NAME',
      'SITE_URL',
      'ADMIN_ALLOWED_ORIGINS',
    ];
    for (const field of isolationFields) {
      // Allow same Cloudflare account ID if account hosts isolated staging & prod resources, while still checking distinct resource IDs
      if (field === 'CLOUDFLARE_ACCOUNT_ID') continue;
      const a = String(mergedEnv[field] ?? '').trim();
      const b = String(peerEnv[field] ?? '').trim();
      if (a && b && a === b) {
        addIssue(
          issues,
          'SHARED_STAGING_PRODUCTION_RESOURCES',
          'env_isolation',
          `Staging and production share identical "${field}" identity ("${a}").`,
          `Provision isolated staging and production resources for ${field}.`
        );
      }
    }
  }

  // Check 12: Remote backup activation dependencies
  if (mergedEnv.BACKUP_REMOTE_ENABLED === 'true' || (mergedEnv.BACKUP_MODE && mergedEnv.BACKUP_MODE !== 'local')) {
    if (mergedEnv.BACKUP_MODE !== 'oci_s3') {
      addIssue(
        issues,
        'UNSAFE_REMOTE_BACKUP_CONFIG',
        'backup_remote',
        `Unsupported remote BACKUP_MODE="${mergedEnv.BACKUP_MODE || ''}". Only "oci_s3" is permitted remotely.`,
        'Keep BACKUP_MODE=local until OCI Always Free activation.'
      );
    }
    if (mergedEnv.BACKUP_REMOTE_PROVIDER_APPROVED !== 'true') {
      addIssue(
        issues,
        'UNSAFE_REMOTE_BACKUP_CONFIG',
        'backup_remote',
        'Remote backup execution blocked without BACKUP_REMOTE_PROVIDER_APPROVED=true and account-wide free-tier evidence.',
        'Keep BACKUP_MODE=local and BACKUP_REMOTE_ENABLED=false until OCI onboarding approval.'
      );
    }
    for (const bKey of ['BACKUP_BUCKET_NAME', 'BACKUP_NAMESPACE', 'BACKUP_REGION', 'BACKUP_OCI_TENANCY_OCID', 'BACKUP_PROVIDER_USAGE_EVIDENCE_PATH']) {
      const bVal = String(mergedEnv[bKey] ?? '').trim();
      if (!bVal || hasPlaceholderValue(bVal)) {
        addIssue(
          issues,
          'UNSAFE_REMOTE_BACKUP_CONFIG',
          'backup_remote_dependencies',
          `Valid non-placeholder ${bKey} is required before enabling remote backup.`,
          `Configure verified ${bKey}.`
        );
      }
    }
    if (
      !mergedEnv.BACKUP_KEYSTORE_PATH ||
      !mergedEnv.BACKUP_AUTH_KEYSTORE_PATH ||
      mergedEnv.BACKUP_KEYSTORE_PATH === mergedEnv.BACKUP_AUTH_KEYSTORE_PATH
    ) {
      addIssue(
        issues,
        'UNSAFE_REMOTE_BACKUP_CONFIG',
        'backup_key_custody',
        'Backup encryption keystore and separate recovery authorization signing keystore must both be configured at distinct paths.',
        'Separate BACKUP_AUTH_KEYSTORE_PATH from BACKUP_KEYSTORE_PATH.'
      );
    }
  }
  if (mergedEnv.BACKUP_RETENTION_ENABLED === 'true' && mergedEnv.BACKUP_RETENTION_APPROVED !== 'true') {
    addIssue(
      issues,
      'UNSAFE_REMOTE_BACKUP_CONFIG',
      'backup_retention',
      'Automatic remote backup pruning requires explicit BACKUP_RETENTION_APPROVED=true.',
      'Keep BACKUP_RETENTION_ENABLED=false.'
    );
  }
  if (mergedEnv.BACKUP_SCHEDULE_ENABLED === 'true' && mergedEnv.OWNER_BACKUP_SCHEDULE_APPROVED !== 'true') {
    addIssue(
      issues,
      'UNSAFE_REMOTE_BACKUP_CONFIG',
      'backup_schedule',
      'Scheduled remote backups require explicit OWNER_BACKUP_SCHEDULE_APPROVED=true.',
      'Keep BACKUP_SCHEDULE_ENABLED=false.'
    );
  }

  // Check 14: Feature & legal approval dependency gates
  if (mergedEnv.ENABLE_ENQUIRY_INTAKE === 'true' || mergedEnv.VITE_ENABLE_ENQUIRY_API === 'true') {
    const noticeRaw = String(mergedEnv.ALLOWED_PRIVACY_NOTICE_VERSIONS ?? '').trim();
    const retentionRaw = String(mergedEnv.ENQUIRY_RETENTION_DAYS ?? '').trim();
    if (!noticeRaw || /(?:draft|local-test)/i.test(noticeRaw) || !retentionRaw || mergedEnv.LEGAL_PRIVACY_APPROVED !== 'true') {
      addIssue(
        issues,
        'UNAPPROVED_FEATURE_DEPENDENCY',
        'enquiry_gate',
        'Enquiry intake cannot activate without approved Privacy Policy (LEGAL_PRIVACY_APPROVED=true), non-draft ALLOWED_PRIVACY_NOTICE_VERSIONS, and approved ENQUIRY_RETENTION_DAYS.',
        'Keep ENABLE_ENQUIRY_INTAKE=false and VITE_ENABLE_ENQUIRY_API=false until legal sign-off.'
      );
    }
    if (mergedEnv.VITE_ENABLE_ENQUIRY_API === 'true') {
      const viteNoticeVersion = String(mergedEnv.VITE_PRIVACY_NOTICE_VERSION ?? '').trim();
      if (!viteNoticeVersion || /(?:draft|local-test)/i.test(viteNoticeVersion)) {
        addIssue(
          issues,
          'UNAPPROVED_FEATURE_DEPENDENCY',
          'enquiry_gate',
          'VITE_ENABLE_ENQUIRY_API=true requires a non-empty, non-draft VITE_PRIVACY_NOTICE_VERSION.',
          'Leave VITE_PRIVACY_NOTICE_VERSION empty while disabled, or set an approved version before enabling VITE_ENABLE_ENQUIRY_API.'
        );
      }
    }
  }
  if ((mergedEnv.ENABLE_PRICING_PUBLICATION === 'true' || mergedEnv.VITE_ENABLE_PRICING_API === 'true') && mergedEnv.OWNER_PRICING_APPROVED !== 'true') {
    addIssue(
      issues,
      'UNAPPROVED_FEATURE_DEPENDENCY',
      'pricing_gate',
      'Public pricing API cannot activate without OWNER_PRICING_APPROVED=true (GATE-08).',
      'Keep Custom Pricing defaults until Owner pricing approval.'
    );
  }
  if ((mergedEnv.ENABLE_PUBLIC_CMS_API === 'true' || mergedEnv.VITE_ENABLE_CMS_API === 'true') && mergedEnv.OWNER_CMS_APPROVED !== 'true') {
    addIssue(
      issues,
      'UNAPPROVED_FEATURE_DEPENDENCY',
      'cms_gate',
      'Public CMS API cannot activate without OWNER_CMS_APPROVED=true (GATE-08).',
      'Keep ENABLE_PUBLIC_CMS_API=false and VITE_ENABLE_CMS_API=false until Owner CMS approval.'
    );
  }

  // Check 15: Remote deployment refusal guard & inert-bootstrap operational transition verification
  const enforceTransitionGate =
    target === 'staging' &&
    (requireBootstrapTransitionVerified || mergedEnv.VERIFY_BOOTSTRAP_TRANSITION === 'true');
  if (enforceTransitionGate) {
    if (String(mergedEnv.STAGING_ACCESS_PROTECTION_VERIFIED ?? '').trim() !== 'true') {
      addIssue(
        issues,
        'STAGING_ACCESS_NOT_VERIFIED',
        'bootstrap_transition_gate',
        'Cannot transition staging Worker from inert bootstrap to operational deployment: STAGING_ACCESS_PROTECTION_VERIFIED must equal "true" after attaching Zero Trust policy Suvra-Owner-Only to suvra-admin-staging and suvra-api-staging/api/admin/*.',
        'Attach Cloudflare Access (Suvra-Owner-Only), verify protection, and set STAGING_ACCESS_PROTECTION_VERIFIED=true.'
      );
    }
    if (String(mergedEnv.STAGING_SECRETS_VERIFIED ?? '').trim() !== 'true') {
      addIssue(
        issues,
        'STAGING_SECRETS_NOT_VERIFIED',
        'bootstrap_transition_gate',
        'Cannot transition staging Worker from inert bootstrap to operational deployment: STAGING_SECRETS_VERIFIED must equal "true" after configuring required staging Worker secrets (TURNSTILE_SECRET_KEY, IP_HASH_SALT, CLOUDFLARE_ACCESS_AUD, CLOUDFLARE_ACCESS_TEAM_DOMAIN, ADMIN_OWNER_EMAILS).',
        'Configure all staging Worker secrets and set STAGING_SECRETS_VERIFIED=true.'
      );
    }
    if (
      String(mergedEnv.CLOUDFLARE_ACCESS_TEAM_DOMAIN ?? '').trim() !==
      VERIFIED_OWNER_CLOUD_RESOURCES.accessTeamDomain
    ) {
      addIssue(
        issues,
        'STAGING_ACCESS_NOT_VERIFIED',
        'bootstrap_transition_gate',
        `Staging operational transition requires CLOUDFLARE_ACCESS_TEAM_DOMAIN="${VERIFIED_OWNER_CLOUD_RESOURCES.accessTeamDomain}".`,
        `Set CLOUDFLARE_ACCESS_TEAM_DOMAIN=${VERIFIED_OWNER_CLOUD_RESOURCES.accessTeamDomain}.`
      );
    }
    if (String(mergedEnv.IP_HASH_SALT ?? '').trim().length < 16) {
      addIssue(
        issues,
        'STAGING_SECRETS_NOT_VERIFIED',
        'bootstrap_transition_gate',
        'Staging operational transition requires non-empty IP_HASH_SALT (>= 16 chars).',
        'Configure staging IP_HASH_SALT secret and set STAGING_SECRETS_VERIFIED=true.'
      );
    }
  }

  const remoteApproved = mergedEnv.OWNER_REMOTE_ACTIVATION_APPROVED === 'true';
  if (checkDeployRefusal && !remoteApproved) {
    addIssue(
      issues,
      'REMOTE_ACTIVATION_NOT_APPROVED',
      'owner_deploy_gate',
      `Remote deployment to ${target} refused: OWNER_REMOTE_ACTIVATION_APPROVED is not "true" (B10-B Owner approval gate).`,
      'Complete Owner approval checklist and explicit B10-B authorization before deploying.'
    );
  }

  const ok = issues.length === 0;
  const deployAllowed = ok && remoteApproved;
  const releaseState = !ok
    ? 'awaiting_owner_approval'
    : deployAllowed
      ? target === 'staging'
        ? 'staging_configured'
        : 'production_configured'
      : 'awaiting_owner_approval';

  const usesWorkersDevHosts = [...parsedAllowedOrigins, ...parsedAdminAllowedOrigins].some((origin) => {
    try {
      return new URL(origin).hostname.endsWith('.workers.dev');
    } catch {
      return false;
    }
  });

  const hostingClass =
    target === 'staging'
      ? workersDevDeferralApproved || usesWorkersDevHosts
        ? 'staging_workers_dev'
        : 'staging_remote_activation'
      : workersDevDeferralApproved || usesWorkersDevHosts
        ? 'restricted_workers_dev_deployment'
        : customDomainMigrationApproved
          ? 'production_custom_domain_activation'
          : 'production_remote_activation';

  if (hostingClass === 'restricted_workers_dev_deployment') {
    warnings.push(
      'Restricted workers.dev deployment: custom domain is intentionally deferred by the Owner; this is NOT equivalent to an unrestricted custom-domain production launch.'
    );
  }

  return {
    ok,
    target,
    service,
    hostingClass,
    releaseState,
    deployAllowed,
    ...(deployAllowed
      ? {}
      : {
          deployBlockedReason: ok
            ? 'Configuration valid, awaiting explicit Owner B10-B authorization.'
            : `${issues.length} configuration blocker(s) must be resolved prior to remote activation.`,
        }),
    issues,
    warnings,
    capabilities,
  };
}

function parseCliArgs(argv) {
  const args = {
    target: 'local',
    service: 'api',
    envFile: null,
    apiEnvFile: null,
    peerEnvFile: null,
    wranglerConfigFile: null,
    checkDeployRefusal: false,
    requirePeerEnv: false,
    requireAccountIdentity: false,
    previewDisabledHosting: false,
    requireBootstrapTransitionVerified: false,
    json: false,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (token === '--target' && argv[i + 1]) {
      args.target = argv[++i];
    } else if (token === '--service' && argv[i + 1]) {
      args.service = argv[++i];
    } else if (token === '--env-file' && argv[i + 1]) {
      args.envFile = argv[++i];
    } else if (token === '--api-env-file' && argv[i + 1]) {
      args.apiEnvFile = argv[++i];
    } else if (token === '--peer-env-file' && argv[i + 1]) {
      args.peerEnvFile = argv[++i];
    } else if (token === '--wrangler-config' && argv[i + 1]) {
      args.wranglerConfigFile = argv[++i];
    } else if (token === '--check-deploy-refusal') {
      args.checkDeployRefusal = true;
    } else if (token === '--require-peer-env') {
      args.requirePeerEnv = true;
    } else if (token === '--require-account-identity') {
      args.requireAccountIdentity = true;
    } else if (token === '--preview-disabled-hosting') {
      args.previewDisabledHosting = true;
    } else if (token === '--verify-bootstrap-transition') {
      args.requireBootstrapTransitionVerified = true;
    } else if (token === '--json') {
      args.json = true;
    }
  }
  return args;
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  const cli = parseCliArgs(process.argv.slice(2));
  const env = cli.envFile ? parseEnvText(fs.readFileSync(cli.envFile, 'utf8')) : { ...process.env };
  const apiEnv = cli.apiEnvFile ? parseEnvText(fs.readFileSync(cli.apiEnvFile, 'utf8')) : null;
  const peerEnv = cli.peerEnvFile ? parseEnvText(fs.readFileSync(cli.peerEnvFile, 'utf8')) : null;
  const wranglerConfig = cli.wranglerConfigFile
    ? JSON.parse(stripJsonComments(fs.readFileSync(cli.wranglerConfigFile, 'utf8')))
    : null;
  const result = validateReleaseConfiguration({
    target: cli.target,
    service: cli.service,
    env,
    apiEnv,
    peerEnv,
    requirePeerEnv: cli.requirePeerEnv || cli.target === 'production',
    requireAccountIdentity: cli.requireAccountIdentity,
    wranglerConfig,
    checkDeployRefusal: cli.checkDeployRefusal || (cli.target !== 'local' && cli.target !== 'preview'),
    previewDisabledHosting: cli.previewDisabledHosting,
    requireBootstrapTransitionVerified: cli.requireBootstrapTransitionVerified,
  });

  if (cli.json) {
    console.log(JSON.stringify(result, null, 2));
  } else {
    console.log(`Release target: ${result.target} (${result.service})`);
    console.log(`Release state:  ${result.releaseState}`);
    console.log(`Valid config:   ${result.ok ? 'PASS' : 'BLOCKED'}`);
    console.log(`Deploy allowed: ${result.deployAllowed ? 'YES' : 'NO (B10-B gate active)'}`);
    if (result.issues.length > 0) {
      for (const issue of result.issues) {
        console.error(` - [${issue.code}] ${issue.message}`);
      }
    }
  }

  if (!result.ok) {
    process.exit(1);
  }
}
