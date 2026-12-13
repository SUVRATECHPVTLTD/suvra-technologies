import crypto from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import type { ResolvedAuthorizationKey } from './keyManager';
import type {
  ReconciliationAntiRollbackState,
  RuntimeEnvironment,
  SecurityReconciliationLedger,
  SignedSecurityReconciliationLedger,
  SignedTrustedCurrentAdminRoster,
  TrustedAdminRosterEntry,
  TrustedCurrentAdminRosterDocument,
} from './types';

export const MAX_RECONCILIATION_LIST_ITEMS = 500;
export const DEFAULT_MAX_LEDGER_TTL_MS = 24 * 60 * 60 * 1000;
export const DEFAULT_MAX_CLOCK_SKEW_MS = 60 * 1000;

export class SecurityReconciliationError extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.name = 'SecurityReconciliationError';
    this.code = code;
  }
}

function stableSortJson(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map((item) => stableSortJson(item));
  }
  if (value !== null && typeof value === 'object') {
    const sorted: Record<string, unknown> = {};
    for (const key of Object.keys(value as Record<string, unknown>).sort()) {
      sorted[key] = stableSortJson((value as Record<string, unknown>)[key]);
    }
    return sorted;
  }
  return value;
}

const VALID_ENVIRONMENTS: ReadonlySet<string> = new Set(['local', 'staging', 'production']);
const SAFE_ID_REGEX = /^[a-zA-Z0-9._:@-]{1,128}$/;
const SAFE_EMAIL_REGEX = /^[^\s@]{1,64}@[^\s@]{1,190}$/;
const CONTROL_CHARS_REGEX = /[\u0000-\u001f\u007f]/;

function assertValidStringArray(
  arr: unknown,
  fieldName: string,
  pattern: RegExp,
  maxItems = MAX_RECONCILIATION_LIST_ITEMS
): asserts arr is string[] {
  if (!Array.isArray(arr)) {
    throw new SecurityReconciliationError(
      'INVALID_RECONCILIATION_LEDGER_SCHEMA',
      `Ledger field "${fieldName}" must be an array.`
    );
  }
  if (arr.length > maxItems) {
    throw new SecurityReconciliationError(
      'LEDGER_SIZE_LIMIT_EXCEEDED',
      `Ledger field "${fieldName}" exceeds bounded maximum (${maxItems}).`
    );
  }
  for (let i = 0; i < arr.length; i += 1) {
    const val = arr[i];
    if (
      typeof val !== 'string' ||
      val.length === 0 ||
      val.length > 254 ||
      CONTROL_CHARS_REGEX.test(val) ||
      !pattern.test(val.trim())
    ) {
      throw new SecurityReconciliationError(
        'INVALID_LEDGER_ITEM_FORMAT',
        `Ledger field "${fieldName}[${i}]" failed identifier/format validation.`
      );
    }
  }
}

function parseUtcTimestampMs(value: unknown, fieldName: string): number {
  if (typeof value !== 'string' || !value.endsWith('Z') || CONTROL_CHARS_REGEX.test(value)) {
    throw new SecurityReconciliationError(
      'INVALID_LEDGER_TIMESTAMP',
      `Timestamp "${fieldName}" must be an ISO-8601 UTC string ending in "Z".`
    );
  }
  const ms = Date.parse(value);
  if (!Number.isFinite(ms)) {
    throw new SecurityReconciliationError(
      'INVALID_LEDGER_TIMESTAMP',
      `Timestamp "${fieldName}" is not a valid date.`
    );
  }
  return ms;
}

function signCanonicalAuthorizationPayload(
  canonicalPayload: string,
  authKey: ResolvedAuthorizationKey,
  expectedTargetEnvironment: RuntimeEnvironment,
  envMismatchErrorCode: string
): { signatureHex: string; macHex?: string } {
  if (authKey.purpose !== 'reconciliation_authorization') {
    throw new SecurityReconciliationError(
      'INVALID_AUTHORIZATION_KEY',
      'Signing requires a dedicated reconciliation_authorization key.'
    );
  }
  if (authKey.status === 'revoked' || authKey.status !== 'active') {
    throw new SecurityReconciliationError(
      'AUTHORIZATION_KEY_UNUSABLE',
      `Authorization key "${authKey.authorizationKeyId}" status "${authKey.status}" cannot sign.`
    );
  }
  if (!authKey.canSign) {
    throw new SecurityReconciliationError(
      'SIGNING_CAPABILITY_UNAVAILABLE',
      `Authorization key "${authKey.authorizationKeyId}" is verification-only and cannot sign.`
    );
  }
  if (authKey.environment !== expectedTargetEnvironment) {
    throw new SecurityReconciliationError(
      envMismatchErrorCode,
      `Authorization key "${authKey.authorizationKeyId}" (${authKey.environment}) does not match targetEnvironment (${expectedTargetEnvironment}).`
    );
  }

  if (authKey.algorithm === 'ed25519') {
    if (!authKey.privateKeyPem) {
      throw new SecurityReconciliationError(
        'SIGNING_CAPABILITY_UNAVAILABLE',
        `Ed25519 private key missing for "${authKey.authorizationKeyId}".`
      );
    }
    const sig = crypto.sign(null, Buffer.from(canonicalPayload, 'utf8'), authKey.privateKeyPem).toString('hex');
    return { signatureHex: sig };
  }

  if (!authKey.hmacKey) {
    throw new SecurityReconciliationError(
      'SIGNING_CAPABILITY_UNAVAILABLE',
      `HMAC signing key missing for "${authKey.authorizationKeyId}".`
    );
  }
  const mac = crypto
    .createHmac('sha256', authKey.hmacKey)
    .update(canonicalPayload, 'utf8')
    .digest('hex');
  return { signatureHex: mac, macHex: mac };
}

