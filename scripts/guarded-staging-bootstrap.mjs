import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  parseEnvText,
  VERIFIED_OWNER_CLOUD_RESOURCES,
} from './validate-production-release.mjs';

export const STAGING_BOOTSTRAP_ALLOWED_WORKERS = Object.freeze([
  'suvra-api-staging',
  'suvra-admin-staging',
  'suvra-staging',
]);

export const FORBIDDEN_BOOTSTRAP_WORKERS = Object.freeze([
  'www',
  'suvra-api',
  'suvra-api-prod',
  'suvra-admin',
  'suvra-admin-prod',
  'suvra-prod',
]);

export const VERIFIED_BOOTSTRAP_ACCOUNT_ID = VERIFIED_OWNER_CLOUD_RESOURCES.cloudflareAccountId;
export const INERT_BOOTSTRAP_WORKER_REL_PATH = 'workers/bootstrap/inert-worker.ts';
export const INERT_BOOTSTRAP_COMPATIBILITY_DATE = '2026-11-29';

const ALLOWED_WORKER_SET = new Set(STAGING_BOOTSTRAP_ALLOWED_WORKERS);
const FORBIDDEN_WORKER_SET = new Set(FORBIDDEN_BOOTSTRAP_WORKERS);

const FORBIDDEN_INERT_CONFIG_KEYS = Object.freeze([
  'd1_databases',
  'r2_buckets',
  'services',
  'assets',
  'ai',
  'vars',
  'routes',
  'route',
  'env',
  'kv_namespaces',
  'durable_objects',
  'queues',
  'vectorize',
  'hyperdrive',
  'browser',
  'mtls_certificates',
  'send_email',
  'analytics_engine_datasets',
  'secrets_store_secrets',
]);

