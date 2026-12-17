import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export const VERIFIED_CLOUDFLARE_ACCOUNT_ID = '98f006bee4385d7eb9111708b291723f';
export const DEFAULT_APPROVED_OWNER_EMAIL = 'thedreamjob11@gmail.com';
export const MAX_EVIDENCE_FILE_BYTES = 1 * 1024 * 1024;
export const DEFAULT_MAX_EVIDENCE_TTL_MS = 24 * 60 * 60 * 1000;
export const DEFAULT_MAX_CLOCK_SKEW_MS = 60 * 1000;

export const ALLOWED_D1_PRODUCTION_OPERATIONS = new Set([
  'd1_production_migration',
  'd1_production_init',
]);

export const VERIFIED_D1_ENVIRONMENTS = Object.freeze({
  staging: Object.freeze({
    binding: 'DB',
    databaseName: 'suvra-d1-staging',
    databaseId: '03a93673-b1ba-4b0e-8c64-c45e8660e2ac',
    migrationsDir: 'migrations',
    migrationsTable: 'd1_migrations',
    workerName: 'suvra-api-staging',
    minSchemaTables: 22,
  }),
  production: Object.freeze({
    binding: 'DB',
    databaseName: 'suvra-d1-production',
    databaseId: '5cb0baf1-8fa7-4b5c-b48f-acc6c8286eff',
    migrationsDir: 'migrations',
    migrationsTable: 'd1_migrations',
    workerName: 'suvra-api-prod',
    minSchemaTables: 22,
  }),
});

const SAFE_ID_REGEX = /^[a-zA-Z0-9._:@-]{3,128}$/;
const SAFE_EMAIL_REGEX = /^[^\s@]{1,64}@[^\s@]{1,190}$/;
const CONTROL_CHARS_REGEX = /[\u0000-\u001f\u007f]/;
const SHA256_HEX_REGEX = /^[a-f0-9]{64}$/;
const ED25519_SIG_HEX_REGEX = /^[a-f0-9]{128}$/;
const VALID_ENVIRONMENTS = new Set(['local', 'staging', 'production']);

export class D1EvidenceError extends Error {
  /** @param {string} code @param {string} message */
  constructor(code, message) {
    super(message);
    this.name = 'D1EvidenceError';
    this.code = code;
  }
}

/** @param {unknown} value @returns {unknown} */
export function stableSortJson(value) {
  if (Array.isArray(value)) {
    return value.map((item) => stableSortJson(item));
  }
  if (value !== null && typeof value === 'object') {
    /** @type {Record<string, unknown>} */
    const sorted = {};
    for (const key of Object.keys(value).sort()) {
      sorted[key] = stableSortJson(/** @type {Record<string, unknown>} */ (value)[key]);
    }
    return sorted;
  }
  return value;
}

/** @param {string} text @returns {string} */
export function sha256Text(text) {
  return crypto.createHash('sha256').update(text, 'utf8').digest('hex');
}

/** @param {unknown} value @returns {string} */
export function sha256CanonicalJson(value) {
  return sha256Text(JSON.stringify(stableSortJson(value)));
}

/** @param {string} targetPath */
export function assertNoSymlinksAlongPath(targetPath) {
  const resolved = path.resolve(targetPath);
  const parsed = path.parse(resolved);
  let cursor = parsed.root;
  const segments = resolved.slice(parsed.root.length).split(path.sep).filter(Boolean);
  for (const segment of segments) {
    cursor = path.join(cursor, segment);
    if (!fs.existsSync(cursor)) {
      try {
        const dangling = fs.lstatSync(cursor);
        if (dangling.isSymbolicLink()) {
          throw new D1EvidenceError('UNSAFE_SYMLINK', `Refusing dangling symlink at "${cursor}".`);
        }
      } catch (err) {
        if (err instanceof D1EvidenceError) throw err;
      }
      break;
    }
    const st = fs.lstatSync(cursor);
    if (st.isSymbolicLink()) {
      throw new D1EvidenceError('UNSAFE_SYMLINK', `Refusing symlink component along path "${cursor}".`);
    }
  }
}

/**
 * Reads a regular non-symlink, non-hardlinked UTF-8 file with bounded size.
 * @param {string} filePath
 * @param {string} label
 * @param {{ requireOwnerOnlyMode?: boolean, missingCode?: string }} [options]
 * @returns {{ path: string, raw: string, sha256: string }}
 */
export function readCanonicalRegularFileStrict(filePath, label, options = {}) {
  const resolved = path.resolve(String(filePath || ''));
  assertNoSymlinksAlongPath(resolved);
  if (!fs.existsSync(resolved)) {
    throw new D1EvidenceError(
      options.missingCode || 'MISSING_REQUIRED_FILE',
      `Missing ${label} at ${resolved}.`
    );
  }
  const st = fs.lstatSync(resolved);
  if (st.isSymbolicLink() || !st.isFile()) {
    throw new D1EvidenceError(
      'UNSAFE_SYMLINK',
      `Unsafe ${label}: symlinks and non-regular files are rejected (${resolved}).`
    );
  }
  if (st.nlink > 1) {
    throw new D1EvidenceError(
      'UNSAFE_HARDLINK',
      `Unsafe ${label}: hard-linked files (nlink=${st.nlink}) are rejected (${resolved}).`
    );
  }
  if (st.size > MAX_EVIDENCE_FILE_BYTES) {
    throw new D1EvidenceError(
      'FILE_SIZE_LIMIT_EXCEEDED',
      `${label} exceeds bounded maximum size (${MAX_EVIDENCE_FILE_BYTES} bytes).`
    );
  }
  if (options.requireOwnerOnlyMode && (st.mode & 0o077) !== 0) {
    throw new D1EvidenceError(
      'INSECURE_KEYSTORE_PERMISSIONS',
      `${label} "${resolved}" has permissive mode 0o${(st.mode & 0o777).toString(8)}; require owner-only (0o600 or 0o400).`
    );
  }
  const raw = fs.readFileSync(resolved, 'utf8');
  return {
    path: fs.realpathSync(resolved),
    raw,
    sha256: sha256Text(raw),
  };
}

/**
 * @param {string} filePath
 * @param {string} content
 * @param {number} [mode]
 */
export function writeAtomicRestrictedFile(filePath, content, mode = 0o600) {
  const resolved = path.resolve(filePath);
  assertNoSymlinksAlongPath(resolved);
  fs.mkdirSync(path.dirname(resolved), { recursive: true, mode: 0o700 });
  const tempPath = `${resolved}.tmp-${process.pid}-${crypto.randomBytes(6).toString('hex')}`;
  try {
    const fd = fs.openSync(tempPath, fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_EXCL, mode);
    try {
      fs.writeFileSync(fd, content, 'utf8');
      fs.fsyncSync(fd);
    } finally {
      fs.closeSync(fd);
    }
    fs.chmodSync(tempPath, mode);
    fs.renameSync(tempPath, resolved);
  } finally {
    if (fs.existsSync(tempPath)) {
      try {
        fs.unlinkSync(tempPath);
      } catch {
        // ignore cleanup error
      }
    }
  }
}

/**
 * @param {string} targetFilePath
 * @returns {{ release: () => void }}
 */
function acquireExclusiveFileLock(targetFilePath) {
  const resolved = path.resolve(targetFilePath);
  const lockPath = `${resolved}.lock`;
  assertNoSymlinksAlongPath(lockPath);
  fs.mkdirSync(path.dirname(lockPath), { recursive: true, mode: 0o700 });
  const token = `${process.pid}-${Date.now()}-${crypto.randomBytes(6).toString('hex')}`;
  try {
    const fd = fs.openSync(lockPath, fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_EXCL, 0o600);
    try {
      fs.writeFileSync(
        fd,
        JSON.stringify({ pid: process.pid, token, acquiredAtUtc: new Date().toISOString() }),
        'utf8'
      );
    } finally {
      fs.closeSync(fd);
    }
  } catch (err) {
    if (err && typeof err === 'object' && 'code' in err && err.code === 'EEXIST') {
      throw new D1EvidenceError(
        'ANTI_REPLAY_LOCK_CONFLICT',
        `Concurrent D1 production anti-replay lock active at "${lockPath}".`
      );
    }
    throw err;
  }
  return {
    release() {
      try {
        const existing = fs.readFileSync(lockPath, 'utf8');
        if (existing.includes(token)) {
          fs.unlinkSync(lockPath);
        }
      } catch {
        // ignore lock cleanup error
      }
    },
  };
}

