import { STORAGE_CRITICAL_RATIO, STORAGE_WARNING_RATIO } from './config';
import { getMonthlyRequestsUsed, type ExtendedBackupOperationalState } from './state';
import type { BackupConfig, RemoteProviderUsageEvidence } from './types';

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
  currentStorageBytes: number;
  projectedStorageBytes: number;
  maxStorageBytes: number;
  storageUtilizationRatio: number;
  warning70Triggered: boolean;
  critical90Triggered: boolean;
  currentMonthlyRequests: number;
  projectedMonthlyRequests: number;
  maxMonthlyRequests: number;
  estimatedRunBytes: number;
  maxRunBytes: number;
  estimatedObjectCount: number;
  maxObjectsPerRun: number;
}

export interface RemoteAuthorizationDecision {
  allowed: boolean;
  reasonCode?: string;
  reasonMessage?: string;
  accountWideStorageBytesUsed?: number;
  accountWideMonthlyRequestsUsed?: number;
  projectedAccountStorageBytes?: number;
  projectedAccountMonthlyRequests?: number;
}

function isValidNonNegativeFinite(val: unknown): val is number {
  return typeof val === 'number' && Number.isFinite(val) && val >= 0;
}

function parseIsoUtcMs(iso: unknown): number | null {
  if (typeof iso !== 'string' || !iso.endsWith('Z')) return null;
  const ms = Date.parse(iso);
  return Number.isFinite(ms) ? ms : null;
}

