import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  normalizeRepoPath,
  parseTemplateAssignments,
  validateTemplateContent,
} from './validate-tracked-env-templates.mjs';

export const AUTHORITATIVE_TEMPLATE_DIR = 'config/env-templates';

export const AUTHORITATIVE_ENV_TEMPLATE_SPECS = Object.freeze([
  Object.freeze({
    id: 'public-staging',
    scope: 'public',
    environment: 'staging',
    sourcePath: 'config/env-templates/public-staging.env.template',
    targetPath: '.env.staging.example',
    requiredProfile: 'public_staging',
  }),
  Object.freeze({
    id: 'public-production',
    scope: 'public',
    environment: 'production',
    sourcePath: 'config/env-templates/public-production.env.template',
    targetPath: '.env.production.example',
    requiredProfile: 'public_production',
  }),
  Object.freeze({
    id: 'admin-staging',
    scope: 'admin',
    environment: 'staging',
    sourcePath: 'config/env-templates/admin-staging.env.template',
    targetPath: 'apps/admin/.env.staging.example',
    requiredProfile: 'admin_remote',
  }),
  Object.freeze({
    id: 'admin-production',
    scope: 'admin',
    environment: 'production',
    sourcePath: 'config/env-templates/admin-production.env.template',
    targetPath: 'apps/admin/.env.production.example',
    requiredProfile: 'admin_remote',
  }),
]);

export const AUTHORITATIVE_SOURCE_SET = new Set(
  AUTHORITATIVE_ENV_TEMPLATE_SPECS.map((spec) => spec.sourcePath)
);

export const MATERIALIZED_TARGET_SET = new Set(
  AUTHORITATIVE_ENV_TEMPLATE_SPECS.map((spec) => spec.targetPath)
);

export const VALID_MATERIALIZATION_MODES = Object.freeze([
  'materialize',
  'verify',
  'validate-sources',
]);

const ENV_ASSIGNMENT_LINE_RE = /^[A-Z][A-Z0-9_]*=("[^"\r\n]*"|'[^'\r\n]*')$/;

const REQUIRED_KEYS_BY_PROFILE = Object.freeze({
  public_staging: [
    'APP_URL',
    'SITE_URL',
    'VITE_SITE_URL',
    'ALLOW_INDEXING',
    'VITE_ALLOW_INDEXING',
    'VITE_GSC_VERIFICATION',
    'VITE_API_BASE_URL',
    'VITE_ENABLE_ENQUIRY_API',
    'VITE_ENABLE_CMS_API',
    'VITE_ENABLE_PRICING_API',
    'VITE_ENABLE_MEDIA_API',
    'VITE_ENABLE_ASSISTANT_AI',
    'VITE_TURNSTILE_SITE_KEY',
    'VITE_PRIVACY_NOTICE_VERSION',
  ],
  public_production: [
    'SITE_URL',
    'VITE_SITE_URL',
    'ALLOW_INDEXING',
    'VITE_ALLOW_INDEXING',
    'GOOGLE_SITE_VERIFICATION',
    'VITE_GSC_VERIFICATION',
    'VITE_API_BASE_URL',
    'VITE_ENABLE_ENQUIRY_API',
    'VITE_ENABLE_CMS_API',
    'VITE_ENABLE_PRICING_API',
    'VITE_ENABLE_MEDIA_API',
    'VITE_ENABLE_ASSISTANT_AI',
    'VITE_TURNSTILE_SITE_KEY',
    'VITE_PRIVACY_NOTICE_VERSION',
  ],
  admin_remote: [
    'VITE_API_BASE_URL',
    'VITE_ENABLE_LOCAL_DEV_AUTH',
    'VITE_ADMIN_BUILD_PROFILE',
  ],
});

function sha256Hex(textOrBuffer) {
  return crypto.createHash('sha256').update(textOrBuffer).digest('hex');
}

function isContainedWithin(canonicalRoot, candidateRealPath) {
  return (
    candidateRealPath === canonicalRoot ||
    candidateRealPath.startsWith(canonicalRoot + path.sep)
  );
}

function assertNoSymlinkSegments(repoRoot, relPath) {
  const normalized = normalizeRepoPath(relPath);
  const parts = normalized.split('/').filter(Boolean);
  let cursor = repoRoot;
  for (const part of parts) {
    cursor = path.join(cursor, part);
    if (!fs.existsSync(cursor)) {
      const lstat = fs.lstatSync(cursor, { throwIfNoEntry: false });
      if (lstat && lstat.isSymbolicLink()) {
        return { ok: false, reason: `Symlink path segment rejected: ${cursor}` };
      }
      continue;
    }
    const stat = fs.lstatSync(cursor);
    if (stat.isSymbolicLink()) {
      return { ok: false, reason: `Symlink path segment rejected: ${cursor}` };
    }
  }
  return { ok: true };
}

