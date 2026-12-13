export type BackupMode = 'local' | 'simulation' | 'remote';
export type StorageProvider = 'local' | 'oci';
export type R2BucketScope = 'public_cms' | 'private_attachments';

export type BackupRunState =
  | 'planned'
  | 'preflight_passed'
  | 'running'
  | 'snapshot_created'
  | 'encrypted'
  | 'uploaded'
  | 'verification_pending'
  | 'verified'
  | 'failed'
  | 'incomplete'
  | 'skipped_budget'
  | 'cancelled';

export type AssuranceLevel =
  | 'none'
  | 'uploaded'
  | 'shallow_checked'
  | 'integrity_verified'
  | 'restore_tested'
  | 'fully_recoverable';

export type TableCriticality = 'business_critical' | 'transient_operational';

export interface TableClassification {
  tableName: string;
  criticality: TableCriticality;
  rowCount: number;
  digestSha256: string;
  containsPii: boolean;
}

export interface MigrationRecordDigest {
  filename: string;
  sha256: string;
  appliedName?: string;
}

export interface BackupConfig {
  mode: BackupMode;
  remoteEnabled: boolean;
  scheduleEnabled: boolean;
  retentionEnabled: boolean;
  storageProvider: StorageProvider;
  encryptionKeyId: string;
  maxStorageBytes: number;
  maxMonthlyRequests: number;
  maxRunBytes: number;
  maxObjectsPerRun: number;
  maxConcurrentTransfers: number;
  maxRetries: number;
  requestTimeoutMs?: number;
  runTimeoutMs?: number;
  localVaultDir: string;
  stateDir: string;
  keystorePath?: string;
  cloudflareAccountId?: string;
  cloudflareD1DatabaseId?: string;
  cloudflareApiToken?: string;
  r2S3Endpoint?: string;
  r2PublicBucket?: string;
  r2PrivateBucket?: string;
  r2AccessKeyId?: string;
  r2SecretAccessKey?: string;
  ociRegion?: string;
  ociAccountId?: string;
  ociNamespace?: string;
  ociBucket?: string;
  ociEndpoint?: string;
  ociAccessKeyId?: string;
  ociSecretAccessKey?: string;
}

export interface EncryptedBlobRef {
  opaqueId: string;
  vaultKey: string;
  keyId: string;
  algorithm: 'aes-256-gcm';
  envelopeVersion: 'v1' | 'v1-chunked';
  compression: 'gzip' | 'none';
  chunkSizeBytes: number;
  chunkCount: number;
  plaintextBytes: number;
  ciphertextBytes: number;
  plaintextSha256: string;
  ciphertextSha256: string;
  reusedFromBackupId?: string;
}

export interface PublicR2ManifestEntry {
  scope: 'public_cms';
  objectKey: string;
  mediaAssetId: string | null;
  lifecycleStatus: string | null;
  byteSize: number;
  plaintextSha256: string;
  contentType: string;
  encryptedRef: EncryptedBlobRef;
}

export interface SensitiveR2Entry {
  scope: R2BucketScope;
  objectKey: string;
  mediaAssetId: string | null;
  lifecycleStatus: string | null;
  byteSize: number;
  plaintextSha256: string;
  contentType: string;
  encryptedRef: EncryptedBlobRef;
}

export interface ConsistencyIssue {
  code: string;
  scope: R2BucketScope;
  detail: string;
  mediaAssetId?: string;
}

