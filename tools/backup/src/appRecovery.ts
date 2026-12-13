import crypto from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import type { ResolvedAuthorizationKey } from './keyManager';
import { sha256Hex } from './crypto';
import type {
  ApplicationRecoveryChecksExecuted,
  ApplicationRecoveryEvidenceDocument,
  ReopeningAuthorizationDocument,
  RuntimeEnvironment,
  SignedApplicationRecoveryEvidence,
  SignedReopeningAuthorization,
} from './types';

export const DEFAULT_MAX_APP_EVIDENCE_TTL_MS = 12 * 60 * 60 * 1000;
export const DEFAULT_MAX_REOPENING_TTL_MS = 6 * 60 * 60 * 1000;
export const APP_RECOVERY_CLOCK_SKEW_MS = 60 * 1000;

const SAFE_ID_REGEX = /^[a-zA-Z0-9._:@-]{1,128}$/;
const SAFE_EMAIL_REGEX = /^[^\s@]{1,64}@[^\s@]{1,190}$/;
const VALID_ENVIRONMENTS: ReadonlySet<string> = new Set(['local', 'staging', 'production']);

export class ApplicationRecoveryError extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.name = 'ApplicationRecoveryError';
    this.code = code;
  }
}

function stableSortJson(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map((item) => stableSortJson(item));
  }
  if (value !== null && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const key of Object.keys(value as Record<string, unknown>).sort()) {
      out[key] = stableSortJson((value as Record<string, unknown>)[key]);
    }
    return out;
  }
  return value;
}

function parseIsoUtcMs(iso: unknown, field: string): number {
  if (typeof iso !== 'string' || !iso.endsWith('Z')) {
    throw new ApplicationRecoveryError(
      'INVALID_APP_RECOVERY_TIMESTAMP',
      `Timestamp "${field}" must be an ISO-8601 UTC string ending in "Z".`
    );
  }
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) {
    throw new ApplicationRecoveryError(
      'INVALID_APP_RECOVERY_TIMESTAMP',
      `Timestamp "${field}" is not a valid date.`
    );
  }
  return ms;
}

export function allTenRecoveryChecksPassed(checks: ApplicationRecoveryChecksExecuted): boolean {
  return (
    checks.apiHealth === true &&
    checks.databaseReadiness === true &&
    checks.publishedContentAvailable === true &&
    checks.withdrawnContentDenied === true &&
    checks.publicMediaIntegrity === true &&
    checks.privateMediaAuthorized === true &&
    checks.adminIdentityIsolation === true &&
    checks.deactivatedIdentityRejected === true &&
    checks.aiDisabledState === true &&
    checks.notificationReplaySuppressed === true
  );
}

export function computeApplicationRecoveryResultDigest(params: {
  backupId: string;
  backupManifestSha256: string;
  restoreRunId: string;
  targetEnvironment: RuntimeEnvironment;
  verifiedApplicationIdentity: string;
  verifiedAtUtc: string;
  checksExecuted: ApplicationRecoveryChecksExecuted;
  allChecksPassed: boolean;
}): string {
  const payload = {
    backupId: params.backupId,
    backupManifestSha256: params.backupManifestSha256,
    restoreRunId: params.restoreRunId,
    targetEnvironment: params.targetEnvironment,
    verifiedApplicationIdentity: params.verifiedApplicationIdentity,
    verifiedAtUtc: params.verifiedAtUtc,
    checksExecuted: params.checksExecuted,
    allChecksPassed: params.allChecksPassed,
  };
  return crypto
    .createHash('sha256')
    .update(`suvra-b10-app-recovery-result-v1|${JSON.stringify(stableSortJson(payload))}`, 'utf8')
    .digest('hex');
}