function resolveContainedTarget(repoRoot, canonicalRoot, relPath) {
  const normalized = normalizeRepoPath(relPath);
  if (!MATERIALIZED_TARGET_SET.has(normalized) || !normalized.endsWith('.example')) {
    return {
      ok: false,
      code: 'UNEXPECTED_TEMPLATE_TARGET',
      message: `Target path is outside the strict materialized example allowlist: ${normalized}`,
    };
  }
  const symlinkCheck = assertNoSymlinkSegments(repoRoot, normalized);
  if (!symlinkCheck.ok) {
    return {
      ok: false,
      code: 'SYMLINK_TEMPLATE_PATH',
      message: symlinkCheck.reason,
    };
  }
  const absPath = path.join(repoRoot, normalized);
  const parentDir = path.dirname(absPath);
  if (fs.existsSync(parentDir)) {
    const parentReal = fs.realpathSync(parentDir);
    if (!isContainedWithin(canonicalRoot, parentReal)) {
      return {
        ok: false,
        code: 'PATH_TRAVERSAL_REJECTED',
        message: `Target parent escapes repository root: ${normalized}`,
      };
    }
  }
  if (fs.existsSync(absPath)) {
    const stat = fs.lstatSync(absPath);
    if (stat.isSymbolicLink() || !stat.isFile()) {
      return {
        ok: false,
        code: 'INVALID_TARGET_FILE_TYPE',
        message: `Materialization target must be a regular non-symlink file: ${normalized}`,
      };
    }
  }
  return { ok: true, absPath, parentDir, normalized };
}

function validateAuthoritativeContent(spec, rawContent) {
  const issues = [];
  if (typeof rawContent !== 'string' || rawContent.length === 0) {
    issues.push({
      code: 'EMPTY_AUTHORITATIVE_TEMPLATE',
      filePath: spec.sourcePath,
      message: `Authoritative template is empty: ${spec.sourcePath}`,
    });
    return { ok: false, issues, normalizedContent: '', sha256: '' };
  }
  if (rawContent.includes('\0')) {
    issues.push({
      code: 'BINARY_TEMPLATE_CONTENT',
      filePath: spec.sourcePath,
      message: `Null byte detected in authoritative template: ${spec.sourcePath}`,
    });
    return { ok: false, issues, normalizedContent: '', sha256: '' };
  }

  const normalizedLF = rawContent.replace(/\r\n/g, '\n');
  const deterministicContent = normalizedLF.endsWith('\n') ? normalizedLF : `${normalizedLF}\n`;

  const lines = deterministicContent.split('\n');
  for (let idx = 0; idx < lines.length; idx++) {
    const line = lines[idx];
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    if (!ENV_ASSIGNMENT_LINE_RE.test(trimmed)) {
      issues.push({
        code: 'MALFORMED_TEMPLATE_LINE',
        filePath: spec.sourcePath,
        message: `Unsafe or malformed assignment on line ${idx + 1} of ${spec.sourcePath}`,
      });
    }
  }

  const { values, duplicates } = parseTemplateAssignments(deterministicContent);
  for (const dupKey of duplicates) {
    issues.push({
      code: 'DUPLICATE_TEMPLATE_KEY',
      filePath: spec.sourcePath,
      key: dupKey,
      message: `Duplicate key ${dupKey} in ${spec.sourcePath}`,
    });
  }

  const requiredKeys = REQUIRED_KEYS_BY_PROFILE[spec.requiredProfile] || [];
  for (const reqKey of requiredKeys) {
    if (!Object.prototype.hasOwnProperty.call(values, reqKey)) {
      issues.push({
        code: 'MISSING_REQUIRED_TEMPLATE_KEY',
        filePath: spec.sourcePath,
        key: reqKey,
        message: `Required template key ${reqKey} missing in ${spec.sourcePath}`,
      });
    }
  }

  if (spec.requiredProfile === 'admin_remote') {
    if (values.VITE_API_BASE_URL !== '') {
      issues.push({
        code: 'ADMIN_TEMPLATE_MUST_BE_BLANK',
        filePath: spec.sourcePath,
        key: 'VITE_API_BASE_URL',
        message: `VITE_API_BASE_URL must remain "" in ${spec.sourcePath}`,
      });
    }
    if (values.VITE_ENABLE_LOCAL_DEV_AUTH !== 'false') {
      issues.push({
        code: 'ACTIVATION_FLAG_NOT_DISABLED',
        filePath: spec.sourcePath,
        key: 'VITE_ENABLE_LOCAL_DEV_AUTH',
        message: `VITE_ENABLE_LOCAL_DEV_AUTH must remain "false" in ${spec.sourcePath}`,
      });
    }
    if (values.VITE_ADMIN_BUILD_PROFILE !== 'production') {
      issues.push({
        code: 'ADMIN_TEMPLATE_POLICY_VIOLATION',
        filePath: spec.sourcePath,
        key: 'VITE_ADMIN_BUILD_PROFILE',
        message: `VITE_ADMIN_BUILD_PROFILE must be "production" in ${spec.sourcePath}`,
      });
    }
  }

  const targetContentCheck = validateTemplateContent(spec.targetPath, deterministicContent);
  for (const issue of targetContentCheck.issues) {
    issues.push({
      ...issue,
      sourcePath: spec.sourcePath,
      filePath: spec.sourcePath,
    });
  }

  return {
    ok: issues.length === 0,
    issues,
    normalizedContent: deterministicContent,
    sha256: sha256Hex(Buffer.from(deterministicContent, 'utf8')),
  };
}

