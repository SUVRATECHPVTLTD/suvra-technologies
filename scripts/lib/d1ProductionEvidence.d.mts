export const VERIFIED_CLOUDFLARE_ACCOUNT_ID: string;
export const DEFAULT_APPROVED_OWNER_EMAIL: string;

export interface D1EvidenceIssue {
  code: string;
  check: string;
  message: string;
  remediation: string;
}

export interface D1VerifiedExecutionContext {
  authorizationId: string;
  operation: 'd1_production_migration' | 'd1_production_init';
  revision: number;
  approvedByOwnerId: string;
  approvedByOwnerEmail: string;
  rosterId: string;
  rosterRevision: number;
  stagingEvidenceId: string;
  backupReadinessEvidenceId: string;
  backupId: string;
  antiReplayStatePath: string;
  reverifyAndConsume: (consumeForExecution: boolean) => unknown;
}

export class D1EvidenceError extends Error {
  readonly code: string;
  constructor(code: string, message: string);
}

export function sha256Text(text: string): string;
export function sha256CanonicalJson(value: unknown): string;
export function readCanonicalRegularFileStrict(
  filePath: string,
  label: string,
  options?: { requireOwnerOnlyMode?: boolean | undefined; missingCode?: string | undefined }
): { path: string; raw: string; sha256: string };
export function writeAtomicRestrictedFile(filePath: string, content: string, mode?: number): void;

export function verifyProductionD1WritePreconditions(params: {
  operation: 'd1_production_migration' | 'd1_production_init';
  chainMigrations: Array<{ idx: number; fileName: string; sha256: string }>;
  env: Record<string, string | undefined>;
  authKeystoreFile?: string | null | undefined;
  ownerRosterFile?: string | null | undefined;
  stagingEvidenceFile?: string | null | undefined;
  backupReadinessFile?: string | null | undefined;
  productionAuthFile?: string | null | undefined;
  antiReplayStateFile?: string | null | undefined;
  nowUtc?: string | undefined;
}): {
  ok: boolean;
  issues: D1EvidenceIssue[];
  verified: D1VerifiedExecutionContext | null;
};

export function generateEd25519KeyPair(): { publicKeyPem: string; privateKeyPem: string };
export function signTrustedCurrentAdminRoster(
  roster: Record<string, unknown>,
  signer: { authorizationKeyId: string; privateKeyPem: string; environment?: string | undefined }
): Record<string, unknown>;
export function signD1StagingVerificationEvidence(
  evidence: Record<string, unknown>,
  signer: { authorizationKeyId: string; privateKeyPem: string; environment?: string | undefined }
): Record<string, unknown>;
export function signD1BackupReadinessEvidence(
  evidence: Record<string, unknown>,
  signer: { authorizationKeyId: string; privateKeyPem: string; environment?: string | undefined }
): Record<string, unknown>;
export function signD1ProductionAuthorization(
  authorization: Record<string, unknown>,
  signer: { authorizationKeyId: string; privateKeyPem: string; environment?: string | undefined }
): Record<string, unknown>;