function signPayload(
  canonical: string,
  authKey: ResolvedAuthorizationKey,
  expectedPurpose: 'application_recovery_evidence' | 'reopening_authorization',
  expectedEnv: RuntimeEnvironment
): string {
  if (authKey.purpose !== expectedPurpose) {
    throw new ApplicationRecoveryError(
      'INVALID_AUTH_KEY_PURPOSE',
      `Key "${authKey.authorizationKeyId}" has purpose "${authKey.purpose}", expected "${expectedPurpose}".`
    );
  }
  if (authKey.status !== 'active' || !authKey.canSign) {
    throw new ApplicationRecoveryError(
      'SIGNING_CAPABILITY_UNAVAILABLE',
      `Key "${authKey.authorizationKeyId}" cannot sign.`
    );
  }
  if (authKey.environment !== expectedEnv) {
    throw new ApplicationRecoveryError(
      'AUTH_KEY_ENVIRONMENT_MISMATCH',
      `Key "${authKey.authorizationKeyId}" environment "${authKey.environment}" does not match "${expectedEnv}".`
    );
  }
  if (authKey.algorithm === 'ed25519') {
    if (!authKey.privateKeyPem) {
      throw new ApplicationRecoveryError('SIGNING_CAPABILITY_UNAVAILABLE', 'Ed25519 private key missing.');
    }
    return crypto.sign(null, Buffer.from(canonical, 'utf8'), authKey.privateKeyPem).toString('hex');
  }
  if (!authKey.hmacKey) {
    throw new ApplicationRecoveryError('SIGNING_CAPABILITY_UNAVAILABLE', 'HMAC signing key missing.');
  }
  return crypto.createHmac('sha256', authKey.hmacKey).update(canonical, 'utf8').digest('hex');
}

function verifySignature(params: {
  canonical: string;
  auth: {
    algorithm: string;
    authorizationKeyId: string;
    signerPurpose: string;
    environment: string;
    signatureHex: string;
  };
  authKey: ResolvedAuthorizationKey;
  tamperErrorCode: string;
  invalidAuthCode: string;
}): void {
  const { canonical, auth, authKey, tamperErrorCode, invalidAuthCode } = params;
  if (auth.algorithm !== authKey.algorithm) {
    throw new ApplicationRecoveryError(
      invalidAuthCode,
      `Signature algorithm mismatch: expected "${authKey.algorithm}", got "${auth.algorithm}".`
    );
  }
  if (authKey.algorithm === 'ed25519') {
    if (!/^[a-f0-9]{128}$/.test(auth.signatureHex) || !authKey.publicKeyPem) {
      throw new ApplicationRecoveryError(invalidAuthCode, 'Malformed Ed25519 signature.');
    }
    const ok = crypto.verify(
      null,
      Buffer.from(canonical, 'utf8'),
      authKey.publicKeyPem,
      Buffer.from(auth.signatureHex, 'hex')
    );
    if (!ok) {
      throw new ApplicationRecoveryError(tamperErrorCode, 'Ed25519 signature verification failed.');
    }
    return;
  }
  if (!/^[a-f0-9]{64}$/.test(auth.signatureHex) || !authKey.hmacKey) {
    throw new ApplicationRecoveryError(invalidAuthCode, 'Malformed HMAC-SHA256 signature.');
  }
  const expected = crypto.createHmac('sha256', authKey.hmacKey).update(canonical, 'utf8').digest('hex');
  const a = Buffer.from(auth.signatureHex, 'hex');
  const b = Buffer.from(expected, 'hex');
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    throw new ApplicationRecoveryError(tamperErrorCode, 'HMAC-SHA256 signature verification failed.');
  }
}

export function signApplicationRecoveryEvidence(
  evidence: ApplicationRecoveryEvidenceDocument,
  authKey: ResolvedAuthorizationKey
): SignedApplicationRecoveryEvidence {
  const expectedDigest = computeApplicationRecoveryResultDigest({
    backupId: evidence.backupId,
    backupManifestSha256: evidence.backupManifestSha256,
    restoreRunId: evidence.restoreRunId,
    targetEnvironment: evidence.targetEnvironment,
    verifiedApplicationIdentity: evidence.verifiedApplicationIdentity,
    verifiedAtUtc: evidence.verifiedAtUtc,
    checksExecuted: evidence.checksExecuted,
    allChecksPassed: evidence.allChecksPassed,
  });
  if (evidence.resultDigestSha256 !== expectedDigest) {
    throw new ApplicationRecoveryError(
      'APP_RECOVERY_DIGEST_MISMATCH',
      'ApplicationRecoveryEvidenceDocument resultDigestSha256 does not match checks/binding payload.'
    );
  }
  const canonical = `suvra-b10-app-recovery-evidence-v1|${JSON.stringify(stableSortJson(evidence))}`;
  const signatureHex = signPayload(
    canonical,
    authKey,
    'application_recovery_evidence',
    evidence.targetEnvironment
  );
  return {
    evidence,
    auth: {
      algorithm: authKey.algorithm,
      authorizationKeyId: authKey.authorizationKeyId,
      signerPurpose: 'application_recovery_evidence',
      environment: authKey.environment,
      signatureHex,
    },
  };
}

