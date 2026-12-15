import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

export const AUTHORITATIVE_TEMPLATE_DIR = 'config/env-templates';

export const APPROVED_DEV_VARS_TEMPLATES = Object.freeze([
  'workers/suvra-api/.dev.vars.example',
  'workers/suvra-api/.dev.vars.staging.example',
  'workers/suvra-api/.dev.vars.production.example',
]);

export const APPROVED_DIRECT_ENV_TEMPLATES = Object.freeze([
  '.env.example',
  'apps/admin/.env.example',
  'tools/backup/.env.example',
]);

export const AUTHORITATIVE_ENV_TEMPLATE_MAP = Object.freeze({
  'config/env-templates/public-staging.env.template': '.env.staging.example',
  'config/env-templates/public-production.env.template': '.env.production.example',
  'config/env-templates/admin-staging.env.template': 'apps/admin/.env.staging.example',
  'config/env-templates/admin-production.env.template': 'apps/admin/.env.production.example',
});

export const AUTHORITATIVE_ENV_TEMPLATES = Object.freeze(
  Object.keys(AUTHORITATIVE_ENV_TEMPLATE_MAP)
);

export const MATERIALIZED_ENV_TEMPLATES = Object.freeze(
  Object.values(AUTHORITATIVE_ENV_TEMPLATE_MAP)
);

export const APPROVED_ENV_TEMPLATES = Object.freeze([
  ...APPROVED_DIRECT_ENV_TEMPLATES,
  ...MATERIALIZED_ENV_TEMPLATES,
]);

const APPROVED_DEV_VARS_SET = new Set(APPROVED_DEV_VARS_TEMPLATES);
const APPROVED_ENV_SET = new Set(APPROVED_ENV_TEMPLATES);
const AUTHORITATIVE_TEMPLATE_SET = new Set(AUTHORITATIVE_ENV_TEMPLATES);
const MATERIALIZED_TARGET_TO_SOURCE = Object.freeze(
  Object.fromEntries(
    Object.entries(AUTHORITATIVE_ENV_TEMPLATE_MAP).map(([src, dst]) => [dst, src])
  )
);

const DEV_VARS_PATH_PATTERN = /(^|\/)\.dev\.vars($|\.)/;
const ENV_PATH_PATTERN = /(^|\/)\.env($|\.)/;

export const FORBIDDEN_SENSITIVE_ARTIFACT_RULES = Object.freeze([
  {
    code: 'TRACKED_GENERATED_BUILD_OUTPUT',
    pattern: /^(dist|dist-staging|dist-admin|dist-[^/]+-e2e|build|coverage)\//,
    label: 'Generated build output directory',
  },
  {
    code: 'FORBIDDEN_LOCAL_STATE_DIR',
    pattern: /(^|\/)(\.wrangler|\.backup-state|[^/]*\.backup-state|\.suvra-backup-vault[^/]*)\//,
    label: 'Local Wrangler or backup vault/state directory',
  },
  {
    code: 'FORBIDDEN_BACKUP_VAULT_PATH',
    pattern: /^tools\/backup\/vault\//,
    label: 'Local isolated backup vault artifact',
  },
  {
    code: 'FORBIDDEN_ANTI_REPLAY_OR_STATE_FILE',
    pattern: /(^|\/)(reconciliation-anti-replay|backup-state|[^/]*anti-replay[^/]*|[^/]*backup-state[^/]*)\.json$/,
    label: 'Anti-replay journal or operational backup state artifact',
  },
  {
    code: 'FORBIDDEN_ACCOUNTING_OR_EVIDENCE_FILE',
    pattern:
      /(^|\/)([^/]*provider-accounting[^/]*|[^/]*request-accounting[^/]*|[^/]*provider-usage[^/]*|[^/]*usage-evidence[^/]*|[^/]*reopening-auth[^/]*|[^/]*app-recovery[^/]*|[^/]*authorization-evidence[^/]*|[^/]*signing-authority[^/]*|[^/]*auth-authority[^/]*)\.json$/,
    label: 'Provider accounting, usage evidence, or signed authorization/recovery artifact',
  },
  {
    code: 'FORBIDDEN_KEY_LEDGER_OR_DB_ARTIFACT',
    pattern:
      /(^|\/)([^/]*\.keystore(\.[^/]+)?|[^/]*reconciliation[^/]*ledger[^/]*\.json|[^/]*\.reconciliation\.json|[^/]*\.ledger\.json|[^/]+\.(enc|sqlite[^/]*|db(-wal|-shm)?|bak|pem|key|ed25519(\.[^/]+)?))$/,
    label: 'Keystore, private key, reconciliation ledger, encrypted artifact, or database snapshot',
  },
]);

