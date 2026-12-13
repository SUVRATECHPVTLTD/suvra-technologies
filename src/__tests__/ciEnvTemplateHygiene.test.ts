import { describe, expect, test } from 'bun:test';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  APPROVED_DEV_VARS_TEMPLATES,
  APPROVED_DIRECT_ENV_TEMPLATES,
  APPROVED_ENV_TEMPLATES,
  AUTHORITATIVE_ENV_TEMPLATES,
  MATERIALIZED_ENV_TEMPLATES,
  validateTemplateContent,
  validateTrackedEnvTemplates,
  validateTrackedFilePaths,
} from '../../scripts/validate-tracked-env-templates.mjs';
import {
  AUTHORITATIVE_ENV_TEMPLATE_SPECS,
  runTemplateMaterialization,
} from '../../scripts/materialize-env-templates.mjs';

describe('B10-R2.1 CI Environment & .dev.vars Template Hygiene', () => {
  test('1. Repository approved .dev.vars, direct .env, and authoritative config/env-templates pass allowlist & content validation', () => {
    const simulatedTracked = [
      'package.json',
      'wrangler.jsonc',
      ...APPROVED_DEV_VARS_TEMPLATES,
      ...APPROVED_DIRECT_ENV_TEMPLATES,
      ...AUTHORITATIVE_ENV_TEMPLATES,
    ];
    const result = validateTrackedEnvTemplates({
      repoRoot: process.cwd(),
      trackedPaths: simulatedTracked,
      requireMaterialized: true,
    });
    expect(result.ok).toBe(true);
    expect(result.issues).toHaveLength(0);
    expect(result.trackedDevVarsTemplates).toEqual([
      'workers/suvra-api/.dev.vars.example',
      'workers/suvra-api/.dev.vars.staging.example',
      'workers/suvra-api/.dev.vars.production.example',
    ]);
    expect(result.trackedAuthoritativeEnvTemplates).toEqual([...AUTHORITATIVE_ENV_TEMPLATES]);
  });

  test('2. Rejects real secret .dev.vars and .env variants', () => {
    const badPaths = [
      '.dev.vars',
      'workers/suvra-api/.dev.vars',
      'workers/suvra-api/.dev.vars.local',
      'workers/suvra-api/.dev.vars.staging',
      'workers/suvra-api/.dev.vars.production',
      '.env',
      '.env.local',
      '.env.staging',
      '.env.production',
      'apps/admin/.env.production',
      'tools/backup/.env',
    ];
    for (const badPath of badPaths) {
      const res = validateTrackedFilePaths([...APPROVED_DEV_VARS_TEMPLATES, badPath]);
      expect(res.ok).toBe(false);
      expect(res.issues.some((i) => i.filePath === badPath)).toBe(true);
    }
  });

  test('3. Rejects unapproved .example variants and nested .dev.vars files outside exact allowlist', () => {
    const trickyPaths = [
      'workers/suvra-api/.dev.vars.custom.example',
      'workers/suvra-api/nested/.dev.vars.example',
      '.dev.vars.example',
      'apps/admin/.dev.vars.staging.example',
      'workers/suvra-api/.env.example',
      'some/nested/.env.example',
    ];
    for (const badPath of trickyPaths) {
      const res = validateTrackedFilePaths([...APPROVED_DEV_VARS_TEMPLATES, badPath]);
      expect(res.ok).toBe(false);
      expect(res.issues.some((i) => i.filePath === badPath)).toBe(true);
    }
  });

  test('4. Rejects non-empty secret values or enabled activation flags inside approved template paths', () => {
    const withSecret = validateTemplateContent(
      'workers/suvra-api/.dev.vars.production.example',
      [
        'APP_ENV="production"',
        'ENFORCE_TURNSTILE="true"',
        'ENABLE_DEV_TURNSTILE_BYPASS="false"',
        'ENFORCE_ZERO_TRUST="true"',
        'DEV_AUTH_BYPASS="false"',
        'DEV_AUTH_EMAIL=""',
        'ALLOWED_ORIGINS=""',
        'ADMIN_ALLOWED_ORIGINS=""',
        'TURNSTILE_ALLOWED_HOSTNAMES=""',
        'MEDIA_SCREENING_MODE="fail_closed_unconfigured"',
        'ASSISTANT_PROVIDER_MODE="disabled"',
        'TURNSTILE_SECRET_KEY="0x4AAAAAARealSecretLeak"',
      ].join('\n')
    );
    expect(withSecret.ok).toBe(false);
    expect(withSecret.issues.some((i) => i.code === 'NON_EMPTY_SECRET_IN_TEMPLATE')).toBe(true);

    const withEnabledFlag = validateTemplateContent(
      '.env.production.example',
      [
        'SITE_URL=""',
        'VITE_SITE_URL=""',
        'VITE_API_BASE_URL=""',
        'VITE_TURNSTILE_SITE_KEY=""',
        'VITE_GSC_VERIFICATION=""',
        'ALLOW_INDEXING="true"',
        'VITE_ALLOW_INDEXING="false"',
      ].join('\n')
    );
    expect(withEnabledFlag.ok).toBe(false);
    expect(withEnabledFlag.issues.some((i) => i.code === 'ACTIVATION_FLAG_NOT_DISABLED')).toBe(true);
  });

  test('5. CI workflow invokes strict allowlist validator instead of broken .dev.vars.example grep', () => {
    const ciYaml = fs.readFileSync(path.join(process.cwd(), '.github/workflows/ci.yml'), 'utf8');
    expect(ciYaml).toContain('scripts/validate-tracked-env-templates.mjs --stdin');
    expect(ciYaml).not.toContain("grep -v '\\.dev\\.vars\\.example$'");
    expect(ciYaml).toContain('reconciliation-anti-replay');
    expect(ciYaml).toContain('provider-usage');
    expect(ciYaml).toContain('reopening-auth');
  });

  test('6. .gitignore excludes dist/, dist-admin/, keys, ledgers, anti-replay journals, accounting & evidence artifacts', () => {
    const gitignore = fs.readFileSync(path.join(process.cwd(), '.gitignore'), 'utf8');
    const requiredRules = [
      'dist/',
      'dist-admin/',
      '.dev.vars',
      '.env*',
      '!.env.example',
      '!.dev.vars.example',
      'reconciliation-anti-replay.json',
      'backup-state.json',
      '*provider-accounting*.json',
      '*request-accounting*.json',
      '*provider-usage*.json',
      '*usage-evidence*.json',
      '*reopening-auth*.json',
      '*app-recovery*.json',
      '*authorization-evidence*.json',
      '*signing-authority*.json',
      '*auth-authority*.json',
      '*.ed25519',
      '*.keystore',
      '*reconciliation*ledger*.json',
      '*.enc',
      '*.sqlite',
      '.wrangler/',
    ];
    for (const rule of requiredRules) {
      expect(gitignore).toContain(rule);
    }
  });

  test('7. Validator rejects tracked dist/, dist-admin/, anti-replay, accounting, usage evidence, reopening auth & key artifacts while allowing TS source', () => {
    const allowedSource = [
      'package.json',
      'workers/suvra-api/src/lib/media/reconciliationService.ts',
      ...APPROVED_DEV_VARS_TEMPLATES,
      ...APPROVED_ENV_TEMPLATES,
    ];
    const allowedRes = validateTrackedFilePaths(allowedSource);
    expect(allowedRes.ok).toBe(true);

    const forbiddenPaths = [
      'dist/index.html',
      'dist-admin/index.html',
      '.wrangler/state/v3/d1/miniflare-D1DatabaseObject/db.sqlite',
      '.backup-state/reconciliation-anti-replay.json',
      'reconciliation-anti-replay.json',
      'backup-state.json',
      'tools/backup/vault/backup-001.enc',
      'prod-provider-accounting.json',
      'r2-request-accounting.json',
      'oci-provider-usage-evidence.json',
      'reopening-authorization-prod.json',
      'app-recovery-evidence.json',
      'owner-signing-authority.json',
      'auth-authority.json',
      'backup.keystore.json',
      'prod.reconciliation-ledger.json',
      'owner.ed25519.pem',
      'local.sqlite-wal',
    ];
    for (const forbidden of forbiddenPaths) {
      const res = validateTrackedFilePaths([...allowedSource, forbidden]);
      expect(res.ok, `Expected rejection for ${forbidden}`).toBe(false);
      expect(res.issues.some((i) => i.filePath === forbidden)).toBe(true);
    }
  });

  test('8. Built dist/ and dist-admin/ JS bundles contain no backend, backup, anti-replay, or signed-evidence secrets', () => {
    const forbiddenRegex =
      /(TURNSTILE_SECRET_KEY|MEDIA_SIGNING_SECRET|CLOUDFLARE_ACCESS_AUD|IP_HASH_SALT|BACKUP_AUTH_SIGNING_KEY|BACKUP_ENCRYPTION_KEY|BACKUP_CLOUDFLARE_API_TOKEN|BACKUP_OCI_SECRET_ACCESS_KEY|BACKUP_R2_SECRET_ACCESS_KEY|reconciliation-anti-replay|providerUsageEvidence|reopeningAuthorization|X-Dev-Auth-Email|jsxDEV)/;

    for (const assetsDir of [
      path.join(process.cwd(), 'dist', 'assets'),
      path.join(process.cwd(), 'dist-admin', 'assets'),
    ]) {
      if (!fs.existsSync(assetsDir)) continue;
      const jsFiles = fs.readdirSync(assetsDir).filter((f) => f.endsWith('.js'));
      expect(jsFiles.length).toBeGreaterThan(0);
      for (const file of jsFiles) {
        const contents = fs.readFileSync(path.join(assetsDir, file), 'utf8');
        expect(contents).not.toMatch(forbiddenRegex);
      }
    }
  });

  test('9. Tracked-only AI Studio export path set (without materialized dotfiles) passes tracked check and distinguishes generated examples', () => {
    const aiStudioExportedTracked = [
      'package.json',
      'wrangler.jsonc',
      ...APPROVED_DEV_VARS_TEMPLATES,
      ...APPROVED_DIRECT_ENV_TEMPLATES,
      ...AUTHORITATIVE_ENV_TEMPLATES,
    ];
    const trackedResult = validateTrackedEnvTemplates({
      repoRoot: process.cwd(),
      trackedPaths: aiStudioExportedTracked,
      requireMaterialized: false,
    });
    expect(trackedResult.ok).toBe(true);
    expect(trackedResult.issues).toHaveLength(0);
    expect(trackedResult.trackedAuthoritativeEnvTemplates).toEqual([...AUTHORITATIVE_ENV_TEMPLATES]);
    expect(trackedResult.generatedMaterializedExamples.every((e) => e.gitTrackedExpected === false)).toBe(true);
  });

  test('10. Materialization deterministically generates all 4 target files, is idempotent, and verifies byte-for-byte SHA-256 parity', () => {
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'suvra-materialize-ok-'));
    try {
      fs.mkdirSync(path.join(tmpRoot, 'config/env-templates'), { recursive: true });
      fs.mkdirSync(path.join(tmpRoot, 'apps/admin'), { recursive: true });
      for (const spec of AUTHORITATIVE_ENV_TEMPLATE_SPECS) {
        fs.copyFileSync(
          path.join(process.cwd(), spec.sourcePath),
          path.join(tmpRoot, spec.sourcePath)
        );
      }

      // First run: writes all 4 generated examples
      const firstRun = runTemplateMaterialization({ repoRoot: tmpRoot, mode: 'materialize' });
      expect(firstRun.ok).toBe(true);
      expect(firstRun.issues).toHaveLength(0);
      expect(firstRun.generatedMaterializedExamples.map((g) => g.targetPath)).toEqual([
        ...MATERIALIZED_ENV_TEMPLATES,
      ]);
      expect(firstRun.generatedMaterializedExamples.every((g) => g.action === 'written')).toBe(true);
      expect(firstRun.generatedMaterializedExamples.every((g) => g.gitTrackedExpected === false)).toBe(true);

      // Second run: idempotent (unchanged + identical hashes)
      const secondRun = runTemplateMaterialization({ repoRoot: tmpRoot, mode: 'materialize' });
      expect(secondRun.ok).toBe(true);
      expect(secondRun.generatedMaterializedExamples.every((g) => g.action === 'unchanged')).toBe(true);
      expect(secondRun.generatedMaterializedExamples.map((g) => g.sha256)).toEqual(
        firstRun.generatedMaterializedExamples.map((g) => g.sha256)
      );

      // Verify mode succeeds without mutating anything
      const verifyRun = runTemplateMaterialization({ repoRoot: tmpRoot, mode: 'verify' });
      expect(verifyRun.ok).toBe(true);
      expect(verifyRun.generatedMaterializedExamples.every((g) => g.action === 'verified')).toBe(true);
    } finally {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
  });

  test('11. Rejects missing authoritative template or unexpected files inside config/env-templates/ fail-closed', () => {
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'suvra-materialize-missing-'));
    try {
      fs.mkdirSync(path.join(tmpRoot, 'config/env-templates'), { recursive: true });
      for (const spec of AUTHORITATIVE_ENV_TEMPLATE_SPECS) {
        fs.copyFileSync(
          path.join(process.cwd(), spec.sourcePath),
          path.join(tmpRoot, spec.sourcePath)
        );
      }

      // A. Missing one authoritative file -> fails closed and generates zero files
      fs.unlinkSync(path.join(tmpRoot, 'config/env-templates/admin-production.env.template'));
      const missingRes = runTemplateMaterialization({ repoRoot: tmpRoot, mode: 'materialize' });
      expect(missingRes.ok).toBe(false);
      expect(missingRes.issues.some((i) => i.code === 'MISSING_AUTHORITATIVE_TEMPLATE')).toBe(true);
      expect(fs.existsSync(path.join(tmpRoot, '.env.staging.example'))).toBe(false);

      // Restore missing file, add unexpected extra file in config/env-templates/
      fs.copyFileSync(
        path.join(process.cwd(), 'config/env-templates/admin-production.env.template'),
        path.join(tmpRoot, 'config/env-templates/admin-production.env.template')
      );
      fs.writeFileSync(path.join(tmpRoot, 'config/env-templates/unexpected.env.template'), 'FOO="bar"\n');
      const unexpectedRes = runTemplateMaterialization({ repoRoot: tmpRoot, mode: 'materialize' });
      expect(unexpectedRes.ok).toBe(false);
      expect(unexpectedRes.issues.some((i) => i.code === 'UNEXPECTED_AUTHORITATIVE_TEMPLATE_FILE')).toBe(true);
      expect(fs.existsSync(path.join(tmpRoot, '.env.staging.example'))).toBe(false);
    } finally {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
  });

  test('12. Rejects unsafe authoritative edits and modified materialized targets before writing or accepting them', () => {
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'suvra-materialize-unsafe-'));
    try {
      fs.mkdirSync(path.join(tmpRoot, 'config/env-templates'), { recursive: true });
      fs.mkdirSync(path.join(tmpRoot, 'apps/admin'), { recursive: true });
      for (const spec of AUTHORITATIVE_ENV_TEMPLATE_SPECS) {
        fs.copyFileSync(
          path.join(process.cwd(), spec.sourcePath),
          path.join(tmpRoot, spec.sourcePath)
        );
      }

      // Unsafe edit: enable ALLOW_INDEXING="true" in public-staging authoritative template
      const stagingSrcPath = path.join(tmpRoot, 'config/env-templates/public-staging.env.template');
      const originalStaging = fs.readFileSync(stagingSrcPath, 'utf8');
      fs.writeFileSync(
        stagingSrcPath,
        originalStaging.replace('ALLOW_INDEXING="false"', 'ALLOW_INDEXING="true"')
      );
      const unsafeFlagRes = runTemplateMaterialization({ repoRoot: tmpRoot, mode: 'materialize' });
      expect(unsafeFlagRes.ok).toBe(false);
      expect(unsafeFlagRes.issues.some((i) => i.code === 'ACTIVATION_FLAG_NOT_DISABLED')).toBe(true);
      expect(fs.existsSync(path.join(tmpRoot, '.env.staging.example'))).toBe(false);

      // Unsafe edit: secret literal injection
      fs.writeFileSync(
        stagingSrcPath,
        originalStaging.replace('VITE_TURNSTILE_SITE_KEY=""', 'VITE_TURNSTILE_SITE_KEY="sk_live_secretleak123456"')
      );
      const unsafeSecretRes = runTemplateMaterialization({ repoRoot: tmpRoot, mode: 'materialize' });
      expect(unsafeSecretRes.ok).toBe(false);
      expect(unsafeSecretRes.issues.some((i) => i.code === 'SECRET_LITERAL_DETECTED')).toBe(true);

      // Restore valid authoritative template, materialize cleanly, then tamper generated target -> verify must reject
      fs.writeFileSync(stagingSrcPath, originalStaging);
      expect(runTemplateMaterialization({ repoRoot: tmpRoot, mode: 'materialize' }).ok).toBe(true);
      fs.appendFileSync(path.join(tmpRoot, '.env.staging.example'), '# tampered\n');
      const driftRes = runTemplateMaterialization({ repoRoot: tmpRoot, mode: 'verify' });
      expect(driftRes.ok).toBe(false);
      expect(driftRes.issues.some((i) => i.code === 'MATERIALIZED_TEMPLATE_DRIFT')).toBe(true);
    } finally {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
  });

  test('13. Rejects symlinks and unexpected materialized target paths', () => {
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'suvra-materialize-sym-'));
    try {
      fs.mkdirSync(path.join(tmpRoot, 'config/env-templates'), { recursive: true });
      fs.mkdirSync(path.join(tmpRoot, 'apps/admin'), { recursive: true });
      for (const spec of AUTHORITATIVE_ENV_TEMPLATE_SPECS) {
        fs.copyFileSync(
          path.join(process.cwd(), spec.sourcePath),
          path.join(tmpRoot, spec.sourcePath)
        );
      }

      const unexpectedTargetRes = runTemplateMaterialization({
        repoRoot: tmpRoot,
        mode: 'materialize',
        targets: ['.env.production'],
      });
      expect(unexpectedTargetRes.ok).toBe(false);
      expect(unexpectedTargetRes.issues.some((i) => i.code === 'UNEXPECTED_TEMPLATE_TARGET')).toBe(true);

      // Replace target with symlink pointing to runtime .env.staging -> must fail closed
      const runtimeSecretPath = path.join(tmpRoot, '.env.staging');
      fs.writeFileSync(runtimeSecretPath, 'SECRET_RUNTIME_TOKEN="keep-intact"\n');
      fs.symlinkSync(runtimeSecretPath, path.join(tmpRoot, '.env.staging.example'));
      const symRes = runTemplateMaterialization({ repoRoot: tmpRoot, mode: 'materialize' });
      expect(symRes.ok).toBe(false);
      expect(
        symRes.issues.some((i) => i.code === 'SYMLINK_TEMPLATE_PATH' || i.code === 'INVALID_TARGET_FILE_TYPE')
      ).toBe(true);
      expect(fs.readFileSync(runtimeSecretPath, 'utf8')).toBe('SECRET_RUNTIME_TOKEN="keep-intact"\n');
    } finally {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
  });

  test('14. Materialization NEVER overwrites populated runtime environment files', () => {
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'suvra-materialize-runtime-'));
    try {
      fs.mkdirSync(path.join(tmpRoot, 'config/env-templates'), { recursive: true });
      fs.mkdirSync(path.join(tmpRoot, 'apps/admin'), { recursive: true });
      fs.mkdirSync(path.join(tmpRoot, 'workers/suvra-api'), { recursive: true });
      for (const spec of AUTHORITATIVE_ENV_TEMPLATE_SPECS) {
        fs.copyFileSync(
          path.join(process.cwd(), spec.sourcePath),
          path.join(tmpRoot, spec.sourcePath)
        );
      }

      const runtimeFiles: Record<string, string> = {
        '.env': 'SITE_URL="https://runtime.local.invalid"\nSECRET_LOCAL="do-not-touch"\n',
        '.env.local': 'VITE_API_BASE_URL="http://127.0.0.1:8787"\n',
        '.env.staging': 'SITE_URL="https://staging.example.invalid"\n',
        '.env.production': 'SITE_URL="https://www.suvratech.workers.dev"\nALLOW_INDEXING="true"\n',
        'apps/admin/.env': 'VITE_ENABLE_LOCAL_DEV_AUTH="true"\n',
        'apps/admin/.env.staging': 'VITE_API_BASE_URL="https://api-staging.example.invalid"\n',
        'apps/admin/.env.production': 'VITE_API_BASE_URL="https://api.example.invalid"\n',
        'workers/suvra-api/.dev.vars.production': 'TURNSTILE_SECRET_KEY="runtime-only-value"\n',
      };

      const preHashes: Record<string, string> = {};
      for (const [relPath, content] of Object.entries(runtimeFiles)) {
        fs.writeFileSync(path.join(tmpRoot, relPath), content, 'utf8');
        preHashes[relPath] = crypto.createHash('sha256').update(content).digest('hex');
      }

      const res = runTemplateMaterialization({ repoRoot: tmpRoot, mode: 'materialize' });
      expect(res.ok).toBe(true);

      for (const [relPath, expectedHash] of Object.entries(preHashes)) {
        const actualBytes = fs.readFileSync(path.join(tmpRoot, relPath));
        const actualHash = crypto.createHash('sha256').update(actualBytes).digest('hex');
        expect(actualHash).toBe(expectedHash);
      }
    } finally {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
  });

  test('15. CI workflow invokes authoritative validation and deterministic materialization before builds and tests', () => {
    const ciYaml = fs.readFileSync(path.join(process.cwd(), '.github/workflows/ci.yml'), 'utf8');
    expect(ciYaml).toContain('scripts/materialize-env-templates.mjs --mode validate-sources --json');
    expect(ciYaml).toContain('scripts/materialize-env-templates.mjs --mode materialize --json');
    expect(ciYaml).toContain('scripts/materialize-env-templates.mjs --mode verify --json');
    expect(ciYaml).toContain('scripts/validate-tracked-env-templates.mjs --require-materialized --json');
  });
});