/**
 * @param {unknown} value
 * @param {string} fieldName
 * @returns {number}
 */
function parseUtcMs(value, fieldName) {
  if (typeof value !== 'string' || !value.endsWith('Z') || CONTROL_CHARS_REGEX.test(value)) {
    throw new D1EvidenceError(
      'INVALID_EVIDENCE_TIMESTAMP',
      `Timestamp "${fieldName}" must be an ISO-8601 UTC string ending in "Z".`
    );
  }
  const ms = Date.parse(value);
  if (!Number.isFinite(ms)) {
    throw new D1EvidenceError(
      'INVALID_EVIDENCE_TIMESTAMP',
      `Timestamp "${fieldName}" is not a valid ISO-8601 date.`
    );
  }
  return ms;
}

/**
 * @param {{
 *   issuedAtUtc: unknown,
 *   expiresAtUtc: unknown,
 *   issuedField: string,
 *   expiresField: string,
 *   nowMs: number,
 *   maxTtlMs: number,
 *   maxClockSkewMs: number,
 *   expiredCode: string,
 *   futureCode: string,
 *   label: string,
 * }} params
 */
function assertFreshValidityWindow(params) {
  const issuedMs = parseUtcMs(params.issuedAtUtc, params.issuedField);
  const expiresMs = parseUtcMs(params.expiresAtUtc, params.expiresField);
  if (expiresMs <= issuedMs) {
    throw new D1EvidenceError(
      'INVALID_VALIDITY_WINDOW',
      `${params.label} expiresAtUtc must be strictly after ${params.issuedField}.`
    );
  }
  if (expiresMs - issuedMs > params.maxTtlMs) {
    throw new D1EvidenceError(
      'EVIDENCE_VALIDITY_WINDOW_TOO_LONG',
      `${params.label} validity window (${expiresMs - issuedMs} ms) exceeds maximum (${params.maxTtlMs} ms).`
    );
  }
  if (issuedMs > params.nowMs + params.maxClockSkewMs) {
    throw new D1EvidenceError(
      params.futureCode,
      `${params.label} timestamp exceeds approved clock skew tolerance.`
    );
  }
  if (params.nowMs > expiresMs) {
    throw new D1EvidenceError(
      params.expiredCode,
      `${params.label} expired at ${String(params.expiresAtUtc)}.`
    );
  }
}

/**
 * Loads a strict verify-only B10-R2 Ed25519 AuthorizationKeystore.
 * Rejects any private keys, symmetric HMAC keys, or insecure file permissions.
 * @param {string} keystorePath
 */
export function loadVerifyOnlyAuthKeystore(keystorePath) {
  const snap = readCanonicalRegularFileStrict(keystorePath, 'verify-only authorization keystore', {
    requireOwnerOnlyMode: true,
    missingCode: 'AUTH_KEYSTORE_REQUIRED_BEFORE_PRODUCTION',
  });

  /** @type {any} */
  let parsed;
  try {
    parsed = JSON.parse(snap.raw);
  } catch (err) {
    throw new D1EvidenceError(
      'INVALID_AUTH_KEYSTORE',
      `Malformed authorization keystore JSON: ${err instanceof Error ? err.message : String(err)}`
    );
  }

  if (!parsed || typeof parsed !== 'object' || parsed.version !== '1.0.0' || !Array.isArray(parsed.keys) || parsed.keys.length === 0) {
    throw new D1EvidenceError(
      'INVALID_AUTH_KEYSTORE',
      'Authorization keystore must conform to B10-R2 schema version "1.0.0" with non-empty keys array.'
    );
  }

  /** @type {Map<string, any>} */
  const byId = new Map();
  for (const rec of parsed.keys) {
    if (!rec || typeof rec !== 'object' || typeof rec.authorizationKeyId !== 'string' || !SAFE_ID_REGEX.test(rec.authorizationKeyId)) {
      throw new D1EvidenceError('INVALID_AUTH_KEYSTORE', 'Authorization keystore entry has invalid authorizationKeyId.');
    }
    if (byId.has(rec.authorizationKeyId)) {
      throw new D1EvidenceError('DUPLICATE_KEY_ID', `Duplicate authorizationKeyId "${rec.authorizationKeyId}" in keystore.`);
    }
    if (rec.privateKeyPem !== undefined || rec.keyBase64 !== undefined) {
      throw new D1EvidenceError(
        'PRIVATE_KEY_ON_EXECUTION_HOST_FORBIDDEN',
        `Key "${rec.authorizationKeyId}" contains private or symmetric key material; execution hosts must hold only verify-only public keys.`
      );
    }
    if (rec.algorithm !== 'ed25519') {
      throw new D1EvidenceError(
        'UNSUPPORTED_AUTH_ALGORITHM',
        `Key "${rec.authorizationKeyId}" declares unsupported algorithm "${String(rec.algorithm)}"; Ed25519 is required.`
      );
    }
    if (typeof rec.publicKeyPem !== 'string' || !rec.publicKeyPem.includes('BEGIN PUBLIC KEY')) {
      throw new D1EvidenceError(
        'INVALID_PUBLIC_KEY',
        `Ed25519 verify-only key "${rec.authorizationKeyId}" is missing a valid SPKI publicKeyPem.`
      );
    }
    byId.set(rec.authorizationKeyId, rec);
  }

  return {
    snapshot: snap,
    /**
     * @param {string} authorizationKeyId
     * @param {string} expectedEnvironment
     * @param {string} expectedPurpose
     */
    resolveKey(authorizationKeyId, expectedEnvironment, expectedPurpose) {
      const rec = byId.get(authorizationKeyId);
      if (!rec) {
        throw new D1EvidenceError(
          'AUTHORIZATION_KEY_NOT_FOUND',
          `Authorization key "${authorizationKeyId}" was not found in verify-only keystore.`
        );
      }
      if (rec.status === 'revoked') {
        throw new D1EvidenceError(
          'AUTHORIZATION_KEY_REVOKED',
          `Authorization key "${authorizationKeyId}" has been revoked.`
        );
      }
      if (rec.status !== 'active') {
        throw new D1EvidenceError(
          'AUTHORIZATION_KEY_INACTIVE',
          `Authorization key "${authorizationKeyId}" status "${String(rec.status)}" is not active.`
        );
      }
      if (rec.environment !== expectedEnvironment) {
        throw new D1EvidenceError(
          'KEY_ENVIRONMENT_MISMATCH',
          `Authorization key "${authorizationKeyId}" is scoped to "${String(rec.environment)}", not "${expectedEnvironment}".`
        );
      }
      if (rec.purpose !== expectedPurpose) {
        throw new D1EvidenceError(
          'KEY_PURPOSE_MISMATCH',
          `Authorization key "${authorizationKeyId}" purpose "${String(rec.purpose)}" cannot authorize "${expectedPurpose}".`
        );
      }
      return rec;
    },
  };
}

/**
 * @param {{
 *   canonicalPayload: string,
 *   auth: any,
 *   resolver: (id: string, env: string, purpose: string) => any,
 *   expectedEnvironment: string,
 *   expectedPurpose: string,
 *   tamperErrorCode: string,
 *   unsignedErrorCode: string,
 * }} params
 */
