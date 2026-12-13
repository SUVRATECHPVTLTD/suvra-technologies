import crypto from 'node:crypto';
import {
  INTERNAL_MONTHLY_REQUEST_CEILING,
  INTERNAL_OCI_STORAGE_CEILING_BYTES,
  STORAGE_CRITICAL_RATIO,
  STORAGE_WARNING_RATIO,
} from './config';
import type { ResolvedAuthorizationKey } from './keyManager';
import {
  getMonthlyRequestsUsed,
  getRequestsDispatchedSince,
  getStorageBytesReservedSince,
  OperationalStateError,
  type ExecutionTimeRequestGuardContext,
  type ExecutionTimeStorageGuardContext,
  type ExtendedBackupOperationalState,
} from './state';
import type {
  BackupConfig,
  BackupOperationScope,
  BillableProvider,
  RemoteProviderUsageEvidence,
  RuntimeEnvironment,
  SignedRemoteProviderUsageEvidence,
} from './types';

export const MAX_PROVIDER_USAGE_EVIDENCE_VALIDITY_MS = 6 * 60 * 60 * 1000; // 6 hours
export const PROVIDER_EVIDENCE_CLOCK_SKEW_MS = 60 * 1000;
export const POST_CAPTURE_CONSUMER_UNCERTAINTY_NOTE =
  'Account-wide usage evidence establishes provider consumption only at capturedAtUtc plus conservative local post-capture reservations; concurrent external account consumers after capturedAtUtc cannot be observed locally and zero billing cannot be guaranteed without provider-enforced billing quotas.';

const VALID_OPERATION_SCOPES: ReadonlySet<BackupOperationScope> = new Set([
  'preflight',
  'backup',
  'verify',
  'restore',
  'prune',
]);
const SAFE_ID_REGEX = /^[a-zA-Z0-9._:@-]{1,128}$/;

export class ProviderEvidenceError extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.name = 'ProviderEvidenceError';
    this.code = code;
  }
}

export interface PreflightEstimate {
  estimatedNewUploadBytes: number;
  estimatedObjectCount: number;
  estimatedApiRequests: number;
  worstCaseNoDedupeUploadBytes?: number;
}

export interface PreflightDecision {
  allowed: boolean;
  reasonCode?: string;
  reasonMessage?: string;
  storageUsageSource: 'local_vault' | 'authenticated_remote_account' | 'remote_unverified';
  currentStorageBytes: number;
  projectedStorageBytes: number;
  postCaptureReservedBytes: number;
  maxStorageBytes: number;
  storageUtilizationRatio: number;
  warning70Triggered: boolean;
  critical90Triggered: boolean;
  currentMonthlyRequests: number;
  projectedMonthlyRequests: number;
  postCaptureReservedRequests: number;
  maxMonthlyRequests: number;
  estimatedRunBytes: number;
  maxRunBytes: number;
  estimatedObjectCount: number;
  maxObjectsPerRun: number;
  providerBreakdown?: RemoteProviderUsageEvidence['providerBreakdown'];
  postCaptureConsumerUncertaintyNotice?: string;
}

