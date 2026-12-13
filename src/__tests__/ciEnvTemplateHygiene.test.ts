import { describe, expect, test } from 'bun:test';
import fs from 'node:fs';
import path from 'node:path';
import {
  APPROVED_DEV_VARS_TEMPLATES,
  APPROVED_ENV_TEMPLATES,
  validateTemplateContent,
  validateTrackedEnvTemplates,
  validateTrackedFilePaths,
} from '../../scripts/validate-tracked-env-templates.mjs';

describe('B10-R2.1 CI Environment & .dev.vars Template Hygiene', () => {
  test('1. Repository approved .dev.vars and .env templates pass explicit allowlist & content validation', () => {
    const simulatedTracked = [
      'package.json',
      'wrangler.jsonc',
      ...APPROVED_DEV_VARS_TEMPLATES,
      ...APPROVED_ENV_TEMPLATES,
    ];
    const result = validateTrackedEnvTemplates({
      repoRoot: process.cwd(),
      trackedPaths: simulatedTracked,
    });
    expect(result.ok).toBe(true);
    expect(result.issues).toHaveLength(0);
    expect(result.approvedDevVarsTemplates).toEqual([
      'workers/suvra-api/.dev.vars.example',
      'workers/suvra-api/.dev.vars.staging.example',
      'workers/suvra-api/.dev.vars.production.example',
    ]);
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
});