function verifySignedEnvelope(params) {
  const { auth } = params;
  if (!auth || typeof auth !== 'object' || Array.isArray(auth)) {
    throw new D1EvidenceError(
      params.unsignedErrorCode,
      'Missing cryptographic auth block; unsigned JSON evidence cannot authorize production writes.'
    );
  }
  if (auth.algorithm !== 'ed25519') {
    throw new D1EvidenceError(
      params.unsignedErrorCode,
      `Signature algorithm must be "ed25519" (received "${String(auth.algorithm || '')}").`
    );
  }
  if (typeof auth.authorizationKeyId !== 'string' || !SAFE_ID_REGEX.test(auth.authorizationKeyId)) {
    throw new D1EvidenceError(params.unsignedErrorCode, 'Missing or invalid authorizationKeyId.');
  }
  if (auth.environment !== params.expectedEnvironment) {
    throw new D1EvidenceError(
      'CROSS_ENVIRONMENT_EVIDENCE_REJECTED',
      `Signature metadata environment "${String(auth.environment)}" does not match expected "${params.expectedEnvironment}".`
    );
  }
  if (auth.signerPurpose !== params.expectedPurpose) {
    throw new D1EvidenceError(
      'KEY_PURPOSE_MISMATCH',
      `Document signerPurpose "${String(auth.signerPurpose)}" does not match expected "${params.expectedPurpose}".`
    );
  }
  if (typeof auth.signatureHex !== 'string' || !ED25519_SIG_HEX_REGEX.test(auth.signatureHex)) {
    throw new D1EvidenceError(
      params.unsignedErrorCode,
      'Missing or malformed 128-hex Ed25519 signature.'
    );
  }

  const keyRec = params.resolver(
    auth.authorizationKeyId,
    params.expectedEnvironment,
    params.expectedPurpose
  );

  let verified = false;
  try {
    verified = crypto.verify(
      null,
      Buffer.from(params.canonicalPayload, 'utf8'),
      keyRec.publicKeyPem,
      Buffer.from(auth.signatureHex, 'hex')
    );
  } catch {
    verified = false;
  }

  if (!verified) {
    throw new D1EvidenceError(
      params.tamperErrorCode,
      `Ed25519 signature verification failed for key "${auth.authorizationKeyId}".`
    );
  }
}

/**
 * Verifies B10-R2 SignedTrustedCurrentAdminRoster for D1 production write authorization.
 * Canonical payload matches `tools/backup/src/reconcile.ts` (`suvra-b10-trusted-current-roster-v1|...`).
 * @param {any} doc
 * @param {(id: string, env: string, purpose: string) => any} resolveKey
 * @param {{ nowMs: number, maxTtlMs?: number, maxClockSkewMs?: number }} opts
 */
export function verifyTrustedOwnerRosterDocument(doc, resolveKey, opts) {
  if (!doc || typeof doc !== 'object' || Array.isArray(doc) || !doc.roster || !doc.auth) {
    throw new D1EvidenceError(
      'UNAUTHENTICATED_CURRENT_ROSTER_REJECTED',
      'Owner roster must be a signed B10-R2 SignedTrustedCurrentAdminRoster document.'
    );
  }
  const r = doc.roster;
  if (
    !r ||
    typeof r !== 'object' ||
    Array.isArray(r) ||
    r.rosterFormatVersion !== '1.0.0' ||
    typeof r.rosterId !== 'string' ||
    !SAFE_ID_REGEX.test(r.rosterId) ||
    typeof r.rosterRevision !== 'number' ||
    !Number.isInteger(r.rosterRevision) ||
    r.rosterRevision < 1 ||
    !VALID_ENVIRONMENTS.has(r.targetEnvironment) ||
    !Array.isArray(r.admins)
  ) {
    throw new D1EvidenceError(
      'INVALID_OWNER_ROSTER_SCHEMA',
      'SignedTrustedCurrentAdminRoster schema is invalid or incomplete.'
    );
  }
  if (r.targetEnvironment !== 'production') {
    throw new D1EvidenceError(
      'CROSS_ENVIRONMENT_EVIDENCE_REJECTED',
      `Trusted Owner roster targetEnvironment "${r.targetEnvironment}" cannot authorize production D1 writes.`
    );
  }

  assertFreshValidityWindow({
    issuedAtUtc: r.issuedAtUtc,
    expiresAtUtc: r.expiresAtUtc,
    issuedField: 'roster.issuedAtUtc',
    expiresField: 'roster.expiresAtUtc',
    nowMs: opts.nowMs,
    maxTtlMs: opts.maxTtlMs ?? DEFAULT_MAX_EVIDENCE_TTL_MS,
    maxClockSkewMs: opts.maxClockSkewMs ?? DEFAULT_MAX_CLOCK_SKEW_MS,
    expiredCode: 'CURRENT_ROSTER_EXPIRED',
    futureCode: 'ROSTER_FUTURE_DATED',
    label: 'Trusted current Owner roster',
  });

  for (const admin of r.admins) {
    if (
      !admin ||
      typeof admin !== 'object' ||
      typeof admin.id !== 'string' ||
      !SAFE_ID_REGEX.test(admin.id) ||
      typeof admin.email !== 'string' ||
      !SAFE_EMAIL_REGEX.test(admin.email.trim()) ||
      (admin.role !== 'owner' && admin.role !== 'editor') ||
      typeof admin.isActive !== 'boolean' ||
      typeof admin.revoked !== 'boolean' ||
      !VALID_ENVIRONMENTS.has(admin.environment) ||
      typeof admin.explicitRecoveryAuthorized !== 'boolean'
    ) {
      throw new D1EvidenceError(
        'INVALID_OWNER_ROSTER_SCHEMA',
        'Trusted current Owner roster contains an invalid admin identity entry.'
      );
    }
  }

  const canonical = `suvra-b10-trusted-current-roster-v1|${JSON.stringify(stableSortJson(r))}`;
  verifySignedEnvelope({
    canonicalPayload: canonical,
    auth: doc.auth,
    resolver: resolveKey,
    expectedEnvironment: 'production',
    expectedPurpose: 'reconciliation_authorization',
    tamperErrorCode: 'ROSTER_TAMPER_DETECTED',
    unsignedErrorCode: 'UNAUTHENTICATED_CURRENT_ROSTER_REJECTED',
  });

  return r;
}

/**
 * Verifies signed migrationHashes array against the exact on-disk Drizzle migration chain.
 * @param {unknown} suppliedHashes
 * @param {Array<{ idx: number, fileName: string, sha256: string }>} chainMigrations
 * @param {string} label
 */
function assertMigrationHashesMatchChain(suppliedHashes, chainMigrations, label) {
  if (!Array.isArray(suppliedHashes) || suppliedHashes.length !== chainMigrations.length) {
    throw new D1EvidenceError(
      'MIGRATION_CHAIN_HASH_MISMATCH',
      `${label} migrationHashes length (${Array.isArray(suppliedHashes) ? suppliedHashes.length : 'invalid'}) does not match repository chain (${chainMigrations.length}).`
    );
  }
  for (let i = 0; i < chainMigrations.length; i += 1) {
    const expected = chainMigrations[i];
    const actual = suppliedHashes[i];
    if (
      !actual ||
      typeof actual !== 'object' ||
      actual.idx !== expected.idx ||
      actual.fileName !== expected.fileName ||
      actual.sha256 !== expected.sha256
    ) {
      throw new D1EvidenceError(
        'MIGRATION_CHAIN_HASH_MISMATCH',
        `${label} migration hash mismatch at index ${i} (${expected.fileName}).`
      );
    }
  }
}

/**
 * @param {any} doc
 * @param {(id: string, env: string, purpose: string) => any} resolveKey
 * @param {{ chainMigrations: Array<{ idx: number, fileName: string, sha256: string }>, nowMs: number, maxTtlMs?: number, maxClockSkewMs?: number }} opts
 */