export interface RemoteAuthorizationDecision {
  allowed: boolean;
  reasonCode?: string;
  reasonMessage?: string;
  evidenceId?: string;
  accountWideStorageBytesUsed?: number;
  accountWideMonthlyRequestsUsed?: number;
  postCaptureStorageBytesReserved?: number;
  postCaptureRequestsDispatched?: number;
  effectiveAccountStorageBytesUsed?: number;
  effectiveAccountMonthlyRequestsUsed?: number;
  projectedAccountStorageBytes?: number;
  projectedAccountMonthlyRequests?: number;
  effectiveStorageCeiling?: number;
  effectiveRequestCeiling?: number;
  providerBreakdown?: RemoteProviderUsageEvidence['providerBreakdown'];
  postCaptureConsumerUncertaintyNotice?: string;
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

function isValidNonNegativeFinite(val: unknown): val is number {
  return typeof val === 'number' && Number.isFinite(val) && val >= 0;
}

function parseIsoUtcMs(iso: unknown): number | null {
  if (typeof iso !== 'string' || !iso.endsWith('Z')) return null;
  const ms = Date.parse(iso);
  return Number.isFinite(ms) ? ms : null;
}

function isSignedUsageEnvelope(
  input: SignedRemoteProviderUsageEvidence | RemoteProviderUsageEvidence
): input is SignedRemoteProviderUsageEvidence {
  return (
    typeof input === 'object' &&
    input !== null &&
    'evidence' in input &&
    'auth' in input &&
    typeof (input as SignedRemoteProviderUsageEvidence).evidence === 'object'
  );
}

export function signRemoteProviderUsageEvidence(
  evidence: RemoteProviderUsageEvidence,
  authKey: ResolvedAuthorizationKey
): SignedRemoteProviderUsageEvidence {
  if (authKey.purpose !== 'provider_usage_evidence') {
    throw new ProviderEvidenceError(
      'INVALID_AUTH_KEY_PURPOSE',
      `Signing provider usage evidence requires purpose "provider_usage_evidence", got "${authKey.purpose}".`
    );
  }
  if (authKey.status !== 'active' || !authKey.canSign) {
    throw new ProviderEvidenceError(
      'SIGNING_CAPABILITY_UNAVAILABLE',
      `Authorization key "${authKey.authorizationKeyId}" cannot sign provider usage evidence.`
    );
  }
  const canonical = `suvra-b10-provider-usage-evidence-v2|${JSON.stringify(stableSortJson(evidence))}`;
  let signatureHex: string;
  if (authKey.algorithm === 'ed25519') {
    if (!authKey.privateKeyPem) {
      throw new ProviderEvidenceError('SIGNING_CAPABILITY_UNAVAILABLE', 'Ed25519 private key missing.');
    }
    signatureHex = crypto.sign(null, Buffer.from(canonical, 'utf8'), authKey.privateKeyPem).toString('hex');
  } else {
    if (!authKey.hmacKey) {
      throw new ProviderEvidenceError('SIGNING_CAPABILITY_UNAVAILABLE', 'HMAC signing key missing.');
    }
    signatureHex = crypto.createHmac('sha256', authKey.hmacKey).update(canonical, 'utf8').digest('hex');
  }

  return {
    evidence,
    auth: {
      algorithm: authKey.algorithm,
      authorizationKeyId: authKey.authorizationKeyId,
      signerPurpose: 'provider_usage_evidence',
      environment: authKey.environment,
      signatureHex,
    },
  };
}

export function verifySignedRemoteProviderUsageEvidence(params: {
  input: SignedRemoteProviderUsageEvidence | RemoteProviderUsageEvidence;
  resolveUsageAuthKey?: (
    authorizationKeyId: string,
    expectedEnvironment: RuntimeEnvironment
  ) => ResolvedAuthorizationKey;
  expectedEnvironment?: RuntimeEnvironment;
}): RemoteProviderUsageEvidence {
  if (!isSignedUsageEnvelope(params.input)) {
    throw new ProviderEvidenceError(
      'REMOTE_PROVIDER_EVIDENCE_UNAUTHENTICATED',
      'Unauthenticated self-declared provider usage JSON rejected; require signed SignedRemoteProviderUsageEvidence.'
    );
  }

  const doc = params.input;
  const auth = doc.auth;
  if (
    !auth ||
    typeof auth !== 'object' ||
    (auth.algorithm !== 'ed25519' && auth.algorithm !== 'hmac-sha256') ||
    auth.signerPurpose !== 'provider_usage_evidence' ||
    typeof auth.authorizationKeyId !== 'string' ||
    !SAFE_ID_REGEX.test(auth.authorizationKeyId) ||
    (auth.environment !== 'local' && auth.environment !== 'staging' && auth.environment !== 'production')
  ) {
    throw new ProviderEvidenceError(
      'REMOTE_PROVIDER_EVIDENCE_INVALID_AUTH',
      'Signed provider usage evidence has invalid authorization metadata.'
    );
  }

  if (params.expectedEnvironment && auth.environment !== params.expectedEnvironment) {
    throw new ProviderEvidenceError(
      'PROVIDER_USAGE_ENVIRONMENT_MISMATCH',
      `Provider usage evidence signed for "${auth.environment}", expected "${params.expectedEnvironment}".`
    );
  }

  if (!params.resolveUsageAuthKey) {
    throw new ProviderEvidenceError(
      'MISSING_AUTHORIZATION_RESOLVER',
      'Verification-only provider usage AuthorizationAuthority resolver is required.'
    );
  }

  const authKey = params.resolveUsageAuthKey(auth.authorizationKeyId, auth.environment);
  if (authKey.purpose !== 'provider_usage_evidence') {
    throw new ProviderEvidenceError(
      'INVALID_AUTH_KEY_PURPOSE',
      `Key "${auth.authorizationKeyId}" has purpose "${authKey.purpose}", expected "provider_usage_evidence".`
    );
  }
  if (authKey.status === 'revoked') {
    throw new ProviderEvidenceError(
      'AUTH_KEY_REVOKED',
      `Provider usage verification key "${auth.authorizationKeyId}" has been revoked.`
    );
  }
  if (auth.algorithm !== authKey.algorithm) {
    throw new ProviderEvidenceError(
      'REMOTE_PROVIDER_EVIDENCE_INVALID_AUTH',
      'Provider usage evidence algorithm mismatch with trusted authority key.'
    );
  }

  const canonical = `suvra-b10-provider-usage-evidence-v2|${JSON.stringify(stableSortJson(doc.evidence))}`;
  if (authKey.algorithm === 'ed25519') {
    if (typeof auth.signatureHex !== 'string' || !/^[a-f0-9]{128}$/.test(auth.signatureHex) || !authKey.publicKeyPem) {
      throw new ProviderEvidenceError(
        'REMOTE_PROVIDER_EVIDENCE_INVALID_AUTH',
        'Malformed Ed25519 signature on provider usage evidence.'
      );
    }
    const ok = crypto.verify(
      null,
      Buffer.from(canonical, 'utf8'),
      authKey.publicKeyPem,
      Buffer.from(auth.signatureHex, 'hex')
    );
    if (!ok) {
      throw new ProviderEvidenceError(
        'REMOTE_PROVIDER_EVIDENCE_INVALID_SIGNATURE',
        'Ed25519 signature verification failed on provider usage evidence.'
      );
    }
  } else {
    if (typeof auth.signatureHex !== 'string' || !/^[a-f0-9]{64}$/.test(auth.signatureHex) || !authKey.hmacKey) {
      throw new ProviderEvidenceError(
        'REMOTE_PROVIDER_EVIDENCE_INVALID_AUTH',
        'Malformed HMAC-SHA256 signature on provider usage evidence.'
      );
    }
    const expected = crypto.createHmac('sha256', authKey.hmacKey).update(canonical, 'utf8').digest('hex');
    const a = Buffer.from(auth.signatureHex, 'hex');
    const b = Buffer.from(expected, 'hex');
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
      throw new ProviderEvidenceError(
        'REMOTE_PROVIDER_EVIDENCE_INVALID_SIGNATURE',
        'HMAC-SHA256 signature verification failed on provider usage evidence.'
      );
    }
  }

  return doc.evidence;
}

function validateProviderBreakdown(
  evidence: RemoteProviderUsageEvidence
): { valid: true } | { valid: false; code: string; message: string } {
  const bd = evidence.providerBreakdown;
  if (!bd || typeof bd !== 'object') {
    return { valid: true };
  }
  let sumMonthlyReqs = 0;
  if (bd.cloudflare_d1 !== undefined) {
    if (
      !bd.cloudflare_d1 ||
      !isValidNonNegativeFinite(bd.cloudflare_d1.monthlyRequestsUsed) ||
      !isValidNonNegativeFinite(bd.cloudflare_d1.monthlyAllowance)
    ) {
      return {
        valid: false,
        code: 'INVALID_COST_ESTIMATE',
        message: 'providerBreakdown.cloudflare_d1 contains invalid numbers.',
      };
    }
    sumMonthlyReqs += bd.cloudflare_d1.monthlyRequestsUsed;
  }
  if (bd.cloudflare_r2 !== undefined) {
    if (
      !bd.cloudflare_r2 ||
      !isValidNonNegativeFinite(bd.cloudflare_r2.storageBytesUsed) ||
      !isValidNonNegativeFinite(bd.cloudflare_r2.monthlyRequestsUsed) ||
      !isValidNonNegativeFinite(bd.cloudflare_r2.monthlyAllowance)
    ) {
      return {
        valid: false,
        code: 'INVALID_COST_ESTIMATE',
        message: 'providerBreakdown.cloudflare_r2 contains invalid numbers.',
      };
    }
    sumMonthlyReqs += bd.cloudflare_r2.monthlyRequestsUsed;
  }
  if (bd.oci !== undefined) {
    if (
      !bd.oci ||
      !isValidNonNegativeFinite(bd.oci.storageBytesUsed) ||
      !isValidNonNegativeFinite(bd.oci.monthlyRequestsUsed) ||
      !isValidNonNegativeFinite(bd.oci.storageAllowanceBytes) ||
      !isValidNonNegativeFinite(bd.oci.monthlyAllowance)
    ) {
      return {
        valid: false,
        code: 'INVALID_COST_ESTIMATE',
        message: 'providerBreakdown.oci contains invalid numbers.',
      };
    }
    sumMonthlyReqs += bd.oci.monthlyRequestsUsed;
    if (bd.oci.storageBytesUsed > evidence.accountWideStorageBytesUsed) {
      return {
        valid: false,
        code: 'INVALID_COST_ESTIMATE',
        message: 'OCI storageBytesUsed exceeds reported accountWideStorageBytesUsed.',
      };
    }
  }
  if (sumMonthlyReqs > evidence.accountWideMonthlyRequestsUsed) {
    return {
      valid: false,
      code: 'INVALID_COST_ESTIMATE',
      message: 'Provider breakdown request sum exceeds reported accountWideMonthlyRequestsUsed.',
    };
  }
  return { valid: true };
}

