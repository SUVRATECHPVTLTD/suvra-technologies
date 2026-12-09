import { STORAGE_CRITICAL_RATIO, STORAGE_WARNING_RATIO } from './config';
import { getMonthlyRequestsUsed, type ExtendedBackupOperationalState } from './state';
import type { BackupConfig } from './types';

export interface PreflightEstimate {
  estimatedNewUploadBytes: number;
  estimatedObjectCount: number;
  estimatedApiRequests: number;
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

function isValidNonNegativeFinite(val: unknown): val is number {
  return typeof val === 'number' && Number.isFinite(val) && val >= 0;
}

export function checkPreNetworkBudgetGate(params: {
  config: BackupConfig;
  state: ExtendedBackupOperationalState;
  estimatedInitialDiscoveryRequests?: number;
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

  return {
    ...base,
    allowed: true,
  };
}