export function verifyD1StagingVerificationEvidence(doc, resolveKey, opts) {
  if (!doc || typeof doc !== 'object' || Array.isArray(doc) || !doc.evidence || !doc.auth) {
    throw new D1EvidenceError(
      'UNSIGNED_EVIDENCE_REJECTED',
      'Staging verification evidence must be cryptographically signed; unsigned JSON is rejected.'
    );
  }
  const ev = doc.evidence;
  if (
    !ev ||
    typeof ev !== 'object' ||
    Array.isArray(ev) ||
    ev.evidenceFormatVersion !== '1.0.0' ||
    typeof ev.evidenceId !== 'string' ||
    !SAFE_ID_REGEX.test(ev.evidenceId)
  ) {
    throw new D1EvidenceError(
      'INVALID_STAGING_VERIFICATION_EVIDENCE',
      'Staging verification evidence schema is malformed or incomplete.'
    );
  }

  if (ev.accountId !== VERIFIED_CLOUDFLARE_ACCOUNT_ID) {
    throw new D1EvidenceError(
      'ACCOUNT_IDENTITY_MISMATCH',
      `Staging verification accountId "${String(ev.accountId)}" does not match verified account "${VERIFIED_CLOUDFLARE_ACCOUNT_ID}".`
    );
  }
  if (ev.targetEnvironment !== 'staging') {
    throw new D1EvidenceError(
      'CROSS_ENVIRONMENT_EVIDENCE_REJECTED',
      `Staging verification evidence targetEnvironment must be "staging" (received "${String(ev.targetEnvironment)}").`
    );
  }
  if (
    ev.databaseName !== VERIFIED_D1_ENVIRONMENTS.staging.databaseName ||
    ev.databaseId !== VERIFIED_D1_ENVIRONMENTS.staging.databaseId
  ) {
    throw new D1EvidenceError(
      'STAGING_D1_IDENTITY_MISMATCH',
      `Staging verification evidence must bind strictly to ${VERIFIED_D1_ENVIRONMENTS.staging.databaseName} (${VERIFIED_D1_ENVIRONMENTS.staging.databaseId}).`
    );
  }
  if (
    ev.ok !== true ||
    Number(ev.migrationsCount) !== opts.chainMigrations.length ||
    Number(ev.appliedCount) !== opts.chainMigrations.length ||
    Number(ev.schemaTableCount) < VERIFIED_D1_ENVIRONMENTS.staging.minSchemaTables
  ) {
    throw new D1EvidenceError(
      'INCOMPLETE_STAGING_VERIFICATION_EVIDENCE',
      `Staging verification evidence must confirm ok=true, ${opts.chainMigrations.length}/${opts.chainMigrations.length} migrations, and >=${VERIFIED_D1_ENVIRONMENTS.staging.minSchemaTables} schema tables.`
    );
  }

  assertMigrationHashesMatchChain(ev.migrationHashes, opts.chainMigrations, 'Staging verification');

  assertFreshValidityWindow({
    issuedAtUtc: ev.verifiedAtUtc,
    expiresAtUtc: ev.expiresAtUtc,
    issuedField: 'evidence.verifiedAtUtc',
    expiresField: 'evidence.expiresAtUtc',
    nowMs: opts.nowMs,
    maxTtlMs: opts.maxTtlMs ?? DEFAULT_MAX_EVIDENCE_TTL_MS,
    maxClockSkewMs: opts.maxClockSkewMs ?? DEFAULT_MAX_CLOCK_SKEW_MS,
    expiredCode: 'STAGING_EVIDENCE_EXPIRED',
    futureCode: 'STAGING_EVIDENCE_FUTURE_DATED',
    label: 'Staging D1 verification evidence',
  });

  const canonical = `suvra:d1-staging-verification:v1|${JSON.stringify(stableSortJson(ev))}`;
  verifySignedEnvelope({
    canonicalPayload: canonical,
    auth: doc.auth,
    resolver: resolveKey,
    expectedEnvironment: 'staging',
    expectedPurpose: 'application_recovery_evidence',
    tamperErrorCode: 'STAGING_EVIDENCE_TAMPER_DETECTED',
    unsignedErrorCode: 'UNSIGNED_EVIDENCE_REJECTED',
  });

  return {
    evidence: ev,
    digestSha256: sha256CanonicalJson(ev),
  };
}

/**
 * @param {any} doc
 * @param {(id: string, env: string, purpose: string) => any} resolveKey
 * @param {{ nowMs: number, maxTtlMs?: number, maxClockSkewMs?: number }} opts
 */
export function verifyD1BackupReadinessEvidence(doc, resolveKey, opts) {
  if (!doc || typeof doc !== 'object' || Array.isArray(doc) || !doc.evidence || !doc.auth) {
    throw new D1EvidenceError(
      'UNSIGNED_EVIDENCE_REJECTED',
      'Backup/recovery readiness evidence must be cryptographically signed; unsigned JSON is rejected.'
    );
  }
  const ev = doc.evidence;
  if (
    !ev ||
    typeof ev !== 'object' ||
    Array.isArray(ev) ||
    ev.evidenceFormatVersion !== '1.0.0' ||
    typeof ev.evidenceId !== 'string' ||
    !SAFE_ID_REGEX.test(ev.evidenceId)
  ) {
    throw new D1EvidenceError(
      'INVALID_BACKUP_READINESS_EVIDENCE',
      'Backup/recovery readiness evidence schema is malformed or incomplete.'
    );
  }
  if (ev.accountId !== VERIFIED_CLOUDFLARE_ACCOUNT_ID) {
    throw new D1EvidenceError(
      'ACCOUNT_IDENTITY_MISMATCH',
      `Backup readiness accountId "${String(ev.accountId)}" does not match verified account "${VERIFIED_CLOUDFLARE_ACCOUNT_ID}".`
    );
  }
  if (ev.targetEnvironment !== 'production') {
    throw new D1EvidenceError(
      'CROSS_ENVIRONMENT_EVIDENCE_REJECTED',
      `Backup readiness targetEnvironment must be "production" (received "${String(ev.targetEnvironment)}").`
    );
  }
  if (
    ev.databaseName !== VERIFIED_D1_ENVIRONMENTS.production.databaseName ||
    ev.databaseId !== VERIFIED_D1_ENVIRONMENTS.production.databaseId
  ) {
    throw new D1EvidenceError(
      'PRODUCTION_D1_IDENTITY_MISMATCH',
      `Backup readiness evidence must bind strictly to ${VERIFIED_D1_ENVIRONMENTS.production.databaseName} (${VERIFIED_D1_ENVIRONMENTS.production.databaseId}).`
    );
  }
  if (
    typeof ev.backupId !== 'string' ||
    !SAFE_ID_REGEX.test(ev.backupId) ||
    typeof ev.backupManifestSha256 !== 'string' ||
    !SHA256_HEX_REGEX.test(ev.backupManifestSha256) ||
    typeof ev.preChangeExportSha256 !== 'string' ||
    !SHA256_HEX_REGEX.test(ev.preChangeExportSha256) ||
    ev.assuranceLevel !== 'fully_recoverable' ||
    ev.isolatedRestoreVerified !== true ||
    ev.allRecoveryChecksPassed !== true
  ) {
    throw new D1EvidenceError(
      'INCOMPLETE_BACKUP_READINESS_EVIDENCE',
      'Backup readiness evidence must confirm backupId, backupManifestSha256, preChangeExportSha256, assuranceLevel="fully_recoverable", isolatedRestoreVerified=true, and allRecoveryChecksPassed=true.'
    );
  }

  assertFreshValidityWindow({
    issuedAtUtc: ev.verifiedAtUtc,
    expiresAtUtc: ev.expiresAtUtc,
    issuedField: 'evidence.verifiedAtUtc',
    expiresField: 'evidence.expiresAtUtc',
    nowMs: opts.nowMs,
    maxTtlMs: opts.maxTtlMs ?? DEFAULT_MAX_EVIDENCE_TTL_MS,
    maxClockSkewMs: opts.maxClockSkewMs ?? DEFAULT_MAX_CLOCK_SKEW_MS,
    expiredCode: 'BACKUP_READINESS_EXPIRED',
    futureCode: 'BACKUP_READINESS_FUTURE_DATED',
    label: 'Production backup/recovery readiness evidence',
  });

  const canonical = `suvra:d1-backup-readiness:v1|${JSON.stringify(stableSortJson(ev))}`;
  verifySignedEnvelope({
    canonicalPayload: canonical,
    auth: doc.auth,
    resolver: resolveKey,
    expectedEnvironment: 'production',
    expectedPurpose: 'application_recovery_evidence',
    tamperErrorCode: 'BACKUP_READINESS_TAMPER_DETECTED',
    unsignedErrorCode: 'UNSIGNED_EVIDENCE_REJECTED',
  });

  return {
    evidence: ev,
    digestSha256: sha256CanonicalJson(ev),
  };
}