export function validateRemoteProviderAuthorization(params: {
  config: BackupConfig;
  state: ExtendedBackupOperationalState;
  projectedRunBytes?: number;
  projectedRunRequests?: number;
  remoteProviderUsageEvidence?: SignedRemoteProviderUsageEvidence | RemoteProviderUsageEvidence;
  resolveUsageAuthKey?: (
    authorizationKeyId: string,
    expectedEnvironment: RuntimeEnvironment
  ) => ResolvedAuthorizationKey;
  expectedUsageEnvironment?: RuntimeEnvironment;
  requireProviderEvidence?: boolean;
  operation?: BackupOperationScope;
  billableProviderForRequest?: BillableProvider;
  isExecutionTimeExact?: boolean;
  enforceCritical90Block?: boolean;
  nowIso?: string;
}): RemoteAuthorizationDecision {
  const { config, state } = params;
  const requireEvidence =
    params.requireProviderEvidence ??
    (config.mode === 'remote' || params.remoteProviderUsageEvidence !== undefined);

  if (!requireEvidence) {
    return { allowed: true };
  }

  if (config.mode === 'remote' && !config.remoteEnabled) {
    return {
      allowed: false,
      reasonCode: 'REMOTE_ACTIVATION_DISABLED',
      reasonMessage: 'Remote backup operations are disabled until BACKUP_REMOTE_ENABLED=true and owner-approved.',
    };
  }

  const rawInput = params.remoteProviderUsageEvidence;
  if (!rawInput) {
    return {
      allowed: false,
      reasonCode: 'REMOTE_PROVIDER_EVIDENCE_MISSING',
      reasonMessage:
        'Fail closed: operation requires current cryptographically signed account-wide RemoteProviderUsageEvidence.',
    };
  }

  const expectedEnv: RuntimeEnvironment | undefined =
    params.expectedUsageEnvironment ?? (config.mode === 'remote' ? 'production' : undefined);

  let evidence: RemoteProviderUsageEvidence;
  try {
    evidence = verifySignedRemoteProviderUsageEvidence({
      input: rawInput,
      ...(params.resolveUsageAuthKey ? { resolveUsageAuthKey: params.resolveUsageAuthKey } : {}),
      ...(expectedEnv ? { expectedEnvironment: expectedEnv } : {}),
    });
  } catch (err) {
    const code = (err as { code?: string }).code ?? 'REMOTE_PROVIDER_EVIDENCE_INVALID_AUTH';
    return {
      allowed: false,
      reasonCode: code,
      reasonMessage: (err as Error).message,
    };
  }

  if (evidence.evidenceFormatVersion !== '2.0.0') {
    return {
      allowed: false,
      reasonCode: 'REMOTE_PROVIDER_EVIDENCE_INVALID',
      reasonMessage: 'RemoteProviderUsageEvidence format version must be "2.0.0".',
    };
  }

  if (typeof evidence.evidenceId !== 'string' || !SAFE_ID_REGEX.test(evidence.evidenceId)) {
    return {
      allowed: false,
      reasonCode: 'REMOTE_PROVIDER_EVIDENCE_INVALID',
      reasonMessage: 'RemoteProviderUsageEvidence requires a valid evidenceId.',
    };
  }

  if (!evidence.alwaysFreeEligibleVerified) {
    return {
      allowed: false,
      reasonCode: 'PROVIDER_ELIGIBILITY_UNVERIFIED',
      reasonMessage: 'Provider Always Free account eligibility is not verified.',
    };
  }

  if (!evidence.explicitRemoteActivationApproved) {
    return {
      allowed: false,
      reasonCode: 'REMOTE_ACTIVATION_NOT_APPROVED',
      reasonMessage: 'Explicit owner remote activation approval is missing from provider usage evidence.',
    };
  }

  const expectedProvider = config.storageProvider === 'oci' ? 'oci' : 'cloudflare';
  if (evidence.provider !== expectedProvider) {
    return {
      allowed: false,
      reasonCode: 'PROVIDER_EVIDENCE_MISMATCH',
      reasonMessage: `Provider evidence is for "${evidence.provider}", expected "${expectedProvider}".`,
    };
  }

  if (typeof evidence.accountId !== 'string' || !evidence.accountId.trim()) {
    return {
      allowed: false,
      reasonCode: 'ACCOUNT_IDENTITY_MISMATCH',
      reasonMessage: 'Provider usage evidence is missing a valid accountId.',
    };
  }
  if (expectedProvider === 'oci' && config.ociAccountId && evidence.accountId !== config.ociAccountId) {
    return {
      allowed: false,
      reasonCode: 'ACCOUNT_IDENTITY_MISMATCH',
      reasonMessage: `Provider usage evidence accountId "${evidence.accountId}" does not match configured OCI tenancy "${config.ociAccountId}".`,
    };
  }
  if (
    expectedProvider === 'cloudflare' &&
    config.cloudflareAccountId &&
    evidence.accountId !== config.cloudflareAccountId
  ) {
    return {
      allowed: false,
      reasonCode: 'ACCOUNT_IDENTITY_MISMATCH',
      reasonMessage: `Provider usage evidence accountId "${evidence.accountId}" does not match configured Cloudflare account "${config.cloudflareAccountId}".`,
    };
  }

  if (config.storageProvider === 'oci') {
    if (config.ociRegion && evidence.region !== config.ociRegion) {
      return {
        allowed: false,
        reasonCode: 'REGION_IDENTITY_MISMATCH',
        reasonMessage: `Provider usage evidence region "${String(evidence.region)}" does not match configured OCI region "${config.ociRegion}".`,
      };
    }
    if (config.ociNamespace && evidence.namespace !== config.ociNamespace) {
      return {
        allowed: false,
        reasonCode: 'NAMESPACE_IDENTITY_MISMATCH',
        reasonMessage: `Provider usage evidence namespace "${String(evidence.namespace)}" does not match configured OCI namespace "${config.ociNamespace}".`,
      };
    }
  }

  if (
    typeof evidence.destinationIdentity !== 'string' ||
    !evidence.destinationIdentity.trim() ||
    (config.storageProvider === 'oci' &&
      config.ociBucket &&
      evidence.destinationIdentity !== config.ociBucket)
  ) {
    return {
      allowed: false,
      reasonCode: 'DESTINATION_IDENTITY_MISMATCH',
      reasonMessage: 'Provider usage evidence destination identity does not match configured backup bucket.',
    };
  }

  // Verify source identities whenever Cloudflare sources are configured
  const requiresSourceBindings = Boolean(
    config.cloudflareAccountId ||
      config.cloudflareD1DatabaseId ||
      config.r2PublicBucket ||
      config.r2PrivateBucket
  );
  if (requiresSourceBindings) {
    const src = evidence.sourceIdentities;
    if (!src || typeof src !== 'object') {
      return {
        allowed: false,
        reasonCode: 'SOURCE_IDENTITY_MISMATCH',
        reasonMessage: 'Provider usage evidence is missing required sourceIdentities bindings.',
      };
    }
    if (config.cloudflareAccountId && src.cloudflareAccountId !== config.cloudflareAccountId) {
      return {
        allowed: false,
        reasonCode: 'SOURCE_IDENTITY_MISMATCH',
        reasonMessage: 'Provider usage evidence Cloudflare account binding mismatch.',
      };
    }
    if (config.cloudflareD1DatabaseId && src.d1DatabaseId !== config.cloudflareD1DatabaseId) {
      return {
        allowed: false,
        reasonCode: 'SOURCE_IDENTITY_MISMATCH',
        reasonMessage: 'Provider usage evidence D1 database binding mismatch.',
      };
    }
    if (config.r2PublicBucket && src.r2PublicBucket !== config.r2PublicBucket) {
      return {
        allowed: false,
        reasonCode: 'SOURCE_IDENTITY_MISMATCH',
        reasonMessage: 'Provider usage evidence R2 public bucket binding mismatch.',
      };
    }
    if (config.r2PrivateBucket && src.r2PrivateBucket !== config.r2PrivateBucket) {
      return {
        allowed: false,
        reasonCode: 'SOURCE_IDENTITY_MISMATCH',
        reasonMessage: 'Provider usage evidence R2 private bucket binding mismatch.',
      };
    }
  }

  // Validate authorized operation scope
  if (
    !Array.isArray(evidence.allowedOperations) ||
    evidence.allowedOperations.length === 0 ||
    evidence.allowedOperations.some((op) => !VALID_OPERATION_SCOPES.has(op))
  ) {
    return {
      allowed: false,
      reasonCode: 'UNAUTHORIZED_OPERATION_SCOPE',
      reasonMessage: 'Provider usage evidence must specify a valid non-empty allowedOperations scope list.',
    };
  }
  if (params.operation && !evidence.allowedOperations.includes(params.operation)) {
    return {
      allowed: false,
      reasonCode: 'UNAUTHORIZED_OPERATION_SCOPE',
      reasonMessage: `Operation "${params.operation}" is not authorized in provider usage evidence scope.`,
    };
  }

  const nowIso = params.nowIso ?? new Date().toISOString();
  const nowMs = Date.parse(nowIso);
  const capturedMs = parseIsoUtcMs(evidence.capturedAtUtc);
  const expiresMs = parseIsoUtcMs(evidence.expiresAtUtc);
  if (!Number.isFinite(nowMs) || capturedMs === null || expiresMs === null || expiresMs <= capturedMs) {
    return {
      allowed: false,
      reasonCode: 'REMOTE_PROVIDER_EVIDENCE_INVALID_TIMESTAMPS',
      reasonMessage: 'RemoteProviderUsageEvidence timestamps are invalid.',
    };
  }
  if (expiresMs - capturedMs > MAX_PROVIDER_USAGE_EVIDENCE_VALIDITY_MS) {
    return {
      allowed: false,
      reasonCode: 'REMOTE_PROVIDER_EVIDENCE_VALIDITY_TOO_LONG',
      reasonMessage: `Provider usage evidence validity (${expiresMs - capturedMs} ms) exceeds maximum (${MAX_PROVIDER_USAGE_EVIDENCE_VALIDITY_MS} ms).`,
    };
  }
  if (capturedMs > nowMs + PROVIDER_EVIDENCE_CLOCK_SKEW_MS) {
    return {
      allowed: false,
      reasonCode: 'REMOTE_PROVIDER_EVIDENCE_FUTURE_DATED',
      reasonMessage: 'RemoteProviderUsageEvidence capturedAtUtc exceeds allowed clock skew.',
    };
  }
  if (nowMs > expiresMs) {
    return {
      allowed: false,
      reasonCode: 'REMOTE_PROVIDER_EVIDENCE_EXPIRED',
      reasonMessage: 'RemoteProviderUsageEvidence has expired; refresh account usage telemetry before continuing.',
    };
  }

  if (
    !isValidNonNegativeFinite(evidence.accountWideStorageBytesUsed) ||
    !isValidNonNegativeFinite(evidence.accountWideMonthlyRequestsUsed) ||
    !isValidNonNegativeFinite(evidence.accountStorageAllowanceBytes) ||
    !isValidNonNegativeFinite(evidence.accountMonthlyRequestAllowance)
  ) {
    return {
      allowed: false,
      reasonCode: 'INVALID_COST_ESTIMATE',
      reasonMessage: 'RemoteProviderUsageEvidence contains non-finite or negative capacity numbers.',
    };
  }

  const bdValid = validateProviderBreakdown(evidence);
  if (!bdValid.valid) {
    return {
      allowed: false,
      reasonCode: bdValid.code,
      reasonMessage: bdValid.message,
    };
  }

  const projectedRunBytes = params.projectedRunBytes ?? 0;
  const projectedRunRequests = params.projectedRunRequests ?? 3;
  if (!isValidNonNegativeFinite(projectedRunBytes) || !isValidNonNegativeFinite(projectedRunRequests)) {
    return {
      allowed: false,
      reasonCode: 'INVALID_COST_ESTIMATE',
      reasonMessage: 'Projected remote operation cost numbers are invalid.',
    };
  }

  // Conservative post-capture accounting (never assume Math.max(local, provider) accounts for post-capture dispatches)
  const postCaptureRequestsDispatched = getRequestsDispatchedSince(state, evidence.capturedAtUtc, nowIso);
  const postCaptureStorageBytesReserved = getStorageBytesReservedSince(
    state,
    evidence.capturedAtUtc,
    nowIso,
    'oci'
  );
  const localMonthlyRequests = getMonthlyRequestsUsed(state, nowIso);

  const effectiveAccountStorageBytesUsed =
    evidence.accountWideStorageBytesUsed + postCaptureStorageBytesReserved;
  const effectiveAccountMonthlyRequestsUsed = Math.max(
    localMonthlyRequests,
    evidence.accountWideMonthlyRequestsUsed + postCaptureRequestsDispatched
  );

  const conservativeRunBytes = params.isExecutionTimeExact
    ? Math.ceil(projectedRunBytes)
    : projectedRunBytes > 0
      ? Math.ceil(projectedRunBytes * 1.25)
      : 0;
  const conservativeRunRequests = params.isExecutionTimeExact
    ? Math.ceil(projectedRunRequests)
    : Math.ceil(projectedRunRequests * 1.25) + 5;

  const projectedAccountStorageBytes = effectiveAccountStorageBytesUsed + conservativeRunBytes;
  const projectedAccountMonthlyRequests = effectiveAccountMonthlyRequestsUsed + conservativeRunRequests;

  const effectiveStorageCeiling = Math.min(
    INTERNAL_OCI_STORAGE_CEILING_BYTES,
    config.maxStorageBytes,
    evidence.accountStorageAllowanceBytes,
    evidence.providerBreakdown?.oci?.storageAllowanceBytes ?? INTERNAL_OCI_STORAGE_CEILING_BYTES
  );
  const effectiveRequestCeiling = Math.min(
    INTERNAL_MONTHLY_REQUEST_CEILING,
    config.maxMonthlyRequests,
    evidence.accountMonthlyRequestAllowance
  );

  if (projectedAccountStorageBytes > effectiveStorageCeiling) {
    return {
      allowed: false,
      reasonCode: 'ACCOUNT_WIDE_STORAGE_CEILING_EXCEEDED',
      reasonMessage: `Projected account-wide storage (${projectedAccountStorageBytes} B = evidence ${evidence.accountWideStorageBytesUsed} + postCapture ${postCaptureStorageBytesReserved} + run ${conservativeRunBytes}) exceeds effective ceiling (${effectiveStorageCeiling} B).`,
      evidenceId: evidence.evidenceId,
      accountWideStorageBytesUsed: evidence.accountWideStorageBytesUsed,
      accountWideMonthlyRequestsUsed: evidence.accountWideMonthlyRequestsUsed,
      postCaptureStorageBytesReserved,
      postCaptureRequestsDispatched,
      effectiveAccountStorageBytesUsed,
      effectiveAccountMonthlyRequestsUsed,
      projectedAccountStorageBytes,
      projectedAccountMonthlyRequests,
      effectiveStorageCeiling,
      effectiveRequestCeiling,
      providerBreakdown: evidence.providerBreakdown,
      postCaptureConsumerUncertaintyNotice: POST_CAPTURE_CONSUMER_UNCERTAINTY_NOTE,
    };
  }

  const enforce90 = params.enforceCritical90Block ?? config.mode === 'remote';
  if (
    enforce90 &&
    effectiveStorageCeiling > 0 &&
    projectedRunBytes > 0 &&
    projectedAccountStorageBytes / effectiveStorageCeiling >= STORAGE_CRITICAL_RATIO
  ) {
    return {
      allowed: false,
      reasonCode: 'STORAGE_CRITICAL_90_BLOCKED',
      reasonMessage: `Projected account storage (${projectedAccountStorageBytes} B) reached >= 90% critical blocking threshold of effective ceiling (${effectiveStorageCeiling} B).`,
      evidenceId: evidence.evidenceId,
      accountWideStorageBytesUsed: evidence.accountWideStorageBytesUsed,
      accountWideMonthlyRequestsUsed: evidence.accountWideMonthlyRequestsUsed,
      postCaptureStorageBytesReserved,
      postCaptureRequestsDispatched,
      effectiveAccountStorageBytesUsed,
      effectiveAccountMonthlyRequestsUsed,
      projectedAccountStorageBytes,
      projectedAccountMonthlyRequests,
      effectiveStorageCeiling,
      effectiveRequestCeiling,
      providerBreakdown: evidence.providerBreakdown,
      postCaptureConsumerUncertaintyNotice: POST_CAPTURE_CONSUMER_UNCERTAINTY_NOTE,
    };
  }

  if (projectedAccountMonthlyRequests > effectiveRequestCeiling) {
    return {
      allowed: false,
      reasonCode: 'ACCOUNT_WIDE_REQUEST_CEILING_EXCEEDED',
      reasonMessage: `Projected account-wide monthly requests (${projectedAccountMonthlyRequests}) exceed effective ceiling (${effectiveRequestCeiling}).`,
      evidenceId: evidence.evidenceId,
      accountWideStorageBytesUsed: evidence.accountWideStorageBytesUsed,
      accountWideMonthlyRequestsUsed: evidence.accountWideMonthlyRequestsUsed,
      postCaptureStorageBytesReserved,
      postCaptureRequestsDispatched,
      effectiveAccountStorageBytesUsed,
      effectiveAccountMonthlyRequestsUsed,
      projectedAccountStorageBytes,
      projectedAccountMonthlyRequests,
      effectiveStorageCeiling,
      effectiveRequestCeiling,
      providerBreakdown: evidence.providerBreakdown,
      postCaptureConsumerUncertaintyNotice: POST_CAPTURE_CONSUMER_UNCERTAINTY_NOTE,
    };
  }

  // Per-provider allowance check when providerBreakdown is specified
  if (evidence.providerBreakdown && params.billableProviderForRequest) {
    const bp = params.billableProviderForRequest;
    const postForProvider = getRequestsDispatchedSince(state, evidence.capturedAtUtc, nowIso, bp);
    if (bp === 'cloudflare_d1' && evidence.providerBreakdown.cloudflare_d1) {
      const used = evidence.providerBreakdown.cloudflare_d1.monthlyRequestsUsed + postForProvider;
      if (used + conservativeRunRequests > evidence.providerBreakdown.cloudflare_d1.monthlyAllowance) {
        return {
          allowed: false,
          reasonCode: 'D1_REQUEST_ALLOWANCE_EXCEEDED',
          reasonMessage: `Cloudflare D1 request allowance exhausted (${used} + ${conservativeRunRequests} > ${evidence.providerBreakdown.cloudflare_d1.monthlyAllowance}).`,
        };
      }
    }
    if (bp === 'cloudflare_r2' && evidence.providerBreakdown.cloudflare_r2) {
      const used = evidence.providerBreakdown.cloudflare_r2.monthlyRequestsUsed + postForProvider;
      if (used + conservativeRunRequests > evidence.providerBreakdown.cloudflare_r2.monthlyAllowance) {
        return {
          allowed: false,
          reasonCode: 'R2_REQUEST_ALLOWANCE_EXCEEDED',
          reasonMessage: `Cloudflare R2 request allowance exhausted (${used} + ${conservativeRunRequests} > ${evidence.providerBreakdown.cloudflare_r2.monthlyAllowance}).`,
        };
      }
    }
    if (bp === 'oci' && evidence.providerBreakdown.oci) {
      const used = evidence.providerBreakdown.oci.monthlyRequestsUsed + postForProvider;
      if (used + conservativeRunRequests > evidence.providerBreakdown.oci.monthlyAllowance) {
        return {
          allowed: false,
          reasonCode: 'OCI_REQUEST_ALLOWANCE_EXCEEDED',
          reasonMessage: `OCI request allowance exhausted (${used} + ${conservativeRunRequests} > ${evidence.providerBreakdown.oci.monthlyAllowance}).`,
        };
      }
    }
  }

  return {
    allowed: true,
    evidenceId: evidence.evidenceId,
    accountWideStorageBytesUsed: evidence.accountWideStorageBytesUsed,
    accountWideMonthlyRequestsUsed: evidence.accountWideMonthlyRequestsUsed,
    postCaptureStorageBytesReserved,
    postCaptureRequestsDispatched,
    effectiveAccountStorageBytesUsed,
    effectiveAccountMonthlyRequestsUsed,
    projectedAccountStorageBytes,
    projectedAccountMonthlyRequests,
    effectiveStorageCeiling,
    effectiveRequestCeiling,
    providerBreakdown: evidence.providerBreakdown,
    postCaptureConsumerUncertaintyNotice: POST_CAPTURE_CONSUMER_UNCERTAINTY_NOTE,
  };
}