export function validateRemoteProviderAuthorization(params: {
  config: BackupConfig;
  state: ExtendedBackupOperationalState;
  projectedRunBytes?: number;
  projectedRunRequests?: number;
  remoteProviderUsageEvidence?: RemoteProviderUsageEvidence;
  requireProviderEvidence?: boolean;
  operation?: 'backup' | 'verify' | 'restore' | 'prune';
  nowIso?: string;
}): RemoteAuthorizationDecision {
  const { config, state } = params;
  const requireEvidence = params.requireProviderEvidence ?? config.mode === 'remote';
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

  const evidence = params.remoteProviderUsageEvidence;
  if (!evidence) {
    return {
      allowed: false,
      reasonCode: 'REMOTE_PROVIDER_EVIDENCE_MISSING',
      reasonMessage:
        'Fail closed: remote operation requires current account-wide RemoteProviderUsageEvidence.',
    };
  }

  if (evidence.evidenceFormatVersion !== '1.0.0') {
    return {
      allowed: false,
      reasonCode: 'REMOTE_PROVIDER_EVIDENCE_INVALID',
      reasonMessage: 'RemoteProviderUsageEvidence format version is invalid.',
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

  if (
    !evidence.accountId.trim() ||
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

  const nowMs = Date.parse(params.nowIso ?? new Date().toISOString());
  const capturedMs = parseIsoUtcMs(evidence.capturedAtUtc);
  const expiresMs = parseIsoUtcMs(evidence.expiresAtUtc);
  if (capturedMs === null || expiresMs === null || expiresMs <= capturedMs) {
    return {
      allowed: false,
      reasonCode: 'REMOTE_PROVIDER_EVIDENCE_INVALID_TIMESTAMPS',
      reasonMessage: 'RemoteProviderUsageEvidence timestamps are invalid.',
    };
  }
  if (capturedMs > nowMs + 60_000) {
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

  const projectedRunBytes = params.projectedRunBytes ?? 0;
  const projectedRunRequests = params.projectedRunRequests ?? 3;
  if (!isValidNonNegativeFinite(projectedRunBytes) || !isValidNonNegativeFinite(projectedRunRequests)) {
    return {
      allowed: false,
      reasonCode: 'INVALID_COST_ESTIMATE',
      reasonMessage: 'Projected remote operation cost numbers are invalid.',
    };
  }

  // Conservative headroom: +25% encryption/metadata overhead on bytes & +25% + 5 retry buffer on requests
  const conservativeRunBytes = Math.ceil(projectedRunBytes * 1.25);
  const conservativeRunRequests = Math.ceil(projectedRunRequests * 1.25) + 5;
  const projectedAccountStorageBytes = evidence.accountWideStorageBytesUsed + conservativeRunBytes;
  const localMonthlyRequests = getMonthlyRequestsUsed(state, params.nowIso);
  const baselineAccountRequests = Math.max(localMonthlyRequests, evidence.accountWideMonthlyRequestsUsed);
  const projectedAccountMonthlyRequests = baselineAccountRequests + conservativeRunRequests;

  const effectiveStorageCeiling = Math.min(config.maxStorageBytes, evidence.accountStorageAllowanceBytes);
  const effectiveRequestCeiling = Math.min(config.maxMonthlyRequests, evidence.accountMonthlyRequestAllowance);

  if (projectedAccountStorageBytes > effectiveStorageCeiling) {
    return {
      allowed: false,
      reasonCode: 'ACCOUNT_WIDE_STORAGE_CEILING_EXCEEDED',
      reasonMessage: `Projected account-wide storage (${projectedAccountStorageBytes} B) exceeds effective ceiling (${effectiveStorageCeiling} B).`,
      accountWideStorageBytesUsed: evidence.accountWideStorageBytesUsed,
      accountWideMonthlyRequestsUsed: evidence.accountWideMonthlyRequestsUsed,
      projectedAccountStorageBytes,
      projectedAccountMonthlyRequests,
    };
  }

  if (projectedAccountMonthlyRequests > effectiveRequestCeiling) {
    return {
      allowed: false,
      reasonCode: 'ACCOUNT_WIDE_REQUEST_CEILING_EXCEEDED',
      reasonMessage: `Projected account-wide monthly requests (${projectedAccountMonthlyRequests}) exceed effective ceiling (${effectiveRequestCeiling}).`,
      accountWideStorageBytesUsed: evidence.accountWideStorageBytesUsed,
      accountWideMonthlyRequestsUsed: evidence.accountWideMonthlyRequestsUsed,
      projectedAccountStorageBytes,
      projectedAccountMonthlyRequests,
    };
  }

  return {
    allowed: true,
    accountWideStorageBytesUsed: evidence.accountWideStorageBytesUsed,
    accountWideMonthlyRequestsUsed: evidence.accountWideMonthlyRequestsUsed,
    projectedAccountStorageBytes,
    projectedAccountMonthlyRequests,
  };
}

export function checkPreNetworkBudgetGate(params: {
  config: BackupConfig;
  state: ExtendedBackupOperationalState;
  estimatedInitialDiscoveryRequests?: number;
  projectedRunBytes?: number;
  remoteProviderUsageEvidence?: RemoteProviderUsageEvidence;
  requireProviderEvidence?: boolean;
  operation?: 'backup' | 'verify' | 'restore' | 'prune';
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
  currentVaultBytes: number;
  estimate: PreflightEstimate;
  remoteProviderUsageEvidence?: RemoteProviderUsageEvidence;
  requireProviderEvidence?: boolean;
  nowIso?: string;
}): PreflightDecision {
  const { config, state, currentVaultBytes, estimate } = params;
  const nowIso = params.nowIso ?? new Date().toISOString();
  const currentMonthlyRequests = getMonthlyRequestsUsed(state, nowIso);

  if (
    !isValidNonNegativeFinite(currentVaultBytes) ||
    !isValidNonNegativeFinite(estimate.estimatedNewUploadBytes) ||
    !isValidNonNegativeFinite(estimate.estimatedObjectCount) ||
    !isValidNonNegativeFinite(estimate.estimatedApiRequests)
  ) {
    return {
      allowed: false,
      reasonCode: 'INVALID_COST_ESTIMATE',
      reasonMessage: 'Fail closed: numeric storage or request estimate is NaN, negative, or non-finite.',
      currentStorageBytes: Number.isFinite(currentVaultBytes) ? currentVaultBytes : -1,
      projectedStorageBytes: -1,
      maxStorageBytes: config.maxStorageBytes,
      storageUtilizationRatio: 1,
      warning70Triggered: true,
      critical90Triggered: true,
      currentMonthlyRequests,
      projectedMonthlyRequests: currentMonthlyRequests,
      maxMonthlyRequests: config.maxMonthlyRequests,
      estimatedRunBytes: Number.isFinite(estimate.estimatedNewUploadBytes) ? estimate.estimatedNewUploadBytes : -1,
      maxRunBytes: config.maxRunBytes,
      estimatedObjectCount: Number.isFinite(estimate.estimatedObjectCount) ? estimate.estimatedObjectCount : -1,
      maxObjectsPerRun: config.maxObjectsPerRun,
    };
  }

  // Conservative headroom: +15% overlap buffer on bytes & +25% + 5 retry buffer on requests
  const projectedStorageBytes =
    currentVaultBytes + Math.ceil(estimate.estimatedNewUploadBytes * 1.15);
  const projectedMonthlyRequests =
    currentMonthlyRequests + Math.ceil(estimate.estimatedApiRequests * 1.25) + 5;

  const storageUtilizationRatio = projectedStorageBytes / config.maxStorageBytes;
  const warning70Triggered = storageUtilizationRatio >= STORAGE_WARNING_RATIO;
  const critical90Triggered = storageUtilizationRatio >= STORAGE_CRITICAL_RATIO;

  const base = {
    currentStorageBytes: currentVaultBytes,
    projectedStorageBytes,
    maxStorageBytes: config.maxStorageBytes,
    storageUtilizationRatio,
    warning70Triggered,
    critical90Triggered,
    currentMonthlyRequests,
    projectedMonthlyRequests,
    maxMonthlyRequests: config.maxMonthlyRequests,
    estimatedRunBytes: estimate.estimatedNewUploadBytes,
    maxRunBytes: config.maxRunBytes,
    estimatedObjectCount: estimate.estimatedObjectCount,
    maxObjectsPerRun: config.maxObjectsPerRun,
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

  if (projectedStorageBytes > config.maxStorageBytes) {
    return {
      ...base,
      allowed: false,
      reasonCode: 'STORAGE_BUDGET_CEILING_EXCEEDED',
      reasonMessage: `Projected storage (${projectedStorageBytes} B) exceeds configured ceiling (${config.maxStorageBytes} B).`,
    };
  }

  if (projectedMonthlyRequests > config.maxMonthlyRequests) {
    return {
      ...base,
      allowed: false,
      reasonCode: 'MONTHLY_REQUEST_BUDGET_EXCEEDED',
      reasonMessage: `Projected monthly requests (${projectedMonthlyRequests}) exceed ceiling (${config.maxMonthlyRequests}).`,
    };
  }

  const remoteAuth = validateRemoteProviderAuthorization({
    config,
    state,
    projectedRunBytes: estimate.worstCaseNoDedupeUploadBytes ?? estimate.estimatedNewUploadBytes,
    projectedRunRequests: estimate.estimatedApiRequests,
    ...(params.remoteProviderUsageEvidence
      ? { remoteProviderUsageEvidence: params.remoteProviderUsageEvidence }
      : {}),
    ...(params.requireProviderEvidence !== undefined
      ? { requireProviderEvidence: params.requireProviderEvidence }
      : {}),
    operation: 'backup',
    nowIso,
  });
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