export interface BackupManifest {
  manifestFormatVersion: '1.0.0';
  backupId: string;
  runId: string;
  mode: BackupMode;
  storageProvider: StorageProvider;
  createdAt: string;
  completedAt: string;
  rpoWindowUtc: {
    startedAt: string;
    completedAt: string;
  };
  sourceGitCommit: string;
  d1: {
    databaseLabel: string;
    migrationCount: number;
    migrations: MigrationRecordDigest[];
    schemaFingerprintSha256: string;
    expectedTableCount: number;
    actualTableCount: number;
    allVerifiedTablesPresent: boolean;
    hasTranscriptTable: boolean;
    tableSummaries: TableClassification[];
    encryptedSnapshot: EncryptedBlobRef;
  };
  r2: {
    publicCmsCount: number;
    privateAttachmentsCount: number;
    excludedQuarantinedCount: number;
    excludedDeletedOrRejectedCount: number;
    dedupeReusedCount: number;
    dedupeSavedBytes: number;
    consistencyStatus: 'consistent' | 'inconsistent';
    consistencyIssues: ConsistencyIssue[];
    /** Encrypted payload containing full object keys/filenames/metadata so private attachment names never leak in plaintext manifests. */
    encryptedInventory: EncryptedBlobRef;
    /** Opaque vault artifact index for reference counting and integrity checking without exposing filenames or PII. */
    vaultArtifactIndex: Array<{
      scope: R2BucketScope;
      opaqueId: string;
      vaultKey: string;
      ciphertextSha256: string;
      ciphertextBytes: number;
      keyId: string;
    }>;
  };
  costs: {
    totalUploadedCiphertextBytes: number;
    totalReusedCiphertextBytes: number;
    estimatedApiRequests: number;
  };
}

export interface SignedManifestDocument {
  manifest: BackupManifest;
  auth: {
    algorithm: 'hmac-sha256';
    keyId: string;
    macHex: string;
  };
}

export type RuntimeEnvironment = 'local' | 'staging' | 'production';

export interface ApprovedOwnerIdentityRecord {
  id: string;
  email: string;
  role: 'owner';
  status: 'active';
}

export type AuthorizationKeyAlgorithm = 'ed25519' | 'hmac-sha256';

export interface TrustedAdminRosterEntry {
  id: string;
  email: string;
  role: 'owner' | 'editor';
  isActive: boolean;
  revoked: boolean;
  environment: RuntimeEnvironment;
  explicitRecoveryAuthorized: boolean;
}

export interface TrustedCurrentAdminRosterDocument {
  rosterFormatVersion: '1.0.0';
  rosterId: string;
  rosterRevision: number;
  targetEnvironment: RuntimeEnvironment;
  issuedAtUtc: string;
  expiresAtUtc: string;
  admins: TrustedAdminRosterEntry[];
}

export interface SignedTrustedCurrentAdminRoster {
  roster: TrustedCurrentAdminRosterDocument;
  auth: {
    algorithm: AuthorizationKeyAlgorithm;
    authorizationKeyId: string;
    signerPurpose: 'reconciliation_authorization';
    environment: RuntimeEnvironment;
    signatureHex: string;
  };
}

export interface SecurityReconciliationLedger {
  ledgerFormatVersion: '2.0.0';
  ledgerId: string;
  ledgerRevision: number;
  issuedAtUtc: string;
  expiresAtUtc: string;
  /** @deprecated Kept optional only for trace clarity; equals issuedAtUtc in v2. */
  generatedAtUtc?: string;
  sourceEnvironment: RuntimeEnvironment;
  targetEnvironment: RuntimeEnvironment;
  targetBackupId: string;
  targetManifestSha256: string;
  deactivatedAdminIds: string[];
  deactivatedAdminEmails: string[];
  approvedOwnerIdentities: ApprovedOwnerIdentityRecord[];
  /** Kept alongside approvedOwnerIdentities for audit traceability; never grants access alone without active Owner match. */
  explicitOwnerReauthorizedAdminIds: string[];
  revokedClientAuthorizationIds: string[];
  erasedEnquiryIds: string[];
  legalHoldBackupIds?: string[];
}

export interface SignedSecurityReconciliationLedger {
  ledger: SecurityReconciliationLedger;
  auth: {
    algorithm: AuthorizationKeyAlgorithm;
    authorizationKeyId: string;
    signerPurpose: 'reconciliation_authorization';
    environment: RuntimeEnvironment;
    macHex?: string;
    signatureHex?: string;
  };
}

export type AuthorizationKeyPurpose =
  | 'reconciliation_authorization'
  | 'provider_usage_evidence'
  | 'application_recovery_evidence'
  | 'reopening_authorization';

export type BackupOperationScope = 'preflight' | 'backup' | 'verify' | 'restore' | 'prune';