export function createExecutionTimeCostGuards(params: {
  config: BackupConfig;
  state: ExtendedBackupOperationalState;
  operation: BackupOperationScope;
  remoteProviderUsageEvidence?: SignedRemoteProviderUsageEvidence | RemoteProviderUsageEvidence;
  resolveUsageAuthKey?: (
    authorizationKeyId: string,
    expectedEnvironment: RuntimeEnvironment
  ) => ResolvedAuthorizationKey;
  expectedUsageEnvironment?: RuntimeEnvironment;
  requireProviderEvidence?: boolean;
  localVaultBaselineBytes?: number;
}): {
  executionTimeGuard: (ctx: ExecutionTimeRequestGuardContext) => void;
  storageBudgetGuard: (ctx: ExecutionTimeStorageGuardContext) => void;
} {
  const requireEvidence =
    params.requireProviderEvidence ??
    (params.config.mode === 'remote' || params.remoteProviderUsageEvidence !== undefined);

  const executionTimeGuard = (ctx: ExecutionTimeRequestGuardContext) => {
    if (!requireEvidence) {
      return;
    }
    const decision = validateRemoteProviderAuthorization({
      config: params.config,
      state: params.state,
      projectedRunBytes: 0,
      projectedRunRequests: ctx.deltaRequests,
      ...(params.remoteProviderUsageEvidence
        ? { remoteProviderUsageEvidence: params.remoteProviderUsageEvidence }
        : {}),
      ...(params.resolveUsageAuthKey ? { resolveUsageAuthKey: params.resolveUsageAuthKey } : {}),
      ...(params.expectedUsageEnvironment
        ? { expectedUsageEnvironment: params.expectedUsageEnvironment }
        : {}),
      requireProviderEvidence: true,
      operation: params.operation,
      billableProviderForRequest: ctx.provider,
      isExecutionTimeExact: true,
      enforceCritical90Block: false,
      nowIso: ctx.attemptIso,
    });
    if (!decision.allowed) {
      throw new OperationalStateError(
        decision.reasonCode ?? 'EXECUTION_TIME_BUDGET_REJECTED',
        decision.reasonMessage ?? 'Execution halted before dispatch by authenticated provider budget guard.'
      );
    }
  };

  const storageBudgetGuard = (ctx: ExecutionTimeStorageGuardContext) => {
    if (requireEvidence) {
      const decision = validateRemoteProviderAuthorization({
        config: params.config,
        state: params.state,
        projectedRunBytes: ctx.plannedUploadBytes,
        projectedRunRequests: 0,
        ...(params.remoteProviderUsageEvidence
          ? { remoteProviderUsageEvidence: params.remoteProviderUsageEvidence }
          : {}),
        ...(params.resolveUsageAuthKey ? { resolveUsageAuthKey: params.resolveUsageAuthKey } : {}),
        ...(params.expectedUsageEnvironment
          ? { expectedUsageEnvironment: params.expectedUsageEnvironment }
          : {}),
        requireProviderEvidence: true,
        operation: params.operation,
        billableProviderForRequest: ctx.provider,
        isExecutionTimeExact: true,
        nowIso: ctx.attemptIso,
      });
      if (!decision.allowed) {
        throw new OperationalStateError(
          decision.reasonCode ?? 'STORAGE_BUDGET_CEILING_EXCEEDED',
          decision.reasonMessage ?? 'Execution halted before upload by authenticated storage guard.'
        );
      }
      return;
    }

    const baseBytes = params.localVaultBaselineBytes ?? 0;
    const postCapture = getStorageBytesReservedSince(
      params.state,
      '1970-01-01T00:00:00.000Z',
      ctx.attemptIso,
      ctx.provider
    );
    const totalProjected = baseBytes + postCapture + ctx.plannedUploadBytes;
    const ceiling = Math.min(INTERNAL_OCI_STORAGE_CEILING_BYTES, params.config.maxStorageBytes);
    if (totalProjected > ceiling) {
      throw new OperationalStateError(
        'STORAGE_BUDGET_CEILING_EXCEEDED',
        `Runtime storage (${totalProjected} B) exceeds ceiling (${ceiling} B).`
      );
    }
  };

  return { executionTimeGuard, storageBudgetGuard };
}

