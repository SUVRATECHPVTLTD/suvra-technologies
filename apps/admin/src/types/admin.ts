export type AdminRole = 'owner' | 'editor';

export interface AdminActor {
  identityId?: string;
  email: string;
  role: AdminRole;
  permissions: readonly string[];
  authMethod: 'cloudflare_zero_trust' | 'local_dev_bypass';
}

export interface ApiErrorEnvelope {
  success: false;
  error: {
    code: string;
    message: string;
    requestId?: string;
    details?: Record<string, string[]>;
  };
}

export interface ApiResponse<T> {
  ok: boolean;
  status: number;
  aborted?: boolean;
  data?: T;
  error?: {
    code: string;
    message: string;
    requestId?: string;
    details?: Record<string, string[]>;
  };
}

export interface PaginatedResult<T> {
  items: T[];
  limit: number;
  offset: number;
  hasMore: boolean;
}

export interface SecurityContextData {
  environment: 'local' | 'staging' | 'production';
  zeroTrustEnforced: boolean;
  turnstileEnforced: boolean;
  adminCorsIsolated: boolean;
  assistantAiEnabled: boolean;
  databaseState: string;
  actorRole: AdminRole;
  runtimeFlags?: {
    enableEnquiryIntake: boolean;
    enablePublicCmsApi: boolean;
    enablePricingPublication: boolean;
    enableMediaStorage: boolean;
    enablePublicMediaDelivery: boolean;
    enablePrivateAttachments: boolean;
    enableAssistantAi: boolean;
    assistantProviderMode: 'disabled' | 'synthetic_local' | 'workers_ai';
    devAuthBypass: boolean;
    enableDevTurnstileBypass: boolean;
    mediaScreeningMode: string;
    mediaStorageTierPolicy: string;
    hasAiBinding: boolean;
    hasPublicMediaBucket: boolean;
    hasPrivateAttachmentsBucket: boolean;
  };
  limits?: {
    maxBodyBytes: number;
    maxImageUploadBytes: number;
    maxPrivateDocBytes: number;
    maxPublicMediaBucketBytes: number;
    maxPrivateAttachmentsBucketBytes: number;
    maxPendingMediaUploads: number;
    assistantMaxDailyRequests: number;
    assistantMaxDailyNeurons: number;
    assistantMaxConcurrentAi: number;
    enquiryRetentionDays: number | null;
  };
  backupReadiness?: {
    statusSource: 'unconfigured_isolated_runner';
    configured: boolean;
    remoteBackupEnabled: boolean;
    scheduleEnabled: boolean;
    retentionEnabled: boolean;
    operatorMode: 'isolated_cli_only';
    note: string;
  };
}

export interface StorageBucketCounter {
  bucketScope: string;
  activeBytes: number;
  reservedBytes: number;
  activeObjectCount: number;
  pendingSessionCount: number;
  maxBucketBytes?: number;
  lastReconciledAt: string | null;
  updatedAt?: string;
}

export interface AdminOverviewData {
  generatedAt: string;
  environment: string;
  actorRole: AdminRole;
  enquiries: {
    total: number;
    byStatus: Record<string, number>;
    newCount: number;
    reviewingCount: number;
  };
  pricing: {
    totalServices: number;
    publishedCount: number;
    numericPublishedCount: number;
    byStatus: Record<string, number>;
    publicationGateEnabled: boolean;
  };
  cms: {
    articles: {
      total: number;
      byStatus: Record<string, number>;
    };
    caseStudies: {
      total: number;
      byStatus: Record<string, number>;
      byClassification: Record<string, number>;
      authorizationsByStatus: Record<string, number>;
    };
    publicCmsGateEnabled: boolean;
  };
  publicMedia: {
    totalAssets: number;
    byStatus: Record<string, number>;
    storage: StorageBucketCounter & { maxBucketBytes: number };
  };
  assistant: {
    enabled: boolean;
    aiBackendEnabled: boolean;
    runtimeAiEnabled: boolean;
    providerMode: string;
    activeModelId: string;
    dailyAiBudgetRequests: number;
    dailyNeuronBudget: number;
    todayUsage: {
      dayBucket: string;
      aiRequestCount: number;
      faqInterceptCount: number;
      quotaRejectedCount: number;
      neuronsEstimated: number;
      neuronsReserved: number;
      neuronsProviderConfirmed: number;
      aiFailureCount: number;
      promptInjectionBlockedCount: number;
      sensitiveDataBlockedCount: number;
    };
    circuitBreakerState: string;
    circuitBreakerFailures: number;
    knowledgeTotal: number;
    knowledgeByStatus: Record<string, number>;
  };
  privateAttachments: {
    byStatus: Record<string, number>;
    totalAssets: number;
    storage: StorageBucketCounter & { maxBucketBytes: number };
  } | null;
  auditSummary: {
    totalEvents: number;
    deniedEvents: number;
    errorEvents: number;
    latestEventAt: string | null;
  } | null;
  readinessGates: {
    enableEnquiryIntake: boolean;
    enablePublicCmsApi: boolean;
    enablePricingPublication: boolean;
    enableMediaStorage: boolean;
    enablePublicMediaDelivery: boolean;
    enablePrivateAttachments: boolean;
    enableAssistantAi: boolean;
    assistantProviderMode: string;
    enforceZeroTrust: boolean;
    enforceTurnstile: boolean;
  } | null;
}

