import { describe, expect, test } from 'bun:test';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const REPO_ROOT = process.cwd();

describe('B10-R2.11 Automated Accessibility Checks (axe-core + jsdom)', () => {
  test(
    'Public prerendered HTML, public interactive drawers/forms/assistant, and Admin screens pass axe-core with zero violations',
    () => {
      const esbuildBin = path.join(REPO_ROOT, 'node_modules', '.bin', 'esbuild');
      const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'suvra-b10r2-a11y-'));
      const bundleOut = path.join(tmpDir, 'verify-b10r2-accessibility.cjs');

      try {
        execFileSync(
          esbuildBin,
          [
            'scripts/verify-b10r2-accessibility.ts',
            '--bundle',
            '--platform=node',
            '--format=cjs',
            '--packages=external',
            '--define:import.meta.env={"MODE":"test","DEV":true,"PROD":false}',
            `--outfile=${bundleOut}`,
          ],
          { cwd: REPO_ROOT, stdio: 'pipe' }
        );

        const output = execFileSync('node', [bundleOut], {
          cwd: REPO_ROOT,
          encoding: 'utf8',
          env: {
            ...process.env,
            NODE_PATH: path.join(REPO_ROOT, 'node_modules'),
          },
        });

        const parsed = JSON.parse(output) as {
          ok: boolean;
          checkedCount: number;
          checkedItems: Array<{ target: string; violations: number }>;
        };
        expect(parsed.ok).toBe(true);
        expect(parsed.checkedCount).toBe(13);
        for (const item of parsed.checkedItems) {
          expect(item.violations).toBe(0);
        }
      } finally {
        fs.rmSync(tmpDir, { recursive: true, force: true });
      }
    },
    30_000
  );
});