export function checkPreNetworkBudgetGate(params: {
  config: BackupConfig;
  state: ExtendedBackupOperationalState;
  estimatedInitialDiscoveryRequests?: number;
  projectedRunBytes?: number;
  remoteProviderUsageEvidence?: SignedRemoteProviderUsageEvidence | RemoteProviderUsageEvidence;
  resolveUsageAuthKey?: (
    authorizationKeyId: string,
    expectedEnvironment: RuntimeEnvironment
  ) => ResolvedAuthorizationKey;
  expectedUsageEnvironment?: RuntimeEnvironment;
  requireProviderEvidence?: boolean;
  operation?: BackupOperationScope;
  nowIso?: string;
}): { allowed: boolean; reasonCode?: string; reasonMessage?: string; currentMonthlyRequests: number } {
  const nowIso = params.nowIso ?? new Date().toISOString();
  const currentMonthlyRequests = getMonthlyRequestsUsed(params.state, nowIso);
  const reserve = params.estimatedInitialDiscoveryRequests ?? 3;

  if (!isValidNonNegativeFinite(reserve)) {
    return {
      allowed: false,
      reasonCode: 'INVALID_COST_ESTIMATE',
      reasonMessage: 'Pre-network gate rejected invalid initial request reserve estimate.',
      currentMonthlyRequests,
    };
  }

  const remoteAuth = validateRemoteProviderAuthorization({
    config: params.config,
    state: params.state,
    projectedRunRequests: reserve,
    ...(params.projectedRunBytes !== undefined ? { projectedRunBytes: params.projectedRunBytes } : {}),
    ...(params.remoteProviderUsageEvidence
      ? { remoteProviderUsageEvidence: params.remoteProviderUsageEvidence }
      : {}),
    ...(params.resolveUsageAuthKey ? { resolveUsageAuthKey: params.resolveUsageAuthKey } : {}),
    ...(params.expectedUsageEnvironment
      ? { expectedUsageEnvironment: params.expectedUsageEnvironment }
      : {}),
    ...(params.requireProviderEvidence !== undefined
      ? { requireProviderEvidence: params.requireProviderEvidence }
      : {}),
    ...(params.operation ? { operation: params.operation } : {}),
    nowIso,
  });
  if (!remoteAuth.allowed) {
    return {
      allowed: false,
      ...(remoteAuth.reasonCode ? { reasonCode: remoteAuth.reasonCode } : {}),
      ...(remoteAuth.reasonMessage ? { reasonMessage: remoteAuth.reasonMessage } : {}),
      currentMonthlyRequests,
    };
  }

  if (currentMonthlyRequests + reserve > params.config.maxMonthlyRequests) {
    return {
      allowed: false,
      reasonCode: 'PRE_NETWORK_REQUEST_BUDGET_EXHAUSTED',
      reasonMessage: `Pre-network gate blocked execution: monthly requests (${currentMonthlyRequests} + ${reserve}) exceed ceiling (${params.config.maxMonthlyRequests}).`,
      currentMonthlyRequests,
    };
  }

  return { allowed: true, currentMonthlyRequests };
}

