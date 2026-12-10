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

function isValidPublicFqdn(hostname) {
  const lower = String(hostname || '').trim().toLowerCase();
  if (!lower || isPreviewOrLocalHostname(lower)) return false;
  if (/^\d{1,3}(?:\.\d{1,3}){3}$/.test(lower) || lower.includes(':')) return false;
  return /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/.test(
    lower
  );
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

export function buildCapabilityStatusMatrix(repoRoot = process.cwd(), env = {}) {
  const remoteApproved = env.OWNER_REMOTE_ACTIVATION_APPROVED === 'true';
  return {
    websiteHosting: {
      sourceImplemented: fs.existsSync(path.join(repoRoot, 'wrangler.jsonc')),
      configurationTemplated: fs.existsSync(path.join(repoRoot, '.env.production.example')),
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
      healthStatus: 'not_provisioned',
    },
    d1Database: {
      sourceImplemented: fs.existsSync(path.join(repoRoot, 'workers/suvra-api/migrations/0000_friendly_excalibur.sql')),
      configurationTemplated: fs.existsSync(path.join(repoRoot, 'workers/suvra-api/wrangler.jsonc')),
      providerProvisioned: false,
      remoteDeployed: false,
      remoteVerified: false,
      ownerAuthorized: false,
      legalAuthorized: false,
      healthStatus: 'not_provisioned',
    },
    apiWorker: {
      sourceImplemented: fs.existsSync(path.join(repoRoot, 'workers/suvra-api/src/app.ts')),
      configurationTemplated: fs.existsSync(path.join(repoRoot, 'workers/suvra-api/.dev.vars.production.example')),
      providerProvisioned: false,
      remoteDeployed: false,
      remoteVerified: false,
      ownerAuthorized: false,
      legalAuthorized: false,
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
      configurationTemplated: fs.existsSync(path.join(repoRoot, 'apps/admin/.env.production.example')),
      providerProvisioned: false,
      remoteDeployed: false,
      remoteVerified: false,
      ownerAuthorized: false,
      legalAuthorized: false,
      healthStatus: 'not_provisioned',
    },
    turnstileAndEnquiries: {
      sourceImplemented: fs.existsSync(path.join(repoRoot, 'workers/suvra-api/src/routes/enquiries.ts')),
      configurationTemplated: fs.existsSync(path.join(repoRoot, 'workers/suvra-api/.dev.vars.production.example')),
      providerProvisioned: false,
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
      configurationTemplated: fs.existsSync(path.join(repoRoot, '.env.production.example')),
      providerProvisioned: false,
      remoteDeployed: false,
      remoteVerified: false,
      ownerAuthorized: false,
      legalAuthorized: false,
      healthStatus: 'disabled_noindex_preview',
    },
  };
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
    if (rw.assets?.not_found_handling !== 'single-page-application') {
      addIssue(
        issues,
        'SPA_NOT_FOUND_HANDLING_MISSING',
        'repo_baseline',
        'Root wrangler.jsonc must preserve assets.not_found_handling="single-page-application".',
        'Restore native single-page-application handling.'
      );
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
    for (const envName of ['staging', 'production']) {
      const targetEnv = ww.env?.[envName];
      if (!targetEnv) {
        addIssue(issues, 'MISSING_WORKER_ENV_BLOCK', 'repo_baseline', `Missing env.${envName} in worker wrangler.jsonc.`, 'Add isolated env block.');
        continue;
      }
      if ((targetEnv.d1_databases || []).some((db) => db.database_id === LOCAL_SENTINEL_D1_ID)) {
        addIssue(
          issues,
          'LOCAL_SENTINEL_D1_ID',
          'repo_baseline',
          `Local sentinel D1 ID leaked into env.${envName} in wrangler.jsonc.`,
          'Keep env.staging/production d1_databases empty until remote provisioning.'
        );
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
 *   env?: Record<string, string>;
 *   peerEnv?: Record<string, string> | null;
 *   wranglerConfig?: Record<string, unknown> | null;
 *   checkDeployRefusal?: boolean;
 *   repoRoot?: string;
 * }} [options]
 */
export function validateReleaseConfiguration({
  target = 'local',
  env = {},
  peerEnv = null,
  wranglerConfig = null,
  checkDeployRefusal = false,
  repoRoot = process.cwd(),
} = {}) {
  const issues = [];
  const warnings = [];
  const capabilities = buildCapabilityStatusMatrix(repoRoot, env);

  if (target === 'local') {
    const repoResult = validateRepositoryBaseline({ repoRoot });
    issues.push(...repoResult.issues);
    const currentState =
      issues.length === 0 ? 'awaiting_owner_approval' : 'local_preparation';
    return {
      ok: issues.length === 0,
      target,
      releaseState: currentState,
      deployAllowed: false,
      deployBlockedReason: 'Remote deployment is blocked in local target and during B10-A without explicit B10-B approval.',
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
      `Unsupported target "${target}". Must be local, staging, or production.`,
      'Specify --target local|staging|production.'
    );
    return {
      ok: false,
      target,
      releaseState: 'rollback_required',
      deployAllowed: false,
      issues,
      warnings,
      capabilities,
    };
  }

  // Check 1 & 4: APP_ENV & mandatory env values
  if (env.APP_ENV !== target) {
    addIssue(
      issues,
      'ENVIRONMENT_BINDING_MISMATCH',
      'environment_binding',
      `APP_ENV ("${env.APP_ENV || ''}") must exactly match target "${target}".`,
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
    'VITE_TURNSTILE_SITE_KEY',
    'IP_HASH_SALT',
  ];
  if (target === 'production') {
    mandatoryKeys.push('SITE_URL', 'VITE_SITE_URL');
  }

  for (const key of mandatoryKeys) {
    const val = String(env[key] ?? '').trim();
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
  const d1Id = String(env.D1_DATABASE_ID ?? '').trim();
  if (d1Id === LOCAL_SENTINEL_D1_ID) {
    addIssue(
      issues,
      'LOCAL_SENTINEL_D1_ID',
      'sentinel_d1',
      `Local-only sentinel D1 ID (${LOCAL_SENTINEL_D1_ID}) cannot be used in ${target}.`,
      `Provision a real remote D1 database for ${target}.`
    );
  }
  if (wranglerConfig) {
    const envBlock = wranglerConfig.env?.[target] ?? wranglerConfig;
    const d1List = envBlock?.d1_databases || [];
    for (const db of d1List) {
      if (!db.database_id || db.database_id === LOCAL_SENTINEL_D1_ID) {
        addIssue(
          issues,
          'LOCAL_SENTINEL_D1_ID',
          'wrangler_d1',
          `Wrangler ${target} d1_databases entry uses missing or local sentinel ID.`,
          `Attach the provisioned ${target} D1 database_id.`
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
  }

  // Check 5 & 13: Wildcard origins, CORS & production hostnames
  for (const originKey of ['ALLOWED_ORIGINS', 'ADMIN_ALLOWED_ORIGINS']) {
    const rawList = String(env[originKey] ?? '').trim();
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
      if (isPreviewOrLocalHostname(parsed.hostname) && (target === 'production' || parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1')) {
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

  if (target === 'production') {
    const siteUrlRaw = String(env.SITE_URL || env.VITE_SITE_URL || '').trim();
    if (siteUrlRaw) {
      try {
        const siteUrl = new URL(siteUrlRaw);
        if (siteUrl.protocol !== 'https:' || !isValidPublicFqdn(siteUrl.hostname)) {
          addIssue(
            issues,
            'INVALID_PRODUCTION_HOSTNAME',
            'production_hostname',
            `Invalid production SITE_URL "${siteUrlRaw}". Must be HTTPS with a real verified domain.`,
            'Use an Owner-purchased HTTPS custom domain.'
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
    if (env.SITE_URL && env.VITE_SITE_URL && env.SITE_URL !== env.VITE_SITE_URL) {
      addIssue(
        issues,
        'ENVIRONMENT_BINDING_MISMATCH',
        'site_url_parity',
        'SITE_URL and VITE_SITE_URL do not match in production config.',
        'Set identical canonical origins for SITE_URL and VITE_SITE_URL.'
      );
    }
  }

  // Check 6: Development auth bypass forbidden remotely
  if (
    env.DEV_AUTH_BYPASS === 'true' ||
    env.VITE_ENABLE_LOCAL_DEV_AUTH === 'true' ||
    String(env.DEV_AUTH_EMAIL ?? '').trim() !== ''
  ) {
    addIssue(
      issues,
      'DEV_AUTH_BYPASS_FORBIDDEN',
      'dev_auth_bypass',
      `Development auth bypass flags or DEV_AUTH_EMAIL are strictly forbidden in ${target}.`,
      'Set DEV_AUTH_BYPASS=false, VITE_ENABLE_LOCAL_DEV_AUTH=false, and clear DEV_AUTH_EMAIL.'
    );
  }

  // Check 7: Turnstile bypass forbidden remotely
  if (env.ENABLE_DEV_TURNSTILE_BYPASS === 'true' || env.ENFORCE_TURNSTILE === 'false') {
    addIssue(
      issues,
      'DEV_TURNSTILE_BYPASS_FORBIDDEN',
      'turnstile_bypass',
      `Development Turnstile bypass or disabled Turnstile enforcement is forbidden in ${target}.`,
      'Set ENFORCE_TURNSTILE=true and ENABLE_DEV_TURNSTILE_BYPASS=false.'
    );
  }

  // Zero Trust required remotely
  if (env.ENFORCE_ZERO_TRUST === 'false') {
    addIssue(
      issues,
      'UNAPPROVED_FEATURE_DEPENDENCY',
      'zero_trust',
      `ENFORCE_ZERO_TRUST cannot be false in ${target}.`,
      'Set ENFORCE_ZERO_TRUST=true.'
    );
  }

  const teamDomain = String(env.CLOUDFLARE_ACCESS_TEAM_DOMAIN ?? '').trim();
  if (teamDomain && (!teamDomain.startsWith('https://') || !teamDomain.includes('.cloudflareaccess.com'))) {
    addIssue(
      issues,
      'ENVIRONMENT_BINDING_MISMATCH',
      'zero_trust_team',
      'CLOUDFLARE_ACCESS_TEAM_DOMAIN must use an HTTPS *.cloudflareaccess.com origin.',
      'Configure your Cloudflare Zero Trust team domain.'
    );
  }

  if (String(env.IP_HASH_SALT ?? '').trim().length > 0 && String(env.IP_HASH_SALT ?? '').trim().length < 16) {
    addIssue(
      issues,
      'MISSING_MANDATORY_ENV',
      'ip_hash_salt',
      'IP_HASH_SALT must be at least 16 characters.',
      'Generate a cryptographically random salt via wrangler secret put.'
    );
  }

  // Check 8: Media screening & storage
  const screeningMode = String(env.MEDIA_SCREENING_MODE || 'fail_closed_unconfigured').trim();
  if (screeningMode === 'synthetic_local') {
    addIssue(
      issues,
      'UNSAFE_MEDIA_SCREENING_MODE',
      'media_screening',
      `MEDIA_SCREENING_MODE=synthetic_local is prohibited in ${target}.`,
      'Keep MEDIA_SCREENING_MODE=fail_closed_unconfigured until an approved scanner webhook is integrated.'
    );
  }
  if (env.ENABLE_MEDIA_STORAGE === 'true') {
    if (screeningMode === 'fail_closed_unconfigured' || screeningMode === 'disabled') {
      addIssue(
        issues,
        'UNSAFE_MEDIA_SCREENING_MODE',
        'media_screening',
        'ENABLE_MEDIA_STORAGE=true cannot activate while MEDIA_SCREENING_MODE is fail_closed_unconfigured.',
        'Provision and approve malware screening before enabling media storage.'
      );
    }
    if (String(env.MEDIA_SIGNING_SECRET ?? '').trim().length < 32) {
      addIssue(
        issues,
        'MISSING_MANDATORY_ENV',
        'media_signing_secret',
        'MEDIA_SIGNING_SECRET (>= 32 chars) is required when ENABLE_MEDIA_STORAGE=true.',
        'Configure a strong MEDIA_SIGNING_SECRET in Worker secrets.'
      );
    }
  }
  if ((env.ENABLE_PUBLIC_MEDIA_DELIVERY === 'true' || env.ENABLE_PRIVATE_ATTACHMENTS === 'true') && env.ENABLE_MEDIA_STORAGE !== 'true') {
    addIssue(
      issues,
      'UNAPPROVED_FEATURE_DEPENDENCY',
      'media_dependency',
      'Media delivery/attachments require ENABLE_MEDIA_STORAGE=true.',
      'Keep dependent media flags false until storage and screening are approved.'
    );
  }

  // Check 9: Live AI activation & budgets
  const aiRequests = Number(env.ASSISTANT_MAX_DAILY_REQUESTS ?? ABSOLUTE_MAX_DAILY_AI_REQUESTS);
  const aiNeurons = Number(env.ASSISTANT_MAX_DAILY_NEURONS ?? ABSOLUTE_MAX_DAILY_AI_NEURONS);
  if (aiRequests > ABSOLUTE_MAX_DAILY_AI_REQUESTS || aiNeurons > ABSOLUTE_MAX_DAILY_AI_NEURONS) {
    addIssue(
      issues,
      'UNEXPECTED_AI_ACTIVATION',
      'ai_budget_ceiling',
      `AI limits exceed free-tier ceilings (${aiRequests} reqs, ${aiNeurons} neurons; max ${ABSOLUTE_MAX_DAILY_AI_REQUESTS}/${ABSOLUTE_MAX_DAILY_AI_NEURONS}).`,
      'Enforce <= 500 requests/day and <= 8000 Neurons/day.'
    );
  }
  if (env.ASSISTANT_PROVIDER_MODE === 'synthetic_local') {
    addIssue(
      issues,
      'UNEXPECTED_AI_ACTIVATION',
      'ai_provider_mode',
      `ASSISTANT_PROVIDER_MODE=synthetic_local is prohibited in ${target}.`,
      'Use disabled (or workers_ai when approved).'
    );
  }
  if (env.ENABLE_ASSISTANT_AI === 'true' || env.VITE_ENABLE_ASSISTANT_AI === 'true') {
    if (env.ASSISTANT_PROVIDER_MODE !== 'workers_ai') {
      addIssue(
        issues,
        'UNEXPECTED_AI_ACTIVATION',
        'ai_provider_mode',
        'Live AI activation requires ASSISTANT_PROVIDER_MODE=workers_ai.',
        'Keep AI disabled until Workers AI is explicitly authorized.'
      );
    }
    if (env.OWNER_AI_ACTIVATION_APPROVED !== 'true' || env.LEGAL_AI_DISCLOSURE_APPROVED !== 'true') {
      addIssue(
        issues,
        'UNEXPECTED_AI_ACTIVATION',
        'ai_approval',
        'Live AI activation blocked without OWNER_AI_ACTIVATION_APPROVED=true and LEGAL_AI_DISCLOSURE_APPROVED=true.',
        'Obtain Owner and legal disclosure approval before enabling AI.'
      );
    }
  }

  // Check 10: Indexing approval
  if (env.ALLOW_INDEXING === 'true' || env.VITE_ALLOW_INDEXING === 'true') {
    const siteOrigin = String(env.SITE_URL || env.VITE_SITE_URL || '').trim();
    if (target === 'staging') {
      addIssue(
        issues,
        'UNAPPROVED_INDEXING',
        'indexing_policy',
        'Staging environment must never enable search indexing (ALLOW_INDEXING=true).',
        'Set ALLOW_INDEXING=false and VITE_ALLOW_INDEXING=false in staging.'
      );
    } else if (!siteOrigin || !isValidPublicFqdn((() => { try { return new URL(siteOrigin).hostname; } catch { return ''; } })())) {
      addIssue(
        issues,
        'UNAPPROVED_INDEXING',
        'indexing_policy',
        'Cannot enable indexing without an Owner-purchased valid custom domain SITE_URL.',
        'Keep ALLOW_INDEXING=false on preview domains.'
      );
    } else if (env.OWNER_INDEXING_APPROVED !== 'true') {
      addIssue(
        issues,
        'UNAPPROVED_INDEXING',
        'indexing_policy',
        'Production indexing requires explicit OWNER_INDEXING_APPROVED=true launch sign-off.',
        'Keep ALLOW_INDEXING=false until final launch approval.'
      );
    }
  }

  // Check 11: Shared staging/production resource identities
  if (peerEnv) {
    const isolationFields = [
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
      const a = String(env[field] ?? '').trim();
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

  // Check 12: Remote backup config safety
  if (env.BACKUP_REMOTE_ENABLED === 'true' || (env.BACKUP_MODE && env.BACKUP_MODE !== 'local')) {
    if (env.BACKUP_REMOTE_PROVIDER_APPROVED !== 'true') {
      addIssue(
        issues,
        'UNSAFE_REMOTE_BACKUP_CONFIG',
        'backup_remote',
        'Remote backup execution blocked without BACKUP_REMOTE_PROVIDER_APPROVED=true and account-wide free-tier evidence.',
        'Keep BACKUP_MODE=local and BACKUP_REMOTE_ENABLED=false until OCI onboarding approval.'
      );
    }
    if (!env.BACKUP_BUCKET_NAME || hasPlaceholderValue(env.BACKUP_BUCKET_NAME)) {
      addIssue(
        issues,
        'UNSAFE_REMOTE_BACKUP_CONFIG',
        'backup_bucket',
        'Valid private BACKUP_BUCKET_NAME is required before enabling remote backup.',
        'Configure verified OCI private bucket.'
      );
    }
    if (
      env.BACKUP_KEYSTORE_PATH &&
      env.BACKUP_AUTH_KEYSTORE_PATH &&
      env.BACKUP_KEYSTORE_PATH === env.BACKUP_AUTH_KEYSTORE_PATH
    ) {
      addIssue(
        issues,
        'UNSAFE_REMOTE_BACKUP_CONFIG',
        'backup_key_custody',
        'Backup encryption keystore and recovery authorization signing keystore must not share custody path.',
        'Separate BACKUP_AUTH_KEYSTORE_PATH from BACKUP_KEYSTORE_PATH.'
      );
    }
  }
  if (env.BACKUP_RETENTION_ENABLED === 'true' && env.BACKUP_RETENTION_APPROVED !== 'true') {
    addIssue(
      issues,
      'UNSAFE_REMOTE_BACKUP_CONFIG',
      'backup_retention',
      'Automatic remote backup pruning requires explicit BACKUP_RETENTION_APPROVED=true.',
      'Keep BACKUP_RETENTION_ENABLED=false.'
    );
  }
  if (env.BACKUP_SCHEDULE_ENABLED === 'true' && env.OWNER_BACKUP_SCHEDULE_APPROVED !== 'true') {
    addIssue(
      issues,
      'UNSAFE_REMOTE_BACKUP_CONFIG',
      'backup_schedule',
      'Scheduled remote backups require explicit OWNER_BACKUP_SCHEDULE_APPROVED=true.',
      'Keep BACKUP_SCHEDULE_ENABLED=false.'
    );
  }

  // Check 14: Feature dependency gates
  if (env.ENABLE_ENQUIRY_INTAKE === 'true' || env.VITE_ENABLE_ENQUIRY_API === 'true') {
    const noticeRaw = String(env.ALLOWED_PRIVACY_NOTICE_VERSIONS ?? '').trim();
    const retention = String(env.ENQUIRY_RETENTION_DAYS ?? '').trim();
    if (!noticeRaw || !retention || env.LEGAL_PRIVACY_APPROVED !== 'true') {
      addIssue(
        issues,
        'UNAPPROVED_FEATURE_DEPENDENCY',
        'enquiry_gate',
        'Enquiry intake cannot activate without approved Privacy Policy (LEGAL_PRIVACY_APPROVED=true), notice versions, and approved ENQUIRY_RETENTION_DAYS.',
        'Keep ENABLE_ENQUIRY_INTAKE=false and VITE_ENABLE_ENQUIRY_API=false until legal sign-off.'
      );
    }
  }
  if ((env.ENABLE_PRICING_PUBLICATION === 'true' || env.VITE_ENABLE_PRICING_API === 'true') && env.OWNER_PRICING_APPROVED !== 'true') {
    addIssue(
      issues,
      'UNAPPROVED_FEATURE_DEPENDENCY',
      'pricing_gate',
      'Public pricing API cannot activate without OWNER_PRICING_APPROVED=true.',
      'Keep Custom Pricing defaults until Owner pricing approval.'
    );
  }

  // Check 15: Remote deployment refusal guard
  const remoteApproved = env.OWNER_REMOTE_ACTIVATION_APPROVED === 'true';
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

  return {
    ok,
    target,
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
    envFile: null,
    peerEnvFile: null,
    checkDeployRefusal: false,
    json: false,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (token === '--target' && argv[i + 1]) {
      args.target = argv[++i];
    } else if (token === '--env-file' && argv[i + 1]) {
      args.envFile = argv[++i];
    } else if (token === '--peer-env-file' && argv[i + 1]) {
      args.peerEnvFile = argv[++i];
    } else if (token === '--check-deploy-refusal') {
      args.checkDeployRefusal = true;
    } else if (token === '--json') {
      args.json = true;
    }
  }
  return args;
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  const cli = parseCliArgs(process.argv.slice(2));
  const env = cli.envFile ? parseEnvText(fs.readFileSync(cli.envFile, 'utf8')) : { ...process.env };
  const peerEnv = cli.peerEnvFile ? parseEnvText(fs.readFileSync(cli.peerEnvFile, 'utf8')) : null;
  const result = validateReleaseConfiguration({
    target: cli.target,
    env,
    peerEnv,
    checkDeployRefusal: cli.checkDeployRefusal || cli.target !== 'local',
  });

  if (cli.json) {
    console.log(JSON.stringify(result, null, 2));
  } else {
    console.log(`Release target: ${result.target}`);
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
