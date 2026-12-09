import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { describe, test } from 'node:test';
import { loadAndValidateBackupConfig } from '../src/config';
import { createInMemoryKeyManager, generateRandomAes256KeyBase64 } from '../src/keyManager';
import { createSanitizedLogger } from '../src/logger';
import { runBackupPipeline } from '../src/orchestrator';
import { createPrivateStagingDir, zeroAndRemoveDir } from '../src/pathSafety';
import { restoreBackupToIsolatedTarget } from '../src/restore';
import { createOciObjectStorageDestination, OciStorageError } from '../src/storageOci';

describe('Remote Cloud Adapter Simulation (D1 Export Poll, R2 Pagination, OCI Object Storage)', () => {
  test('exercises full HTTP D1 async polling, paginated R2 S3 listing, OCI transient retries & 403 fail-fast against loopback server', async () => {
    const tmp = createPrivateStagingDir('suvra-sim-test-');

    const migrationsDir = path.resolve(process.cwd(), 'workers/suvra-api/migrations');
    const migrationSql = fs
      .readdirSync(migrationsDir)
      .filter((f) => /^\d{4}_.*\.sql$/.test(f))
      .sort()
      .map((f) => fs.readFileSync(path.join(migrationsDir, f), 'utf8'))
      .join('\n');

    const ociStore = new Map<string, Buffer>();
    let d1PollCount = 0;
    let ociPutAttempt = 0;

    const server = http.createServer(async (req, res) => {
      const reqUrl = new URL(req.url ?? '/', 'http://127.0.0.1');
      const chunks: Buffer[] = [];
      for await (const c of req) {
        chunks.push(Buffer.from(c));
      }
      const bodyBuf = Buffer.concat(chunks);

      // 1. Simulated Cloudflare D1 async export polling
      if (reqUrl.pathname.endsWith('/d1/database/sim-db-1/export') && req.method === 'POST') {
        d1PollCount += 1;
        if (d1PollCount === 1) {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ success: true, result: { status: 'active', at_bookmark: 'bm-1' } }));
          return;
        }
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            success: true,
            result: {
              status: 'complete',
              at_bookmark: 'bm-2',
              signed_url: `http://127.0.0.1:${(server.address() as { port: number }).port}/d1-download/export.sql?X-Amz-Signature=SECRET_SIGNED_TOKEN`,
            },
          })
        );
        return;
      }

      if (reqUrl.pathname === '/d1-download/export.sql' && req.method === 'GET') {
        res.writeHead(200, { 'Content-Type': 'application/sql' });
        res.end(migrationSql);
        return;
      }

      // 2. Simulated R2 paginated S3 ListObjectsV2 across 2 pages (at origin root /bucket)
      if (reqUrl.pathname === '/suvra-public-media-sim' && reqUrl.searchParams.get('list-type') === '2') {
        const cont = reqUrl.searchParams.get('continuation-token');
        res.writeHead(200, { 'Content-Type': 'application/xml' });
        if (!cont) {
          res.end(`<ListBucketResult><IsTruncated>true</IsTruncated><NextContinuationToken>page-2</NextContinuationToken><Contents><Key>articles/p1.png</Key><Size>8</Size></Contents></ListBucketResult>`);
        } else {
          res.end(`<ListBucketResult><IsTruncated>false</IsTruncated><Contents><Key>articles/p2.png</Key><Size>8</Size></Contents></ListBucketResult>`);
        }
        return;
      }
      if (reqUrl.pathname.startsWith('/suvra-public-media-sim/articles/')) {
        res.writeHead(200, { 'Content-Type': 'image/png' });
        res.end(Buffer.from('PNGDATA1'));
        return;
      }
      if (reqUrl.pathname === '/suvra-private-attachments-sim' && reqUrl.searchParams.get('list-type') === '2') {
        res.writeHead(200, { 'Content-Type': 'application/xml' });
        res.end(`<ListBucketResult><IsTruncated>false</IsTruncated></ListBucketResult>`);
        return;
      }

      // 3. Simulated OCI Object Storage S3-compatible bucket with transient 429 retry
      if (reqUrl.pathname.startsWith('/suvra-encrypted-backups')) {
        const keyPart = decodeURIComponent(reqUrl.pathname.replace('/suvra-encrypted-backups', '').replace(/^\//, ''));
        if (req.method === 'GET' && reqUrl.searchParams.get('list-type') === '2') {
          const items = Array.from(ociStore.entries())
            .filter(([k]) => !reqUrl.searchParams.get('prefix') || k.startsWith(reqUrl.searchParams.get('prefix')!))
            .map(([k, buf]) => `<Contents><Key>${k}</Key><Size>${buf.length}</Size></Contents>`)
            .join('');
          res.writeHead(200, { 'Content-Type': 'application/xml' });
          res.end(`<ListBucketResult><IsTruncated>false</IsTruncated>${items}</ListBucketResult>`);
          return;
        }
        if (req.method === 'PUT') {
          ociPutAttempt += 1;
          if (ociPutAttempt === 1) {
            res.writeHead(429, { 'Retry-After': '0' });
            res.end('rate limited');
            return;
          }
          ociStore.set(keyPart, bodyBuf);
          res.writeHead(200, { ETag: '"sim-etag"' });
          res.end();
          return;
        }
        if (req.method === 'HEAD') {
          const buf = ociStore.get(keyPart);
          if (!buf) {
            res.writeHead(404);
            res.end();
            return;
          }
          res.writeHead(200, { 'Content-Length': String(buf.length) });
          res.end();
          return;
        }
        if (req.method === 'GET') {
          const buf = ociStore.get(keyPart);
          if (!buf) {
            res.writeHead(404);
            res.end();
            return;
          }
          res.writeHead(200, { 'Content-Length': String(buf.length) });
          res.end(buf);
          return;
        }
        if (req.method === 'DELETE') {
          ociStore.delete(keyPart);
          res.writeHead(204);
          res.end();
          return;
        }
      }

      if (reqUrl.pathname.startsWith('/suvra-denied-bucket')) {
        res.writeHead(403);
        res.end('Forbidden');
        return;
      }

      res.writeHead(404);
      res.end('Not found');
    });

    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
    const port = (server.address() as { port: number }).port;
    const baseUrl = `http://127.0.0.1:${port}`;

    try {
      const logger = createSanitizedLogger({ quiet: true });
      const stateDir = path.join(tmp, 'sim-state');
      const config = loadAndValidateBackupConfig({
        BACKUP_MODE: 'simulation',
        BACKUP_REMOTE_ENABLED: 'false',
        BACKUP_STORAGE_PROVIDER: 'oci',
        BACKUP_STATE_DIR: stateDir,
        BACKUP_LOCAL_VAULT_DIR: path.join(tmp, 'unused-vault'),
        BACKUP_CLOUDFLARE_ACCOUNT_ID: 'cf-acc-sim',
        BACKUP_CLOUDFLARE_D1_DATABASE_ID: 'sim-db-1',
        BACKUP_CLOUDFLARE_API_TOKEN: 'cf-sim-token-value',
        BACKUP_R2_S3_ENDPOINT: baseUrl,
        BACKUP_R2_PUBLIC_BUCKET: 'suvra-public-media-sim',
        BACKUP_R2_PRIVATE_BUCKET: 'suvra-private-attachments-sim',
        BACKUP_R2_ACCESS_KEY_ID: 'r2-key',
        BACKUP_R2_SECRET_ACCESS_KEY: 'r2-secret',
        BACKUP_OCI_REGION: 'ap-mumbai-1',
        BACKUP_OCI_NAMESPACE: 'simns1234',
        BACKUP_OCI_BUCKET: 'suvra-encrypted-backups',
        BACKUP_OCI_ENDPOINT: baseUrl,
        BACKUP_OCI_ACCESS_KEY_ID: 'oci-key',
        BACKUP_OCI_SECRET_ACCESS_KEY: 'oci-secret',
        BACKUP_MAX_RETRIES: '3',
      });

      const km = createInMemoryKeyManager([
        {
          keyId: 'suvra-backup-key-v1',
          keyBase64: generateRandomAes256KeyBase64(),
          status: 'active',
          createdAt: '2026-12-08T00:00:00.000Z',
        },
      ]);

      const ociDest = createOciObjectStorageDestination({
        config,
        logger,
        retryBaseDelayMs: 5,
      });

      const outcome = await runBackupPipeline({
        config,
        keyManager: km,
        logger,
        destinationOverride: ociDest,
        remoteD1ApiBaseUrl: baseUrl,
      });

      assert.equal(outcome.run.state, 'verified');
      assert.equal(outcome.manifest?.r2.publicCmsCount, 2);
      assert.ok(ociPutAttempt >= 2);

      const serializedLogs = JSON.stringify(logger.getEntries());
      assert.equal(serializedLogs.includes('SECRET_SIGNED_TOKEN'), false);

      const restoreDir = path.join(tmp, 'sim-restore');
      const restoreRes = await restoreBackupToIsolatedTarget({
        config,
        keyManager: km,
        logger,
        backupId: outcome.run.backupId,
        targetDir: restoreDir,
        confirmIsolatedRestore: true,
        destinationOverride: ociDest,
      });
      assert.equal(restoreRes.restoredPublicCmsFiles, 2);

      const deniedConfig = { ...config, ociBucket: 'suvra-denied-bucket' };
      const deniedDest = createOciObjectStorageDestination({ config: deniedConfig, logger, retryBaseDelayMs: 5 });
      await assert.rejects(() => deniedDest.headObject('test-key'), OciStorageError);
    } finally {
      server.close();
      zeroAndRemoveDir(tmp);
    }
  });
});