function sha256Text(text) {
  return crypto.createHash('sha256').update(text, 'utf8').digest('hex');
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

function readCanonicalRegularFile(filePath, label) {
  const absPath = path.resolve(filePath);
  if (!fs.existsSync(absPath)) {
    const err = new Error(`Missing ${label} at ${absPath}`);
    err.code = 'MISSING_REQUIRED_CONFIG_FILE';
    throw err;
  }
  const st = fs.lstatSync(absPath);
  if (st.isSymbolicLink() || !st.isFile()) {
    const err = new Error(`Unsafe ${label}: symlinks and non-regular files are rejected (${absPath})`);
    err.code = 'UNSAFE_CONFIG_SYMLINK';
    throw err;
  }
  const raw = fs.readFileSync(absPath, 'utf8');
  return {
    path: fs.realpathSync(absPath),
    raw,
    sha256: sha256Text(raw),
  };
}

function defaultExecutor(invocation) {
  return execFileSync(invocation.command, invocation.args, {
    cwd: invocation.cwd,
    env: invocation.env,
    encoding: 'utf8',
    stdio: 'pipe',
  });
}

function resolveWranglerCommand(repoRoot) {
  const localWranglerBin = path.join(repoRoot, 'workers/suvra-api/node_modules/.bin/wrangler');
  if (fs.existsSync(localWranglerBin)) {
    return { command: localWranglerBin, prefixArgs: [] };
  }
  return { command: 'bun', prefixArgs: ['x', 'wrangler'] };
}

export function classifyBootstrapWorkerRejection(workerName) {
  if (typeof workerName !== 'string' || !workerName.trim()) {
    return {
      code: 'INVALID_BOOTSTRAP_WORKER',
      message: 'Bootstrap Worker name must be a non-empty string.',
    };
  }
  const trimmed = workerName.trim();
  const lower = trimmed.toLowerCase();

  if (lower === 'www' || lower === 'www.suvratech.workers.dev' || lower.startsWith('www.')) {
    return {
      code: 'FORBIDDEN_BOOTSTRAP_TARGET_WWW',
      message: `Refused bootstrap target "${trimmed}": live website Worker "www" must never be overwritten or modified by staging bootstrap.`,
    };
  }

  if (
    FORBIDDEN_WORKER_SET.has(lower) ||
    /(?:^|[-_.])prod(?:uction)?(?:$|[-_.])/i.test(lower) ||
    lower === 'suvra-api' ||
    lower === 'suvra-admin'
  ) {
    return {
      code: 'FORBIDDEN_BOOTSTRAP_PRODUCTION_WORKER',
      message: `Refused bootstrap target "${trimmed}": production Worker names are strictly forbidden in staging bootstrap.`,
    };
  }

  if (!ALLOWED_WORKER_SET.has(trimmed)) {
    return {
      code: 'FORBIDDEN_BOOTSTRAP_WORKER',
      message: `Refused unexpected bootstrap Worker "${trimmed}". Allowed staging bootstrap Workers are strictly: ${STAGING_BOOTSTRAP_ALLOWED_WORKERS.join(', ')}.`,
    };
  }

  return null;
}

export function assertInertBootstrapWorkerSourceSafe(sourceText) {
  const forbiddenSourcePatterns = [
    /\bd1_databases\b/,
    /\br2_buckets\b/,
    /\benv\s*\.\s*(?:DB|API|ASSETS|AI|PUBLIC_MEDIA_BUCKET|PRIVATE_ATTACHMENTS_BUCKET)\b/,
    /\bTURNSTILE_SECRET_KEY\b/,
    /\bCLOUDFLARE_ACCESS_AUD\b/,
    /\bADMIN_OWNER_EMAILS\b/,
    /\bIP_HASH_SALT\b/,
    /\bMEDIA_SIGNING_SECRET\b/,
  ];
  for (const pattern of forbiddenSourcePatterns) {
    if (pattern.test(sourceText)) {
      return {
        ok: false,
        reason: `Inert bootstrap Worker source failed safety check (${pattern.source}).`,
      };
    }
  }
  if (!sourceText.includes('503') || !sourceText.includes('noindex, nofollow, noarchive') || !sourceText.includes('no-store')) {
    return {
      ok: false,
      reason: 'Inert bootstrap Worker source must enforce HTTP 503, X-Robots-Tag noindex/noarchive, and Cache-Control no-store.',
    };
  }
  return { ok: true };
}

export function buildInertBootstrapWranglerConfig({
  workerName,
  accountId,
  inertMainPath,
}) {
  const rejection = classifyBootstrapWorkerRejection(workerName);
  if (rejection) {
    const err = new Error(rejection.message);
    err.code = rejection.code;
    throw err;
  }
  if (String(accountId || '').trim().toLowerCase() !== VERIFIED_BOOTSTRAP_ACCOUNT_ID) {
    const err = new Error(
      `Account ID mismatch for inert bootstrap config (expected ${VERIFIED_BOOTSTRAP_ACCOUNT_ID}).`
    );
    err.code = 'ACCOUNT_ID_MISMATCH';
    throw err;
  }
  if (!inertMainPath || typeof inertMainPath !== 'string') {
    const err = new Error('Canonical inert bootstrap Worker entrypoint path is required.');
    err.code = 'MISSING_REQUIRED_CONFIG_FILE';
    throw err;
  }

  return {
    name: workerName,
    main: inertMainPath,
    compatibility_date: INERT_BOOTSTRAP_COMPATIBILITY_DATE,
    account_id: VERIFIED_BOOTSTRAP_ACCOUNT_ID,
    workers_dev: true,
    preview_urls: false,
  };
}

export function assertInertBootstrapConfigInvariants(
  configObj,
  expectedWorkerName,
  expectedAccountId,
  expectedMainPath
) {
  if (!configObj || typeof configObj !== 'object' || Array.isArray(configObj)) {
    return { ok: false, reason: 'Bootstrap Wrangler config must be a JSON object.' };
  }
  for (const forbiddenKey of FORBIDDEN_INERT_CONFIG_KEYS) {
    if (Object.prototype.hasOwnProperty.call(configObj, forbiddenKey)) {
      return {
        ok: false,
        reason: `Inert bootstrap Wrangler config must not contain "${forbiddenKey}".`,
      };
    }
  }
  if (configObj.name !== expectedWorkerName) {
    return {
      ok: false,
      reason: `Bootstrap Wrangler config name "${String(configObj.name)}" does not match "${expectedWorkerName}".`,
    };
  }
  if (String(configObj.account_id || '').trim().toLowerCase() !== expectedAccountId.toLowerCase()) {
    return {
      ok: false,
      reason: `Bootstrap Wrangler config account_id "${String(configObj.account_id)}" does not match verified account.`,
    };
  }
  if (configObj.main !== expectedMainPath) {
    return {
      ok: false,
      reason: `Bootstrap Wrangler config main "${String(configObj.main)}" does not match canonical inert worker path.`,
    };
  }
  if (configObj.workers_dev !== true) {
    return {
      ok: false,
      reason: 'Bootstrap Wrangler config must set workers_dev=true for isolated workers.dev staging bootstrap.',
    };
  }
  if (configObj.preview_urls !== false) {
    return {
      ok: false,
      reason: 'Bootstrap Wrangler config must keep preview_urls=false.',
    };
  }
  return { ok: true };
}

function normalizeHeaderLookup(headersLike) {
  const out = {};
  if (!headersLike) return out;
  if (typeof headersLike.forEach === 'function') {
    headersLike.forEach((value, key) => {
      out[String(key).toLowerCase()] = String(value);
    });
    return out;
  }
  if (typeof headersLike === 'object') {
    for (const [k, v] of Object.entries(headersLike)) {
      if (v !== undefined && v !== null) {
        out[String(k).toLowerCase()] = String(v);
      }
    }
  }
  return out;
}

async function defaultHttpWorkerInspector({ url }) {
  try {
    const res = await fetch(url, {
      method: 'GET',
      redirect: 'manual',
      signal: AbortSignal.timeout(8000),
    });
    const headers = normalizeHeaderLookup(res.headers);
    const bodyText = await res.text();
    const contentType = String(headers['content-type'] || '').toLowerCase();

    if (res.status === 503 && headers['x-suvra-bootstrap-mode'] === 'inert-503' && !headers.location) {
      try {
        const parsed = JSON.parse(bodyText);
        if (parsed && parsed.ok === false && parsed.status === 'bootstrap_inert') {
          return {
            state: 'inert_bootstrap',
            status: 503,
            headers,
            bindings: [],
          };
        }
      } catch {
        // fall through to operational/unexpected refusal below
      }
    }

    if (
      res.status === 404 &&
      !headers.location &&
      !headers['x-robots-tag'] &&
      !contentType.includes('application/json') &&
      !/suvra technologies/i.test(bodyText)
    ) {
      return {
        state: 'absent',
        status: 404,
        headers,
        bindings: [],
      };
    }

    return {
      state: 'operational',
      status: res.status,
      headers,
      reason: `Existing Worker at ${url} responded HTTP ${res.status} (operational or non-inert).`,
    };
  } catch (err) {
    const causeCode =
      err && typeof err === 'object' && 'cause' in err && err.cause && typeof err.cause === 'object'
        ? String(err.cause.code || '')
        : '';
    const errCode = err && typeof err === 'object' && 'code' in err ? String(err.code || '') : '';
    const msg = err instanceof Error ? err.message : String(err);
    if (
      causeCode === 'ENOTFOUND' ||
      causeCode === 'EAI_AGAIN' ||
      errCode === 'ENOTFOUND' ||
      errCode === 'EAI_AGAIN' ||
      /ENOTFOUND|getaddrinfo|Unable to connect/i.test(msg)
    ) {
      return {
        state: 'absent',
        status: 0,
        reason: 'workers.dev DNS record is not yet assigned (Worker not deployed).',
        bindings: [],
      };
    }
    return {
      state: 'probe_error',
      error: msg,
    };
  }
}

export async function inspectBootstrapTargetState(
  workerName,
  { workerInspector = null, dryRun = true } = {}
) {
  const url = `https://${workerName}.${VERIFIED_OWNER_CLOUD_RESOURCES.workersSubdomain}`;

  if (!workerInspector && dryRun) {
    return {
      allowed: true,
      workerName,
      url,
      state: 'dry_run_offline_skipped',
      detail: 'Offline dry-run skipped outbound HTTP probe; --execute-remote probes target Worker before deploy.',
    };
  }

  const inspectorFn = typeof workerInspector === 'function' ? workerInspector : defaultHttpWorkerInspector;
  const inspection = await inspectorFn({ workerName, url });

  if (!inspection || typeof inspection !== 'object') {
    return {
      allowed: false,
      code: 'BOOTSTRAP_TARGET_PROBE_FAILED',
      workerName,
      url,
      state: 'probe_error',
      reason: `Worker state inspector returned empty result for "${workerName}".`,
    };
  }

  if (inspection.state === 'probe_error') {
    return {
      allowed: false,
      code: 'BOOTSTRAP_TARGET_PROBE_FAILED',
      workerName,
      url,
      state: 'probe_error',
      reason: inspection.error || `Failed to verify existing state of Worker "${workerName}".`,
    };
  }

  const bindings = Array.isArray(inspection.bindings) ? inspection.bindings : [];
  if (bindings.length > 0) {
    return {
      allowed: false,
      code: 'OPERATIONAL_WORKER_OVERWRITE_BLOCKED',
      workerName,
      url,
      state: 'operational',
      reason: `Refused to overwrite "${workerName}": target reports active bindings (${bindings.join(', ')}).`,
    };
  }

  const normalizedHeaders = normalizeHeaderLookup(inspection.headers);
  const status = typeof inspection.status === 'number' ? inspection.status : undefined;

  if (inspection.state === 'operational' || inspection.operational === true) {
    return {
      allowed: false,
      code: 'OPERATIONAL_WORKER_OVERWRITE_BLOCKED',
      workerName,
      url,
      state: 'operational',
      reason:
        inspection.reason ||
        `Refused to overwrite operational Worker "${workerName}" (${url}).`,
    };
  }

  if (status !== undefined && status !== 404 && status !== 503) {
    return {
      allowed: false,
      code: 'OPERATIONAL_WORKER_OVERWRITE_BLOCKED',
      workerName,
      url,
      state: 'operational',
      reason: `Refused to overwrite "${workerName}": target responded with operational HTTP ${status} (${url}).`,
    };
  }

  if (status === 503) {
    const modeHeader = normalizedHeaders['x-suvra-bootstrap-mode'];
    if (inspection.headers !== undefined && modeHeader !== 'inert-503') {
      return {
        allowed: false,
        code: 'OPERATIONAL_WORKER_OVERWRITE_BLOCKED',
        workerName,
        url,
        state: 'operational',
        reason: `Refused to overwrite "${workerName}": HTTP 503 response lacks X-Suvra-Bootstrap-Mode: inert-503 marker.`,
      };
    }
    if (inspection.state !== 'inert_bootstrap' && modeHeader !== 'inert-503') {
      return {
        allowed: false,
        code: 'OPERATIONAL_WORKER_OVERWRITE_BLOCKED',
        workerName,
        url,
        state: 'operational',
        reason: `Refused to overwrite "${workerName}": unverified HTTP 503 state.`,
      };
    }
  }

  if (inspection.state === 'absent' || inspection.state === 'inert_bootstrap') {
    return {
      allowed: true,
      workerName,
      url,
      state: inspection.state,
      status,
    };
  }

  return {
    allowed: false,
    code: 'OPERATIONAL_WORKER_OVERWRITE_BLOCKED',
    workerName,
    url,
    state: String(inspection.state || 'unknown'),
    reason: `Refused to bootstrap "${workerName}": unverified remote state "${String(inspection.state)}".`,
  };
}

/**
 * Guarded inert Worker bootstrap entry point for isolated staging slots ONLY:
 * - suvra-api-staging
 * - suvra-admin-staging
 * - suvra-staging
 *
 * Refuses with zero executor invocations if:
 * - target is not strictly "staging"
 * - any worker is "www", production, or not in the 3-worker staging allowlist
 * - OWNER_STAGING_BOOTSTRAP_APPROVED !== "true"
 * - accountId is missing or differs from 98f006bee4385d7eb9111708b291723f
 * - any target Worker is already operational or holds bindings (unless absent or inert-503)
 * - dryRun === false without CONFIRM_EXPLICIT_REMOTE_BOOTSTRAP === "true"
 * - inert Worker file or temporary bootstrap config is altered after validation (TOCTOU)
 *
 * @param {object} [options]
 * @param {string} [options.repoRoot]
 * @param {string} [options.target]
 * @param {string | null} [options.worker]
 * @param {string[] | null} [options.workers]
 * @param {boolean} [options.allStaging]
 * @param {string | null} [options.accountId]
 * @param {string | null} [options.envFile]
 * @param {Record<string, unknown> | null} [options.envOverrides]
 * @param {boolean} [options.dryRun]
 * @param {boolean} [options.json]
 * @param {((ctx: { workerName: string; url: string }) => unknown | Promise<unknown>) | null} [options.workerInspector]
 * @param {((invocation: { command: string; args: string[]; cwd: string; dryRun: boolean; target: string; workerName: string; configPath: string; configSha256: string; inertWorkerPath: string; inertWorkerSha256: string; env: NodeJS.ProcessEnv }) => unknown | Promise<unknown>)} [options.executor]
 * @param {((ctx: { tempRoot: string; plans: Array<{ workerName: string; configPath: string; configSha256: string }> }) => unknown | Promise<unknown>) | null} [options.beforeExecuteHook]
 * @returns {Promise<{
 *   ok: boolean;
 *   executed: boolean;
 *   dryRun: boolean;
 *   target: string;
 *   accountId?: string;
 *   workers?: string[];
 *   targetInspections?: Array<Record<string, unknown>>;
 *   results?: Array<Record<string, unknown>>;
 *   blockedReason?: string;
 *   issues: Array<{ code: string; check: string; severity: string; message: string }>;
 *   json?: boolean;
 * }>}
 */
export async function executeGuardedStagingBootstrap({
  repoRoot = process.cwd(),
  target = 'staging',
  worker = null,
  workers = null,
  allStaging = false,
  accountId = null,
  envFile = null,
  envOverrides = null,
  dryRun = true,
  json = false,
  workerInspector = null,
  executor = defaultExecutor,
  beforeExecuteHook = null,
} = {}) {
  const resolvedRoot = path.resolve(repoRoot);
  const issues = [];

  if (target !== 'staging') {
    addIssue(
      issues,
      'INVALID_BOOTSTRAP_TARGET',
      'bootstrap_target',
      `Refused bootstrap target "${String(target)}". Guarded inert bootstrap supports ONLY --target staging.`,
      'Specify --target staging.'
    );
    return {
      ok: false,
      executed: false,
      dryRun,
      target,
      blockedReason: issues[0].message,
      issues,
      json,
    };
  }

  // Load optional envFile safely (no symlinks)
  let fileEnv = {};
  let envSnap = null;
  if (envFile) {
    try {
      envSnap = readCanonicalRegularFile(envFile, 'bootstrap environment file');
      fileEnv = parseEnvText(envSnap.raw);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      const code = err && typeof err === 'object' && 'code' in err ? String(err.code) : 'MISSING_ENV_FILE';
      addIssue(issues, code, 'env_file', msg, 'Supply a valid regular environment file.');
      return {
        ok: false,
        executed: false,
        dryRun,
        target,
        blockedReason: msg,
        issues,
        json,
      };
    }
  }

  const combinedEnv = {
    ...process.env,
    ...fileEnv,
    ...(envOverrides || {}),
  };

  // Resolve requested Worker list
  let requestedWorkers = [];
  if (Array.isArray(workers) && workers.length > 0) {
    requestedWorkers = workers.map((w) => String(w ?? '').trim());
  } else if (typeof worker === 'string' && worker.trim()) {
    requestedWorkers = [worker.trim()];
  } else if (allStaging) {
    requestedWorkers = [...STAGING_BOOTSTRAP_ALLOWED_WORKERS];
  } else {
    addIssue(
      issues,
      'MISSING_BOOTSTRAP_WORKER',
      'bootstrap_workers',
      'Specify an allowlisted staging Worker via --worker <name> or --all-staging.',
      `Allowed Workers: ${STAGING_BOOTSTRAP_ALLOWED_WORKERS.join(', ')}.`
    );
    return {
      ok: false,
      executed: false,
      dryRun,
      target,
      blockedReason: issues[0].message,
      issues,
      json,
    };
  }

  // Deduplicate while validating every entry strictly against allowlist
  const uniqueWorkers = [];
  const seenWorkers = new Set();
  for (const w of requestedWorkers) {
    const rejection = classifyBootstrapWorkerRejection(w);
    if (rejection) {
      addIssue(
        issues,
        rejection.code,
        'bootstrap_allowlist',
        rejection.message,
        `Bootstrap strictly permits only: ${STAGING_BOOTSTRAP_ALLOWED_WORKERS.join(', ')}.`
      );
      continue;
    }
    if (!seenWorkers.has(w)) {
      seenWorkers.add(w);
      uniqueWorkers.push(w);
    }
  }

  // Explicit Owner bootstrap authorization gate
  if (String(combinedEnv.OWNER_STAGING_BOOTSTRAP_APPROVED ?? '').trim() !== 'true') {
    addIssue(
      issues,
      'BOOTSTRAP_NOT_AUTHORIZED',
      'owner_bootstrap_auth',
      'Inert staging Worker bootstrap refused: OWNER_STAGING_BOOTSTRAP_APPROVED must strictly equal "true".',
      'Obtain explicit Owner staging bootstrap approval and set OWNER_STAGING_BOOTSTRAP_APPROVED=true.'
    );
  }

  // Exact Cloudflare Account ID identity gate
  const effectiveAccountId = String(
    accountId ?? combinedEnv.CLOUDFLARE_ACCOUNT_ID ?? ''
  ).trim();
  if (!effectiveAccountId) {
    addIssue(
      issues,
      'MISSING_ACCOUNT_IDENTITY',
      'account_identity',
      'Inert staging Worker bootstrap refused: CLOUDFLARE_ACCOUNT_ID (--account-id) is required.',
      `Provide exact verified Account ID (${VERIFIED_BOOTSTRAP_ACCOUNT_ID}).`
    );
  } else if (effectiveAccountId.toLowerCase() !== VERIFIED_BOOTSTRAP_ACCOUNT_ID) {
    addIssue(
      issues,
      'ACCOUNT_ID_MISMATCH',
      'account_identity',
      `Refused bootstrap for account "${effectiveAccountId}": expected verified Owner Cloudflare Account ID "${VERIFIED_BOOTSTRAP_ACCOUNT_ID}".`,
      `Target verified Account ID ${VERIFIED_BOOTSTRAP_ACCOUNT_ID}.`
    );
  }

  // Remote execution confirmation gate
  if (!dryRun && String(combinedEnv.CONFIRM_EXPLICIT_REMOTE_BOOTSTRAP ?? '').trim() !== 'true') {
    addIssue(
      issues,
      'REMOTE_BOOTSTRAP_UNCONFIRMED',
      'remote_bootstrap_confirmation',
      'Remote inert bootstrap refused: --execute-remote requires explicit CONFIRM_EXPLICIT_REMOTE_BOOTSTRAP=true.',
      'Use --dry-run during local verification or set CONFIRM_EXPLICIT_REMOTE_BOOTSTRAP=true during Owner step 3 execution.'
    );
  }

  // Verify inert bootstrap Worker entrypoint exists and contains zero operational/secret code
  let inertSnap = null;
  const inertWorkerAbs = path.join(resolvedRoot, INERT_BOOTSTRAP_WORKER_REL_PATH);
  try {
    inertSnap = readCanonicalRegularFile(inertWorkerAbs, 'inert bootstrap Worker');
    const sourceSafety = assertInertBootstrapWorkerSourceSafe(inertSnap.raw);
    if (!sourceSafety.ok) {
      addIssue(
        issues,
        'UNSAFE_INERT_WORKER_SOURCE',
        'inert_worker_source',
        sourceSafety.reason,
        'Restore workers/bootstrap/inert-worker.ts to pure HTTP 503 noindex/no-store implementation.'
      );
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    const code = err && typeof err === 'object' && 'code' in err ? String(err.code) : 'MISSING_INERT_WORKER';
    addIssue(issues, code, 'inert_worker_source', msg, 'Ensure workers/bootstrap/inert-worker.ts exists as a regular file.');
  }

  if (issues.length > 0) {
    return {
      ok: false,
      executed: false,
      dryRun,
      target,
      workers: uniqueWorkers,
      blockedReason: issues[0].message,
      issues,
      json,
    };
  }

  // Probe target Worker states to guarantee we NEVER overwrite an already-operational Worker
  const targetInspections = [];
  for (const w of uniqueWorkers) {
    const stateCheck = await inspectBootstrapTargetState(w, { workerInspector, dryRun });
    targetInspections.push(stateCheck);
    if (!stateCheck.allowed) {
      addIssue(
        issues,
        stateCheck.code || 'OPERATIONAL_WORKER_OVERWRITE_BLOCKED',
        'overwrite_guard',
        stateCheck.reason || `Refused to overwrite existing Worker "${w}".`,
        'Use guarded-deploy.mjs for verified operational transitions; never overwrite an operational Worker with inert bootstrap.'
      );
    }
  }

  if (issues.length > 0) {
    return {
      ok: false,
      executed: false,
      dryRun,
      target,
      workers: uniqueWorkers,
      targetInspections,
      blockedReason: issues[0].message,
      issues,
      json,
    };
  }

  // Build isolated temporary Wrangler JSON configs inside os.tmpdir()
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'suvra-staging-bootstrap-'));
  const wranglerCmd = resolveWranglerCommand(resolvedRoot);
  const preparedPlans = [];

  try {
    for (const w of uniqueWorkers) {
      const configObj = buildInertBootstrapWranglerConfig({
        workerName: w,
        accountId: effectiveAccountId,
        inertMainPath: inertSnap.path,
      });
      const invariantRes = assertInertBootstrapConfigInvariants(
        configObj,
        w,
        effectiveAccountId,
        inertSnap.path
      );
      if (!invariantRes.ok) {
        addIssue(
          issues,
          'INVALID_BOOTSTRAP_CONFIG',
          'bootstrap_config_invariants',
          invariantRes.reason,
          'Regenerate minimal inert bootstrap config.'
        );
        return {
          ok: false,
          executed: false,
          dryRun,
          target,
          workers: uniqueWorkers,
          blockedReason: issues[0].message,
          issues,
          json,
        };
      }

      const configRaw = JSON.stringify(configObj, null, 2);
      const tempConfigPath = path.join(tempRoot, `${w}.wrangler.json`);
      fs.writeFileSync(tempConfigPath, configRaw, 'utf8');
      const configSnap = readCanonicalRegularFile(tempConfigPath, `bootstrap wrangler config (${w})`);

      const dryRunOutDir = dryRun ? path.join(tempRoot, `out-${w}`) : null;
      if (dryRunOutDir) {
        fs.mkdirSync(dryRunOutDir, { recursive: true });
      }

      const args = [...wranglerCmd.prefixArgs, 'deploy', '--config', configSnap.path];
      if (dryRun && dryRunOutDir) {
        args.push('--dry-run', '--outdir', dryRunOutDir);
      }

      preparedPlans.push({
        workerName: w,
        configObj,
        configPath: configSnap.path,
        configSha256: configSnap.sha256,
        invocation: {
          command: wranglerCmd.command,
          args,
          cwd: resolvedRoot,
          dryRun,
          target,
          workerName: w,
          configPath: configSnap.path,
          configSha256: configSnap.sha256,
          inertWorkerPath: inertSnap.path,
          inertWorkerSha256: inertSnap.sha256,
          env: {
            ...process.env,
            CLOUDFLARE_ACCOUNT_ID: VERIFIED_BOOTSTRAP_ACCOUNT_ID,
          },
        },
      });
    }

    // Optional TOCTOU verification hook immediately prior to executor invocation
    if (typeof beforeExecuteHook === 'function') {
      await beforeExecuteHook({ tempRoot, plans: preparedPlans });
    }

    // Re-verify all digests and invariants right before running ANY executor
    const postInert = readCanonicalRegularFile(inertSnap.path, 'inert bootstrap Worker');
    if (postInert.sha256 !== inertSnap.sha256) {
      const msg = 'Inert bootstrap Worker changed on disk between validation and execution (TOCTOU blocked).';
      return {
        ok: false,
        executed: false,
        dryRun,
        target,
        workers: uniqueWorkers,
        blockedReason: msg,
        issues: [{ code: 'CONFIG_SWAPPED_AFTER_VALIDATION', check: 'toctou_guard', severity: 'blocker', message: msg }],
        json,
      };
    }

    if (envSnap) {
      const postEnv = readCanonicalRegularFile(envSnap.path, 'bootstrap environment file');
      if (postEnv.sha256 !== envSnap.sha256) {
        const msg = 'Bootstrap environment file changed on disk between validation and execution (TOCTOU blocked).';
        return {
          ok: false,
          executed: false,
          dryRun,
          target,
          workers: uniqueWorkers,
          blockedReason: msg,
          issues: [{ code: 'CONFIG_SWAPPED_AFTER_VALIDATION', check: 'toctou_guard', severity: 'blocker', message: msg }],
          json,
        };
      }
    }

    for (const plan of preparedPlans) {
      const postCfg = readCanonicalRegularFile(plan.configPath, `bootstrap wrangler config (${plan.workerName})`);
      if (postCfg.sha256 !== plan.configSha256) {
        const msg = `Bootstrap Wrangler config for "${plan.workerName}" changed after validation (TOCTOU blocked).`;
        return {
          ok: false,
          executed: false,
          dryRun,
          target,
          workers: uniqueWorkers,
          blockedReason: msg,
          issues: [{ code: 'CONFIG_SWAPPED_AFTER_VALIDATION', check: 'toctou_guard', severity: 'blocker', message: msg }],
          json,
        };
      }
      const postParsed = JSON.parse(postCfg.raw);
      const postInv = assertInertBootstrapConfigInvariants(
        postParsed,
        plan.workerName,
        effectiveAccountId,
        inertSnap.path
      );
      if (!postInv.ok) {
        return {
          ok: false,
          executed: false,
          dryRun,
          target,
          workers: uniqueWorkers,
          blockedReason: postInv.reason,
          issues: [{ code: 'CONFIG_SWAPPED_AFTER_VALIDATION', check: 'toctou_guard', severity: 'blocker', message: postInv.reason }],
          json,
        };
      }
    }

    // Execute all prepared plans strictly in allowlisted order
    const results = [];
    for (const plan of preparedPlans) {
      const output = await executor(plan.invocation);
      results.push({
        workerName: plan.workerName,
        url: `https://${plan.workerName}.${VERIFIED_OWNER_CLOUD_RESOURCES.workersSubdomain}`,
        previewUrls: false,
        responseMode: 'inert-503',
        configSha256: plan.configSha256,
        inertWorkerSha256: inertSnap.sha256,
        command: plan.invocation.command,
        args: plan.invocation.args,
        output: typeof output === 'string' ? output : String(output ?? ''),
      });
    }

    return {
      ok: true,
      executed: true,
      dryRun,
      target,
      accountId: VERIFIED_BOOTSTRAP_ACCOUNT_ID,
      workers: uniqueWorkers,
      targetInspections,
      results,
      issues: [],
      json,
    };
  } finally {
    fs.rmSync(tempRoot, { recursive: true, force: true });
  }
}