function verifyCanonicalAuthorizationSignature(params: {
  canonicalPayload: string;
  auth: {
    algorithm: string;
    authorizationKeyId: string;
    signerPurpose: string;
    environment: string;
    macHex?: string;
    signatureHex?: string;
  };
  authKey: ResolvedAuthorizationKey;
  tamperErrorCode: string;
  invalidAuthCode: string;
}): void {
  const { canonicalPayload, auth, authKey, tamperErrorCode, invalidAuthCode } = params;
  if (auth.algorithm !== authKey.algorithm) {
    throw new SecurityReconciliationError(
      invalidAuthCode,
      `Authorization algorithm mismatch: document declares "${auth.algorithm}", authority key uses "${authKey.algorithm}".`
    );
  }

  if (authKey.algorithm === 'ed25519') {
    const sigHex = auth.signatureHex;
    if (typeof sigHex !== 'string' || !/^[a-f0-9]{128}$/.test(sigHex) || !authKey.publicKeyPem) {
      throw new SecurityReconciliationError(
        invalidAuthCode,
        'Missing or malformed Ed25519 signature.'
      );
    }
    const verified = crypto.verify(
      null,
      Buffer.from(canonicalPayload, 'utf8'),
      authKey.publicKeyPem,
      Buffer.from(sigHex, 'hex')
    );
    if (!verified) {
      throw new SecurityReconciliationError(
        tamperErrorCode,
        'Ed25519 authorization signature verification failed.'
      );
    }
    return;
  }

  const sigHex = auth.signatureHex ?? auth.macHex;
  if (typeof sigHex !== 'string' || !/^[a-f0-9]{64}$/.test(sigHex) || !authKey.hmacKey) {
    throw new SecurityReconciliationError(
      invalidAuthCode,
      'Missing or malformed HMAC-SHA256 signature.'
    );
  }
  const expectedHex = crypto
    .createHmac('sha256', authKey.hmacKey)
    .update(canonicalPayload, 'utf8')
    .digest('hex');
  const actualBuf = Buffer.from(sigHex, 'hex');
  const expectedBuf = Buffer.from(expectedHex, 'hex');
  if (actualBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(actualBuf, expectedBuf)) {
    throw new SecurityReconciliationError(
      tamperErrorCode,
      'HMAC-SHA256 authorization verification failed.'
    );
  }
}

export function validateLedgerSchema(ledger: SecurityReconciliationLedger): void {
  if (!ledger || typeof ledger !== 'object') {
    throw new SecurityReconciliationError(
      'MALFORMED_RECONCILIATION_LEDGER',
      'Security reconciliation ledger object is missing.'
    );
  }
  if (ledger.ledgerFormatVersion !== '2.0.0') {
    throw new SecurityReconciliationError(
      'INVALID_RECONCILIATION_LEDGER_SCHEMA',
      `Unsupported reconciliation ledgerFormatVersion "${String((ledger as { ledgerFormatVersion?: unknown }).ledgerFormatVersion)}"; expected "2.0.0".`
    );
  }
  if (
    typeof ledger.ledgerId !== 'string' ||
    !SAFE_ID_REGEX.test(ledger.ledgerId) ||
    ledger.ledgerId.length < 3 ||
    typeof ledger.ledgerRevision !== 'number' ||
    !Number.isInteger(ledger.ledgerRevision) ||
    ledger.ledgerRevision < 1
  ) {
    throw new SecurityReconciliationError(
      'INVALID_RECONCILIATION_LEDGER_SCHEMA',
      'Ledger requires valid ledgerId and integer ledgerRevision >= 1.'
    );
  }
  if (
    !VALID_ENVIRONMENTS.has(ledger.sourceEnvironment) ||
    !VALID_ENVIRONMENTS.has(ledger.targetEnvironment)
  ) {
    throw new SecurityReconciliationError(
      'INVALID_LEDGER_ENVIRONMENT',
      'Ledger sourceEnvironment and targetEnvironment must each be local, staging, or production.'
    );
  }
  if (
    typeof ledger.targetBackupId !== 'string' ||
    !SAFE_ID_REGEX.test(ledger.targetBackupId) ||
    typeof ledger.targetManifestSha256 !== 'string' ||
    !/^[a-f0-9]{64}$/.test(ledger.targetManifestSha256)
  ) {
    throw new SecurityReconciliationError(
      'INVALID_LEDGER_MANIFEST_BINDING',
      'Ledger must bind explicitly to targetBackupId and 64-char hex targetManifestSha256.'
    );
  }

  parseUtcTimestampMs(ledger.issuedAtUtc, 'issuedAtUtc');
  parseUtcTimestampMs(ledger.expiresAtUtc, 'expiresAtUtc');

  assertValidStringArray(ledger.deactivatedAdminIds, 'deactivatedAdminIds', SAFE_ID_REGEX);
  assertValidStringArray(ledger.deactivatedAdminEmails, 'deactivatedAdminEmails', SAFE_EMAIL_REGEX);
  assertValidStringArray(
    ledger.explicitOwnerReauthorizedAdminIds,
    'explicitOwnerReauthorizedAdminIds',
    SAFE_ID_REGEX
  );
  assertValidStringArray(
    ledger.revokedClientAuthorizationIds,
    'revokedClientAuthorizationIds',
    SAFE_ID_REGEX
  );
  assertValidStringArray(ledger.erasedEnquiryIds, 'erasedEnquiryIds', SAFE_ID_REGEX);
  if (ledger.legalHoldBackupIds !== undefined) {
    assertValidStringArray(ledger.legalHoldBackupIds, 'legalHoldBackupIds', SAFE_ID_REGEX);
  }

  if (!Array.isArray(ledger.approvedOwnerIdentities)) {
    throw new SecurityReconciliationError(
      'INVALID_RECONCILIATION_LEDGER_SCHEMA',
      'Ledger approvedOwnerIdentities must be an array.'
    );
  }
  if (ledger.approvedOwnerIdentities.length > MAX_RECONCILIATION_LIST_ITEMS) {
    throw new SecurityReconciliationError(
      'LEDGER_SIZE_LIMIT_EXCEEDED',
      `Ledger approvedOwnerIdentities exceeds bounded maximum (${MAX_RECONCILIATION_LIST_ITEMS}).`
    );
  }
  for (let i = 0; i < ledger.approvedOwnerIdentities.length; i += 1) {
    const owner = ledger.approvedOwnerIdentities[i];
    if (
      !owner ||
      typeof owner !== 'object' ||
      typeof owner.id !== 'string' ||
      !SAFE_ID_REGEX.test(owner.id) ||
      typeof owner.email !== 'string' ||
      !SAFE_EMAIL_REGEX.test(owner.email.trim()) ||
      CONTROL_CHARS_REGEX.test(owner.email) ||
      owner.role !== 'owner' ||
      owner.status !== 'active'
    ) {
      throw new SecurityReconciliationError(
        'INVALID_APPROVED_OWNER_RECORD',
        `Ledger approvedOwnerIdentities[${i}] must declare active role='owner' with valid id and email.`
      );
    }
  }
}