/**
 * @param {string} stateFilePath
 * @returns {{
 *   schemaVersion: '1.0.0',
 *   authorityScope: 'single_host_local',
 *   updatedAtUtc: string,
 *   highestAcceptedRevisionByOperation: Record<string, number>,
 *   highestAcceptedRosterRevisionByEnv: Record<string, number>,
 *   consumedAuthorizationIds: Record<string, { consumedAtUtc: string, operation: string, revision: number, databaseId: string, approvedByOwnerId: string }>,
 *   consumedNonces: Record<string, { consumedAtUtc: string, authorizationId: string, operation: string }>,
 *   stateDigestSha256: string,
 * }}
 */
export function loadAntiReplayStateStrict(stateFilePath) {
  const resolved = path.resolve(stateFilePath);
  if (!fs.existsSync(resolved)) {
    const emptyCore = {
      schemaVersion: '1.0.0',
      authorityScope: 'single_host_local',
      updatedAtUtc: new Date(0).toISOString(),
      highestAcceptedRevisionByOperation: {},
      highestAcceptedRosterRevisionByEnv: {},
      consumedAuthorizationIds: {},
      consumedNonces: {},
    };
    return {
      ...emptyCore,
      stateDigestSha256: sha256CanonicalJson(emptyCore),
    };
  }

  const snap = readCanonicalRegularFileStrict(resolved, 'D1 anti-replay journal');
  /** @type {any} */
  let parsed;
  try {
    parsed = JSON.parse(snap.raw);
  } catch (err) {
    throw new D1EvidenceError(
      'ANTI_REPLAY_STATE_CORRUPTED',
      `Corrupted D1 anti-replay journal JSON: ${err instanceof Error ? err.message : String(err)}`
    );
  }
  if (
    !parsed ||
    typeof parsed !== 'object' ||
    parsed.schemaVersion !== '1.0.0' ||
    parsed.authorityScope !== 'single_host_local' ||
    typeof parsed.stateDigestSha256 !== 'string' ||
    !SHA256_HEX_REGEX.test(parsed.stateDigestSha256) ||
    !parsed.highestAcceptedRevisionByOperation ||
    !parsed.highestAcceptedRosterRevisionByEnv ||
    !parsed.consumedAuthorizationIds ||
    !parsed.consumedNonces
  ) {
    throw new D1EvidenceError(
      'ANTI_REPLAY_STATE_CORRUPTED',
      'D1 anti-replay journal failed schema verification.'
    );
  }

  const { stateDigestSha256, ...core } = parsed;
  const expectedDigest = sha256CanonicalJson(core);
  if (expectedDigest !== stateDigestSha256) {
    throw new D1EvidenceError(
      'ANTI_REPLAY_STATE_CORRUPTED',
      'D1 anti-replay journal stateDigestSha256 mismatch (tampering or corruption detected).'
    );
  }
  return parsed;
}

/**
 * @param {any} doc
 * @param {(id: string, env: string, purpose: string) => any} resolveKey
 * @param {{
 *   expectedOperation: 'd1_production_migration' | 'd1_production_init',
 *   chainMigrations: Array<{ idx: number, fileName: string, sha256: string }>,
 *   verifiedRoster: any,
 *   verifiedStaging: { evidence: any, digestSha256: string },
 *   verifiedBackup: { evidence: any, digestSha256: string },
 *   allowedOwnerEmails: Set<string>,
 *   antiReplayState: ReturnType<typeof loadAntiReplayStateStrict>,
 *   nowMs: number,
 *   maxTtlMs?: number,
 *   maxClockSkewMs?: number,
 * }} opts
 */