export interface ApplicationRecoveryChecksExecuted {
  apiHealth: boolean;
  databaseReadiness: boolean;
  publishedContentAvailable: boolean;
  withdrawnContentDenied: boolean;
  publicMediaIntegrity: boolean;
  privateMediaAuthorized: boolean;
  adminIdentityIsolation: boolean;
  deactivatedIdentityRejected: boolean;
  aiDisabledState: boolean;
  notificationReplaySuppressed: boolean;
}

export interface ApplicationRecoveryEvidenceDocument {
  evidenceFormatVersion: '1.0.0';
  evidenceId: string;
  backupId: string;
  backupManifestSha256: string;
  restoreRunId: string;
  targetEnvironment: RuntimeEnvironment;
  verifiedApplicationIdentity: string;
  verifiedAtUtc: string;
  expiresAtUtc: string;
  checksExecuted: ApplicationRecoveryChecksExecuted;
  allChecksPassed: boolean;
  resultDigestSha256: string;
}

export interface SignedApplicationRecoveryEvidence {
  evidence: ApplicationRecoveryEvidenceDocument;
  auth: {
    algorithm: AuthorizationKeyAlgorithm;
    authorizationKeyId: string;
    signerPurpose: 'application_recovery_evidence';
    environment: RuntimeEnvironment;
    signatureHex: string;
  };
}

export interface ReopeningAuthorizationDocument {
  authorizationFormatVersion: '1.0.0';
  authorizationId: string;
  backupId: string;
  backupManifestSha256: string;
  restoreRunId: string;
  applicationRecoveryEvidenceId: string;
  reconciliationLedgerId: string;
  targetEnvironment: RuntimeEnvironment;
  approvedByOwnerId: string;
  approvedByOwnerEmail: string;
  issuedAtUtc: string;
  expiresAtUtc: string;
  explicitReopeningApproved: boolean;
}

export interface SignedReopeningAuthorization {
  authorization: ReopeningAuthorizationDocument;
  auth: {
    algorithm: AuthorizationKeyAlgorithm;
    authorizationKeyId: string;
    signerPurpose: 'reopening_authorization';
    environment: RuntimeEnvironment;
    signatureHex: string;
  };
}

export interface RestoreAssuranceEvidence {
  artifactIntegrityVerified: boolean;
  artifactIntegrityVerifiedAt?: string;
  artifactIntegrityManifestSha256?: string;
  isolatedRestoreVerified: boolean;
  isolatedRestoreVerifiedAt?: string;
  isolatedRestoreManifestSha256?: string;
  isolatedRestoreRunId?: string;
  securityLockdownApplied: boolean;
  reconciliationApplied: boolean;
  reconciliationLedgerId?: string;
  reconciledApprovedOwners?: Array<{ id: string; email: string }>;
  applicationRecoveryVerified: boolean;
  applicationRecoveryVerifiedAt?: string;
  applicationRecoveryEvidenceId?: string;
  productionReopeningAuthorized: boolean;
  reopeningAuthorizationId?: string;
  reopeningAuthorizedAt?: string;
}

export interface ProviderUsageBreakdown {
  cloudflare_d1?: {
    monthlyRequestsUsed: number;
    monthlyAllowance: number;
  };
  cloudflare_r2?: {
    storageBytesUsed: number;
    monthlyRequestsUsed: number;
    monthlyAllowance: number;
  };
  oci?: {
    storageBytesUsed: number;
    monthlyRequestsUsed: number;
    storageAllowanceBytes: number;
    monthlyAllowance: number;
  };
}

export interface RemoteProviderUsageEvidence {
  evidenceFormatVersion: '1.0.0' | '2.0.0';
  evidenceId?: string;
  provider: 'oci' | 'cloudflare';
  accountId: string;
  region?: string;
  namespace?: string;
  destinationIdentity: string;
  sourceIdentities?: {
    cloudflareAccountId?: string;
    d1DatabaseId?: string;
    r2PublicBucket?: string;
    r2PrivateBucket?: string;
  };
  allowedOperations?: BackupOperationScope[];
  alwaysFreeEligibleVerified: boolean;
  explicitRemoteActivationApproved: boolean;
  capturedAtUtc: string;
  expiresAtUtc: string;
  accountWideStorageBytesUsed: number;
  accountWideMonthlyRequestsUsed: number;
  accountStorageAllowanceBytes: number;
  accountMonthlyRequestAllowance: number;
  providerBreakdown?: ProviderUsageBreakdown;
  postCaptureConsumerUncertaintyNote?: string;
}

