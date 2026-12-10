import { loadAndValidateBackupConfig } from './config';
import { evaluateCostPreflight } from './costPreflight';
import {
  createInMemoryKeyManager,
  loadOrCreateAuthorizationKeystore,
  loadOrCreateFileKeyManager,
  type AuthorizationAuthority,
  type KeyManager,
} from './keyManager';
import { createSanitizedLogger } from './logger';
import { runBackupPipeline } from './orchestrator';
import { readFileNoFollow } from './pathSafety';
import { restoreBackupToIsolatedTarget } from './restore';
import { buildRetentionPlan, executeRetentionPrune } from './retention';
import { loadOperationalState } from './state';
import { generateOperationalStatus, renderOperationalReportMarkdown } from './status';
import { createLocalVaultDestination } from './storageLocal';
import type { RuntimeEnvironment, SignedSecurityReconciliationLedger } from './types';
import { verifyBackupArtifactSet } from './verify';

interface ParsedArgs {
  command: string;
  flags: Record<string, string | boolean>;
}

function parseCliArgs(argv: string[]): ParsedArgs {
  const command = argv[0] && !argv[0].startsWith('--') ? argv[0] : 'status';
  const flags: Record<string, string | boolean> = {};
  const startIdx = argv[0] && !argv[0].startsWith('--') ? 1 : 0;

  for (let i = startIdx; i < argv.length; i += 1) {
    const token = argv[i]!;
    if (!token.startsWith('--')) continue;
    const eqIdx = token.indexOf('=');
    if (eqIdx > 2) {
      flags[token.slice(2, eqIdx)] = token.slice(eqIdx + 1);
    } else {
      const key = token.slice(2);
      const next = argv[i + 1];
      if (next && !next.startsWith('--')) {
        flags[key] = next;
        i += 1;
      } else {
        flags[key] = true;
      }
    }
  }
  return { command, flags };
}

function getStringFlag(flags: Record<string, string | boolean>, key: string): string | undefined {
  const v = flags[key];
  return typeof v === 'string' && v.trim() !== '' ? v.trim() : undefined;
}

function resolveKeyManager(
  configKeystorePath: string | undefined,
  vaultDir: string,
  activeKeyId: string,
  createIfMissing: boolean
): KeyManager {
  if (configKeystorePath) {
    return loadOrCreateFileKeyManager(configKeystorePath, {
      createIfMissing,
      activeKeyId,
      vaultDirForCustodyCheck: vaultDir,
    });
  }
  return createInMemoryKeyManager([
    {
      keyId: activeKeyId,
      keyBase64: Buffer.from(activeKeyId.padEnd(32, '_').slice(0, 32), 'utf8').toString('base64'),
      status: 'active',
      createdAt: new Date().toISOString(),
    },
  ]);
}