export function verifyD1ProductionAuthorizationDocument(doc, resolveKey, opts) {
  if (!doc || typeof doc !== 'object' || Array.isArray(doc) || !doc.authorization || !doc.auth) {
    throw new D1EvidenceError(
      'UNSIGNED_EVIDENCE_REJECTED',
      'Production D1 authorization must be cryptographically signed; unsigned JSON is rejected.'
    );
  }
  const a = doc.authorization;
  if (
    !a ||
    typeof a !== 'object' ||
    Array.isArray(a) ||
    a.authorizationFormatVersion !== '1.0.0' ||
    typeof a.authorizationId !== 'string' ||
    !SAFE_ID_REGEX.test(a.authorizationId) ||
    typeof a.revision !== 'number' ||
    !Number.isInteger(a.revision) ||
    a.revision < 1 ||
    typeof a.nonce !== 'string' ||
    a.nonce.length < 16 ||
    CONTROL_CHARS_REGEX.test(a.nonce)
  ) {
    throw new D1EvidenceError(
      'INVALID_PRODUCTION_AUTHORIZATION',
      'Production D1 authorization schema, authorizationId, revision, or nonce is invalid.'
    );
  }
  if (!ALLOWED_D1_PRODUCTION_OPERATIONS.has(a.operation)) {
    throw new D1EvidenceError(
      'OPERATION_SCOPE_MISMATCH',
      `Unsupported production D1 authorization operation "${String(a.operation)}".`
    );
  }
  if (a.operation !== opts.expectedOperation) {
    throw new D1EvidenceError(
      'OPERATION_SCOPE_MISMATCH',
      `Authorization operation "${a.operation}" cannot execute "${opts.expectedOperation}".`
    );
  }
  if (a.accountId !== VERIFIED_CLOUDFLARE_ACCOUNT_ID) {
    throw new D1EvidenceError(
      'ACCOUNT_IDENTITY_MISMATCH',
      `Authorization accountId "${String(a.accountId)}" does not match "${VERIFIED_CLOUDFLARE_ACCOUNT_ID}".`
    );
  }
  if (a.targetEnvironment !== 'production') {
    throw new D1EvidenceError(
      'CROSS_ENVIRONMENT_EVIDENCE_REJECTED',
      `Production authorization targetEnvironment must be "production" (received "${String(a.targetEnvironment)}").`
    );
  }
  if (
    a.databaseName !== VERIFIED_D1_ENVIRONMENTS.production.databaseName ||
    a.databaseId !== VERIFIED_D1_ENVIRONMENTS.production.databaseId
  ) {
    throw new D1EvidenceError(
      'PRODUCTION_D1_IDENTITY_MISMATCH',
      `Production authorization must bind strictly to ${VERIFIED_D1_ENVIRONMENTS.production.databaseName} (${VERIFIED_D1_ENVIRONMENTS.production.databaseId}).`
    );
  }
  if (a.explicitProductionWriteApproved !== true) {
    throw new D1EvidenceError(
      'INVALID_PRODUCTION_AUTHORIZATION',
      'Production authorization must explicitly set explicitProductionWriteApproved=true.'
    );
  }

  assertMigrationHashesMatchChain(a.migrationHashes, opts.chainMigrations, 'Production authorization');

  if (
    a.stagingVerificationEvidenceId !== opts.verifiedStaging.evidence.evidenceId ||
    a.stagingVerificationDigestSha256 !== opts.verifiedStaging.digestSha256
  ) {
    throw new D1EvidenceError(
      'STAGING_EVIDENCE_BINDING_MISMATCH',
      'Production authorization is not bound to the supplied signed staging verification evidence digest.'
    );
  }
  if (
    a.backupReadinessEvidenceId !== opts.verifiedBackup.evidence.evidenceId ||
    a.backupReadinessDigestSha256 !== opts.verifiedBackup.digestSha256
  ) {
    throw new D1EvidenceError(
      'BACKUP_READINESS_BINDING_MISMATCH',
      'Production authorization is not bound to the supplied signed backup/recovery readiness evidence digest.'
    );
  }
  if (a.ownerRosterId !== opts.verifiedRoster.rosterId) {
    throw new D1EvidenceError(
      'OWNER_ROSTER_BINDING_MISMATCH',
      `Production authorization ownerRosterId "${String(a.ownerRosterId)}" does not match verified roster "${opts.verifiedRoster.rosterId}".`
    );
  }

  if (
    typeof a.approvedByOwnerId !== 'string' ||
    !SAFE_ID_REGEX.test(a.approvedByOwnerId) ||
    typeof a.approvedByOwnerEmail !== 'string' ||
    !SAFE_EMAIL_REGEX.test(a.approvedByOwnerEmail.trim())
  ) {
    throw new D1EvidenceError(
      'INVALID_PRODUCTION_AUTHORIZATION',
      'Production authorization must identify approvedByOwnerId and approvedByOwnerEmail.'
    );
  }

  const normalizedOwnerEmail = a.approvedByOwnerEmail.trim().toLowerCase();
  if (!opts.allowedOwnerEmails.has(normalizedOwnerEmail)) {
    throw new D1EvidenceError(
      'UNAPPROVED_OWNER_IDENTITY',
      `Owner email "${normalizedOwnerEmail}" is not in the approved production Owner allowlist.`
    );
  }

  const rosterEntry = opts.verifiedRoster.admins.find(
    /** @param {any} entry */ (entry) => entry.id === a.approvedByOwnerId
  );
  if (!rosterEntry) {
    throw new D1EvidenceError(
      'OWNER_NOT_IN_TRUSTED_CURRENT_ROSTER',
      `Authorizing Owner "${a.approvedByOwnerId}" is absent from trusted current Owner roster.`
    );
  }
  if (rosterEntry.role !== 'owner') {
    throw new D1EvidenceError(
      'EDITOR_ONLY_AUTHORIZATION_REJECTED',
      `Roster identity "${a.approvedByOwnerId}" has role "${rosterEntry.role}"; only Owner identities can authorize production D1 writes.`
    );
  }
  if (!rosterEntry.isActive || rosterEntry.revoked) {
    throw new D1EvidenceError(
      'OWNER_REVOKED_OR_INACTIVE',
      `Authorizing Owner "${a.approvedByOwnerId}" is revoked or inactive in the trusted current roster.`
    );
  }
  if (rosterEntry.environment !== 'production') {
    throw new D1EvidenceError(
      'OWNER_ROSTER_ENVIRONMENT_MISMATCH',
      `Roster identity "${a.approvedByOwnerId}" is not scoped to production.`
    );
  }
  if (rosterEntry.explicitRecoveryAuthorized !== true) {
    throw new D1EvidenceError(
      'OWNER_EXPLICIT_AUTHORIZATION_MISSING',
      `Owner "${a.approvedByOwnerId}" does not hold explicit production recovery/cutover authorization in current roster.`
    );
  }
  if (rosterEntry.email.trim().toLowerCase() !== normalizedOwnerEmail) {
    throw new D1EvidenceError(
      'OWNER_IDENTITY_EMAIL_MISMATCH',
      'Authorization approvedByOwnerEmail does not match trusted current roster email.'
    );
  }

  assertFreshValidityWindow({
    issuedAtUtc: a.issuedAtUtc,
    expiresAtUtc: a.expiresAtUtc,
    issuedField: 'authorization.issuedAtUtc',
    expiresField: 'authorization.expiresAtUtc',
    nowMs: opts.nowMs,
    maxTtlMs: opts.maxTtlMs ?? DEFAULT_MAX_EVIDENCE_TTL_MS,
    maxClockSkewMs: opts.maxClockSkewMs ?? DEFAULT_MAX_CLOCK_SKEW_MS,
    expiredCode: 'PRODUCTION_AUTHORIZATION_EXPIRED',
    futureCode: 'PRODUCTION_AUTHORIZATION_FUTURE_DATED',
    label: 'Production D1 operation authorization',
  });

  const canonical = `suvra:d1-production-auth:v1|${JSON.stringify(stableSortJson(a))}`;
  verifySignedEnvelope({
    canonicalPayload: canonical,
    auth: doc.auth,
    resolver: resolveKey,
    expectedEnvironment: 'production',
    expectedPurpose: 'reopening_authorization',
    tamperErrorCode: 'PRODUCTION_AUTHORIZATION_TAMPER_DETECTED',
    unsignedErrorCode: 'UNSIGNED_EVIDENCE_REJECTED',
  });

  // Anti-replay & anti-rollback verification
  if (opts.antiReplayState.consumedAuthorizationIds[a.authorizationId]) {
    throw new D1EvidenceError(
      'AUTHORIZATION_REPLAY_DETECTED',
      `Production authorization "${a.authorizationId}" has already been consumed; replay rejected.`
    );
  }
  if (opts.antiReplayState.consumedNonces[a.nonce]) {
    throw new D1EvidenceError(
      'NONCE_REPLAY_DETECTED',
      `Production authorization nonce has already been consumed; replay rejected.`
    );
  }
  const prevOpRev = opts.antiReplayState.highestAcceptedRevisionByOperation[opts.expectedOperation] ?? 0;
  if (a.revision <= prevOpRev) {
    throw new D1EvidenceError(
      'AUTHORIZATION_ROLLBACK_DETECTED',
      `Authorization revision ${a.revision} for ${opts.expectedOperation} is not strictly newer than previously consumed revision ${prevOpRev}.`
    );
  }
  const prevRosterRev = opts.antiReplayState.highestAcceptedRosterRevisionByEnv.production ?? 0;
  if (opts.verifiedRoster.rosterRevision < prevRosterRev) {
    throw new D1EvidenceError(
      'ROSTER_ROLLBACK_DETECTED',
      `Owner roster revision ${opts.verifiedRoster.rosterRevision} is older than previously accepted revision ${prevRosterRev}.`
    );
  }

  return a;
}

/**
 * Full pre-execution verification of all cryptographically signed production D1 evidence artifacts.
 * Throws or returns structured issues; never invokes remote operations.
 * @param {{
 *   operation: 'd1_production_migration' | 'd1_production_init',
 *   chainMigrations: Array<{ idx: number, fileName: string, sha256: string }>,
 *   env: Record<string, string | undefined>,
 *   authKeystoreFile?: string | null,
 *   ownerRosterFile?: string | null,
 *   stagingEvidenceFile?: string | null,
 *   backupReadinessFile?: string | null,
 *   productionAuthFile?: string | null,
 *   antiReplayStateFile?: string | null,
 *   nowUtc?: string,
 * }} params
 */