export function verifyApplicationRecoveryEvidence(
  doc: SignedApplicationRecoveryEvidence,
  resolveAuthKey: (
    authorizationKeyId: string,
    expectedEnv: RuntimeEnvironment
  ) => ResolvedAuthorizationKey,
  options: {
    expectedBackupId: string;
    expectedManifestSha256: string;
    expectedRestoreRunId: string;
    expectedTargetEnvironment: RuntimeEnvironment;
    expectedApplicationIdentity?: string;
    nowUtc?: string;
    maxValidityMs?: number;
    maxClockSkewMs?: number;
  }
): ApplicationRecoveryEvidenceDocument {
  if (!doc || typeof doc !== 'object' || Array.isArray(doc) || !doc.evidence || !doc.auth) {
    throw new ApplicationRecoveryError(
      'UNAUTHENTICATED_APP_RECOVERY_EVIDENCE',
      'Application recovery verification requires a signed SignedApplicationRecoveryEvidence document.'
    );
  }
  const ev = doc.evidence;
  const auth = doc.auth;
  if (
    ev.evidenceFormatVersion !== '1.0.0' ||
    typeof ev.evidenceId !== 'string' ||
    !SAFE_ID_REGEX.test(ev.evidenceId) ||
    typeof ev.backupId !== 'string' ||
    typeof ev.backupManifestSha256 !== 'string' ||
    typeof ev.restoreRunId !== 'string' ||
    !VALID_ENVIRONMENTS.has(ev.targetEnvironment) ||
    typeof ev.verifiedApplicationIdentity !== 'string' ||
    !ev.verifiedApplicationIdentity.trim() ||
    typeof ev.checksExecuted !== 'object' ||
    ev.checksExecuted === null ||
    typeof ev.allChecksPassed !== 'boolean' ||
    typeof ev.resultDigestSha256 !== 'string' ||
    !/^[a-f0-9]{64}$/.test(ev.resultDigestSha256)
  ) {
    throw new ApplicationRecoveryError(
      'INVALID_APP_RECOVERY_EVIDENCE',
      'SignedApplicationRecoveryEvidence failed schema validation.'
    );
  }

  if (
    (auth.algorithm !== 'ed25519' && auth.algorithm !== 'hmac-sha256') ||
    auth.signerPurpose !== 'application_recovery_evidence' ||
    typeof auth.authorizationKeyId !== 'string' ||
    !SAFE_ID_REGEX.test(auth.authorizationKeyId) ||
    !VALID_ENVIRONMENTS.has(auth.environment)
  ) {
    throw new ApplicationRecoveryError(
      'INVALID_APP_RECOVERY_AUTH',
      'Application recovery evidence authorization metadata is invalid.'
    );
  }

  if (ev.targetEnvironment !== options.expectedTargetEnvironment) {
    throw new ApplicationRecoveryError(
      'APP_RECOVERY_ENV_MISMATCH',
      `Application recovery evidence targetEnvironment "${ev.targetEnvironment}" does not match "${options.expectedTargetEnvironment}".`
    );
  }
  if (auth.environment !== ev.targetEnvironment) {
    throw new ApplicationRecoveryError(
      'APP_RECOVERY_ENV_MISMATCH',
      `Application recovery evidence auth environment "${auth.environment}" does not match "${ev.targetEnvironment}".`
    );
  }

  const verifiedMs = parseIsoUtcMs(ev.verifiedAtUtc, 'verifiedAtUtc');
  const expiresMs = parseIsoUtcMs(ev.expiresAtUtc, 'expiresAtUtc');
  const nowMs = parseIsoUtcMs(options.nowUtc ?? new Date().toISOString(), 'nowUtc');
  const maxValidityMs = options.maxValidityMs ?? DEFAULT_MAX_APP_EVIDENCE_TTL_MS;
  const maxSkewMs = options.maxClockSkewMs ?? APP_RECOVERY_CLOCK_SKEW_MS;

  if (expiresMs <= verifiedMs) {
    throw new ApplicationRecoveryError(
      'INVALID_APP_RECOVERY_TIMESTAMP',
      'Application recovery evidence expiresAtUtc must be strictly after verifiedAtUtc.'
    );
  }
  if (expiresMs - verifiedMs > maxValidityMs) {
    throw new ApplicationRecoveryError(
      'APP_RECOVERY_VALIDITY_TOO_LONG',
      `Application recovery evidence validity exceeds max (${maxValidityMs} ms).`
    );
  }
  if (verifiedMs > nowMs + maxSkewMs) {
    throw new ApplicationRecoveryError(
      'APP_RECOVERY_FUTURE_DATED',
      'Application recovery evidence verifiedAtUtc exceeds allowed clock skew.'
    );
  }
  if (nowMs > expiresMs) {
    throw new ApplicationRecoveryError(
      'APP_RECOVERY_EVIDENCE_EXPIRED',
      `Application recovery evidence "${ev.evidenceId}" expired at ${ev.expiresAtUtc}.`
    );
  }

  if (ev.backupId !== options.expectedBackupId) {
    throw new ApplicationRecoveryError(
      'APP_RECOVERY_BACKUP_MISMATCH',
      `Application recovery evidence is bound to backupId "${ev.backupId}", not "${options.expectedBackupId}".`
    );
  }
  if (ev.backupManifestSha256 !== options.expectedManifestSha256) {
    throw new ApplicationRecoveryError(
      'APP_RECOVERY_MANIFEST_MISMATCH',
      'Application recovery evidence manifest digest does not match verified backup manifest.'
    );
  }
  if (ev.restoreRunId !== options.expectedRestoreRunId) {
    throw new ApplicationRecoveryError(
      'APP_RECOVERY_RESTORE_RUN_MISMATCH',
      `Application recovery evidence is bound to restoreRunId "${ev.restoreRunId}", not "${options.expectedRestoreRunId}".`
    );
  }
  if (
    options.expectedApplicationIdentity &&
    ev.verifiedApplicationIdentity !== options.expectedApplicationIdentity
  ) {
    throw new ApplicationRecoveryError(
      'APP_RECOVERY_IDENTITY_MISMATCH',
      `Application recovery identity "${ev.verifiedApplicationIdentity}" does not match "${options.expectedApplicationIdentity}".`
    );
  }

  const authKey = resolveAuthKey(auth.authorizationKeyId, options.expectedTargetEnvironment);
  if (authKey.purpose !== 'application_recovery_evidence') {
    throw new ApplicationRecoveryError(
      'INVALID_AUTH_KEY_PURPOSE',
      `Key "${auth.authorizationKeyId}" has purpose "${authKey.purpose}", expected "application_recovery_evidence".`
    );
  }
  if (authKey.status === 'revoked') {
    throw new ApplicationRecoveryError(
      'AUTH_KEY_REVOKED',
      `Key "${auth.authorizationKeyId}" has been revoked.`
    );
  }

  const canonical = `suvra-b10-app-recovery-evidence-v1|${JSON.stringify(stableSortJson(ev))}`;
  verifySignature({
    canonical,
    auth,
    authKey,
    tamperErrorCode: 'APP_RECOVERY_EVIDENCE_TAMPERED',
    invalidAuthCode: 'INVALID_APP_RECOVERY_AUTH',
  });

  if (!ev.allChecksPassed || !allTenRecoveryChecksPassed(ev.checksExecuted)) {
    throw new ApplicationRecoveryError(
      'APP_RECOVERY_CHECKS_FAILED',
      'Application recovery evidence indicates one or more required behavioral recovery checks failed.'
    );
  }

  const expectedDigest = computeApplicationRecoveryResultDigest({
    backupId: ev.backupId,
    backupManifestSha256: ev.backupManifestSha256,
    restoreRunId: ev.restoreRunId,
    targetEnvironment: ev.targetEnvironment,
    verifiedApplicationIdentity: ev.verifiedApplicationIdentity,
    verifiedAtUtc: ev.verifiedAtUtc,
    checksExecuted: ev.checksExecuted,
    allChecksPassed: ev.allChecksPassed,
  });
  if (ev.resultDigestSha256 !== expectedDigest) {
    throw new ApplicationRecoveryError(
      'APP_RECOVERY_DIGEST_MISMATCH',
      'Application recovery evidence resultDigestSha256 mismatch.'
    );
  }

  return ev;
}

