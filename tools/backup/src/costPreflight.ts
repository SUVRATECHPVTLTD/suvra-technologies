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

export function evaluateCostPreflight(params: {
  config: BackupConfig;
  state: ExtendedBackupOperationalState;
  currentVaultBytes: number;
  estimate: PreflightEstimate;
  nowIso?: string;
}): PreflightDecision {
  const { config, state, currentVaultBytes, estimate } = params;
  const nowIso = params.nowIso ?? new Date().toISOString();

  if (!Number.isFinite(currentVaultBytes) || currentVaultBytes < 0) {
    return {
      allowed: false,
      reasonCode: 'PREFLIGHT_UNAVAILABLE_USAGE',
      reasonMessage: 'Fail closed: current vault storage usage is unavailable.',
      currentStorageBytes: -1,
      projectedStorageBytes: -1,
      maxStorageBytes: config.maxStorageBytes,
      storageUtilizationRatio: 1,
      warning70Triggered: true,
      critical90Triggered: true,
      currentMonthlyRequests: 0,
      projectedMonthlyRequests: 0,
      maxMonthlyRequests: config.maxMonthlyRequests,
      estimatedRunBytes: estimate.estimatedNewUploadBytes,
      maxRunBytes: config.maxRunBytes,
      estimatedObjectCount: estimate.estimatedObjectCount,
      maxObjectsPerRun: config.maxObjectsPerRun,
    };
  }

  const currentMonthlyRequests = getMonthlyRequestsUsed(state, nowIso);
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