const DISABLED_FLAGS = [
  'ENABLE_ASSISTANT_AI',
  'ENABLE_ENQUIRY_INTAKE',
  'ENABLE_PUBLIC_CMS_API',
  'ENABLE_PRICING_PUBLICATION',
  'ENABLE_MEDIA_STORAGE',
  'ENABLE_PUBLIC_MEDIA_DELIVERY',
  'ENABLE_PRIVATE_ATTACHMENTS',
  'ALLOW_INDEXING',
  'VITE_ALLOW_INDEXING',
  'VITE_ENABLE_ENQUIRY_API',
  'VITE_ENABLE_CMS_API',
  'VITE_ENABLE_PRICING_API',
  'VITE_ENABLE_MEDIA_API',
  'VITE_ENABLE_ASSISTANT_AI',
  'VITE_ENABLE_LOCAL_DEV_AUTH',
  'DEV_AUTH_BYPASS',
  'BACKUP_REMOTE_ENABLED',
  'BACKUP_SCHEDULE_ENABLED',
  'BACKUP_RETENTION_ENABLED',
];

const SECRET_KEYS = [
  'GEMINI_API_KEY',
  'APP_URL',
  'TURNSTILE_SECRET_KEY',
  'CLOUDFLARE_ACCESS_AUD',
  'CLOUDFLARE_ACCESS_TEAM_DOMAIN',
  'IP_HASH_SALT',
  'MEDIA_SIGNING_SECRET',
  'ADMIN_OWNER_EMAILS',
  'ADMIN_EDITOR_EMAILS',
  'BACKUP_CLOUDFLARE_API_TOKEN',
  'BACKUP_OCI_SECRET_ACCESS_KEY',
  'BACKUP_OCI_PRIVATE_KEY',
  'BACKUP_R2_SECRET_ACCESS_KEY',
  'BACKUP_ENCRYPTION_KEY',
  'BACKUP_AUTH_SIGNING_KEY',
];

const ALLOWED_SAFE_PLACEHOLDERS = new Set([
  '',
  'MY_GEMINI_API_KEY',
  'MY_APP_URL',
]);

const RAW_SECRET_LITERALS = [
  /-----BEGIN [A-Z ]*PRIVATE KEY-----/,
  /\bsk_live_[A-Za-z0-9]{10,}/,
  /\bghp_[A-Za-z0-9]{20,}/,
  /\bAKIA[0-9A-Z]{16}\b/,
  /\bxox[baprs]-[A-Za-z0-9-]{10,}/,
];