export function validateAuthoritativeTemplateDirectory({ repoRoot = process.cwd() } = {}) {
  const issues = [];
  const canonicalRoot = fs.realpathSync(repoRoot);
  const templateDirRel = AUTHORITATIVE_TEMPLATE_DIR;
  const dirSymlinkCheck = assertNoSymlinkSegments(repoRoot, templateDirRel);
  if (!dirSymlinkCheck.ok) {
    issues.push({
      code: 'SYMLINK_TEMPLATE_PATH',
      filePath: templateDirRel,
      message: dirSymlinkCheck.reason,
    });
    return { ok: false, issues, canonicalRoot, validatedSources: [] };
  }

  const templateDirAbs = path.join(repoRoot, templateDirRel);
  if (!fs.existsSync(templateDirAbs) || !fs.lstatSync(templateDirAbs).isDirectory()) {
    issues.push({
      code: 'MISSING_AUTHORITATIVE_TEMPLATE_DIR',
      filePath: templateDirRel,
      message: `Authoritative template directory missing: ${templateDirRel}`,
    });
    return { ok: false, issues, canonicalRoot, validatedSources: [] };
  }

  const entries = fs.readdirSync(templateDirAbs, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name));
  for (const entry of entries) {
    const entryRel = `${templateDirRel}/${entry.name}`;
    if (entry.isSymbolicLink()) {
      issues.push({
        code: 'SYMLINK_TEMPLATE_PATH',
        filePath: entryRel,
        message: `Symlink forbidden in authoritative template directory: ${entryRel}`,
      });
      continue;
    }
    if (entry.isDirectory()) {
      issues.push({
        code: 'UNEXPECTED_AUTHORITATIVE_TEMPLATE_FILE',
        filePath: entryRel,
        message: `Unexpected subdirectory inside ${templateDirRel}: ${entryRel}`,
      });
      continue;
    }
    if (!AUTHORITATIVE_SOURCE_SET.has(entryRel)) {
      issues.push({
        code: 'UNEXPECTED_AUTHORITATIVE_TEMPLATE_FILE',
        filePath: entryRel,
        message: `Unexpected file inside authoritative template directory: ${entryRel}`,
      });
    }
  }

  const validatedSources = [];
  for (const spec of AUTHORITATIVE_ENV_TEMPLATE_SPECS) {
    const srcSymlinkCheck = assertNoSymlinkSegments(repoRoot, spec.sourcePath);
    if (!srcSymlinkCheck.ok) {
      issues.push({
        code: 'SYMLINK_TEMPLATE_PATH',
        filePath: spec.sourcePath,
        message: srcSymlinkCheck.reason,
      });
      continue;
    }
    const sourceAbs = path.join(repoRoot, spec.sourcePath);
    if (!fs.existsSync(sourceAbs)) {
      issues.push({
        code: 'MISSING_AUTHORITATIVE_TEMPLATE',
        filePath: spec.sourcePath,
        message: `Missing tracked authoritative template: ${spec.sourcePath}`,
      });
      continue;
    }
    const stat = fs.lstatSync(sourceAbs);
    if (stat.isSymbolicLink() || !stat.isFile()) {
      issues.push({
        code: 'INVALID_AUTHORITATIVE_TEMPLATE_TYPE',
        filePath: spec.sourcePath,
        message: `Authoritative template must be a regular non-symlink file: ${spec.sourcePath}`,
      });
      continue;
    }
    const sourceReal = fs.realpathSync(sourceAbs);
    if (!isContainedWithin(canonicalRoot, sourceReal)) {
      issues.push({
        code: 'PATH_TRAVERSAL_REJECTED',
        filePath: spec.sourcePath,
        message: `Authoritative template escapes repository root: ${spec.sourcePath}`,
      });
      continue;
    }

    const rawContent = fs.readFileSync(sourceAbs, 'utf8');
    const contentRes = validateAuthoritativeContent(spec, rawContent);
    if (!contentRes.ok) {
      issues.push(...contentRes.issues);
      continue;
    }

    validatedSources.push({
      ...spec,
      sourceAbs,
      content: contentRes.normalizedContent,
      sha256: contentRes.sha256,
    });
  }

  return {
    ok: issues.length === 0,
    issues,
    canonicalRoot,
    validatedSources,
  };
}