export function evaluateCostPreflight(params: {
  config: BackupConfig;
  state: ExtendedBackupOperationalState;
  currentVaultBytes?: number;
  estimate: PreflightEstimate;
  remoteProviderUsageEvidence?: SignedRemoteProviderUsageEvidence | RemoteProviderUsageEvidence;
  resolveUsageAuthKey?: (
    authorizationKeyId: string,
    expectedEnvironment: RuntimeEnvironment
  ) => ResolvedAuthorizationKey;
  expectedUsageEnvironment?: RuntimeEnvironment;
  requireProviderEvidence?: boolean;
  operation?: BackupOperationScope;
  nowIso?: string;
}): PreflightDecision {
  const { config, state, estimate } = params;
  const nowIso = params.nowIso ?? new Date().toISOString();
  const currentMonthlyRequests = getMonthlyRequestsUsed(state, nowIso);
  const isRemoteStorage = config.mode === 'remote' || config.storageProvider === 'oci';
  const requireEvidence =
    params.requireProviderEvidence ??
    (config.mode === 'remote' || params.remoteProviderUsageEvidence !== undefined);

  // Validate remote evidence FIRST when required or remote storage so remote preflight never reports local vault bytes as remote usage
  const remoteAuth = validateRemoteProviderAuthorization({
    config,
    state,
    projectedRunBytes: estimate.worstCaseNoDedupeUploadBytes ?? estimate.estimatedNewUploadBytes,
    projectedRunRequests: estimate.estimatedApiRequests,
    ...(params.remoteProviderUsageEvidence
      ? { remoteProviderUsageEvidence: params.remoteProviderUsageEvidence }
      : {}),
    ...(params.resolveUsageAuthKey ? { resolveUsageAuthKey: params.resolveUsageAuthKey } : {}),
    ...(params.expectedUsageEnvironment
      ? { expectedUsageEnvironment: params.expectedUsageEnvironment }
      : {}),
    requireProviderEvidence: requireEvidence,
    operation: params.operation ?? 'preflight',
    nowIso,
  });

  if (isRemoteStorage && params.remoteProviderUsageEvidence === undefined && !remoteAuth.allowed) {
    return {
      allowed: false,
      ...(remoteAuth.reasonCode ? { reasonCode: remoteAuth.reasonCode } : {}),
      ...(remoteAuth.reasonMessage ? { reasonMessage: remoteAuth.reasonMessage } : {}),
      storageUsageSource: 'remote_unverified',
      currentStorageBytes: -1,
      projectedStorageBytes: -1,
      postCaptureReservedBytes: 0,
      maxStorageBytes: config.maxStorageBytes,
      storageUtilizationRatio: 1,
      warning70Triggered: true,
      critical90Triggered: true,
      currentMonthlyRequests,
      projectedMonthlyRequests: currentMonthlyRequests,
      postCaptureReservedRequests: 0,
      maxMonthlyRequests: config.maxMonthlyRequests,
      estimatedRunBytes: Number.isFinite(estimate.estimatedNewUploadBytes) ? estimate.estimatedNewUploadBytes : -1,
      maxRunBytes: config.maxRunBytes,
      estimatedObjectCount: Number.isFinite(estimate.estimatedObjectCount) ? estimate.estimatedObjectCount : -1,
      maxObjectsPerRun: config.maxObjectsPerRun,
      postCaptureConsumerUncertaintyNotice: POST_CAPTURE_CONSUMER_UNCERTAINTY_NOTE,
    };
  }

  const effectiveBaselineStorageBytes =
    remoteAuth.effectiveAccountStorageBytesUsed !== undefined
      ? remoteAuth.effectiveAccountStorageBytesUsed
      : isRemoteStorage
        ? 0
        : (params.currentVaultBytes ?? 0);

  if (
    !isValidNonNegativeFinite(effectiveBaselineStorageBytes) ||
    !isValidNonNegativeFinite(estimate.estimatedNewUploadBytes) ||
    !isValidNonNegativeFinite(estimate.estimatedObjectCount) ||
    !isValidNonNegativeFinite(estimate.estimatedApiRequests)
  ) {
    return {
      allowed: false,
      reasonCode: 'INVALID_COST_ESTIMATE',
      reasonMessage: 'Fail closed: numeric storage or request estimate is NaN, negative, or non-finite.',
      storageUsageSource: isRemoteStorage ? 'remote_unverified' : 'local_vault',
      currentStorageBytes: Number.isFinite(effectiveBaselineStorageBytes) ? effectiveBaselineStorageBytes : -1,
      projectedStorageBytes: -1,
      postCaptureReservedBytes: remoteAuth.postCaptureStorageBytesReserved ?? 0,
      maxStorageBytes: config.maxStorageBytes,
      storageUtilizationRatio: 1,
      warning70Triggered: true,
      critical90Triggered: true,
      currentMonthlyRequests,
      projectedMonthlyRequests: currentMonthlyRequests,
      postCaptureReservedRequests: remoteAuth.postCaptureRequestsDispatched ?? 0,
      maxMonthlyRequests: config.maxMonthlyRequests,
      estimatedRunBytes: Number.isFinite(estimate.estimatedNewUploadBytes) ? estimate.estimatedNewUploadBytes : -1,
      maxRunBytes: config.maxRunBytes,
      estimatedObjectCount: Number.isFinite(estimate.estimatedObjectCount) ? estimate.estimatedObjectCount : -1,
      maxObjectsPerRun: config.maxObjectsPerRun,
    };
  }

  const storageUsageSource: PreflightDecision['storageUsageSource'] =
    remoteAuth.effectiveAccountStorageBytesUsed !== undefined
      ? 'authenticated_remote_account'
      : isRemoteStorage
        ? 'remote_unverified'
        : 'local_vault';

  const effectiveStorageCeiling = remoteAuth.effectiveStorageCeiling ?? config.maxStorageBytes;
  const effectiveRequestCeiling = remoteAuth.effectiveRequestCeiling ?? config.maxMonthlyRequests;
  const baselineMonthlyRequests =
    remoteAuth.effectiveAccountMonthlyRequestsUsed ?? currentMonthlyRequests;

  const projectedStorageBytes =
    remoteAuth.projectedAccountStorageBytes !== undefined
      ? remoteAuth.projectedAccountStorageBytes
      : effectiveBaselineStorageBytes + Math.ceil(estimate.estimatedNewUploadBytes * 1.15);
  const projectedMonthlyRequests =
    remoteAuth.projectedAccountMonthlyRequests !== undefined
      ? remoteAuth.projectedAccountMonthlyRequests
      : baselineMonthlyRequests + Math.ceil(estimate.estimatedApiRequests * 1.25) + 5;

  const storageUtilizationRatio = effectiveStorageCeiling > 0 ? projectedStorageBytes / effectiveStorageCeiling : 1;
  const warning70Triggered = storageUtilizationRatio >= STORAGE_WARNING_RATIO;
  const critical90Triggered = storageUtilizationRatio >= STORAGE_CRITICAL_RATIO;

  const base: Omit<PreflightDecision, 'allowed'> = {
    storageUsageSource,
    currentStorageBytes: effectiveBaselineStorageBytes,
    projectedStorageBytes,
    postCaptureReservedBytes: remoteAuth.postCaptureStorageBytesReserved ?? 0,
    maxStorageBytes: effectiveStorageCeiling,
    storageUtilizationRatio,
    warning70Triggered,
    critical90Triggered,
    currentMonthlyRequests: baselineMonthlyRequests,
    projectedMonthlyRequests,
    postCaptureReservedRequests: remoteAuth.postCaptureRequestsDispatched ?? 0,
    maxMonthlyRequests: effectiveRequestCeiling,
    estimatedRunBytes: estimate.estimatedNewUploadBytes,
    maxRunBytes: config.maxRunBytes,
    estimatedObjectCount: estimate.estimatedObjectCount,
    maxObjectsPerRun: config.maxObjectsPerRun,
    ...(remoteAuth.providerBreakdown ? { providerBreakdown: remoteAuth.providerBreakdown } : {}),
    ...(remoteAuth.postCaptureConsumerUncertaintyNotice
      ? { postCaptureConsumerUncertaintyNotice: remoteAuth.postCaptureConsumerUncertaintyNotice }
      : {}),
  };

  if (estimate.estimatedObjectCount > config.maxObjectsPerRun) {
    return {
      ...base,
      allowed: false,
      reasonCode: 'MAX_OBJECTS_PER_RUN_EXCEEDED',
      reasonMessage: `Projected object count (${estimate.estimatedObjectCount}) exceeds BACKUP_MAX_OBJECTS_PER_RUN (${config.maxObjectsPerRun}).`,
    };
  }

  if (estimate.estimatedNewUploadBytes > config.maxRunBytes) {
    return {
      ...base,
      allowed: false,
      reasonCode: 'MAX_RUN_BYTES_EXCEEDED',
      reasonMessage: `Projected run upload (${estimate.estimatedNewUploadBytes} B) exceeds BACKUP_MAX_RUN_BYTES (${config.maxRunBytes} B).`,
    };
  }

  if (projectedStorageBytes > effectiveStorageCeiling) {
    return {
      ...base,
      allowed: false,
      reasonCode: remoteAuth.reasonCode ?? 'STORAGE_BUDGET_CEILING_EXCEEDED',
      reasonMessage:
        remoteAuth.reasonMessage ??
        `Projected storage (${projectedStorageBytes} B) exceeds configured ceiling (${effectiveStorageCeiling} B).`,
    };
  }

  if (projectedMonthlyRequests > effectiveRequestCeiling) {
    return {
      ...base,
      allowed: false,
      reasonCode: remoteAuth.reasonCode ?? 'MONTHLY_REQUEST_BUDGET_EXCEEDED',
      reasonMessage:
        remoteAuth.reasonMessage ??
        `Projected monthly requests (${projectedMonthlyRequests}) exceed ceiling (${effectiveRequestCeiling}).`,
    };
  }

  if (!remoteAuth.allowed) {
    return {
      ...base,
      allowed: false,
      ...(remoteAuth.reasonCode ? { reasonCode: remoteAuth.reasonCode } : {}),
      ...(remoteAuth.reasonMessage ? { reasonMessage: remoteAuth.reasonMessage } : {}),
    };
  }

  return {
    ...base,
    allowed: true,
  };
}