export function signReopeningAuthorization(
  authorization: ReopeningAuthorizationDocument,
  authKey: ResolvedAuthorizationKey
): SignedReopeningAuthorization {
  const canonical = `suvra-b10-reopening-authorization-v1|${JSON.stringify(stableSortJson(authorization))}`;
  const signatureHex = signPayload(
    canonical,
    authKey,
    'reopening_authorization',
    authorization.targetEnvironment
  );
  return {
    authorization,
    auth: {
      algorithm: authKey.algorithm,
      authorizationKeyId: authKey.authorizationKeyId,
      signerPurpose: 'reopening_authorization',
      environment: authKey.environment,
      signatureHex,
    },
  };
}

export function verifyReopeningAuthorization(
  doc: SignedReopeningAuthorization,
  resolveAuthKey: (
    authorizationKeyId: string,
    expectedEnv: RuntimeEnvironment
  ) => ResolvedAuthorizationKey,
  options: {
    expectedBackupId: string;
    expectedManifestSha256: string;
    expectedRestoreRunId: string;
    expectedApplicationRecoveryEvidenceId: string;
    expectedReconciliationLedgerId: string;
    expectedTargetEnvironment: RuntimeEnvironment;
    approvedOwners: Array<{ id: string; email: string }>;
    nowUtc?: string;
    maxValidityMs?: number;
    maxClockSkewMs?: number;
  }
): ReopeningAuthorizationDocument {
  if (!doc || typeof doc !== 'object' || Array.isArray(doc) || !doc.authorization || !doc.auth) {
    throw new ApplicationRecoveryError(
      'MISSING_REOPENING_AUTHORIZATION',
      'Production reopening requires a separate signed SignedReopeningAuthorization.'
    );
  }

  const az = doc.authorization;
  const auth = doc.auth;
  if (
    az.authorizationFormatVersion !== '1.0.0' ||
    typeof az.authorizationId !== 'string' ||
    !SAFE_ID_REGEX.test(az.authorizationId) ||
    typeof az.backupId !== 'string' ||
    typeof az.backupManifestSha256 !== 'string' ||
    typeof az.restoreRunId !== 'string' ||
    typeof az.applicationRecoveryEvidenceId !== 'string' ||
    typeof az.reconciliationLedgerId !== 'string' ||
    !VALID_ENVIRONMENTS.has(az.targetEnvironment) ||
    typeof az.approvedByOwnerId !== 'string' ||
    !SAFE_ID_REGEX.test(az.approvedByOwnerId) ||
    typeof az.approvedByOwnerEmail !== 'string' ||
    !SAFE_EMAIL_REGEX.test(az.approvedByOwnerEmail.trim()) ||
    typeof az.explicitReopeningApproved !== 'boolean'
  ) {
    throw new ApplicationRecoveryError(
      'INVALID_REOPENING_AUTHORIZATION',
      'SignedReopeningAuthorization failed schema validation.'
    );
  }

  if (
    (auth.algorithm !== 'ed25519' && auth.algorithm !== 'hmac-sha256') ||
    auth.signerPurpose !== 'reopening_authorization' ||
    typeof auth.authorizationKeyId !== 'string' ||
    !SAFE_ID_REGEX.test(auth.authorizationKeyId) ||
    !VALID_ENVIRONMENTS.has(auth.environment)
  ) {
    throw new ApplicationRecoveryError(
      'INVALID_REOPENING_AUTH',
      'Reopening authorization key metadata is invalid.'
    );
  }

  if (az.targetEnvironment !== options.expectedTargetEnvironment || auth.environment !== az.targetEnvironment) {
    throw new ApplicationRecoveryError(
      'REOPENING_ENV_MISMATCH',
      `Reopening authorization environment mismatch (expected "${options.expectedTargetEnvironment}").`
    );
  }

  const issuedMs = parseIsoUtcMs(az.issuedAtUtc, 'reopening.issuedAtUtc');
  const expiresMs = parseIsoUtcMs(az.expiresAtUtc, 'reopening.expiresAtUtc');
  const nowMs = parseIsoUtcMs(options.nowUtc ?? new Date().toISOString(), 'nowUtc');
  const maxValidityMs = options.maxValidityMs ?? DEFAULT_MAX_REOPENING_TTL_MS;
  const maxSkewMs = options.maxClockSkewMs ?? APP_RECOVERY_CLOCK_SKEW_MS;

  if (expiresMs <= issuedMs) {
    throw new ApplicationRecoveryError(
      'INVALID_APP_RECOVERY_TIMESTAMP',
      'Reopening authorization expiresAtUtc must be strictly after issuedAtUtc.'
    );
  }
  if (expiresMs - issuedMs > maxValidityMs) {
    throw new ApplicationRecoveryError(
      'REOPENING_VALIDITY_TOO_LONG',
      `Reopening authorization validity exceeds max (${maxValidityMs} ms).`
    );
  }
  if (issuedMs > nowMs + maxSkewMs) {
    throw new ApplicationRecoveryError(
      'REOPENING_FUTURE_DATED',
      'Reopening authorization issuedAtUtc exceeds allowed clock skew.'
    );
  }
  if (nowMs > expiresMs) {
    throw new ApplicationRecoveryError(
      'REOPENING_AUTHORIZATION_EXPIRED',
      `Reopening authorization "${az.authorizationId}" expired at ${az.expiresAtUtc}.`
    );
  }

  if (!az.explicitReopeningApproved) {
    throw new ApplicationRecoveryError(
      'REOPENING_NOT_EXPLICITLY_APPROVED',
      'Reopening authorization explicitReopeningApproved flag is false.'
    );
  }

  if (az.backupId !== options.expectedBackupId) {
    throw new ApplicationRecoveryError('REOPENING_BACKUP_MISMATCH', 'Reopening authorization backupId mismatch.');
  }
  if (az.backupManifestSha256 !== options.expectedManifestSha256) {
    throw new ApplicationRecoveryError('REOPENING_MANIFEST_MISMATCH', 'Reopening authorization manifest digest mismatch.');
  }
  if (az.restoreRunId !== options.expectedRestoreRunId) {
    throw new ApplicationRecoveryError('REOPENING_RESTORE_RUN_MISMATCH', 'Reopening authorization restoreRunId mismatch.');
  }
  if (az.applicationRecoveryEvidenceId !== options.expectedApplicationRecoveryEvidenceId) {
    throw new ApplicationRecoveryError(
      'REOPENING_APP_EVIDENCE_MISMATCH',
      'Reopening authorization does not bind to verified applicationRecoveryEvidenceId.'
    );
  }
  if (az.reconciliationLedgerId !== options.expectedReconciliationLedgerId) {
    throw new ApplicationRecoveryError(
      'REOPENING_LEDGER_MISMATCH',
      'Reopening authorization does not bind to verified reconciliationLedgerId.'
    );
  }

  const normalizedEmail = az.approvedByOwnerEmail.trim().toLowerCase();
  const matchedOwner = options.approvedOwners.find(
    (o) => o.id === az.approvedByOwnerId && o.email.trim().toLowerCase() === normalizedEmail
  );
  if (!matchedOwner) {
    throw new ApplicationRecoveryError(
      'REOPENING_OWNER_NOT_AUTHORIZED',
      `Reopening approver "${az.approvedByOwnerId}" is not an active verified Owner in reconciliation evidence.`
    );
  }

  const authKey = resolveAuthKey(auth.authorizationKeyId, options.expectedTargetEnvironment);
  if (authKey.purpose !== 'reopening_authorization') {
    throw new ApplicationRecoveryError(
      'INVALID_AUTH_KEY_PURPOSE',
      `Key "${auth.authorizationKeyId}" has purpose "${authKey.purpose}", expected "reopening_authorization".`
    );
  }
  if (authKey.status === 'revoked') {
    throw new ApplicationRecoveryError('AUTH_KEY_REVOKED', `Key "${auth.authorizationKeyId}" has been revoked.`);
  }

  const canonical = `suvra-b10-reopening-authorization-v1|${JSON.stringify(stableSortJson(az))}`;
  verifySignature({
    canonical,
    auth,
    authKey,
    tamperErrorCode: 'REOPENING_AUTHORIZATION_TAMPERED',
    invalidAuthCode: 'INVALID_REOPENING_AUTH',
  });

  return az;
}