/**
 * @param {{
 *   repoRoot?: string;
 *   mode?: string;
 *   targets?: string[] | string | null;
 * }} [options]
 */
export function runTemplateMaterialization({
  repoRoot = process.cwd(),
  mode = 'materialize',
  targets = null,
} = {}) {
  const issues = [];
  if (!VALID_MATERIALIZATION_MODES.includes(mode)) {
    issues.push({
      code: 'UNSUPPORTED_MATERIALIZATION_MODE',
      filePath: AUTHORITATIVE_TEMPLATE_DIR,
      message: `Unsupported mode "${mode}". Allowed modes: ${VALID_MATERIALIZATION_MODES.join(', ')}`,
    });
    return {
      ok: false,
      mode,
      trackedAuthoritativeTemplates: [],
      generatedMaterializedExamples: [],
      issues,
    };
  }

  if (targets !== null) {
    const requested = (Array.isArray(targets) ? targets : [targets]).map(normalizeRepoPath).filter(Boolean);
    for (const target of requested) {
      if (!MATERIALIZED_TARGET_SET.has(target)) {
        issues.push({
          code: 'UNEXPECTED_TEMPLATE_TARGET',
          filePath: target,
          message: `Requested target is outside the approved materialization allowlist: ${target}`,
        });
      }
    }
    if (issues.length > 0) {
      return {
        ok: false,
        mode,
        trackedAuthoritativeTemplates: [],
        generatedMaterializedExamples: [],
        issues,
      };
    }
  }

  const sourceAudit = validateAuthoritativeTemplateDirectory({ repoRoot });
  if (!sourceAudit.ok) {
    return {
      ok: false,
      mode,
      trackedAuthoritativeTemplates: sourceAudit.validatedSources.map((s) => ({
        id: s.id,
        sourcePath: s.sourcePath,
        sha256: s.sha256,
        gitTrackedExpected: true,
      })),
      generatedMaterializedExamples: [],
      issues: sourceAudit.issues,
    };
  }

  const trackedAuthoritativeTemplates = sourceAudit.validatedSources.map((s) => ({
    id: s.id,
    sourcePath: s.sourcePath,
    sha256: s.sha256,
    gitTrackedExpected: true,
  }));

  if (mode === 'validate-sources') {
    return {
      ok: true,
      mode,
      trackedAuthoritativeTemplates,
      generatedMaterializedExamples: [],
      issues: [],
    };
  }

  const generatedMaterializedExamples = [];

  for (const item of sourceAudit.validatedSources) {
    const targetCheck = resolveContainedTarget(repoRoot, sourceAudit.canonicalRoot, item.targetPath);
    if (!targetCheck.ok) {
      issues.push({
        code: targetCheck.code,
        filePath: item.targetPath,
        message: targetCheck.message,
      });
      continue;
    }

    const { absPath: targetAbs, parentDir: targetParent } = targetCheck;

    if (mode === 'verify') {
      if (!fs.existsSync(targetAbs)) {
        issues.push({
          code: 'MISSING_MATERIALIZED_TEMPLATE',
          filePath: item.targetPath,
          sourcePath: item.sourcePath,
          message: `Required materialized template missing on disk: ${item.targetPath} (run scripts/materialize-env-templates.mjs --mode materialize)`,
        });
        continue;
      }
      const existingBytes = fs.readFileSync(targetAbs);
      const existingText = existingBytes.toString('utf8');
      const existingSha256 = sha256Hex(existingBytes);
      const existingCheck = validateTemplateContent(item.targetPath, existingText);
      if (!existingCheck.ok) {
        issues.push(...existingCheck.issues);
      }
      if (existingSha256 !== item.sha256) {
        issues.push({
          code: 'MATERIALIZED_TEMPLATE_DRIFT',
          filePath: item.targetPath,
          sourcePath: item.sourcePath,
          message: `Materialized template ${item.targetPath} does not match authoritative source ${item.sourcePath} (expected sha256=${item.sha256}, actual=${existingSha256})`,
        });
        continue;
      }
      generatedMaterializedExamples.push({
        id: item.id,
        targetPath: item.targetPath,
        sourcePath: item.sourcePath,
        action: 'verified',
        sha256: existingSha256,
        gitTrackedExpected: false,
        materializedFromAuthoritativeSource: true,
      });
      continue;
    }

    // mode === 'materialize'
    fs.mkdirSync(targetParent, { recursive: true });
    let action = 'written';
    if (fs.existsSync(targetAbs)) {
      const existingBytes = fs.readFileSync(targetAbs);
      if (sha256Hex(existingBytes) === item.sha256) {
        action = 'unchanged';
      }
    }

    if (action === 'written') {
      const tmpPath = path.join(
        targetParent,
        `.tmp-materialize-${process.pid}-${crypto.randomBytes(6).toString('hex')}`
      );
      fs.writeFileSync(tmpPath, item.content, { encoding: 'utf8', mode: 0o644 });
      try {
        fs.chmodSync(tmpPath, 0o644);
      } catch {}
      fs.renameSync(tmpPath, targetAbs);
    }

    const writtenBytes = fs.readFileSync(targetAbs);
    const writtenSha256 = sha256Hex(writtenBytes);
    if (writtenSha256 !== item.sha256) {
      issues.push({
        code: 'MATERIALIZED_HASH_MISMATCH',
        filePath: item.targetPath,
        message: `Post-write digest verification failed for ${item.targetPath}`,
      });
      continue;
    }

    generatedMaterializedExamples.push({
      id: item.id,
      targetPath: item.targetPath,
      sourcePath: item.sourcePath,
      action,
      sha256: writtenSha256,
      gitTrackedExpected: false,
      materializedFromAuthoritativeSource: true,
    });
  }

  return {
    ok: issues.length === 0,
    mode,
    trackedAuthoritativeTemplates,
    generatedMaterializedExamples,
    issues,
  };
}

