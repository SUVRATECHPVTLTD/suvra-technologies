import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  parseEnvText,
  stripJsonComments,
  validateReleaseConfiguration,
} from './validate-production-release.mjs';

const DEFAULT_WRANGLER_CONFIGS = {
  api: 'workers/suvra-api/wrangler.jsonc',
  public: 'wrangler.jsonc',
  admin: 'apps/admin/wrangler.jsonc',
};

function sha256Text(text) {
  return crypto.createHash('sha256').update(text, 'utf8').digest('hex');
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

/**
 * Mandatory Owner-controlled deployment entry point.
 * Validates the EXACT Wrangler config, environment file/vars, peer environment evidence,
 * account identity, bindings, security controls, and Owner approvals immediately before
 * invoking any deployment executor, and refuses execution with zero executor calls on any blocker.
 *
 * @param {object} [options]
 * @param {string} [options.repoRoot]
 * @param {string} [options.target]
 * @param {string} [options.service]
 * @param {string | null} [options.envFile]
 * @param {string | null} [options.apiEnvFile]
 * @param {string | null} [options.peerEnvFile]
 * @param {string | null} [options.wranglerConfigFile]
 * @param {Record<string, unknown> | null} [options.envOverrides]
 * @param {Record<string, unknown> | null} [options.apiEnvOverrides]
 * @param {Record<string, unknown> | null} [options.peerEnvOverrides]
 * @param {boolean} [options.dryRun]
 * @param {boolean} [options.previewDisabledHosting]
 * @param {boolean} [options.requireBootstrapTransitionVerified]
 * @param {boolean} [options.json]
 * @param {((invocation: { command: string; args: string[]; cwd: string; env: NodeJS.ProcessEnv; configPath: string }) => unknown) | null} [options.executor]
 * @param {(() => unknown | Promise<unknown>) | null} [options.beforeExecuteHook]
 * @returns {Promise<{
 *   ok: boolean;
 *   executed: boolean;
 *   dryRun?: boolean;
 *   target?: string;
 *   service?: string;
 *   hostingClass?: string;
 *   blockedReason?: string;
 *   invocation?: { command: string; args: string[]; cwd: string; env: NodeJS.ProcessEnv; configPath: string; configSha256: string; envSha256: string; apiEnvSha256?: string | null };
 *   validation?: Record<string, unknown>;
 *   issues: Array<{ code: string; check: string; severity: string; message: string }>;
 *   output?: unknown;
 *   json?: boolean;
 * }>}
 */
export async function executeGuardedDeploy({
  repoRoot = process.cwd(),
  target = 'staging',
  service = 'api',
  envFile = null,
  apiEnvFile = null,
  peerEnvFile = null,
  wranglerConfigFile = undefined,
  envOverrides = null,
  apiEnvOverrides = null,
  peerEnvOverrides = null,
  dryRun = true,
  previewDisabledHosting = false,
  requireBootstrapTransitionVerified = undefined,
  json = false,
  executor = defaultExecutor,
  beforeExecuteHook = null,
} = {}) {
  const resolvedRoot = path.resolve(repoRoot);
  if (!['api', 'public', 'admin'].includes(service)) {
    return {
      ok: false,
      executed: false,
      blockedReason: `Unsupported service "${service}". Must be api, public, or admin.`,
      issues: [
        {
          code: 'INVALID_SERVICE',
          check: 'guarded_deploy',
          severity: 'blocker',
          message: `Unsupported service "${service}".`,
        },
      ],
    };
  }

  // Strictly bind wrangler config path (use explicit path or canonical service default)
  const relDefaultWrangler = DEFAULT_WRANGLER_CONFIGS[service];
  const rawWranglerPath =
    wranglerConfigFile !== undefined ? wranglerConfigFile : relDefaultWrangler ? path.join(resolvedRoot, relDefaultWrangler) : null;

  let wranglerSnap = null;
  let wranglerConfig = null;
  if (rawWranglerPath) {
    try {
      wranglerSnap = readCanonicalRegularFile(rawWranglerPath, 'wrangler configuration');
      wranglerConfig = JSON.parse(stripJsonComments(wranglerSnap.raw));
    } catch (err) {
      return {
        ok: false,
        executed: false,
        blockedReason: err instanceof Error ? err.message : String(err),
        issues: [
          {
            code: err && typeof err === 'object' && 'code' in err ? String(err.code) : 'INVALID_WRANGLER_CONFIG',
            check: 'wrangler_config',
            severity: 'blocker',
            message: err instanceof Error ? err.message : String(err),
          },
        ],
      };
    }
  }

  let envSnap = null;
  let env = {};
  if (envFile) {
    try {
      envSnap = readCanonicalRegularFile(envFile, 'target environment file');
      env = parseEnvText(envSnap.raw);
    } catch (err) {
      return {
        ok: false,
        executed: false,
        blockedReason: err instanceof Error ? err.message : String(err),
        issues: [
          {
            code: err && typeof err === 'object' && 'code' in err ? String(err.code) : 'MISSING_ENV_FILE',
            check: 'env_file',
            severity: 'blocker',
            message: err instanceof Error ? err.message : String(err),
          },
        ],
      };
    }
  } else if (envOverrides) {
    env = { ...envOverrides };
  } else if (target === 'preview' && previewDisabledHosting) {
    const previewExamplePath = path.join(resolvedRoot, '.env.example');
    if (fs.existsSync(previewExamplePath)) {
      envSnap = readCanonicalRegularFile(previewExamplePath, '.env.example');
      env = parseEnvText(envSnap.raw);
    }
  } else {
    return {
      ok: false,
      executed: false,
      blockedReason: `Target "${target}" requires explicit --env-file (never ambient process.env guesswork).`,
      issues: [
        {
          code: 'MISSING_ENV_FILE',
          check: 'guarded_deploy',
          severity: 'blocker',
          message: `Deployment to "${target}" requires an explicit validated --env-file.`,
        },
      ],
    };
  }

  if (envOverrides && envFile) {
    env = { ...env, ...envOverrides };
  }

  let apiSnap = null;
  let apiEnv = apiEnvOverrides ? { ...apiEnvOverrides } : null;
  if (apiEnvFile) {
    try {
      apiSnap = readCanonicalRegularFile(apiEnvFile, 'backend API environment file');
      apiEnv = { ...parseEnvText(apiSnap.raw), ...(apiEnvOverrides || {}) };
    } catch (err) {
      return {
        ok: false,
        executed: false,
        blockedReason: err instanceof Error ? err.message : String(err),
        issues: [
          {
            code: err && typeof err === 'object' && 'code' in err ? String(err.code) : 'MISSING_API_ENV_FILE',
            check: 'api_env_file',
            severity: 'blocker',
            message: err instanceof Error ? err.message : String(err),
          },
        ],
      };
    }
  }

  let peerSnap = null;
  let peerEnv = peerEnvOverrides ? { ...peerEnvOverrides } : null;
  if (peerEnvFile) {
    try {
      peerSnap = readCanonicalRegularFile(peerEnvFile, 'peer environment file');
      peerEnv = parseEnvText(peerSnap.raw);
    } catch (err) {
      return {
        ok: false,
        executed: false,
        blockedReason: err instanceof Error ? err.message : String(err),
        issues: [
          {
            code: err && typeof err === 'object' && 'code' in err ? String(err.code) : 'MISSING_PEER_ENV_FILE',
            check: 'peer_env_file',
            severity: 'blocker',
            message: err instanceof Error ? err.message : String(err),
          },
        ],
      };
    }
  }

  const isPreviewHosting = target === 'preview' && previewDisabledHosting && service === 'public';
  const shouldVerifyBootstrapTransition =
    typeof requireBootstrapTransitionVerified === 'boolean'
      ? requireBootstrapTransitionVerified
      : !isPreviewHosting && target === 'staging' && !dryRun;
  const validation = validateReleaseConfiguration({
    target,
    service,
    env,
    apiEnv,
    peerEnv,
    requirePeerEnv: target === 'production',
    requireAccountIdentity: !isPreviewHosting,
    wranglerConfig,
    checkDeployRefusal: !isPreviewHosting,
    previewDisabledHosting: isPreviewHosting,
    requireBootstrapTransitionVerified: shouldVerifyBootstrapTransition,
    repoRoot: resolvedRoot,
  });

  if (!validation.ok || !validation.deployAllowed) {
    return {
      ok: false,
      executed: false,
      blockedReason: validation.deployBlockedReason || 'Release validation failed.',
      validation,
      issues: validation.issues,
    };
  }

  // Test hook right before TOCTOU re-check to prove config/env swap after validation aborts before executor
  if (typeof beforeExecuteHook === 'function') {
    await beforeExecuteHook();
  }

  // Re-verify immutable config/env file digests immediately before invocation (TOCTOU defense)
  if (wranglerSnap) {
    const postWrangler = readCanonicalRegularFile(wranglerSnap.path, 'wrangler configuration');
    if (postWrangler.sha256 !== wranglerSnap.sha256) {
      const msg = 'Wrangler configuration changed on disk between validation and deploy invocation (TOCTOU blocked).';
      return {
        ok: false,
        executed: false,
        blockedReason: msg,
        issues: [{ code: 'CONFIG_SWAPPED_AFTER_VALIDATION', check: 'toctou_guard', severity: 'blocker', message: msg }],
      };
    }
  }
  if (envSnap) {
    const postEnv = readCanonicalRegularFile(envSnap.path, 'target environment file');
    if (postEnv.sha256 !== envSnap.sha256) {
      const msg = 'Environment file changed on disk between validation and deploy invocation (TOCTOU blocked).';
      return {
        ok: false,
        executed: false,
        blockedReason: msg,
        issues: [{ code: 'CONFIG_SWAPPED_AFTER_VALIDATION', check: 'toctou_guard', severity: 'blocker', message: msg }],
      };
    }
  }
  if (apiSnap) {
    const postApi = readCanonicalRegularFile(apiSnap.path, 'backend API environment file');
    if (postApi.sha256 !== apiSnap.sha256) {
      const msg = 'Backend API environment file changed on disk between validation and deploy invocation (TOCTOU blocked).';
      return {
        ok: false,
        executed: false,
        blockedReason: msg,
        issues: [{ code: 'CONFIG_SWAPPED_AFTER_VALIDATION', check: 'toctou_guard', severity: 'blocker', message: msg }],
      };
    }
  }
  if (peerSnap) {
    const postPeer = readCanonicalRegularFile(peerSnap.path, 'peer environment file');
    if (postPeer.sha256 !== peerSnap.sha256) {
      const msg = 'Peer environment file changed on disk between validation and deploy invocation (TOCTOU blocked).';
      return {
        ok: false,
        executed: false,
        blockedReason: msg,
        issues: [{ code: 'CONFIG_SWAPPED_AFTER_VALIDATION', check: 'toctou_guard', severity: 'blocker', message: msg }],
      };
    }
  }

  // Build deterministic executor invocation bound strictly to validated config and target
  const dryRunOutDir = dryRun ? fs.mkdtempSync(path.join(os.tmpdir(), `suvra-dryrun-${service}-${target}-`)) : null;
  let invocation;
  if (service === 'api') {
    const cwd = wranglerSnap ? path.dirname(wranglerSnap.path) : path.join(resolvedRoot, 'workers/suvra-api');
    const args = ['x', 'wrangler', 'deploy', '--config', wranglerSnap.path, '--env', target];
    if (dryRun && dryRunOutDir) {
      args.push('--dry-run', '--outdir', dryRunOutDir);
    }
    invocation = {
      command: 'bun',
      args,
      cwd,
      dryRun,
      service,
      target,
      configPath: wranglerSnap.path,
      configSha256: wranglerSnap.sha256,
      envFilePath: envSnap ? envSnap.path : null,
      envSha256: envSnap ? envSnap.sha256 : null,
      env: { ...process.env },
    };
  } else if (service === 'public') {
    if (!isPreviewHosting && target === 'staging' && executor === defaultExecutor) {
      const distStagingDir = path.join(resolvedRoot, 'dist-staging');
      if (!fs.existsSync(distStagingDir)) {
        if (dryRunOutDir) fs.rmSync(dryRunOutDir, { recursive: true, force: true });
        return {
          ok: false,
          executed: false,
          blockedReason:
            'Missing dist-staging/ build output. Run "bun run build:staging" before staging public deployment.',
          issues: [
            {
              code: 'MISSING_STAGING_BUILD_OUTPUT',
              check: 'guarded_deploy',
              severity: 'blocker',
              message: `Staging public static asset directory is missing at ${distStagingDir}.`,
            },
          ],
          validation,
        };
      }
    }
    const cwd = wranglerSnap ? path.dirname(wranglerSnap.path) : resolvedRoot;
    const args = ['x', 'wrangler', 'deploy', '--config', wranglerSnap.path];
    if (!isPreviewHosting && target !== 'preview' && wranglerConfig?.env?.[target]) {
      args.push('--env', target);
    }
    if (dryRun && dryRunOutDir) {
      args.push('--dry-run', '--outdir', dryRunOutDir);
    }
    invocation = {
      command: 'bun',
      args,
      cwd,
      dryRun,
      service,
      target,
      configPath: wranglerSnap.path,
      configSha256: wranglerSnap.sha256,
      envFilePath: envSnap ? envSnap.path : null,
      envSha256: envSnap ? envSnap.sha256 : null,
      env: { ...process.env },
    };
  } else {
    // Admin console Worker + Static Assets gateway with same-origin Service Binding (`apps/admin/wrangler.jsonc`)
    const distAdminDir = path.join(resolvedRoot, 'dist-admin');
    if (executor === defaultExecutor && !fs.existsSync(distAdminDir)) {
      if (dryRunOutDir) fs.rmSync(dryRunOutDir, { recursive: true, force: true });
      return {
        ok: false,
        executed: false,
        blockedReason: 'Missing dist-admin/ build output. Run "bun run --cwd apps/admin build" before Admin deployment.',
        issues: [
          {
            code: 'MISSING_ADMIN_BUILD_OUTPUT',
            check: 'guarded_deploy',
            severity: 'blocker',
            message: `Admin static asset directory is missing at ${distAdminDir}.`,
          },
        ],
        validation,
      };
    }

    if (wranglerSnap) {
      const cwd = path.dirname(wranglerSnap.path);
      const args = ['x', 'wrangler', 'deploy', '--config', wranglerSnap.path, '--env', target];
      if (dryRun && dryRunOutDir) {
        args.push('--dry-run', '--outdir', dryRunOutDir);
      }
      invocation = {
        command: 'bun',
        args,
        cwd,
        dryRun,
        service,
        target,
        configPath: wranglerSnap.path,
        configSha256: wranglerSnap.sha256,
        envFilePath: envSnap ? envSnap.path : null,
        envSha256: envSnap ? envSnap.sha256 : null,
        env: { ...process.env },
      };
    } else {
      const args = ['x', 'wrangler', 'pages', 'deploy', distAdminDir, '--project-name', `suvra-admin-${target}`];
      if (dryRun) {
        args.push('--branch', target);
      }
      invocation = {
        command: 'bun',
        args,
        cwd: resolvedRoot,
        dryRun,
        service,
        target,
        configPath: null,
        configSha256: null,
        envFilePath: envSnap ? envSnap.path : null,
        envSha256: envSnap ? envSnap.sha256 : null,
        env: { ...process.env },
      };
    }
  }

  // Never spawn an actual non-dry-run remote deploy without explicit runtime confirmation token
  const effectiveConfirmRemote =
    env.CONFIRM_EXPLICIT_REMOTE_DEPLOY === 'true' ||
    apiEnv?.CONFIRM_EXPLICIT_REMOTE_DEPLOY === 'true' ||
    process.env.CONFIRM_EXPLICIT_REMOTE_DEPLOY === 'true';
  if (!dryRun && !effectiveConfirmRemote && executor === defaultExecutor) {
    if (dryRunOutDir) fs.rmSync(dryRunOutDir, { recursive: true, force: true });
    return {
      ok: false,
      executed: false,
      blockedReason:
        'Live remote execution blocked: supply --dry-run during local/CI validation or explicit CONFIRM_EXPLICIT_REMOTE_DEPLOY=true during Owner B10-B cutover.',
      issues: [
        {
          code: 'LIVE_REMOTE_DEPLOY_UNCONFIRMED',
          check: 'guarded_deploy',
          severity: 'blocker',
          message: 'Live deploy requires explicit CONFIRM_EXPLICIT_REMOTE_DEPLOY=true.',
        },
      ],
      validation,
    };
  }

  let output;
  try {
    output = await executor(invocation);
  } finally {
    if (dryRunOutDir) {
      fs.rmSync(dryRunOutDir, { recursive: true, force: true });
    }
  }
  return {
    ok: true,
    executed: true,
    dryRun,
    target,
    service,
    hostingClass: validation.hostingClass,
    invocation: {
      command: invocation.command,
      args: invocation.args,
      cwd: invocation.cwd,
      configPath: invocation.configPath,
      configSha256: invocation.configSha256,
      envSha256: invocation.envSha256,
    },
    validation,
    output: typeof output === 'string' ? output : String(output ?? ''),
    json,
  };
}

function parseCliArgs(argv) {
  const opts = {
    target: 'staging',
    service: 'api',
    envFile: null,
    apiEnvFile: null,
    peerEnvFile: null,
    wranglerConfigFile: undefined,
    dryRun: true,
    executeLive: false,
    previewDisabledHosting: false,
    requireBootstrapTransitionVerified: undefined,
    json: false,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (token === '--target' && argv[i + 1]) {
      opts.target = argv[++i];
    } else if (token === '--service' && argv[i + 1]) {
      opts.service = argv[++i];
    } else if (token === '--env-file' && argv[i + 1]) {
      opts.envFile = argv[++i];
    } else if (token === '--api-env-file' && argv[i + 1]) {
      opts.apiEnvFile = argv[++i];
    } else if (token === '--peer-env-file' && argv[i + 1]) {
      opts.peerEnvFile = argv[++i];
    } else if (token === '--wrangler-config' && argv[i + 1]) {
      opts.wranglerConfigFile = argv[++i];
    } else if (token === '--dry-run') {
      opts.dryRun = true;
    } else if (token === '--execute-remote') {
      opts.executeLive = true;
      opts.dryRun = false;
    } else if (token === '--preview-disabled-hosting') {
      opts.previewDisabledHosting = true;
    } else if (token === '--verify-bootstrap-transition') {
      opts.requireBootstrapTransitionVerified = true;
    } else if (token === '--json') {
      opts.json = true;
    } else {
      throw new Error(`Rejected unsupported or passthrough argument "${token}". Use validated guard flags only.`);
    }
  }
  return opts;
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  let cli;
  try {
    cli = parseCliArgs(process.argv.slice(2));
  } catch (err) {
    console.error(`[GUARDED DEPLOY BLOCKED] ${err instanceof Error ? err.message : String(err)}`);
    process.exit(1);
  }

  const res = await executeGuardedDeploy(cli);
  if (cli.json) {
    console.log(JSON.stringify(res, null, 2));
  } else if (!res.ok) {
    console.error(`[GUARDED DEPLOY REFUSED] ${res.blockedReason}`);
    for (const issue of res.issues || []) {
      console.error(` - [${issue.code}] ${issue.message}`);
    }
  } else {
    console.log(`[GUARDED DEPLOY ${res.dryRun ? 'DRY-RUN ' : ''}OK] ${res.service} -> ${res.target}`);
  }
  if (!res.ok) {
    process.exit(1);
  }
}