export interface SignedRemoteProviderUsageEvidence {
  evidence: RemoteProviderUsageEvidence;
  auth: {
    algorithm: AuthorizationKeyAlgorithm;
    authorizationKeyId: string;
    signerPurpose: 'provider_usage_evidence';
    environment: RuntimeEnvironment;
    signatureHex: string;
  };
}

export interface BackupRunRecord {
  runId: string;
  backupId: string;
  mode: BackupMode;
  storageProvider: StorageProvider;
  state: BackupRunState;
  assuranceLevel: AssuranceLevel;
  startedAt: string;
  updatedAt: string;
  completedAt?: string;
  manifestVaultKey?: string;
  verifiedManifestSha256?: string;
  restoreTestedManifestSha256?: string;
  restoreRunId?: string;
  restoreReconciled?: boolean;
  restoreProductionActivationAllowed?: boolean;
  productionReopeningAuthorized?: boolean;
  evidence?: RestoreAssuranceEvidence;
  legalHold?: boolean;
  errorCode?: string;
  errorMessage?: string;
  totalCiphertextBytes: number;
  reusedCiphertextBytes: number;
  apiRequestsUsed: number;
  warnings: string[];
  referencedVaultKeys: string[];
  lastVerifiedAt?: string;
  lastRestoreTestedAt?: string;
}

export interface ReconciliationAntiRollbackState {
  highestAcceptedRevisionByEnv: Partial<Record<RuntimeEnvironment, number>>;
  highestAcceptedRosterRevisionByEnv?: Partial<Record<RuntimeEnvironment, number>>;
  consumedProductionLedgerIds: Record<
    string,
    {
      consumedAtUtc: string;
      backupId: string;
      environment: RuntimeEnvironment;
      revision: number;
    }
  >;
}

export type BillableProvider = 'cloudflare_d1' | 'cloudflare_r2' | 'oci' | 'local_sim';

export type ProviderRequestCounterMap = Partial<Record<BillableProvider, number>>;

export interface RequestDispatchEvent {
  timestampUtc: string;
  provider: BillableProvider;
  count: number;
  mode: BackupMode;
}

export interface StorageReservationEvent {
  timestampUtc: string;
  provider: BillableProvider;
  bytes: number;
}

export interface BackupOperationalState {
  schemaVersion: '1.0.0';
  monthlyRequestsByMonth: Record<string, number>;
  providerRequestsByMonth?: Record<string, ProviderRequestCounterMap>;
  simulatedRequestsByMonth?: Record<string, number>;
  requestDispatchEvents?: RequestDispatchEvent[];
  storageReservationEvents?: StorageReservationEvent[];
  legalHoldBackupIds?: string[];
  incidentHoldBackupIds?: string[];
  reconciliationSecurity?: ReconciliationAntiRollbackState;
  runs: BackupRunRecord[];
  alerts: SanitizedAlertEvent[];
  lastSuccessAt?: string;
  lastRestoreDrillAt?: string;
}

export type AlertSeverity = 'info' | 'warning' | 'critical';

export type AlertEventType =
  | 'BACKUP_STARTED'
  | 'BACKUP_COMPLETED'
  | 'BACKUP_FAILED'
  | 'BACKUP_SKIPPED_BUDGET'
  | 'BACKUP_VERIFY_PASSED'
  | 'BACKUP_VERIFY_FAILED'
  | 'BACKUP_RESTORE_DRILL_PASSED'
  | 'BACKUP_RETENTION_PLANNED'
  | 'BACKUP_PRUNED'
  | 'STORAGE_WARNING_70'
  | 'STORAGE_CRITICAL_90'
  | 'LOCK_RECOVERED';

export interface SanitizedAlertEvent {
  id: string;
  timestampUtc: string;
  severity: AlertSeverity;
  eventType: AlertEventType;
  runId?: string;
  backupId?: string;
  message: string;
  metadata?: Record<string, string | number | boolean>;
}