export async function probeIsolatedWorkerApplicationRecovery(params: {
  workerBaseUrl: string;
  restoredSqlitePath: string;
  backupId: string;
  backupManifestSha256: string;
  restoreRunId: string;
  targetEnvironment: RuntimeEnvironment;
  verifiedApplicationIdentity: string;
  publishedCaseSlug: string;
  withdrawnCaseSlug: string;
  publicMediaAssetId: string;
  expectedPublicMediaSha256: string;
  withdrawnMediaAssetId?: string;
  privateMediaAssetId: string;
  expectedPrivateMediaSha256: string;
  activeOwnerEmail: string;
  deactivatedAdminEmail: string;
  signingKey?: ResolvedAuthorizationKey;
  evidenceId?: string;
  verifiedAtUtc?: string;
  expiresAtUtc?: string;
  adminOrigin?: string;
  fetchImpl?: typeof fetch;
}): Promise<{
  evidenceDocument: ApplicationRecoveryEvidenceDocument;
  signedEvidence?: SignedApplicationRecoveryEvidence;
}> {
  const fetchFn = params.fetchImpl ?? fetch;
  const base = params.workerBaseUrl.replace(/\/$/, '');
  const adminOrigin = params.adminOrigin ?? 'http://localhost:3001';

  const rHealth = await fetchFn(`${base}/api/health`);
  const healthJson = rHealth.ok ? ((await rHealth.json()) as { ok?: boolean; database?: string }) : null;
  const apiHealth = rHealth.status === 200 && Boolean(healthJson?.ok !== false);

  const rCsList = await fetchFn(`${base}/api/case-studies`);
  const csListText = rCsList.ok ? await rCsList.text() : '';
  const databaseReadiness = rCsList.status === 200;
  const publishedContentAvailable =
    rCsList.status === 200 &&
    csListText.includes(params.publishedCaseSlug) &&
    !csListText.includes(params.withdrawnCaseSlug);

  const rWithdrawnCs = await fetchFn(`${base}/api/case-studies/${encodeURIComponent(params.withdrawnCaseSlug)}`);
  let withdrawnMediaDenied = true;
  if (params.withdrawnMediaAssetId) {
    const rWthMedia = await fetchFn(`${base}/api/media/${encodeURIComponent(params.withdrawnMediaAssetId)}`);
    withdrawnMediaDenied = rWthMedia.status === 404;
  }
  const withdrawnContentDenied = rWithdrawnCs.status === 404 && withdrawnMediaDenied;

  const rPubMedia = await fetchFn(`${base}/api/media/${encodeURIComponent(params.publicMediaAssetId)}`);
  let publicMediaIntegrity = false;
  if (rPubMedia.status === 200) {
    const buf = Buffer.from(await rPubMedia.arrayBuffer());
    publicMediaIntegrity = sha256Hex(buf) === params.expectedPublicMediaSha256;
  }

  // Private media must NEVER be served on public /api/media/:id, and must succeed for active owner with download token
  const rPrvPublic = await fetchFn(`${base}/api/media/${encodeURIComponent(params.privateMediaAssetId)}`);
  let privateMediaAuthorized = rPrvPublic.status === 404 || rPrvPublic.status === 403;
  if (privateMediaAuthorized) {
    const tokRes = await fetchFn(
      `${base}/api/admin/media/${encodeURIComponent(params.privateMediaAssetId)}/download-token`,
      {
        method: 'POST',
        headers: {
          'X-Dev-Auth-Email': params.activeOwnerEmail,
          Origin: adminOrigin,
        },
      }
    );
    if (tokRes.status === 200) {
      const tokJson = (await tokRes.json()) as { data?: { downloadToken?: string } };
      const token = tokJson.data?.downloadToken;
      if (token) {
        const dlRes = await fetchFn(
          `${base}/api/admin/media/${encodeURIComponent(params.privateMediaAssetId)}/download`,
          {
            headers: {
              'X-Dev-Auth-Email': params.activeOwnerEmail,
              'X-Download-Token': token,
            },
          }
        );
        if (dlRes.status === 200) {
          const dlBuf = Buffer.from(await dlRes.arrayBuffer());
          privateMediaAuthorized = sha256Hex(dlBuf) === params.expectedPrivateMediaSha256;
        } else {
          privateMediaAuthorized = false;
        }
      } else {
        privateMediaAuthorized = false;
      }
    } else {
      privateMediaAuthorized = false;
    }
  }

  // Admin isolation checks: unauthenticated request blocked, deactivated admin blocked, active owner allowed & AI disabled
  const rUnauthAdmin = await fetchFn(`${base}/api/admin/overview`);
  const adminIdentityIsolation = rUnauthAdmin.status === 401 || rUnauthAdmin.status === 403;

  const rDeactivated = await fetchFn(`${base}/api/admin/overview`, {
    headers: { 'X-Dev-Auth-Email': params.deactivatedAdminEmail },
  });
  const deactivatedIdentityRejected = rDeactivated.status === 403 || rDeactivated.status === 401;

  const rOwner = await fetchFn(`${base}/api/admin/overview`, {
    headers: { 'X-Dev-Auth-Email': params.activeOwnerEmail },
  });
  let workerAiDisabled = false;
  if (rOwner.status === 200) {
    const ov = (await rOwner.json()) as { data?: { assistant?: { aiBackendEnabled?: boolean } } };
    workerAiDisabled = ov.data?.assistant?.aiBackendEnabled === false;
  }

  let sqliteAiDisabled = false;
  let notificationReplaySuppressed = false;
  const db = new DatabaseSync(params.restoredSqlitePath, { readOnly: true });
  try {
    const aiRow = db
      .prepare(`SELECT ai_backend_enabled FROM assistant_config WHERE id = 'default'`)
      .get() as { ai_backend_enabled: number } | undefined;
    sqliteAiDisabled = aiRow?.ai_backend_enabled === 0;

    const pendingCount = (
      db
        .prepare(`SELECT COUNT(*) AS cnt FROM enquiry_notifications WHERE status = 'pending'`)
        .get() as { cnt: number }
    ).cnt;
    notificationReplaySuppressed = Number(pendingCount) === 0;
  } finally {
    db.close();
  }
  const aiDisabledState = workerAiDisabled && sqliteAiDisabled;

  const checksExecuted: ApplicationRecoveryChecksExecuted = {
    apiHealth,
    databaseReadiness,
    publishedContentAvailable,
    withdrawnContentDenied,
    publicMediaIntegrity,
    privateMediaAuthorized,
    adminIdentityIsolation,
    deactivatedIdentityRejected,
    aiDisabledState,
    notificationReplaySuppressed,
  };
  const allChecksPassed = allTenRecoveryChecksPassed(checksExecuted);
  const verifiedAtUtc = params.verifiedAtUtc ?? new Date().toISOString();
  const expiresAtUtc =
    params.expiresAtUtc ?? new Date(Date.parse(verifiedAtUtc) + 4 * 60 * 60 * 1000).toISOString();
  const resultDigestSha256 = computeApplicationRecoveryResultDigest({
    backupId: params.backupId,
    backupManifestSha256: params.backupManifestSha256,
    restoreRunId: params.restoreRunId,
    targetEnvironment: params.targetEnvironment,
    verifiedApplicationIdentity: params.verifiedApplicationIdentity,
    verifiedAtUtc,
    checksExecuted,
    allChecksPassed,
  });

  const evidenceDocument: ApplicationRecoveryEvidenceDocument = {
    evidenceFormatVersion: '1.0.0',
    evidenceId: params.evidenceId ?? `apprec-${crypto.randomUUID().slice(0, 12)}`,
    backupId: params.backupId,
    backupManifestSha256: params.backupManifestSha256,
    restoreRunId: params.restoreRunId,
    targetEnvironment: params.targetEnvironment,
    verifiedApplicationIdentity: params.verifiedApplicationIdentity,
    verifiedAtUtc,
    expiresAtUtc,
    checksExecuted,
    allChecksPassed,
    resultDigestSha256,
  };

  if (!params.signingKey) {
    return { evidenceDocument };
  }
  const signedEvidence = signApplicationRecoveryEvidence(evidenceDocument, params.signingKey);
  return { evidenceDocument, signedEvidence };
}
