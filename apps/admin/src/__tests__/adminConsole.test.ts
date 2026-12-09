import { describe, expect, test } from 'bun:test';
import fs from 'node:fs';
import path from 'node:path';
import {
  buildSafeMailto,
  buildSafeWhatsAppHref,
  computeSha256Hex,
  formatBytes,
  formatINR,
  formatNumber,
  parseJsonStringArray,
} from '../lib/format';
import { ADMIN_SITE_CONFIG, VERIFIED_SERVICES_CATALOG } from '../config/site';

describe('Suvra Admin Console formatting & safety utilities', () => {
  test('formatINR formats strictly in INR en-IN and falls back to Custom Pricing', () => {
    expect(formatINR(null)).toBe('Custom Pricing');
    expect(formatINR(undefined)).toBe('Custom Pricing');
    expect(formatINR(Number.NaN)).toBe('Custom Pricing');

    const formatted = formatINR(125000);
    expect(formatted).toContain('₹');
    expect(formatted).toContain('1,25,000');
    expect(formatted).not.toContain('$');
    expect(formatted).not.toContain('USD');
  });

  test('formatNumber and formatBytes use readable bounded formatting', () => {
    expect(formatNumber(100000)).toBe('1,00,000');
    expect(formatBytes(0)).toBe('0 B');
    expect(formatBytes(512)).toBe('512 B');
    expect(formatBytes(2048)).toBe('2.0 KB');
    expect(formatBytes(5 * 1024 * 1024)).toBe('5.00 MB');
  });

  test('parseJsonStringArray handles valid, malformed, and non-string arrays safely', () => {
    expect(parseJsonStringArray('["A","B"]')).toEqual(['A', 'B']);
    expect(parseJsonStringArray('["A", 123, null, "B"]')).toEqual(['A', 'B']);
    expect(parseJsonStringArray('not-json')).toEqual([]);
    expect(parseJsonStringArray(null)).toEqual([]);
  });

  test('buildSafeMailto and buildSafeWhatsAppHref sanitize CRLF & non-digit input', () => {
    const mailto = buildSafeMailto('client@example.com\r\nBcc:evil@x.com', 'SUVRA-2026-0001');
    expect(mailto.startsWith('mailto:client@example.comBcc:evil@x.com?subject=')).toBe(true);
    expect(mailto).not.toContain('\r');
    expect(mailto).not.toContain('\n');

    expect(buildSafeWhatsAppHref('+91 72819 21311', 'SUVRA-2026-0001')).toContain(
      'https://wa.me/917281921311?text='
    );
    expect(buildSafeWhatsAppHref('123', 'SUVRA-2026-0001')).toBeNull();
  });

  test('computeSha256Hex returns deterministic 64-char hex digest', async () => {
    const bytes = new TextEncoder().encode('suvra-b08-media-check').buffer;
    const hex = await computeSha256Hex(bytes);
    expect(hex).toMatch(/^[a-f0-9]{64}$/);
  });

  test('verified services catalog contains all 14 services and official company baseline', () => {
    expect(VERIFIED_SERVICES_CATALOG.length).toBe(14);
    expect(ADMIN_SITE_CONFIG.companyName).toBe('Suvra Technologies');
    expect(ADMIN_SITE_CONFIG.founderName).toBe('Ravi Ranjan');
    expect(ADMIN_SITE_CONFIG.publicWebsiteUrl).toBe('https://www.suvratech.workers.dev');
  });

  test('admin source files contain no forbidden UI patterns, Option 4 text, or sessionStorage usage', () => {
    const srcRoot = path.resolve(import.meta.dirname, '..');
    const stack: string[] = [srcRoot];
    const files: string[] = [];
    while (stack.length > 0) {
      const dir = stack.pop()!;
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          if (entry.name !== '__tests__') stack.push(full);
        } else if (/\.(ts|tsx)$/.test(entry.name)) {
          files.push(full);
        }
      }
    }

    for (const file of files) {
      const content = fs.readFileSync(file, 'utf8');
      expect(content).not.toMatch(/Option 4/i);
      expect(content).not.toMatch(/sessionStorage/i);
      expect(content).not.toMatch(/dangerouslySetInnerHTML/);
      expect(content).not.toMatch(/TURNSTILE_SECRET_KEY|MEDIA_SIGNING_SECRET|CLOUDFLARE_ACCESS_AUD/);
    }

    const secPage = fs.readFileSync(path.join(srcRoot, 'pages/SecurityAndSettingsPage.tsx'), 'utf8');
    expect(secPage).toContain("can('security:inspect')");
    expect(secPage).toContain('Backup & Disaster Recovery Readiness (Owner Read-Only)');
    expect(secPage).not.toMatch(/executeRestore|downloadBackup|confirmIsolatedRestore/i);
  });
});