export function verifyProductionD1WritePreconditions(params) {
  /** @type {Array<{ code: string, check: string, message: string, remediation: string }>} */
  const issues = [];
  const runtimeEnv = params.env || {};

  // Boolean bypasses from pre-B10.4-R1 are strictly forbidden in production
  if (
    Object.prototype.hasOwnProperty.call(runtimeEnv, 'STAGING_MIGRATION_VERIFIED') &&
    String(runtimeEnv.STAGING_MIGRATION_VERIFIED || '').trim() !== ''
  ) {
    issues.push({
      code: 'LEGACY_BOOLEAN_OVERRIDE_FORBIDDEN',
      check: 'boolean_override_guard',
      message: 'Unsafe boolean flag STAGING_MIGRATION_VERIFIED is forbidden for production D1 writes; supply Ed25519-signed staging evidence instead.',
      remediation: 'Unset STAGING_MIGRATION_VERIFIED and pass --staging-evidence <signed-json>.',
    });
  }
  if (
    Object.prototype.hasOwnProperty.call(runtimeEnv, 'PRODUCTION_BACKUP_READINESS_VERIFIED') &&
    String(runtimeEnv.PRODUCTION_BACKUP_READINESS_VERIFIED || '').trim() !== ''
  ) {
    issues.push({
      code: 'LEGACY_BOOLEAN_OVERRIDE_FORBIDDEN',
      check: 'boolean_override_guard',
      message: 'Unsafe boolean flag PRODUCTION_BACKUP_READINESS_VERIFIED is forbidden for production D1 writes; supply Ed25519-signed backup readiness evidence instead.',
      remediation: 'Unset PRODUCTION_BACKUP_READINESS_VERIFIED and pass --backup-readiness-evidence <signed-json>.',
    });
  }

  const resolvedKeystorePath = String(
    params.authKeystoreFile || runtimeEnv.D1_AUTH_KEYSTORE_FILE || ''
  ).trim();
  const resolvedRosterPath = String(
    params.ownerRosterFile || runtimeEnv.D1_OWNER_ROSTER_FILE || ''
  ).trim();
  const resolvedStagingPath = String(
    params.stagingEvidenceFile || runtimeEnv.D1_STAGING_EVIDENCE_FILE || ''
  ).trim();
  const resolvedBackupPath = String(
    params.backupReadinessFile || runtimeEnv.D1_BACKUP_READINESS_FILE || ''
  ).trim();
  const resolvedProdAuthPath = String(
    params.productionAuthFile || runtimeEnv.D1_PRODUCTION_AUTH_FILE || ''
  ).trim();
  const resolvedAntiReplayPath = String(
    params.antiReplayStateFile || runtimeEnv.D1_ANTI_REPLAY_STATE_FILE || ''
  ).trim();

  if (!resolvedKeystorePath) {
    issues.push({
      code: 'AUTH_KEYSTORE_REQUIRED_BEFORE_PRODUCTION',
      check: 'auth_keystore',
      message: 'Production D1 writes require a verify-only Ed25519 authorization keystore (--auth-keystore).',
      remediation: 'Supply --auth-keystore <verify-only-keystore.json>.',
    });
  }
  if (!resolvedRosterPath) {
    issues.push({
      code: 'OWNER_ROSTER_REQUIRED_BEFORE_PRODUCTION',
      check: 'owner_roster',
      message: 'Production D1 writes require a signed B10-R2 TrustedCurrentAdminRoster (--owner-roster).',
      remediation: 'Supply --owner-roster <signed-owner-roster.json>.',
    });
  }
  if (!resolvedStagingPath) {
    issues.push({
      code: 'STAGING_VERIFICATION_REQUIRED_BEFORE_PRODUCTION',
      check: 'staging_before_production',
      message: 'Production D1 writes require Ed25519-signed staging verification evidence (--staging-evidence).',
      remediation: 'Supply --staging-evidence <signed-staging-verification.json>.',
    });
  }
  if (!resolvedBackupPath) {
    issues.push({
      code: 'BACKUP_READINESS_REQUIRED_BEFORE_PRODUCTION',
      check: 'backup_readiness',
      message: 'Production D1 writes require Ed25519-signed backup/recovery readiness evidence (--backup-readiness-evidence).',
      remediation: 'Supply --backup-readiness-evidence <signed-backup-readiness.json>.',
    });
  }
  if (!resolvedProdAuthPath) {
    issues.push({
      code: 'PRODUCTION_AUTHORIZATION_REQUIRED',
      check: 'operation_authorization',
      message: `Production D1 writes require a signed operation-specific authorization (--production-auth with operation="${params.operation}").`,
      remediation: 'Supply --production-auth <signed-production-auth.json>.',
    });
  }
  if (!resolvedAntiReplayPath) {
    issues.push({
      code: 'ANTI_REPLAY_STATE_REQUIRED',
      check: 'anti_replay',
      message: 'Production D1 writes require an explicit single-host anti-replay journal path (--anti-replay-state).',
      remediation: 'Supply --anti-replay-state <path-to-anti-replay.json>.',
    });
  }

  if (issues.length > 0) {
    return { ok: false, issues, verified: null };
  }

  const nowMs = parseUtcMs(params.nowUtc || new Date().toISOString(), 'nowUtc');
  const rawAllowedOwners = String(runtimeEnv.ADMIN_OWNER_EMAILS || DEFAULT_APPROVED_OWNER_EMAIL)
    .split(',')
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean);
  const allowedOwnerEmails = new Set(
    rawAllowedOwners.length > 0 ? rawAllowedOwners : [DEFAULT_APPROVED_OWNER_EMAIL]
  );

  try {
    const keystore = loadVerifyOnlyAuthKeystore(resolvedKeystorePath);
    const rosterSnap = readCanonicalRegularFileStrict(resolvedRosterPath, 'signed Owner roster');
    const stagingSnap = readCanonicalRegularFileStrict(resolvedStagingPath, 'signed staging verification evidence');
    const backupSnap = readCanonicalRegularFileStrict(resolvedBackupPath, 'signed backup readiness evidence');
    const prodAuthSnap = readCanonicalRegularFileStrict(resolvedProdAuthPath, 'signed production authorization');
    const antiReplayState = loadAntiReplayStateStrict(resolvedAntiReplayPath);

    /** @param {string} raw @param {string} label */
    const parseJsonOrThrow = (raw, label) => {
      try {
        return JSON.parse(raw);
      } catch (err) {
        throw new D1EvidenceError(
          'INVALID_EVIDENCE_JSON',
          `Invalid JSON in ${label}: ${err instanceof Error ? err.message : String(err)}`
        );
      }
    };

    const rosterDoc = parseJsonOrThrow(rosterSnap.raw, 'Owner roster');
    const stagingDoc = parseJsonOrThrow(stagingSnap.raw, 'staging verification evidence');
    const backupDoc = parseJsonOrThrow(backupSnap.raw, 'backup readiness evidence');
    const prodAuthDoc = parseJsonOrThrow(prodAuthSnap.raw, 'production authorization');

    const verifiedRoster = verifyTrustedOwnerRosterDocument(rosterDoc, keystore.resolveKey, { nowMs });
    const verifiedStaging = verifyD1StagingVerificationEvidence(stagingDoc, keystore.resolveKey, {
      chainMigrations: params.chainMigrations,
      nowMs,
    });
    const verifiedBackup = verifyD1BackupReadinessEvidence(backupDoc, keystore.resolveKey, { nowMs });
    const verifiedAuthorization = verifyD1ProductionAuthorizationDocument(prodAuthDoc, keystore.resolveKey, {
      expectedOperation: params.operation,
      chainMigrations: params.chainMigrations,
      verifiedRoster,
      verifiedStaging,
      verifiedBackup,
      allowedOwnerEmails,
      antiReplayState,
      nowMs,
    });

    const snapshots = [
      { label: 'verify-only authorization keystore', snap: keystore.snapshot },
      { label: 'signed Owner roster', snap: rosterSnap },
      { label: 'signed staging verification evidence', snap: stagingSnap },
      { label: 'signed backup readiness evidence', snap: backupSnap },
      { label: 'signed production authorization', snap: prodAuthSnap },
    ];

    return {
      ok: true,
      issues: [],
      verified: {
        authorizationId: verifiedAuthorization.authorizationId,
        operation: verifiedAuthorization.operation,
        revision: verifiedAuthorization.revision,
        approvedByOwnerId: verifiedAuthorization.approvedByOwnerId,
        approvedByOwnerEmail: verifiedAuthorization.approvedByOwnerEmail,
        rosterId: verifiedRoster.rosterId,
        rosterRevision: verifiedRoster.rosterRevision,
        stagingEvidenceId: verifiedStaging.evidence.evidenceId,
        backupReadinessEvidenceId: verifiedBackup.evidence.evidenceId,
        backupId: verifiedBackup.evidence.backupId,
        antiReplayStatePath: path.resolve(resolvedAntiReplayPath),
        snapshots,
        /**
         * Re-verifies every evidence/keystore file SHA-256 against TOCTOU modification,
         * and when `consumeForExecution` is true acquires the anti-replay lock, re-checks
         * anti-replay invariants under the lock, and persists consumption atomically.
         * @param {boolean} consumeForExecution
         */
        reverifyAndConsume(consumeForExecution) {
          for (const item of snapshots) {
            const post = readCanonicalRegularFileStrict(item.snap.path, item.label);
            if (post.sha256 !== item.snap.sha256) {
              throw new D1EvidenceError(
                'EVIDENCE_SWAPPED_AFTER_VALIDATION',
                `${item.label} changed on disk after validation (TOCTOU blocked).`
              );
            }
          }
          // Re-verify freshness right before execution
          const recheckNowMs = parseUtcMs(params.nowUtc || new Date().toISOString(), 'nowUtc');
          if (recheckNowMs > Date.parse(verifiedAuthorization.expiresAtUtc)) {
            throw new D1EvidenceError(
              'PRODUCTION_AUTHORIZATION_EXPIRED',
              'Production D1 authorization expired before execution.'
            );
          }
          if (!consumeForExecution) {
            return null;
          }

          const statePath = path.resolve(resolvedAntiReplayPath);
          const lock = acquireExclusiveFileLock(statePath);
          try {
            const lockedState = loadAntiReplayStateStrict(statePath);
            if (lockedState.consumedAuthorizationIds[verifiedAuthorization.authorizationId]) {
              throw new D1EvidenceError(
                'AUTHORIZATION_REPLAY_DETECTED',
                `Production authorization "${verifiedAuthorization.authorizationId}" was already consumed under concurrent execution.`
              );
            }
            if (lockedState.consumedNonces[verifiedAuthorization.nonce]) {
              throw new D1EvidenceError(
                'NONCE_REPLAY_DETECTED',
                'Production authorization nonce was already consumed under concurrent execution.'
              );
            }
            const lockedPrevRev = lockedState.highestAcceptedRevisionByOperation[params.operation] ?? 0;
            if (verifiedAuthorization.revision <= lockedPrevRev) {
              throw new D1EvidenceError(
                'AUTHORIZATION_ROLLBACK_DETECTED',
                `Authorization revision ${verifiedAuthorization.revision} is no longer newer than consumed revision ${lockedPrevRev}.`
              );
            }
            const lockedPrevRoster = lockedState.highestAcceptedRosterRevisionByEnv.production ?? 0;
            if (verifiedRoster.rosterRevision < lockedPrevRoster) {
              throw new D1EvidenceError(
                'ROSTER_ROLLBACK_DETECTED',
                `Roster revision ${verifiedRoster.rosterRevision} is older than consumed revision ${lockedPrevRoster}.`
              );
            }

            const consumedAtUtc = params.nowUtc || new Date().toISOString();
            const nextCore = {
              schemaVersion: /** @type {const} */ ('1.0.0'),
              authorityScope: /** @type {const} */ ('single_host_local'),
              updatedAtUtc: consumedAtUtc,
              highestAcceptedRevisionByOperation: {
                ...lockedState.highestAcceptedRevisionByOperation,
                [params.operation]: verifiedAuthorization.revision,
              },
              highestAcceptedRosterRevisionByEnv: {
                ...lockedState.highestAcceptedRosterRevisionByEnv,
                production: Math.max(lockedPrevRoster, verifiedRoster.rosterRevision),
              },
              consumedAuthorizationIds: {
                ...lockedState.consumedAuthorizationIds,
                [verifiedAuthorization.authorizationId]: {
                  consumedAtUtc,
                  operation: params.operation,
                  revision: verifiedAuthorization.revision,
                  databaseId: verifiedAuthorization.databaseId,
                  approvedByOwnerId: verifiedAuthorization.approvedByOwnerId,
                },
              },
              consumedNonces: {
                ...lockedState.consumedNonces,
                [verifiedAuthorization.nonce]: {
                  consumedAtUtc,
                  authorizationId: verifiedAuthorization.authorizationId,
                  operation: params.operation,
                },
              },
            };
            const nextState = {
              ...nextCore,
              stateDigestSha256: sha256CanonicalJson(nextCore),
            };
            writeAtomicRestrictedFile(statePath, JSON.stringify(nextState, null, 2), 0o600);
            return nextState;
          } finally {
            lock.release();
          }
        },
      },
    };
  } catch (err) {
    if (err instanceof D1EvidenceError) {
      issues.push({
        code: err.code,
        check: 'signed_production_d1_evidence',
        message: err.message,
        remediation: 'Supply valid, fresh, Ed25519-signed non-replayed Owner authorization and supporting evidence.',
      });
    } else {
      issues.push({
        code: 'EVIDENCE_VERIFICATION_FAILED',
        check: 'signed_production_d1_evidence',
        message: err instanceof Error ? err.message : String(err),
        remediation: 'Inspect signed D1 authorization and evidence files.',
      });
    }
    return { ok: false, issues, verified: null };
  }
}