export function validateTrustedCurrentRosterSchema(roster: TrustedCurrentAdminRosterDocument): void {
  if (!roster || typeof roster !== 'object' || Array.isArray(roster)) {
    throw new SecurityReconciliationError(
      'UNAUTHENTICATED_CURRENT_ROSTER_REJECTED',
      'Trusted current admin roster document is invalid or unauthenticated.'
    );
  }
  if (roster.rosterFormatVersion !== '1.0.0') {
    throw new SecurityReconciliationError(
      'INVALID_ROSTER_SCHEMA',
      `Unsupported rosterFormatVersion "${String((roster as { rosterFormatVersion?: unknown }).rosterFormatVersion)}".`
    );
  }
  if (
    typeof roster.rosterId !== 'string' ||
    !SAFE_ID_REGEX.test(roster.rosterId) ||
    roster.rosterId.length < 3 ||
    typeof roster.rosterRevision !== 'number' ||
    !Number.isInteger(roster.rosterRevision) ||
    roster.rosterRevision < 1
  ) {
    throw new SecurityReconciliationError(
      'INVALID_ROSTER_SCHEMA',
      'Trusted current roster requires valid rosterId and integer rosterRevision >= 1.'
    );
  }
  if (!VALID_ENVIRONMENTS.has(roster.targetEnvironment)) {
    throw new SecurityReconciliationError(
      'INVALID_ROSTER_ENVIRONMENT',
      'Trusted current roster targetEnvironment must be local, staging, or production.'
    );
  }
  parseUtcTimestampMs(roster.issuedAtUtc, 'roster.issuedAtUtc');
  parseUtcTimestampMs(roster.expiresAtUtc, 'roster.expiresAtUtc');

  if (!Array.isArray(roster.admins)) {
    throw new SecurityReconciliationError(
      'INVALID_ROSTER_SCHEMA',
      'Trusted current roster admins must be an array.'
    );
  }
  if (roster.admins.length > MAX_RECONCILIATION_LIST_ITEMS) {
    throw new SecurityReconciliationError(
      'ROSTER_SIZE_LIMIT_EXCEEDED',
      `Trusted current roster exceeds bounded maximum (${MAX_RECONCILIATION_LIST_ITEMS}).`
    );
  }
  for (let i = 0; i < roster.admins.length; i += 1) {
    const entry = roster.admins[i];
    if (
      !entry ||
      typeof entry !== 'object' ||
      typeof entry.id !== 'string' ||
      !SAFE_ID_REGEX.test(entry.id) ||
      typeof entry.email !== 'string' ||
      !SAFE_EMAIL_REGEX.test(entry.email.trim()) ||
      CONTROL_CHARS_REGEX.test(entry.email) ||
      (entry.role !== 'owner' && entry.role !== 'editor') ||
      typeof entry.isActive !== 'boolean' ||
      typeof entry.revoked !== 'boolean' ||
      !VALID_ENVIRONMENTS.has(entry.environment) ||
      typeof entry.explicitRecoveryAuthorized !== 'boolean'
    ) {
      throw new SecurityReconciliationError(
        'INVALID_ROSTER_ENTRY',
        `Trusted current roster entry[${i}] failed schema validation (requires id, email, role, isActive, revoked, environment, explicitRecoveryAuthorized).`
      );
    }
  }
}

export function signSecurityReconciliationLedger(
  ledger: SecurityReconciliationLedger,
  authKey: ResolvedAuthorizationKey
): SignedSecurityReconciliationLedger {
  validateLedgerSchema(ledger);
  const canonical = `suvra-b10-reconciliation-ledger-v2|${JSON.stringify(stableSortJson(ledger))}`;
  const sig = signCanonicalAuthorizationPayload(
    canonical,
    authKey,
    ledger.targetEnvironment,
    'LEDGER_AUTH_ENVIRONMENT_MISMATCH'
  );

  return {
    ledger,
    auth: {
      algorithm: authKey.algorithm,
      authorizationKeyId: authKey.authorizationKeyId,
      signerPurpose: 'reconciliation_authorization',
      environment: authKey.environment,
      signatureHex: sig.signatureHex,
      ...(sig.macHex ? { macHex: sig.macHex } : {}),
    },
  };
}

export function signTrustedCurrentAdminRoster(
  roster: TrustedCurrentAdminRosterDocument,
  authKey: ResolvedAuthorizationKey
): SignedTrustedCurrentAdminRoster {
  validateTrustedCurrentRosterSchema(roster);
  const canonical = `suvra-b10-trusted-current-roster-v1|${JSON.stringify(stableSortJson(roster))}`;
  const sig = signCanonicalAuthorizationPayload(
    canonical,
    authKey,
    roster.targetEnvironment,
    'ROSTER_AUTH_ENVIRONMENT_MISMATCH'
  );

  return {
    roster,
    auth: {
      algorithm: authKey.algorithm,
      authorizationKeyId: authKey.authorizationKeyId,
      signerPurpose: 'reconciliation_authorization',
      environment: authKey.environment,
      signatureHex: sig.signatureHex,
    },
  };
}

export interface VerifyLedgerOptions {
  expectedSourceEnvironment?: RuntimeEnvironment;
  expectedTargetEnvironment: RuntimeEnvironment;
  expectedBackupId: string;
  expectedManifestSha256: string;
  nowUtc?: string;
  maxTtlMs?: number;
  maxClockSkewMs?: number;
  antiRollbackState?: ReconciliationAntiRollbackState;
}