function parseCliArgs(argv) {
  const opts = {
    target: 'staging',
    workers: [],
    allStaging: false,
    accountId: null,
    envFile: null,
    dryRun: true,
    json: false,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (token === '--target' && argv[i + 1]) {
      opts.target = argv[++i];
    } else if (token === '--worker' && argv[i + 1]) {
      opts.workers.push(argv[++i]);
    } else if (token === '--all-staging') {
      opts.allStaging = true;
    } else if (token === '--account-id' && argv[i + 1]) {
      opts.accountId = argv[++i];
    } else if (token === '--env-file' && argv[i + 1]) {
      opts.envFile = argv[++i];
    } else if (token === '--dry-run') {
      opts.dryRun = true;
    } else if (token === '--execute-remote') {
      opts.dryRun = false;
    } else if (token === '--json') {
      opts.json = true;
    } else {
      throw new Error(`Rejected unsupported or passthrough argument "${token}". Use validated bootstrap guard flags only.`);
    }
  }
  return opts;
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  let cli;
  try {
    cli = parseCliArgs(process.argv.slice(2));
  } catch (err) {
    console.error(`[GUARDED STAGING BOOTSTRAP BLOCKED] ${err instanceof Error ? err.message : String(err)}`);
    process.exit(1);
  }

  const res = await executeGuardedStagingBootstrap(cli);
  if (cli.json) {
    console.log(JSON.stringify(res, null, 2));
  } else if (!res.ok) {
    console.error(`[GUARDED STAGING BOOTSTRAP REFUSED] ${res.blockedReason}`);
    for (const issue of res.issues || []) {
      console.error(` - [${issue.code}] ${issue.message}`);
    }
  } else {
    console.log(
      `[GUARDED STAGING BOOTSTRAP ${res.dryRun ? 'DRY-RUN ' : ''}OK] ${res.workers.join(', ')} (account ${res.accountId}, inert-503, preview_urls=false)`
    );
  }
  if (!res.ok) {
    process.exit(1);
  }
}