/* -------------------------------------------------------------------------- */
/* Offline Ed25519 Authority / Signing Helpers (for Owner tooling & tests)     */
/* -------------------------------------------------------------------------- */

/** @returns {{ publicKeyPem: string, privateKeyPem: string }} */
export function generateEd25519KeyPair() {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519', {
    publicKeyEncoding: { type: 'spki', format: 'pem' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  });
  return { publicKeyPem: publicKey, privateKeyPem: privateKey };
}

/**
 * @param {string} prefix
 * @param {unknown} payload
 * @param {{ authorizationKeyId: string, privateKeyPem: string, environment: string, signerPurpose: string }} signer
 */
function signDocumentPayload(prefix, payload, signer) {
  const canonical = `${prefix}|${JSON.stringify(stableSortJson(payload))}`;
  const signatureHex = crypto.sign(null, Buffer.from(canonical, 'utf8'), signer.privateKeyPem).toString('hex');
  return {
    algorithm: 'ed25519',
    authorizationKeyId: signer.authorizationKeyId,
    signerPurpose: signer.signerPurpose,
    environment: signer.environment,
    signatureHex,
  };
}

/**
 * @param {any} roster
 * @param {{ authorizationKeyId: string, privateKeyPem: string, environment?: string }} signer
 */
export function signTrustedCurrentAdminRoster(roster, signer) {
  return {
    roster,
    auth: signDocumentPayload('suvra-b10-trusted-current-roster-v1', roster, {
      authorizationKeyId: signer.authorizationKeyId,
      privateKeyPem: signer.privateKeyPem,
      environment: signer.environment ?? roster.targetEnvironment,
      signerPurpose: 'reconciliation_authorization',
    }),
  };
}

/**
 * @param {any} evidence
 * @param {{ authorizationKeyId: string, privateKeyPem: string, environment?: string }} signer
 */
export function signD1StagingVerificationEvidence(evidence, signer) {
  return {
    evidence,
    auth: signDocumentPayload('suvra:d1-staging-verification:v1', evidence, {
      authorizationKeyId: signer.authorizationKeyId,
      privateKeyPem: signer.privateKeyPem,
      environment: signer.environment ?? 'staging',
      signerPurpose: 'application_recovery_evidence',
    }),
  };
}

/**
 * @param {any} evidence
 * @param {{ authorizationKeyId: string, privateKeyPem: string, environment?: string }} signer
 */
export function signD1BackupReadinessEvidence(evidence, signer) {
  return {
    evidence,
    auth: signDocumentPayload('suvra:d1-backup-readiness:v1', evidence, {
      authorizationKeyId: signer.authorizationKeyId,
      privateKeyPem: signer.privateKeyPem,
      environment: signer.environment ?? 'production',
      signerPurpose: 'application_recovery_evidence',
    }),
  };
}

/**
 * @param {any} authorization
 * @param {{ authorizationKeyId: string, privateKeyPem: string, environment?: string }} signer
 */
export function signD1ProductionAuthorization(authorization, signer) {
  return {
    authorization,
    auth: signDocumentPayload('suvra:d1-production-auth:v1', authorization, {
      authorizationKeyId: signer.authorizationKeyId,
      privateKeyPem: signer.privateKeyPem,
      environment: signer.environment ?? 'production',
      signerPurpose: 'reopening_authorization',
    }),
  };
}