export function verifySecurityReconciliationLedger(
  doc: SignedSecurityReconciliationLedger,
  resolveAuthKey: (authorizationKeyId: string, expectedEnv: RuntimeEnvironment) => ResolvedAuthorizationKey,
  options: VerifyLedgerOptions
): SecurityReconciliationLedger {
  if (!doc || typeof doc !== 'object' || !doc.ledger || !doc.auth) {
    throw new SecurityReconciliationError(
      'MALFORMED_RECONCILIATION_LEDGER',
      'Signed security reconciliation ledger is incomplete.'
    );
  }

  const l = doc.ledger;
  validateLedgerSchema(l);

  if (
    (doc.auth.algorithm !== 'ed25519' && doc.auth.algorithm !== 'hmac-sha256') ||
    doc.auth.signerPurpose !== 'reconciliation_authorization' ||
    typeof doc.auth.authorizationKeyId !== 'string' ||
    !SAFE_ID_REGEX.test(doc.auth.authorizationKeyId) ||
    !VALID_ENVIRONMENTS.has(doc.auth.environment)
  ) {
    throw new SecurityReconciliationError(
      'INVALID_LEDGER_AUTH',
      'Security reconciliation ledger authorization metadata is invalid.'
    );
  }

  const issuedMs = parseUtcTimestampMs(l.issuedAtUtc, 'issuedAtUtc');
  const expiresMs = parseUtcTimestampMs(l.expiresAtUtc, 'expiresAtUtc');
  const nowMs = parseUtcTimestampMs(options.nowUtc ?? new Date().toISOString(), 'nowUtc');
  const maxTtlMs = options.maxTtlMs ?? DEFAULT_MAX_LEDGER_TTL_MS;
  const maxClockSkewMs = options.maxClockSkewMs ?? DEFAULT_MAX_CLOCK_SKEW_MS;

  if (expiresMs <= issuedMs) {
    throw new SecurityReconciliationError(
      'INVALID_LEDGER_VALIDITY_WINDOW',
      'Ledger expiresAtUtc must be strictly after issuedAtUtc.'
    );
  }
  if (expiresMs - issuedMs > maxTtlMs) {
    throw new SecurityReconciliationError(
      'LEDGER_VALIDITY_WINDOW_TOO_LONG',
      `Ledger validity period (${expiresMs - issuedMs} ms) exceeds maximum (${maxTtlMs} ms).`
    );
  }
  if (issuedMs > nowMs + maxClockSkewMs) {
    throw new SecurityReconciliationError(
      'LEDGER_FUTURE_DATED',
      'Security reconciliation ledger issuedAtUtc exceeds approved clock skew tolerance.'
    );
  }
  if (nowMs > expiresMs) {
    throw new SecurityReconciliationError(
      'LEDGER_EXPIRED',
      `Security reconciliation ledger "${l.ledgerId}" expired at ${l.expiresAtUtc}.`
    );
  }

  if (
    options.expectedSourceEnvironment &&
    l.sourceEnvironment !== options.expectedSourceEnvironment
  ) {
    throw new SecurityReconciliationError(
      'LEDGER_SOURCE_ENVIRONMENT_MISMATCH',
      `Ledger sourceEnvironment "${l.sourceEnvironment}" does not match expected "${options.expectedSourceEnvironment}".`
    );
  }
  if (l.targetEnvironment !== options.expectedTargetEnvironment) {
    throw new SecurityReconciliationError(
      'LEDGER_TARGET_ENVIRONMENT_MISMATCH',
      `Ledger targetEnvironment "${l.targetEnvironment}" does not match restore target "${options.expectedTargetEnvironment}".`
    );
  }
  if (doc.auth.environment !== l.targetEnvironment) {
    throw new SecurityReconciliationError(
      'LEDGER_AUTH_ENVIRONMENT_MISMATCH',
      `Ledger auth environment "${doc.auth.environment}" does not match targetEnvironment "${l.targetEnvironment}".`
    );
  }
  if (l.targetBackupId !== options.expectedBackupId) {
    throw new SecurityReconciliationError(
      'LEDGER_BACKUP_ID_MISMATCH',
      `Ledger is bound to backupId "${l.targetBackupId}", not "${options.expectedBackupId}".`
    );
  }
  if (l.targetManifestSha256 !== options.expectedManifestSha256) {
    throw new SecurityReconciliationError(
      'LEDGER_MANIFEST_MISMATCH',
      'Ledger targetManifestSha256 does not match verified backup manifest digest.'
    );
  }

  const authKey = resolveAuthKey(doc.auth.authorizationKeyId, options.expectedTargetEnvironment);
  if (authKey.purpose !== 'reconciliation_authorization') {
    throw new SecurityReconciliationError(
      'INVALID_AUTHORIZATION_KEY',
      `Key "${doc.auth.authorizationKeyId}" is not authorized to verify recovery ledgers.`
    );
  }
  if (authKey.status === 'revoked') {
    throw new SecurityReconciliationError(
      'AUTH_KEY_REVOKED',
      `Authorization key "${doc.auth.authorizationKeyId}" has been revoked.`
    );
  }

  const canonical = `suvra-b10-reconciliation-ledger-v2|${JSON.stringify(stableSortJson(l))}`;
  verifyCanonicalAuthorizationSignature({
    canonicalPayload: canonical,
    auth: doc.auth,
    authKey,
    tamperErrorCode: 'LEDGER_TAMPER_DETECTED',
    invalidAuthCode: 'INVALID_LEDGER_AUTH',
  });

  if (options.antiRollbackState) {
    const consumed = options.antiRollbackState.consumedProductionLedgerIds[l.ledgerId];
    if (consumed) {
      throw new SecurityReconciliationError(
        'LEDGER_REPLAY_DETECTED',
        `Ledger "${l.ledgerId}" has already been consumed at ${consumed.consumedAtUtc}; replay rejected.`
      );
    }
    const highestPrev =
      options.antiRollbackState.highestAcceptedRevisionByEnv[options.expectedTargetEnvironment] ?? 0;
    if (l.ledgerRevision <= highestPrev) {
      throw new SecurityReconciliationError(
        'LEDGER_ROLLBACK_DETECTED',
        `Ledger revision ${l.ledgerRevision} is not strictly newer than previously accepted revision ${highestPrev} for ${options.expectedTargetEnvironment}.`
      );
    }
  }

  return l;
}