export function normalizeRepoPath(rawPath) {
  return String(rawPath || '')
    .trim()
    .replace(/\\/g, '/')
    .replace(/^\.\//, '');
}

export function parseTemplateAssignments(content) {
  const values = {};
  const duplicates = [];
  for (const rawLine of String(content || '').split(/\r?\n/)) {
    const trimmed = rawLine.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eqIndex = trimmed.indexOf('=');
    if (eqIndex <= 0) continue;
    const key = trimmed.slice(0, eqIndex).trim();
    let value = trimmed.slice(eqIndex + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"') && value.length >= 2) ||
      (value.startsWith("'") && value.endsWith("'") && value.length >= 2)
    ) {
      value = value.slice(1, -1);
    }
    if (Object.prototype.hasOwnProperty.call(values, key)) {
      duplicates.push(key);
    }
    values[key] = value;
  }
  return { values, duplicates };
}

export function validateSensitiveArtifactPaths(pathsToCheck) {
  const issues = [];
  const normalizedList = (Array.isArray(pathsToCheck) ? pathsToCheck : [])
    .map(normalizeRepoPath)
    .filter(Boolean);

  for (const filePath of normalizedList) {
    for (const rule of FORBIDDEN_SENSITIVE_ARTIFACT_RULES) {
      if (rule.pattern.test(filePath)) {
        issues.push({
          code: rule.code,
          filePath,
          message: `${rule.label} must not be synchronized or present in source tree: ${filePath}`,
        });
      }
    }
  }

  return {
    ok: issues.length === 0,
    issues,
  };
}

export function validateTrackedFilePaths(trackedPaths) {
  const issues = [];
  const normalizedList = (Array.isArray(trackedPaths) ? trackedPaths : [])
    .map(normalizeRepoPath)
    .filter(Boolean);

  for (const filePath of normalizedList) {
    if (DEV_VARS_PATH_PATTERN.test(filePath) && !APPROVED_DEV_VARS_SET.has(filePath)) {
      issues.push({
        code: 'UNAPPROVED_DEV_VARS_PATH',
        filePath,
        message: `Tracked .dev.vars file is outside the approved template allowlist: ${filePath}`,
      });
    }
    if (ENV_PATH_PATTERN.test(filePath) && !APPROVED_ENV_SET.has(filePath)) {
      issues.push({
        code: 'UNAPPROVED_ENV_PATH',
        filePath,
        message: `Tracked .env file is outside the approved template allowlist: ${filePath}`,
      });
    }
    if (
      (filePath === AUTHORITATIVE_TEMPLATE_DIR ||
        filePath.startsWith(`${AUTHORITATIVE_TEMPLATE_DIR}/`)) &&
      !AUTHORITATIVE_TEMPLATE_SET.has(filePath)
    ) {
      issues.push({
        code: 'UNEXPECTED_AUTHORITATIVE_TEMPLATE_FILE',
        filePath,
        message: `Path inside ${AUTHORITATIVE_TEMPLATE_DIR} is outside the approved authoritative template allowlist: ${filePath}`,
      });
    }
  }

  const sensitiveCheck = validateSensitiveArtifactPaths(normalizedList);
  issues.push(...sensitiveCheck.issues);

  return {
    ok: issues.length === 0,
    issues,
  };
}

export function validateTemplateContent(filePathRaw, rawContent) {
  const filePath = normalizeRepoPath(filePathRaw);
  const policyTargetPath = MATERIALIZED_TARGET_TO_SOURCE[filePath]
    ? filePath
    : AUTHORITATIVE_ENV_TEMPLATE_MAP[filePath] || filePath;
  const issues = [];

  if (
    !APPROVED_DEV_VARS_SET.has(filePath) &&
    !APPROVED_ENV_SET.has(filePath) &&
    !AUTHORITATIVE_TEMPLATE_SET.has(filePath)
  ) {
    issues.push({
      code: 'UNAPPROVED_TEMPLATE_PATH',
      filePath,
      message: `Template path is not in the approved allowlist: ${filePath}`,
    });
    return { ok: false, issues };
  }

  const content = String(rawContent || '');
  for (const pattern of RAW_SECRET_LITERALS) {
    if (pattern.test(content)) {
      issues.push({
        code: 'SECRET_LITERAL_DETECTED',
        filePath,
        message: `Potential credential/key literal detected in template: ${filePath}`,
      });
    }
  }

  const { values } = parseTemplateAssignments(content);

  for (const key of SECRET_KEYS) {
    if (!Object.prototype.hasOwnProperty.call(values, key)) continue;
    const val = values[key];
    const isPlaceholder =
      ALLOWED_SAFE_PLACEHOLDERS.has(val) ||
      (/^<[^>]+>$/.test(val)) ||
      (key === 'GEMINI_API_KEY' && val === 'MY_GEMINI_API_KEY') ||
      (key === 'APP_URL' && val === 'MY_APP_URL');
    const safeAppUrlAlias = key === 'APP_URL' && val === 'MY_APP_URL';
    const safeGeminiAlias = key === 'GEMINI_API_KEY' && val === 'MY_GEMINI_API_KEY';
    if (!isPlaceholder && !safeAppUrlAlias && !safeGeminiAlias) {
      issues.push({
        code: 'NON_EMPTY_SECRET_IN_TEMPLATE',
        filePath,
        key,
        message: `Secret/sensitive variable ${key} must be empty or a sanitized placeholder in ${filePath}`,
      });
    }
  }

  for (const flagKey of DISABLED_FLAGS) {
    if (!Object.prototype.hasOwnProperty.call(values, flagKey)) continue;
    if (values[flagKey].toLowerCase() !== 'false') {
      issues.push({
        code: 'ACTIVATION_FLAG_NOT_DISABLED',
        filePath,
        key: flagKey,
        message: `Flag ${flagKey} must remain "false" in template ${filePath} (found "${values[flagKey]}")`,
      });
    }
  }

  if (Object.prototype.hasOwnProperty.call(values, 'ASSISTANT_PROVIDER_MODE')) {
    if (values.ASSISTANT_PROVIDER_MODE !== 'disabled') {
      issues.push({
        code: 'ASSISTANT_PROVIDER_NOT_DISABLED',
        filePath,
        key: 'ASSISTANT_PROVIDER_MODE',
        message: `ASSISTANT_PROVIDER_MODE must be "disabled" in ${filePath}`,
      });
    }
  }

  if (
    filePath === 'workers/suvra-api/.dev.vars.staging.example' ||
    filePath === 'workers/suvra-api/.dev.vars.production.example'
  ) {
    const requiredExact = {
      APP_ENV: filePath.includes('.staging.') ? 'staging' : 'production',
      ENFORCE_TURNSTILE: 'true',
      ENABLE_DEV_TURNSTILE_BYPASS: 'false',
      ENFORCE_ZERO_TRUST: 'true',
      DEV_AUTH_BYPASS: 'false',
      DEV_AUTH_EMAIL: '',
      ALLOWED_ORIGINS: '',
      ADMIN_ALLOWED_ORIGINS: '',
      TURNSTILE_ALLOWED_HOSTNAMES: '',
      MEDIA_SCREENING_MODE: 'fail_closed_unconfigured',
    };
    for (const [k, expected] of Object.entries(requiredExact)) {
      if (values[k] !== expected) {
        issues.push({
          code: 'REMOTE_TEMPLATE_POLICY_VIOLATION',
          filePath,
          key: k,
          message: `${k} in ${filePath} must be "${expected}" (found "${values[k] ?? 'MISSING'}")`,
        });
      }
    }
  }

  if (filePath === 'workers/suvra-api/.dev.vars.example') {
    if (values.APP_ENV !== 'local') {
      issues.push({
        code: 'LOCAL_TEMPLATE_POLICY_VIOLATION',
        filePath,
        key: 'APP_ENV',
        message: `APP_ENV in ${filePath} must be "local"`,
      });
    }
    for (const originKey of ['ALLOWED_ORIGINS', 'ADMIN_ALLOWED_ORIGINS']) {
      const originVal = values[originKey] ?? '';
      for (const entry of originVal.split(',').map((s) => s.trim()).filter(Boolean)) {
        if (!/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(entry)) {
          issues.push({
            code: 'LOCAL_ORIGIN_POLICY_VIOLATION',
            filePath,
            key: originKey,
            message: `${originKey} in ${filePath} may only reference localhost/127.0.0.1 (found "${entry}")`,
          });
        }
      }
    }
  }

  if (
    policyTargetPath === '.env.staging.example' ||
    policyTargetPath === '.env.production.example'
  ) {
    for (const blankKey of ['SITE_URL', 'VITE_SITE_URL', 'VITE_API_BASE_URL', 'VITE_TURNSTILE_SITE_KEY', 'VITE_GSC_VERIFICATION']) {
      if (values[blankKey] !== '') {
        issues.push({
          code: 'FRONTEND_TEMPLATE_MUST_BE_BLANK',
          filePath,
          key: blankKey,
          message: `${blankKey} must remain blank "" in ${filePath}`,
        });
      }
    }
  }

  if (policyTargetPath === 'tools/backup/.env.example') {
    if (values.BACKUP_MODE !== 'local' || values.BACKUP_STORAGE_PROVIDER !== 'local') {
      issues.push({
        code: 'BACKUP_TEMPLATE_MODE_VIOLATION',
        filePath,
        message: `tools/backup/.env.example must keep BACKUP_MODE=local and BACKUP_STORAGE_PROVIDER=local`,
      });
    }
  }

  return {
    ok: issues.length === 0,
    issues,
  };
}

function collectEnvFilesFromDisk(repoRoot) {
  const discovered = [];
  const skipDirs = new Set([
    '.git',
    'node_modules',
    'dist',
    'dist-staging',
    'dist-admin',
    'build',
    'coverage',
    '.wrangler',
    '.backup-state',
    '.tmp-audit',
  ]);
  function walk(dirRel) {
    const absDir = dirRel ? path.join(repoRoot, dirRel) : repoRoot;
    const entries = fs.readdirSync(absDir, { withFileTypes: true });
    for (const entry of entries) {
      if (skipDirs.has(entry.name)) continue;
      if (entry.name.startsWith('dist-') || entry.name.startsWith('.tmp-')) continue;
      const rel = dirRel ? `${dirRel}/${entry.name}` : entry.name;
      if (entry.isDirectory()) {
        walk(rel);
      } else if (
        DEV_VARS_PATH_PATTERN.test(rel) ||
        ENV_PATH_PATTERN.test(rel) ||
        rel.startsWith(`${AUTHORITATIVE_TEMPLATE_DIR}/`) ||
        FORBIDDEN_SENSITIVE_ARTIFACT_RULES.some((rule) => rule.pattern.test(rel))
      ) {
        discovered.push(rel);
      }
    }
  }
  walk('');
  return discovered.sort();
}

function sha256TextNormalized(rawText) {
  const lf = String(rawText || '').replace(/\r\n/g, '\n');
  const finalText = lf.endsWith('\n') ? lf : `${lf}\n`;
  return crypto.createHash('sha256').update(Buffer.from(finalText, 'utf8')).digest('hex');
}

/**
 * @param {{
 *   repoRoot?: string;
 *   trackedPaths?: string[];
 *   requireMaterialized?: boolean;
 *   fileContents?: Record<string, string> | null;
 * }} [options]
 */
export function validateTrackedEnvTemplates(options = {}) {
  const repoRoot = options.repoRoot || process.cwd();
  const hasExplicitTrackedPaths = Array.isArray(options.trackedPaths);
  const requireMaterialized =
    options.requireMaterialized !== undefined
      ? Boolean(options.requireMaterialized)
      : !hasExplicitTrackedPaths;

  const trackedPaths = hasExplicitTrackedPaths
    ? options.trackedPaths.map(normalizeRepoPath).filter(Boolean)
    : collectEnvFilesFromDisk(repoRoot);

  const fileContents = options.fileContents || null;
  const issues = [];

  const pathCheck = validateTrackedFilePaths(trackedPaths);
  issues.push(...pathCheck.issues);

  // Scan authoritative template directory on disk too so unexpected local files are caught even in --stdin mode
  const authDirAbs = path.join(repoRoot, AUTHORITATIVE_TEMPLATE_DIR);
  if (fs.existsSync(authDirAbs) && fs.lstatSync(authDirAbs).isDirectory()) {
    for (const entry of fs.readdirSync(authDirAbs, { withFileTypes: true })) {
      const rel = `${AUTHORITATIVE_TEMPLATE_DIR}/${entry.name}`;
      if (entry.isSymbolicLink() || entry.isDirectory() || !AUTHORITATIVE_TEMPLATE_SET.has(rel)) {
        if (!issues.some((i) => i.filePath === rel)) {
          issues.push({
            code: 'UNEXPECTED_AUTHORITATIVE_TEMPLATE_FILE',
            filePath: rel,
            message: `Unexpected or non-regular entry in ${AUTHORITATIVE_TEMPLATE_DIR}: ${rel}`,
          });
        }
      }
    }
  }

  const trackedSet = hasExplicitTrackedPaths ? new Set(trackedPaths) : null;
  const requiredTrackedTemplates = [
    ...APPROVED_DEV_VARS_TEMPLATES,
    ...APPROVED_DIRECT_ENV_TEMPLATES,
    ...AUTHORITATIVE_ENV_TEMPLATES,
  ];
  const authoritativeHashes = {};

  for (const templatePath of requiredTrackedTemplates) {
    if (trackedSet && !trackedSet.has(templatePath)) {
      issues.push({
        code: 'MISSING_APPROVED_TEMPLATE',
        filePath: templatePath,
        message: `Required tracked sanitized template is missing from git paths: ${templatePath}`,
      });
      continue;
    }
    let raw = null;
    if (fileContents && Object.prototype.hasOwnProperty.call(fileContents, templatePath)) {
      raw = fileContents[templatePath];
    } else {
      const absPath = path.join(repoRoot, templatePath);
      if (fs.existsSync(absPath)) {
        raw = fs.readFileSync(absPath, 'utf8');
      } else {
        issues.push({
          code: 'MISSING_APPROVED_TEMPLATE',
          filePath: templatePath,
          message: `Required tracked sanitized template is missing on disk: ${templatePath}`,
        });
        continue;
      }
    }
    const contentCheck = validateTemplateContent(templatePath, raw);
    issues.push(...contentCheck.issues);
    if (AUTHORITATIVE_TEMPLATE_SET.has(templatePath)) {
      authoritativeHashes[templatePath] = sha256TextNormalized(raw);
    }
  }

  const generatedMaterializedExamples = [];
  for (const targetPath of MATERIALIZED_ENV_TEMPLATES) {
    const sourcePath = MATERIALIZED_TARGET_TO_SOURCE[targetPath];
    let raw = null;
    let presentOnDisk = false;
    if (fileContents && Object.prototype.hasOwnProperty.call(fileContents, targetPath)) {
      raw = fileContents[targetPath];
      presentOnDisk = true;
    } else {
      const absPath = path.join(repoRoot, targetPath);
      if (fs.existsSync(absPath)) {
        const lstat = fs.lstatSync(absPath);
        if (lstat.isSymbolicLink() || !lstat.isFile()) {
          issues.push({
            code: 'INVALID_MATERIALIZED_TEMPLATE_TYPE',
            filePath: targetPath,
            message: `Materialized template must be a regular non-symlink file: ${targetPath}`,
          });
        } else {
          raw = fs.readFileSync(absPath, 'utf8');
          presentOnDisk = true;
        }
      }
    }

    if (raw === null) {
      if (requireMaterialized || trackedSet?.has(targetPath)) {
        issues.push({
          code: 'MISSING_MATERIALIZED_TEMPLATE',
          filePath: targetPath,
          sourcePath,
          message: `Materialized sanitized template is missing on disk: ${targetPath} (run node scripts/materialize-env-templates.mjs --mode materialize)`,
        });
      }
    } else {
      const contentCheck = validateTemplateContent(targetPath, raw);
      issues.push(...contentCheck.issues);
      if (
        authoritativeHashes[sourcePath] &&
        sha256TextNormalized(raw) !== authoritativeHashes[sourcePath]
      ) {
        issues.push({
          code: 'MATERIALIZED_TEMPLATE_DRIFT',
          filePath: targetPath,
          sourcePath,
          message: `Materialized template ${targetPath} differs from authoritative source ${sourcePath}`,
        });
      }
    }

    generatedMaterializedExamples.push({
      targetPath,
      sourcePath,
      gitTrackedExpected: false,
      presentOnDisk,
    });
  }

  return {
    ok: issues.length === 0,
    trackedDevVarsTemplates: [...APPROVED_DEV_VARS_TEMPLATES],
    trackedDirectEnvTemplates: [...APPROVED_DIRECT_ENV_TEMPLATES],
    trackedAuthoritativeEnvTemplates: [...AUTHORITATIVE_ENV_TEMPLATES],
    generatedMaterializedExamples,
    approvedDevVarsTemplates: [...APPROVED_DEV_VARS_TEMPLATES],
    approvedEnvTemplates: [...APPROVED_ENV_TEMPLATES],
    requireMaterialized,
    checkedPathsCount: trackedPaths.length,
    issues,
  };
}

function main() {
  const args = new Set(process.argv.slice(2));
  const useStdin = args.has('--stdin');
  const jsonMode = args.has('--json');
  const requireMaterialized = args.has('--require-materialized')
    ? true
    : undefined;

  let trackedPaths;
  if (useStdin) {
    const stdinText = fs.readFileSync(0, 'utf8');
    trackedPaths = stdinText
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean);
  }

  const result = validateTrackedEnvTemplates({
    repoRoot: process.cwd(),
    trackedPaths,
    requireMaterialized,
  });

  if (jsonMode) {
    console.log(JSON.stringify(result, null, 2));
  } else if (result.ok) {
    console.log(
      `Env & .dev.vars template hygiene verified (${result.trackedDevVarsTemplates.length} tracked .dev.vars, ${result.trackedDirectEnvTemplates.length} tracked .env.example, ${result.trackedAuthoritativeEnvTemplates.length} tracked authoritative templates; materialized verified=${result.requireMaterialized}).`
    );
  } else {
    for (const issue of result.issues) {
      console.error(`ERROR [${issue.code}] ${issue.filePath}: ${issue.message}`);
    }
  }

  if (!result.ok) {
    process.exit(1);
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  main();
}