export interface AdminEnquiryListItem {
  id: string;
  referenceCode: string;
  sourceChannel: string;
  fullName: string;
  email: string;
  companyName: string | null;
  services: string[];
  budgetRange: string;
  timeline: string;
  status: string;
  notificationStatus: string;
  version: number;
  legalHold: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface AdminEnquiryDetail extends AdminEnquiryListItem {
  phone: string | null;
  projectDescription: string | null;
  lawfulBasis: string;
  enquiryNoticeAcknowledged: boolean;
  processingConsent: boolean;
  marketingConsent: boolean;
  privacyNoticeVersion: string;
  consentRecordedAt: string | null;
  internalNotes: string | null;
  retentionUntil: string | null;
  deletionRequestedAt: string | null;
}

export interface AdminPricingConfig {
  serviceId: string;
  pricingType: string;
  startingPrice: number | null;
  currency: 'INR';
  locale: 'en-IN';
  billingInterval: string;
  pricingStatus: string;
  estimatedDuration: string | null;
  includedDeliverablesJson: string;
  exclusionsJson: string;
  isPublished: number;
  version: number;
  currentDraftRevisionId: string | null;
  publishedRevisionId: string | null;
  publishedAt: string | null;
  unpublishedAt: string | null;
  updatedByActor: string;
  updatedAt: string;
}

export interface PricingRevision {
  id: string;
  serviceId: string;
  revisionNumber: number;
  pricingType: string;
  startingPrice: number | null;
  currency: 'INR';
  locale: 'en-IN';
  billingInterval: string;
  estimatedDuration: string | null;
  includedDeliverablesJson: string;
  exclusionsJson: string;
  reviewStatus: string;
  changeSummary: string;
  createdByActor: string;
  submittedByActor: string | null;
  submittedAt: string | null;
  approvedByActor: string | null;
  approvedAt: string | null;
  approvalNote: string | null;
  rejectedReason: string | null;
  rejectedAt: string | null;
  publishedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface AdminPricingDetail {
  config: AdminPricingConfig;
  currentDraftRevision: PricingRevision | null;
  publishedRevision: PricingRevision | null;
}

export interface CmsArticleRecord {
  id: string;
  slug: string;
  status: string;
  version: number;
  currentRevisionId: string | null;
  publishedRevisionId: string | null;
  publishedAt: string | null;
  unpublishedAt: string | null;
  archivedAt: string | null;
  createdByActor: string;
  updatedByActor: string;
  createdAt: string;
  updatedAt: string;
}

export interface CmsArticleRevision {
  id: string;
  articleId: string;
  revisionNumber: number;
  title: string;
  category: string;
  summary: string;
  readTime: string;
  authorAttribution: string;
  sectionsJson: string;
  relatedSlugsJson: string;
  mediaRef: string | null;
  mediaAssetId: string | null;
  seoTitle: string;
  seoDescription: string;
  canonicalPath: string;
  noindex: number;
  reviewStatus: string;
  changeSummary: string;
  createdByActor: string;
  submittedByActor: string | null;
  submittedAt: string | null;
  approvedByActor: string | null;
  approvedAt: string | null;
  rejectedReason: string | null;
  rejectedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface AdminArticleListItem {
  article: CmsArticleRecord;
  currentRevision: {
    id: string;
    revisionNumber: number;
    title: string;
    category: string;
    reviewStatus: string;
    updatedAt: string;
  } | null;
}

export interface AdminArticleDetail {
  article: CmsArticleRecord;
  currentRevision: CmsArticleRevision | null;
  publishedRevision: CmsArticleRevision | null;
}

export interface CmsCaseStudyRecord {
  id: string;
  slug: string;
  status: string;
  projectClassification: string;
  isConcept: number;
  version: number;
  currentRevisionId: string | null;
  publishedRevisionId: string | null;
  publishedAt: string | null;
  unpublishedAt: string | null;
  archivedAt: string | null;
  createdByActor: string;
  updatedByActor: string;
  createdAt: string;
  updatedAt: string;
}

export interface CmsCaseStudyRevision {
  id: string;
  caseStudyId: string;
  revisionNumber: number;
  title: string;
  category: string;
  displayLabel: string;
  summary: string;
  challenge: string;
  approach: string;
  implementationJson: string;
  intendedOutcomesJson: string;
  stackJson: string;
  mediaRef: string | null;
  mediaAssetId: string | null;
  clientAuthorizationId: string | null;
  seoTitle: string;
  seoDescription: string;
  canonicalPath: string;
  noindex: number;
  reviewStatus: string;
  changeSummary: string;
  createdByActor: string;
  submittedByActor: string | null;
  submittedAt: string | null;
  approvedByActor: string | null;
  approvedAt: string | null;
  rejectedReason: string | null;
  rejectedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface ClientAuthorizationRecord {
  id: string;
  caseStudyId: string;
  clientReference: string;
  authorizationScope: string;
  verificationStatus: string;
  verifiedByActor: string | null;
  verifiedAt: string | null;
  expiresAt: string | null;
  revokedByActor: string | null;
  revokedAt: string | null;
  revocationReason: string | null;
  internalEvidenceRef: string;
  createdAt: string;
  updatedAt: string;
}

export interface AdminCaseStudyListItem {
  caseStudy: CmsCaseStudyRecord;
  currentRevision: {
    id: string;
    revisionNumber: number;
    title: string;
    category: string;
    displayLabel: string;
    reviewStatus: string;
    updatedAt: string;
  } | null;
}

export interface AdminCaseStudyDetail {
  caseStudy: CmsCaseStudyRecord;
  currentRevision: CmsCaseStudyRevision | null;
  publishedRevision: CmsCaseStudyRevision | null;
  authorizations: ClientAuthorizationRecord[];
}

export interface AdminMediaAsset {
  id: string;
  bucketScope: 'public_cms' | 'private_attachments';
  category: string;
  storageTier: string;
  objectKey: string;
  originalFilenameSanitized: string;
  declaredMimeType: string;
  sniffedMimeType: string | null;
  fileExtension: string;
  byteSize: number;
  sha256: string | null;
  width: number | null;
  height: number | null;
  altText: string | null;
  caption: string | null;
  lifecycleStatus: string;
  validationStatus: string;
  screeningStatus: string;
  screeningProvider: string | null;
  isClientAuthorizedProject: boolean;
  clientAuthorizationId: string | null;
  linkedResourceType: string | null;
  linkedResourceId: string | null;
  legalHold: boolean;
  retentionUntil: string | null;
  version: number;
  createdByActor: string;
  submittedByActor: string | null;
  submittedAt: string | null;
  approvedByActor: string | null;
  approvedAt: string | null;
  withdrawnByActor: string | null;
  withdrawnAt: string | null;
  withdrawalReason: string | null;
  deletedAt: string | null;
  createdAt: string;
  updatedAt: string;
  publicDeliveryUrl: string | null;
}

export interface MediaUploadInitiation {
  uploadId: string;
  assetId: string;
  uploadStatus: string;
  bucketScope: string;
  category: string;
  storageTier: string;
  objectKey: string;
  uploadUrl: string;
  uploadToken: string;
  expiresAt: string;
  maxBytes: number;
  expectedMimeType: string;
  sanitizedFilename: string;
}

export interface MediaReconciliationReport {
  dryRun: boolean;
  expiredSessionsCleared: number;
  orphanedAssetsFlagged: number;
  publicCounterAdjusted: boolean;
  privateCounterAdjusted: boolean;
  reconciledAt: string;
  counters: StorageBucketCounter[];
}

export interface AssistantConfigRow {
  id: string;
  enabled: number;
  aiBackendEnabled: number;
  activeModelId: string;
  maxInputChars: number;
  maxOutputTokens: number;
  maxContextTurns: number;
  maxSessionAiRequests: number;
  sessionWindowSeconds: number;
  dailyAiBudgetRequests: number;
  dailyNeuronBudget: number;
  maxConcurrentAi: number;
  requestTimeoutMs: number;
  welcomeMessage: string;
  fallbackMessage: string;
  version: number;
  updatedByActor: string;
  updatedAt: string;
}

export interface AssistantUsageLogRow {
  dayBucket: string;
  aiRequestCount: number;
  faqInterceptCount: number;
  quotaRejectedCount: number;
  neuronsEstimated: number;
  neuronsReserved: number;
  neuronsProviderConfirmed: number;
  aiFailureCount: number;
  aiTimeoutCount: number;
  promptInjectionBlockedCount: number;
  sensitiveDataBlockedCount: number;
  accountingOvershootCount: number;
  tokensInputEstimated: number;
  tokensOutputEstimated: number;
  updatedAt: string;
}

export interface AssistantCircuitBreakerRow {
  id: string;
  state: string;
  consecutiveFailures: number;
  lastFailureCode: string | null;
  lastFailureAt: string | null;
  openedAt: string | null;
  openedUntil: string | null;
  overshootTrippedCount: number;
  updatedAt: string;
}

export interface WorkersAiModelSpec {
  id: string;
  displayName: string;
  inputNeuronsPer1MTokens: number;
  outputNeuronsPer1MTokens: number;
  contextWindowTokens: number;
  supportsMultilingual: boolean;
  recommendedDefault: boolean;
  verificationNote: string;
}

export interface AdminAssistantResponse {
  config: AssistantConfigRow;
  todayUsage: AssistantUsageLogRow;
  circuitBreaker: AssistantCircuitBreakerRow;
  runtimeGate: {
    enableAssistantAi: boolean;
    assistantProviderMode: 'disabled' | 'synthetic_local' | 'workers_ai';
    hasAiBinding: boolean;
    hardCaps: {
      maxDailyRequests: number;
      maxDailyNeurons: number;
      maxConcurrentAi: number;
      maxSessionRequests: number;
      sessionWindowSeconds: number;
      requestTimeoutMs: number;
      maxInputChars: number;
      maxOutputTokens: number;
      maxContextTurns: number;
    };
  };
  models: WorkersAiModelSpec[];
}

export interface AiKnowledgeEntryRow {
  id: string;
  slug: string;
  category: string;
  serviceSlug: string | null;
  title: string;
  summaryEn: string;
  summaryHi: string | null;
  summaryHinglish: string | null;
  keywordsJson: string;
  internalRoute: string | null;
  sourceType: string;
  sourceId: string | null;
  sourceRevisionId: string | null;
  clientAuthorizationId: string | null;
  status: string;
  version: number;
  currentRevisionId: string | null;
  publishedRevisionId: string | null;
  publishedAt: string | null;
  unpublishedAt: string | null;
  archivedAt: string | null;
  createdByActor: string;
  updatedByActor: string;
  createdAt: string;
  updatedAt: string;
}

export interface AiKnowledgeRevisionRow {
  id: string;
  entryId: string;
  revisionNumber: number;
  title: string;
  category: string;
  serviceSlug: string | null;
  summaryEn: string;
  summaryHi: string | null;
  summaryHinglish: string | null;
  keywordsJson: string;
  internalRoute: string | null;
  sourceType: string;
  sourceId: string | null;
  sourceRevisionId: string | null;
  clientAuthorizationId: string | null;
  reviewStatus: string;
  changeSummary: string;
  createdByActor: string;
  submittedByActor: string | null;
  submittedAt: string | null;
  approvedByActor: string | null;
  approvedAt: string | null;
  rejectedReason: string | null;
  rejectedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface AdminAiKnowledgeListItem {
  entry: AiKnowledgeEntryRow;
  currentRevision: {
    id: string;
    revisionNumber: number;
    title: string;
    category: string;
    reviewStatus: string;
    updatedAt: string;
  } | null;
}

export interface AdminAiKnowledgeDetail {
  entry: AiKnowledgeEntryRow;
  currentRevision: AiKnowledgeRevisionRow | null;
  publishedRevision: AiKnowledgeRevisionRow | null;
}

export interface AuditLogRow {
  id: string;
  requestId: string;
  eventCategory: string;
  eventType: string;
  actorIdentityId: string | null;
  actorEmailMasked: string | null;
  actorRole: string | null;
  targetCategory: string;
  targetId: string;
  outcome: string;
  reasonCode: string | null;
  ipHashPrefix: string | null;
  metadataJson: string | null;
  createdAt: string;
}