export function verifyTrustedCurrentAdminRoster(
  doc: SignedTrustedCurrentAdminRoster,
  resolveAuthKey: (authorizationKeyId: string, expectedEnv: RuntimeEnvironment) => ResolvedAuthorizationKey,
  options: {
    expectedTargetEnvironment: RuntimeEnvironment;
    nowUtc?: string;
    maxTtlMs?: number;
    maxClockSkewMs?: number;
    antiRollbackState?: ReconciliationAntiRollbackState;
  }
): TrustedCurrentAdminRosterDocument {
  if (!doc || typeof doc !== 'object' || Array.isArray(doc) || !doc.roster || !doc.auth) {
    throw new SecurityReconciliationError(
      'UNAUTHENTICATED_CURRENT_ROSTER_REJECTED',
      'Current admin roster must be cryptographically signed with trusted authorization authority.'
    );
  }
  const r = doc.roster;
  validateTrustedCurrentRosterSchema(r);

  if (
    (doc.auth.algorithm !== 'ed25519' && doc.auth.algorithm !== 'hmac-sha256') ||
    doc.auth.signerPurpose !== 'reconciliation_authorization' ||
    typeof doc.auth.authorizationKeyId !== 'string' ||
    !SAFE_ID_REGEX.test(doc.auth.authorizationKeyId) ||
    !VALID_ENVIRONMENTS.has(doc.auth.environment)
  ) {
    throw new SecurityReconciliationError(
      'UNAUTHENTICATED_CURRENT_ROSTER_REJECTED',
      'Signed current admin roster authorization metadata is invalid.'
    );
  }

  const issuedMs = parseUtcTimestampMs(r.issuedAtUtc, 'roster.issuedAtUtc');
  const expiresMs = parseUtcTimestampMs(r.expiresAtUtc, 'roster.expiresAtUtc');
  const nowMs = parseUtcTimestampMs(options.nowUtc ?? new Date().toISOString(), 'nowUtc');
  const maxTtlMs = options.maxTtlMs ?? DEFAULT_MAX_LEDGER_TTL_MS;
  const maxClockSkewMs = options.maxClockSkewMs ?? DEFAULT_MAX_CLOCK_SKEW_MS;

  if (expiresMs <= issuedMs) {
    throw new SecurityReconciliationError(
      'INVALID_ROSTER_VALIDITY_WINDOW',
      'Current roster expiresAtUtc must be strictly after issuedAtUtc.'
    );
  }
  if (expiresMs - issuedMs > maxTtlMs) {
    throw new SecurityReconciliationError(
      'ROSTER_VALIDITY_WINDOW_TOO_LONG',
      `Current roster validity period (${expiresMs - issuedMs} ms) exceeds maximum (${maxTtlMs} ms).`
    );
  }
  if (issuedMs > nowMs + maxClockSkewMs) {
    throw new SecurityReconciliationError(
      'ROSTER_FUTURE_DATED',
      'Trusted current roster issuedAtUtc exceeds approved clock skew tolerance.'
    );
  }
  if (nowMs > expiresMs) {
    throw new SecurityReconciliationError(
      'CURRENT_ROSTER_EXPIRED',
      `Trusted current roster "${r.rosterId}" expired at ${r.expiresAtUtc}.`
    );
  }

  if (r.targetEnvironment !== options.expectedTargetEnvironment) {
    throw new SecurityReconciliationError(
      'ROSTER_TARGET_ENVIRONMENT_MISMATCH',
      `Current roster targetEnvironment "${r.targetEnvironment}" does not match "${options.expectedTargetEnvironment}".`
    );
  }
  if (doc.auth.environment !== r.targetEnvironment) {
    throw new SecurityReconciliationError(
      'ROSTER_AUTH_ENVIRONMENT_MISMATCH',
      `Current roster auth environment "${doc.auth.environment}" does not match targetEnvironment "${r.targetEnvironment}".`
    );
  }

  const authKey = resolveAuthKey(doc.auth.authorizationKeyId, options.expectedTargetEnvironment);
  if (authKey.purpose !== 'reconciliation_authorization') {
    throw new SecurityReconciliationError(
      'INVALID_AUTHORIZATION_KEY',
      `Key "${doc.auth.authorizationKeyId}" is not authorized to verify current admin rosters.`
    );
  }
  if (authKey.status === 'revoked') {
    throw new SecurityReconciliationError(
      'AUTH_KEY_REVOKED',
      `Authorization key "${doc.auth.authorizationKeyId}" has been revoked.`
    );
  }

  const canonical = `suvra-b10-trusted-current-roster-v1|${JSON.stringify(stableSortJson(r))}`;
  verifyCanonicalAuthorizationSignature({
    canonicalPayload: canonical,
    auth: doc.auth,
    authKey,
    tamperErrorCode: 'ROSTER_TAMPER_DETECTED',
    invalidAuthCode: 'UNAUTHENTICATED_CURRENT_ROSTER_REJECTED',
  });

  if (options.antiRollbackState?.highestAcceptedRosterRevisionByEnv) {
    const prevRosterRev =
      options.antiRollbackState.highestAcceptedRosterRevisionByEnv[options.expectedTargetEnvironment] ?? 0;
    if (r.rosterRevision < prevRosterRev) {
      throw new SecurityReconciliationError(
        'ROSTER_ROLLBACK_DETECTED',
        `Current roster revision ${r.rosterRevision} is older than previously accepted revision ${prevRosterRev} for ${options.expectedTargetEnvironment}.`
      );
    }
  }

  return r;
}

export interface PostRestoreReconciliationReport {
  reconciledAtUtc: string;
  dataRestoredIsolated: true;
  currentLedgerVerified: boolean;
  currentRosterVerified: boolean;
  currentLedgerId?: string;
  ledgerRevision?: number;
  currentRosterId?: string;
  rosterRevision?: number;
  ledgerTargetEnvironment?: RuntimeEnvironment;
  productionActivationAllowed: boolean;
  activationBlockedReason: string | null;
  historicalActiveAdminsLockedDown: number;
  postSnapshotDeactivatedAdminsApplied: number;
  explicitlyReauthorizedAdminsCount: number;
  explicitlyReauthorizedOwnersCount: number;
  deactivatedAdminsPreserved: number;
  activeAdminsPreserved: number;
  revokedAuthorizationsPreserved: number;
  postSnapshotRevokedAuthorizationsApplied: number;
  staleCaseStudiesUnpublished: number;
  staleAiKnowledgeUnpublished: number;
  aiBackendForcedDisabled: boolean;
  expiredBudgetReservationsCount: number;
  expiredIdempotencyKeysCount: number;
  expiredUploadSessionsCount: number;
  suppressedPendingNotificationsCount: number;
  erasedDpdpEnquiriesReappliedCount: number;
  preservedLegalHoldEnquiriesCount: number;
}