function parseCliArgs(argv) {
  let mode = 'materialize';
  let jsonMode = false;
  let repoRoot = process.cwd();
  const targets = [];

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--json') {
      jsonMode = true;
    } else if (arg === '--verify') {
      mode = 'verify';
    } else if (arg === '--validate-sources') {
      mode = 'validate-sources';
    } else if (arg === '--materialize') {
      mode = 'materialize';
    } else if (arg === '--mode') {
      const next = argv[++i];
      if (!next) {
        throw new Error('Missing value for --mode');
      }
      mode = next;
    } else if (arg.startsWith('--mode=')) {
      mode = arg.slice('--mode='.length);
    } else if (arg === '--repo-root') {
      const next = argv[++i];
      if (!next) {
        throw new Error('Missing value for --repo-root');
      }
      repoRoot = path.resolve(next);
    } else if (arg === '--target') {
      const next = argv[++i];
      if (!next) {
        throw new Error('Missing value for --target');
      }
      targets.push(next);
    } else {
      throw new Error(`Unsupported argument: ${arg}`);
    }
  }

  return {
    mode,
    jsonMode,
    repoRoot,
    targets: targets.length > 0 ? targets : null,
  };
}

function main() {
  let parsed;
  try {
    parsed = parseCliArgs(process.argv.slice(2));
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.error(`ERROR [INVALID_CLI_ARGS]: ${message}`);
    process.exit(1);
  }

  const result = runTemplateMaterialization({
    repoRoot: parsed.repoRoot,
    mode: parsed.mode,
    targets: parsed.targets,
  });

  if (parsed.jsonMode) {
    console.log(JSON.stringify(result, null, 2));
  } else if (result.ok) {
    console.log(
      `Template materialization (${result.mode}) succeeded: ${result.trackedAuthoritativeTemplates.length} tracked authoritative templates, ${result.generatedMaterializedExamples.length} generated sanitized examples.`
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