async function main() {
  const { command, flags } = parseCliArgs(process.argv.slice(2));
  const jsonOutput = flags.json === true;
  const logger = createSanitizedLogger({ quiet: jsonOutput, jsonLines: false });

  const envOverrides: Record<string, string | undefined> = { ...process.env };
  const modeFlag = getStringFlag(flags, 'mode');
  const vaultFlag = getStringFlag(flags, 'vault');
  const stateFlag = getStringFlag(flags, 'state-dir');
  const keyFileFlag = getStringFlag(flags, 'key-file');
  const keyIdFlag = getStringFlag(flags, 'key-id');

  if (modeFlag) envOverrides.BACKUP_MODE = modeFlag;
  if (vaultFlag) envOverrides.BACKUP_LOCAL_VAULT_DIR = vaultFlag;
  if (stateFlag) envOverrides.BACKUP_STATE_DIR = stateFlag;
  if (keyFileFlag) envOverrides.BACKUP_KEYSTORE_PATH = keyFileFlag;
  if (keyIdFlag) envOverrides.BACKUP_ENCRYPTION_KEY_ID = keyIdFlag;

  try {
    const config = loadAndValidateBackupConfig(envOverrides);

    switch (command) {
      case 'validate-config': {
        const result = {
          valid: true,
          mode: config.mode,
          remoteEnabled: config.remoteEnabled,
          scheduleEnabled: config.scheduleEnabled,
          retentionEnabled: config.retentionEnabled,
          storageProvider: config.storageProvider,
          encryptionKeyId: config.encryptionKeyId,
          maxStorageBytes: config.maxStorageBytes,
          maxMonthlyRequests: config.maxMonthlyRequests,
          maxRunBytes: config.maxRunBytes,
          maxObjectsPerRun: config.maxObjectsPerRun,
          requestTimeoutMs: config.requestTimeoutMs,
          runTimeoutMs: config.runTimeoutMs,
        };
        process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
        break;
      }

      case 'preflight': {
        const state = loadOperationalState(config.stateDir, { failOnCorrupt: true });
        const dest = createLocalVaultDestination(config.localVaultDir);
        const usage = await dest.getTotalUsageBytes();
        const estBytes = Number.parseInt(getStringFlag(flags, 'est-bytes') ?? '1048576', 10);
        const estObjs = Number.parseInt(getStringFlag(flags, 'est-objects') ?? '10', 10);
        const decision = evaluateCostPreflight({
          config,
          state,
          currentVaultBytes: usage.totalBytes,
          estimate: {
            estimatedNewUploadBytes: estBytes,
            estimatedObjectCount: estObjs,
            estimatedApiRequests: estObjs + 6,
          },
        });
        process.stdout.write(`${JSON.stringify(decision, null, 2)}\n`);
        if (!decision.allowed) process.exitCode = 2;
        break;
      }

      case 'backup': {
        const km = resolveKeyManager(config.keystorePath, config.localVaultDir, config.encryptionKeyId, true);
        const persistTo = getStringFlag(flags, 'persist-to');
        const d1Sqlite = getStringFlag(flags, 'd1-sqlite');
        const fixtureR2 = getStringFlag(flags, 'fixture-r2');
        const outcome = await runBackupPipeline({
          config,
          keyManager: km,
          logger,
          ...(persistTo ? { persistToDir: persistTo } : {}),
          ...(d1Sqlite ? { d1SqlitePath: d1Sqlite } : {}),
          ...(fixtureR2 ? { fixtureR2Dir: fixtureR2 } : {}),
        });
        process.stdout.write(`${JSON.stringify(outcome, null, 2)}\n`);
        if (outcome.run.state !== 'verified') process.exitCode = 1;
        break;
      }

      case 'list': {
        const state = loadOperationalState(config.stateDir);
        const items = state.runs.map((r) => ({
          backupId: r.backupId,
          runId: r.runId,
          state: r.state,
          assuranceLevel: r.assuranceLevel,
          startedAt: r.startedAt,
          completedAt: r.completedAt ?? null,
          totalCiphertextBytes: r.totalCiphertextBytes,
          reusedCiphertextBytes: r.reusedCiphertextBytes,
          lastVerifiedAt: r.lastVerifiedAt ?? null,
          lastRestoreTestedAt: r.lastRestoreTestedAt ?? null,
          restoreProductionActivationAllowed: r.restoreProductionActivationAllowed ?? false,
        }));
        process.stdout.write(`${JSON.stringify({ count: items.length, recoveryPoints: items }, null, 2)}\n`);
        break;
      }

      case 'verify': {
        const backupId = getStringFlag(flags, 'backup-id');
        if (!backupId) {
          throw new Error('--backup-id is required for verify.');
        }
        const km = resolveKeyManager(config.keystorePath, config.localVaultDir, config.encryptionKeyId, false);
        const deep = flags.shallow === true ? false : true;
        const result = await verifyBackupArtifactSet({
          config,
          keyManager: km,
          logger,
          backupId,
          deep,
        });
        process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
        if (!result.verified) process.exitCode = 1;
        break;
      }

      case 'restore': {
        const backupId = getStringFlag(flags, 'backup-id');
        const target = getStringFlag(flags, 'target');
        if (!backupId || !target) {
          throw new Error('--backup-id and --target are required for restore.');
        }
        const km = resolveKeyManager(config.keystorePath, config.localVaultDir, config.encryptionKeyId, false);
        const confirm = flags['confirm-isolated-restore'] === true;
        const ledgerPath = getStringFlag(flags, 'reconciliation-ledger');
        const targetEnvRaw = getStringFlag(flags, 'target-env');
        const targetEnvironment: RuntimeEnvironment =
          targetEnvRaw === 'production' || targetEnvRaw === 'staging' || targetEnvRaw === 'local'
            ? targetEnvRaw
            : config.mode === 'remote'
              ? 'production'
              : 'local';
        const sourceEnvRaw = getStringFlag(flags, 'source-env');
        const expectedSourceEnvironment: RuntimeEnvironment | undefined =
          sourceEnvRaw === 'production' || sourceEnvRaw === 'staging' || sourceEnvRaw === 'local'
            ? sourceEnvRaw
            : undefined;
        let reconciliationLedger: SignedSecurityReconciliationLedger | undefined;
        let authorizationAuthority: AuthorizationAuthority | undefined;
        if (ledgerPath) {
          reconciliationLedger = JSON.parse(
            readFileNoFollow(ledgerPath, 2 * 1024 * 1024).toString('utf8')
          ) as SignedSecurityReconciliationLedger;
          const authKeyFile =
            getStringFlag(flags, 'auth-key-file') ?? envOverrides.BACKUP_AUTH_KEYSTORE_PATH;
          if (!authKeyFile) {
            throw new Error(
              '--auth-key-file (or BACKUP_AUTH_KEYSTORE_PATH) is required to authenticate a signed reconciliation ledger.'
            );
          }
          authorizationAuthority = loadOrCreateAuthorizationKeystore(authKeyFile, {
            createIfMissing: false,
            environment: targetEnvironment,
            vaultDirForCustodyCheck: config.localVaultDir,
            ...(config.keystorePath ? { backupKeystorePathForCustodyCheck: config.keystorePath } : {}),
          });
        }
        const productionReauth = flags['production-reauth'] === true;

        const result = await restoreBackupToIsolatedTarget({
          config,
          keyManager: km,
          logger,
          backupId,
          targetDir: target,
          confirmIsolatedRestore: confirm,
          reconcile: flags['no-reconcile'] === true ? false : true,
          targetEnvironment,
          ...(expectedSourceEnvironment ? { expectedSourceEnvironment } : {}),
          ...(reconciliationLedger ? { reconciliationLedger } : {}),
          ...(authorizationAuthority ? { authorizationAuthority } : {}),
          productionReauth,
        });
        process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
        break;
      }

      case 'retention-plan': {
        const state = loadOperationalState(config.stateDir);
        const nowUtc = getStringFlag(flags, 'now');
        const plan = buildRetentionPlan({
          runs: state.runs,
          legalHoldBackupIds: state.legalHoldBackupIds,
          incidentHoldBackupIds: state.incidentHoldBackupIds,
          ...(nowUtc ? { nowUtc } : {}),
        });
        process.stdout.write(`${JSON.stringify(plan, null, 2)}\n`);
        break;
      }

      case 'prune': {
        const state = loadOperationalState(config.stateDir, { failOnCorrupt: true });
        const dest = createLocalVaultDestination(config.localVaultDir);
        const km = resolveKeyManager(config.keystorePath, config.localVaultDir, config.encryptionKeyId, false);
        const execute = flags.execute === true && flags['dry-run'] !== true;
        const nowUtc = getStringFlag(flags, 'now');
        const expectedDigest = getStringFlag(flags, 'plan-digest');
        const result = await executeRetentionPrune({
          config,
          state,
          destination: dest,
          keyManager: km,
          dryRun: !execute,
          ...(expectedDigest ? { expectedPlanDigestSha256: expectedDigest } : {}),
          ...(nowUtc ? { nowUtc } : {}),
        });
        process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
        break;
      }

      case 'status': {
        const status = await generateOperationalStatus(config);
        process.stdout.write(`${JSON.stringify(status, null, 2)}\n`);
        break;
      }

      case 'report': {
        const status = await generateOperationalStatus(config);
        if (jsonOutput) {
          process.stdout.write(`${JSON.stringify(status, null, 2)}\n`);
        } else {
          process.stdout.write(`${renderOperationalReportMarkdown(status)}\n`);
        }
        break;
      }

      default:
        throw new Error(
          `Unknown command "${command}". Supported: validate-config, preflight, backup, list, verify, restore, retention-plan, prune, status, report.`
        );
    }
  } catch (err) {
    const code = (err as { code?: string }).code ?? 'CLI_ERROR';
    const message = (err as Error).message;
    logger.error(code, { message });
    if (jsonOutput) {
      process.stdout.write(`${JSON.stringify({ ok: false, code, message }, null, 2)}\n`);
    } else {
      process.stderr.write(`ERROR [${code}]: ${message}\n`);
    }
    process.exitCode = 1;
  }
}

void main();