export function runPostRestoreSecurityReconciliation(params: {
  restoredSqlitePath: string;
  reconciliationLedger?: SignedSecurityReconciliationLedger;
  signedCurrentAdminRoster?: SignedTrustedCurrentAdminRoster;
  resolveAuthKey?: (
    authorizationKeyId: string,
    expectedEnv: RuntimeEnvironment
  ) => ResolvedAuthorizationKey;
  expectedSourceEnvironment?: RuntimeEnvironment;
  expectedTargetEnvironment?: RuntimeEnvironment;
  expectedBackupId?: string;
  expectedManifestSha256?: string;
  antiRollbackState?: ReconciliationAntiRollbackState;
  /** @deprecated Unauthenticated arrays are strictly rejected; kept only to detect & fail closed on legacy misuse. */
  trustedCurrentAdminRoster?: TrustedAdminRosterEntry[];
  productionReauth?: boolean;
  erasedEnquiryIds?: string[];
  nowUtc?: string;
}): PostRestoreReconciliationReport {
  const nowUtc = params.nowUtc ?? new Date().toISOString();
  const targetEnv: RuntimeEnvironment = params.expectedTargetEnvironment ?? 'local';

  if (params.trustedCurrentAdminRoster !== undefined) {
    throw new SecurityReconciliationError(
      'UNAUTHENTICATED_CURRENT_ROSTER_REJECTED',
      'Unauthenticated trustedCurrentAdminRoster array rejected; production reauthorization requires a signed SignedTrustedCurrentAdminRoster.'
    );
  }

  let verifiedLedger: SecurityReconciliationLedger | undefined;
  if (params.reconciliationLedger !== undefined) {
    if (!params.resolveAuthKey) {
      throw new SecurityReconciliationError(
        'MISSING_AUTHORIZATION_RESOLVER',
        'Dedicated reconciliation AuthorizationAuthority resolver is required to verify the ledger.'
      );
    }
    if (!params.expectedBackupId || !params.expectedManifestSha256) {
      throw new SecurityReconciliationError(
        'MISSING_MANIFEST_BINDING',
        'BackupId and manifestSha256 binding are required to verify the reconciliation ledger.'
      );
    }
    verifiedLedger = verifySecurityReconciliationLedger(
      params.reconciliationLedger,
      params.resolveAuthKey,
      {
        ...(params.expectedSourceEnvironment
          ? { expectedSourceEnvironment: params.expectedSourceEnvironment }
          : {}),
        expectedTargetEnvironment: targetEnv,
        expectedBackupId: params.expectedBackupId,
        expectedManifestSha256: params.expectedManifestSha256,
        ...(params.antiRollbackState ? { antiRollbackState: params.antiRollbackState } : {}),
        nowUtc,
      }
    );
  }

  let verifiedRoster: TrustedCurrentAdminRosterDocument | undefined;
  if (params.signedCurrentAdminRoster !== undefined) {
    if (!params.resolveAuthKey) {
      throw new SecurityReconciliationError(
        'MISSING_AUTHORIZATION_RESOLVER',
        'Dedicated reconciliation AuthorizationAuthority resolver is required to verify signedCurrentAdminRoster.'
      );
    }
    verifiedRoster = verifyTrustedCurrentAdminRoster(
      params.signedCurrentAdminRoster,
      params.resolveAuthKey,
      {
        expectedTargetEnvironment: targetEnv,
        ...(params.antiRollbackState ? { antiRollbackState: params.antiRollbackState } : {}),
        nowUtc,
      }
    );
  }

  const currentLedgerVerified = Boolean(verifiedLedger);
  const currentRosterVerified = Boolean(verifiedRoster);
  const productionReauthRequested = params.productionReauth === true;

  const deactivatedAdminIds = new Set<string>(verifiedLedger?.deactivatedAdminIds ?? []);
  const deactivatedAdminEmails = new Set<string>(
    (verifiedLedger?.deactivatedAdminEmails ?? []).map((e) => e.trim().toLowerCase())
  );
  const reauthorizedAdminIds = new Set<string>(
    verifiedLedger?.explicitOwnerReauthorizedAdminIds ?? []
  );
  const approvedOwnersById = new Map(
    (verifiedLedger?.approvedOwnerIdentities ?? []).map((o) => [o.id, o])
  );
  const trustedRosterById = verifiedRoster
    ? new Map(verifiedRoster.admins.map((r) => [r.id, r]))
    : null;
  const revokedAuthIds = new Set<string>(verifiedLedger?.revokedClientAuthorizationIds ?? []);

  const db = new DatabaseSync(params.restoredSqlitePath);

  try {
    db.exec('BEGIN IMMEDIATE;');

    const allAdmins = db
      .prepare('SELECT id, verified_email, role, is_active FROM admin_identities')
      .all() as Array<{ id: string; verified_email: string; role: string; is_active: number }>;

    let historicalActiveAdminsLockedDown = 0;
    let postSnapshotDeactivatedAdminsApplied = 0;
    let explicitlyReauthorizedAdminsCount = 0;
    let explicitlyReauthorizedOwnersCount = 0;
    let deactivatedAdminsPreserved = 0;
    let rejectedReasonFromAdmins: string | null = null;

    if (currentLedgerVerified && productionReauthRequested && !trustedRosterById) {
      rejectedReasonFromAdmins = 'TRUSTED_CURRENT_ROSTER_REQUIRED';
    }

    const disableAdminStmt = db.prepare(
      `UPDATE admin_identities SET is_active = 0, updated_at = ? WHERE id = ?`
    );

    for (const admin of allAdmins) {
      const normalizedEmail = admin.verified_email.trim().toLowerCase();
      const explicitlyDeactivatedPostSnapshot =
        deactivatedAdminIds.has(admin.id) || deactivatedAdminEmails.has(normalizedEmail);

      if (admin.is_active === 0 && !explicitlyDeactivatedPostSnapshot) {
        deactivatedAdminsPreserved += 1;
      }

      if (explicitlyDeactivatedPostSnapshot) {
        if (admin.is_active !== 0) {
          disableAdminStmt.run(nowUtc, admin.id);
        }
        postSnapshotDeactivatedAdminsApplied += 1;
        continue;
      }

      const approvedOwnerRecord = approvedOwnersById.get(admin.id);
      const isListedForReauth =
        Boolean(approvedOwnerRecord) &&
        (reauthorizedAdminIds.size === 0 || reauthorizedAdminIds.has(admin.id));

      let canRemainActiveOwner = false;
      if (currentLedgerVerified && productionReauthRequested && isListedForReauth && approvedOwnerRecord) {
        if (!trustedRosterById) {
          rejectedReasonFromAdmins ??= 'TRUSTED_CURRENT_ROSTER_REQUIRED';
        } else {
          const trusted = trustedRosterById.get(admin.id);
          if (!trusted) {
            rejectedReasonFromAdmins ??= 'OWNER_NOT_IN_TRUSTED_CURRENT_ROSTER';
          } else if (trusted.environment !== targetEnv) {
            rejectedReasonFromAdmins ??= 'OWNER_ROSTER_ENVIRONMENT_MISMATCH';
          } else if (admin.role !== 'owner') {
            rejectedReasonFromAdmins ??= 'EDITOR_ONLY_RECOVERY_REJECTED';
          } else if (trusted.role !== 'owner') {
            rejectedReasonFromAdmins ??= 'HISTORICAL_ROLE_MISMATCH';
          } else if (!trusted.isActive || trusted.revoked) {
            rejectedReasonFromAdmins ??= 'OWNER_REVOKED_OR_INACTIVE_IN_CURRENT_ROSTER';
          } else if (admin.is_active !== 1) {
            rejectedReasonFromAdmins ??= 'INACTIVE_OWNER_CANNOT_AUTHORIZE_RECOVERY';
          } else if (trusted.explicitRecoveryAuthorized !== true) {
            rejectedReasonFromAdmins ??= 'EXPLICIT_RECOVERY_AUTHORIZATION_REQUIRED';
          } else if (
            approvedOwnerRecord.email.trim().toLowerCase() !== normalizedEmail ||
            trusted.email.trim().toLowerCase() !== normalizedEmail
          ) {
            rejectedReasonFromAdmins ??= 'OWNER_IDENTITY_EMAIL_MISMATCH';
          } else {
            canRemainActiveOwner = true;
          }
        }
      } else if (
        currentLedgerVerified &&
        productionReauthRequested &&
        !approvedOwnerRecord &&
        reauthorizedAdminIds.has(admin.id) &&
        admin.role !== 'owner'
      ) {
        rejectedReasonFromAdmins ??= 'EDITOR_ONLY_RECOVERY_REJECTED';
      }

      if (canRemainActiveOwner) {
        explicitlyReauthorizedAdminsCount += 1;
        explicitlyReauthorizedOwnersCount += 1;
      } else if (admin.is_active !== 0) {
        disableAdminStmt.run(nowUtc, admin.id);
        historicalActiveAdminsLockedDown += 1;
      }
    }

    if (
      currentLedgerVerified &&
      productionReauthRequested &&
      explicitlyReauthorizedOwnersCount === 0 &&
      rejectedReasonFromAdmins === null
    ) {
      if (trustedRosterById) {
        for (const entry of trustedRosterById.values()) {
          if (entry.role !== 'owner') {
            rejectedReasonFromAdmins = 'EDITOR_ONLY_RECOVERY_REJECTED';
            break;
          }
        }
      }
      if (rejectedReasonFromAdmins === null) {
        for (const reauthId of reauthorizedAdminIds) {
          if (deactivatedAdminIds.has(reauthId)) continue;
          const matched = allAdmins.find((a) => a.id === reauthId);
          if (matched && matched.role !== 'owner') {
            rejectedReasonFromAdmins = 'EDITOR_ONLY_RECOVERY_REJECTED';
            break;
          }
        }
      }
    }

    let postSnapshotRevokedAuthorizationsApplied = 0;
    if (revokedAuthIds.size > 0) {
      const revokeCaStmt = db.prepare(
        `UPDATE client_authorizations
         SET verification_status = 'revoked',
             revoked_at = COALESCE(revoked_at, ?),
             revoked_by_actor = COALESCE(revoked_by_actor, 'post_restore_reconcile'),
             revocation_reason = COALESCE(revocation_reason, 'Revoked per authenticated post-snapshot security ledger'),
             updated_at = ?
         WHERE id = ? AND verification_status != 'revoked'`
      );
      for (const caId of revokedAuthIds) {
        const res = revokeCaStmt.run(nowUtc, nowUtc, caId);
        postSnapshotRevokedAuthorizationsApplied += Number(res.changes ?? 0);
      }
    }

    const revokedAuthCount = (
      db
        .prepare(
          `SELECT COUNT(*) AS cnt FROM client_authorizations WHERE verification_status IN ('revoked', 'expired')`
        )
        .get() as { cnt: number }
    ).cnt;

    const badCaseStudies = currentLedgerVerified
      ? (db
          .prepare(
            `SELECT cs.id
             FROM cms_case_studies cs
             LEFT JOIN cms_case_study_revisions rev ON rev.id = cs.published_revision_id
             LEFT JOIN client_authorizations ca ON ca.id = rev.client_authorization_id
             WHERE cs.status = 'published'
               AND cs.project_classification = 'authorized_client_project'
               AND (
                 ca.id IS NULL
                 OR ca.verification_status != 'verified'
                 OR (ca.expires_at IS NOT NULL AND ca.expires_at <= ?)
               )`
          )
          .all(nowUtc) as Array<{ id: string }>)
      : (db
          .prepare(
            `SELECT id
             FROM cms_case_studies
             WHERE status = 'published'
               AND project_classification = 'authorized_client_project'`
          )
          .all() as Array<{ id: string }>);

    if (badCaseStudies.length > 0) {
      const unpubStmt = db.prepare(
        `UPDATE cms_case_studies
         SET status = 'unpublished', unpublished_at = ?, updated_at = ?, updated_by_actor = 'post_restore_reconcile'
         WHERE id = ?`
      );
      for (const row of badCaseStudies) {
        unpubStmt.run(nowUtc, nowUtc, row.id);
      }
    }

    const badKnowledge = currentLedgerVerified
      ? (db
          .prepare(
            `SELECT k.id
             FROM ai_knowledge_entries k
             LEFT JOIN client_authorizations ca ON ca.id = k.client_authorization_id
             LEFT JOIN cms_case_studies cs ON (k.source_type = 'cms_case_study' AND cs.id = k.source_id)
             WHERE k.status = 'published'
               AND (
                 (k.client_authorization_id IS NOT NULL AND (ca.id IS NULL OR ca.verification_status != 'verified' OR (ca.expires_at IS NOT NULL AND ca.expires_at <= ?)))
                 OR (k.source_type = 'client_authorization' AND (ca.id IS NULL OR ca.verification_status != 'verified'))
                 OR (k.source_type = 'cms_case_study' AND (cs.id IS NULL OR cs.status != 'published'))
               )`
          )
          .all(nowUtc) as Array<{ id: string }>)
      : (db
          .prepare(
            `SELECT id
             FROM ai_knowledge_entries
             WHERE status = 'published'
               AND (client_authorization_id IS NOT NULL OR source_type IN ('client_authorization', 'cms_case_study'))`
          )
          .all() as Array<{ id: string }>);

    if (badKnowledge.length > 0) {
      const unpubKbStmt = db.prepare(
        `UPDATE ai_knowledge_entries
         SET status = 'unpublished', unpublished_at = ?, updated_at = ?, updated_by_actor = 'post_restore_reconcile'
         WHERE id = ?`
      );
      for (const row of badKnowledge) {
        unpubKbStmt.run(nowUtc, nowUtc, row.id);
      }
    }

    db.prepare(
      `UPDATE assistant_config
       SET ai_backend_enabled = 0, updated_at = ?, updated_by_actor = 'post_restore_reconcile'
       WHERE id = 'default' AND ai_backend_enabled != 0`
    ).run(nowUtc);

    const budgetResUpdate = db
      .prepare(
        `UPDATE assistant_budget_reservations
         SET status = 'expired_reclaimed', settled_at = COALESCE(settled_at, ?), lease_released_at = COALESCE(lease_released_at, ?)
         WHERE status = 'reserved'`
      )
      .run(nowUtc, nowUtc);

    const idempUpdate = db
      .prepare(
        `UPDATE idempotency_keys
         SET status = 'failed', response_ref = 'post_restore_reconciled'
         WHERE status = 'in_progress'`
      )
      .run();

    const uploadSessUpdate = db
      .prepare(
        `UPDATE media_upload_sessions
         SET upload_status = 'expired', failure_code = 'post_restore_reconciled', updated_at = ?
         WHERE upload_status IN ('initiated', 'uploaded_quarantine')`
      )
      .run(nowUtc);

    const notifUpdate = db
      .prepare(
        `UPDATE enquiry_notifications
         SET status = 'skipped', last_error_code = 'post_restore_reconciled', next_retry_at = NULL, updated_at = ?
         WHERE status = 'pending'`
      )
      .run(nowUtc);

    let erasedCount = 0;
    const erasureTargets = new Set<string>([
      ...(params.erasedEnquiryIds ?? []),
      ...(verifiedLedger?.erasedEnquiryIds ?? []),
    ]);
    const markedForDeletion = db
      .prepare(`SELECT id FROM enquiries WHERE deletion_requested_at IS NOT NULL`)
      .all() as Array<{ id: string }>;
    for (const r of markedForDeletion) {
      erasureTargets.add(r.id);
    }

    let preservedLegalHoldEnquiriesCount = 0;
    if (erasureTargets.size > 0) {
      const checkHoldStmt = db.prepare(`SELECT legal_hold FROM enquiries WHERE id = ?`);
      const eraseStmt = db.prepare(
        `UPDATE enquiries
         SET full_name = 'REDACTED',
             email = 'redacted@erased.invalid',
             phone = NULL,
             company_name = NULL,
             project_description = NULL,
             internal_notes = NULL,
             ip_hash = NULL,
             status = 'archived',
             deletion_requested_at = COALESCE(deletion_requested_at, ?),
             updated_at = ?
         WHERE id = ? AND legal_hold = 0 AND email != 'redacted@erased.invalid'`
      );
      for (const id of erasureTargets) {
        const existingRow = checkHoldStmt.get(id) as { legal_hold: number } | undefined;
        if (existingRow && existingRow.legal_hold !== 0) {
          preservedLegalHoldEnquiriesCount += 1;
          continue;
        }
        const res = eraseStmt.run(nowUtc, nowUtc, id);
        erasedCount += Number(res.changes ?? 0);
      }
    }

    const activeOwnerCountAfter = (
      db
        .prepare(`SELECT COUNT(*) AS cnt FROM admin_identities WHERE is_active = 1 AND role = 'owner'`)
        .get() as { cnt: number }
    ).cnt;
    const activeCountAfter = (
      db
        .prepare(`SELECT COUNT(*) AS cnt FROM admin_identities WHERE is_active = 1`)
        .get() as { cnt: number }
    ).cnt;

    let activationBlockedReason: string | null = null;
    if (!currentLedgerVerified) {
      activationBlockedReason = 'CURRENT_RECONCILIATION_LEDGER_UNAVAILABLE';
    } else if (!productionReauthRequested) {
      activationBlockedReason = 'OWNER_PRODUCTION_REAUTH_REQUIRED';
    } else if (!currentRosterVerified) {
      activationBlockedReason = rejectedReasonFromAdmins ?? 'TRUSTED_CURRENT_ROSTER_REQUIRED';
    } else if (explicitlyReauthorizedOwnersCount === 0 || Number(activeOwnerCountAfter ?? 0) === 0) {
      activationBlockedReason = rejectedReasonFromAdmins ?? 'NO_ACTIVE_REAUTHORIZED_OWNER';
    }
    const productionActivationAllowed = activationBlockedReason === null;

    const report: PostRestoreReconciliationReport = {
      reconciledAtUtc: nowUtc,
      dataRestoredIsolated: true,
      currentLedgerVerified,
      currentRosterVerified,
      ...(verifiedLedger ? { currentLedgerId: verifiedLedger.ledgerId } : {}),
      ...(verifiedLedger ? { ledgerRevision: verifiedLedger.ledgerRevision } : {}),
      ...(verifiedRoster ? { currentRosterId: verifiedRoster.rosterId } : {}),
      ...(verifiedRoster ? { rosterRevision: verifiedRoster.rosterRevision } : {}),
      ...(verifiedLedger ? { ledgerTargetEnvironment: verifiedLedger.targetEnvironment } : {}),
      productionActivationAllowed,
      activationBlockedReason,
      historicalActiveAdminsLockedDown,
      postSnapshotDeactivatedAdminsApplied,
      explicitlyReauthorizedAdminsCount,
      explicitlyReauthorizedOwnersCount,
      deactivatedAdminsPreserved,
      activeAdminsPreserved: Number(activeCountAfter ?? 0),
      revokedAuthorizationsPreserved: revokedAuthCount,
      postSnapshotRevokedAuthorizationsApplied,
      staleCaseStudiesUnpublished: badCaseStudies.length,
      staleAiKnowledgeUnpublished: badKnowledge.length,
      aiBackendForcedDisabled: true,
      expiredBudgetReservationsCount: Number(budgetResUpdate.changes ?? 0),
      expiredIdempotencyKeysCount: Number(idempUpdate.changes ?? 0),
      expiredUploadSessionsCount: Number(uploadSessUpdate.changes ?? 0),
      suppressedPendingNotificationsCount: Number(notifUpdate.changes ?? 0),
      erasedDpdpEnquiriesReappliedCount: erasedCount,
      preservedLegalHoldEnquiriesCount,
    };

    db.prepare(
      `INSERT INTO audit_logs (
        id, request_id, event_category, event_type, actor_identity_id,
        actor_email_masked, actor_role, target_category, target_id,
        outcome, reason_code, ip_hash_prefix, metadata_json, created_at
      ) VALUES (?, ?, 'security', 'SECURITY_STATUS_INSPECTED', NULL, NULL, 'owner', 'database', 'restored_db', 'allow', 'POST_RESTORE_RECONCILED', NULL, ?, ?)`
    ).run(
      crypto.randomUUID(),
      crypto.randomUUID(),
      JSON.stringify(report),
      nowUtc
    );

    db.exec('COMMIT;');
    return report;
  } catch (err) {
    try {
      db.exec('ROLLBACK;');
    } catch {
      // Ignore rollback errors
    }
    throw err;
  } finally {
    db.close();
  }
}
