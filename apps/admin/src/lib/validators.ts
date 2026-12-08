import type {
  AdminActor,
  AdminAiKnowledgeDetail,
  AdminAiKnowledgeListItem,
  AdminArticleDetail,
  AdminArticleListItem,
  AdminAssistantResponse,
  AdminCaseStudyDetail,
  AdminCaseStudyListItem,
  AdminEnquiryDetail,
  AdminEnquiryListItem,
  AdminMediaAsset,
  AdminOverviewData,
  AdminPricingConfig,
  AdminPricingDetail,
  AiKnowledgeEntryRow,
  AiKnowledgeRevisionRow,
  AssistantCircuitBreakerRow,
  AssistantConfigRow,
  AssistantUsageLogRow,
  AuditLogRow,
  ClientAuthorizationRecord,
  CmsArticleRecord,
  CmsArticleRevision,
  CmsCaseStudyRecord,
  CmsCaseStudyRevision,
  MediaReconciliationReport,
  MediaUploadInitiation,
  PaginatedResult,
  PricingRevision,
  SecurityContextData,
  StorageBucketCounter,
  WorkersAiModelSpec,
} from '../types/admin';

export type ValidationResult<T> =
  | { valid: true; data: T }
  | { valid: false; reason: string };

export type ResponseValidator<T> = (value: unknown) => ValidationResult<T>;

const LOOPBACK_HOSTNAMES = new Set(['127.0.0.1', 'localhost', '::1', '[::1]']);

export function isLoopbackHostname(hostname: string): boolean {
  return LOOPBACK_HOSTNAMES.has(hostname.trim().toLowerCase());
}

export function validateApiBaseUrl(raw: string): string {
  const trimmed = raw.trim().replace(/\/+$/, '');
  if (trimmed === '') {
    return '';
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error(`Invalid VITE_API_BASE_URL: "${trimmed}" is not a valid URL.`);
  }

  if (parsed.username !== '' || parsed.password !== '') {
    throw new Error('VITE_API_BASE_URL must not contain embedded user credentials.');
  }

  if (parsed.search !== '' || parsed.hash !== '') {
    throw new Error('VITE_API_BASE_URL must not include query strings or hash fragments.');
  }

  if (parsed.protocol === 'https:') {
    return trimmed;
  }

  if (parsed.protocol === 'http:' && isLoopbackHostname(parsed.hostname)) {
    return trimmed;
  }

  throw new Error(
    `Unsupported VITE_API_BASE_URL scheme/origin (${parsed.protocol}//${parsed.hostname}). Use HTTPS or loopback HTTP only.`
  );
}

export function validateApiRelativePath(path: string): string {
  const trimmed = path.trim();
  if (!trimmed.startsWith('/api/')) {
    throw new Error(`Admin API path must start with "/api/": received "${trimmed}".`);
  }
  if (trimmed.startsWith('//') || trimmed.includes('://') || trimmed.includes('\\')) {
    throw new Error(`Admin API path contains disallowed protocol or path characters: "${trimmed}".`);
  }
  const pathOnly = trimmed.split(/[?#]/, 1)[0] ?? trimmed;
  const segments = pathOnly.split('/');
  if (segments.some((seg) => seg === '..' || seg === '.')) {
    throw new Error(`Admin API path contains disallowed dot-segment traversal: "${trimmed}".`);
  }
  return trimmed;
}

function fail<T>(reason: string): ValidationResult<T> {
  return { valid: false, reason };
}

function ok<T>(data: T): ValidationResult<T> {
  return { valid: true, data };
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isString(value: unknown): value is string {
  return typeof value === 'string';
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0;
}

function isNullableString(value: unknown): value is string | null {
  return value === null || typeof value === 'string';
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function isNullableNumber(value: unknown): value is number | null {
  return value === null || isFiniteNumber(value);
}

function isBoolean(value: unknown): value is boolean {
  return typeof value === 'boolean';
}

function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((item) => typeof item === 'string');
}

function isNumberRecord(value: unknown): value is Record<string, number> {
  if (!isPlainObject(value)) return false;
  return Object.values(value).every((v) => isFiniteNumber(v));
}

function validateArray<T>(
  value: unknown,
  label: string,
  itemValidator: ResponseValidator<T>
): ValidationResult<T[]> {
  if (!Array.isArray(value)) {
    return fail(`${label} must be an array`);
  }
  const out: T[] = [];
  for (let i = 0; i < value.length; i += 1) {
    const res = itemValidator(value[i]);
    if (!res.valid) {
      return fail(`${label}[${i}]: ${res.reason}`);
    }
    out.push(res.data);
  }
  return ok(out);
}

export function validateSuccessEnvelope<T>(
  parsed: unknown,
  dataValidator: ResponseValidator<T>
): ValidationResult<T> {
  if (!isPlainObject(parsed) || parsed.success !== true || !('data' in parsed)) {
    return fail('Response body must be a JSON object with success === true and data');
  }
  return dataValidator(parsed.data);
}

export function validateErrorEnvelope(parsed: unknown): ValidationResult<{
  code: string;
  message: string;
  requestId?: string;
  details?: Record<string, string[]>;
}> {
  if (!isPlainObject(parsed) || parsed.success !== false || !isPlainObject(parsed.error)) {
    return fail('Invalid error envelope');
  }
  const err = parsed.error;
  if (!isNonEmptyString(err.code) || !isNonEmptyString(err.message)) {
    return fail('Error envelope must contain non-empty code and message strings');
  }
  if (err.requestId !== undefined && !isString(err.requestId)) {
    return fail('Error requestId must be a string');
  }
  let validatedDetails: Record<string, string[]> | undefined;
  if (err.details !== undefined) {
    if (!isPlainObject(err.details)) {
      return fail('Error details must be an object');
    }
    for (const val of Object.values(err.details)) {
      if (!isStringArray(val)) {
        return fail('Error details entries must be string arrays');
      }
    }
    validatedDetails = err.details as Record<string, string[]>;
  }
  return ok({
    code: err.code,
    message: err.message,
    ...(err.requestId !== undefined ? { requestId: err.requestId } : {}),
    ...(validatedDetails !== undefined ? { details: validatedDetails } : {}),
  });
}

export const validateAdminActor: ResponseValidator<AdminActor> = (value) => {
  if (!isPlainObject(value)) return fail('AdminActor must be an object');
  if (!isNonEmptyString(value.email)) return fail('AdminActor.email must be a non-empty string');
  if (value.role !== 'owner' && value.role !== 'editor') {
    return fail('AdminActor.role must be owner or editor');
  }
  if (!isStringArray(value.permissions)) {
    return fail('AdminActor.permissions must be a string array');
  }
  if (
    value.authMethod !== 'cloudflare_zero_trust' &&
    value.authMethod !== 'local_dev_bypass'
  ) {
    return fail('AdminActor.authMethod is invalid');
  }
  if (value.identityId !== undefined && !isString(value.identityId)) {
    return fail('AdminActor.identityId must be a string');
  }
  return ok(value as unknown as AdminActor);
};

export const validateSecurityContext: ResponseValidator<SecurityContextData> = (value) => {
  if (!isPlainObject(value)) return fail('SecurityContextData must be an object');
  if (
    value.environment !== 'local' &&
    value.environment !== 'staging' &&
    value.environment !== 'production'
  ) {
    return fail('SecurityContextData.environment is invalid');
  }
  if (
    !isBoolean(value.zeroTrustEnforced) ||
    !isBoolean(value.turnstileEnforced) ||
    !isBoolean(value.adminCorsIsolated) ||
    !isBoolean(value.assistantAiEnabled)
  ) {
    return fail('SecurityContextData boolean posture flags are invalid');
  }
  if (!isString(value.databaseState)) {
    return fail('SecurityContextData.databaseState must be a string');
  }
  if (value.actorRole !== 'owner' && value.actorRole !== 'editor') {
    return fail('SecurityContextData.actorRole must be owner or editor');
  }
  if (value.runtimeFlags !== undefined) {
    if (!isPlainObject(value.runtimeFlags)) {
      return fail('SecurityContextData.runtimeFlags must be an object');
    }
    const rf = value.runtimeFlags;
    if (
      !isBoolean(rf.enableEnquiryIntake) ||
      !isBoolean(rf.enablePublicCmsApi) ||
      !isBoolean(rf.enablePricingPublication) ||
      !isBoolean(rf.enableMediaStorage) ||
      !isBoolean(rf.enablePublicMediaDelivery) ||
      !isBoolean(rf.enablePrivateAttachments) ||
      !isBoolean(rf.enableAssistantAi) ||
      !isBoolean(rf.devAuthBypass) ||
      !isBoolean(rf.enableDevTurnstileBypass) ||
      !isBoolean(rf.hasAiBinding) ||
      !isBoolean(rf.hasPublicMediaBucket) ||
      !isBoolean(rf.hasPrivateAttachmentsBucket)
    ) {
      return fail('SecurityContextData.runtimeFlags booleans are invalid');
    }
    if (
      rf.assistantProviderMode !== 'disabled' &&
      rf.assistantProviderMode !== 'synthetic_local' &&
      rf.assistantProviderMode !== 'workers_ai'
    ) {
      return fail('SecurityContextData.runtimeFlags.assistantProviderMode is invalid');
    }
    if (!isString(rf.mediaScreeningMode) || !isString(rf.mediaStorageTierPolicy)) {
      return fail('SecurityContextData.runtimeFlags media strings are invalid');
    }
  }
  if (value.limits !== undefined) {
    if (!isPlainObject(value.limits)) {
      return fail('SecurityContextData.limits must be an object');
    }
    const lim = value.limits;
    if (
      !isFiniteNumber(lim.maxBodyBytes) ||
      !isFiniteNumber(lim.maxImageUploadBytes) ||
      !isFiniteNumber(lim.maxPrivateDocBytes) ||
      !isFiniteNumber(lim.maxPublicMediaBucketBytes) ||
      !isFiniteNumber(lim.maxPrivateAttachmentsBucketBytes) ||
      !isFiniteNumber(lim.maxPendingMediaUploads) ||
      !isFiniteNumber(lim.assistantMaxDailyRequests) ||
      !isFiniteNumber(lim.assistantMaxDailyNeurons) ||
      !isFiniteNumber(lim.assistantMaxConcurrentAi) ||
      !isNullableNumber(lim.enquiryRetentionDays)
    ) {
      return fail('SecurityContextData.limits numeric fields are invalid');
    }
  }
  return ok(value as unknown as SecurityContextData);
};

export const validateStorageBucketCounter: ResponseValidator<StorageBucketCounter> = (value) => {
  if (!isPlainObject(value)) return fail('StorageBucketCounter must be an object');
  if (!isString(value.bucketScope)) return fail('StorageBucketCounter.bucketScope must be a string');
  if (
    !isFiniteNumber(value.activeBytes) ||
    !isFiniteNumber(value.reservedBytes) ||
    !isFiniteNumber(value.activeObjectCount) ||
    !isFiniteNumber(value.pendingSessionCount)
  ) {
    return fail('StorageBucketCounter numeric counters are invalid');
  }
  if (value.maxBucketBytes !== undefined && !isFiniteNumber(value.maxBucketBytes)) {
    return fail('StorageBucketCounter.maxBucketBytes must be a number');
  }
  if (!isNullableString(value.lastReconciledAt)) {
    return fail('StorageBucketCounter.lastReconciledAt must be string or null');
  }
  if (value.updatedAt !== undefined && !isString(value.updatedAt)) {
    return fail('StorageBucketCounter.updatedAt must be a string');
  }
  return ok(value as unknown as StorageBucketCounter);
};

function validateOverviewStorageSummary(value: unknown, label: string): ValidationResult<unknown> {
  if (!isPlainObject(value)) return fail(`${label} must be an object`);
  if (
    !isFiniteNumber(value.activeBytes) ||
    !isFiniteNumber(value.reservedBytes) ||
    !isFiniteNumber(value.activeObjectCount) ||
    !isFiniteNumber(value.pendingSessionCount) ||
    !isFiniteNumber(value.maxBucketBytes) ||
    !isNullableString(value.lastReconciledAt)
  ) {
    return fail(`${label} storage fields are invalid`);
  }
  return ok(value);
}

export const validateAdminOverview: ResponseValidator<AdminOverviewData> = (value) => {
  if (!isPlainObject(value)) return fail('AdminOverviewData must be an object');
  if (!isString(value.generatedAt) || !isString(value.environment)) {
    return fail('AdminOverviewData.generatedAt and environment must be strings');
  }
  if (value.actorRole !== 'owner' && value.actorRole !== 'editor') {
    return fail('AdminOverviewData.actorRole must be owner or editor');
  }
  if (
    !isPlainObject(value.enquiries) ||
    !isFiniteNumber(value.enquiries.total) ||
    !isNumberRecord(value.enquiries.byStatus) ||
    !isFiniteNumber(value.enquiries.newCount) ||
    !isFiniteNumber(value.enquiries.reviewingCount)
  ) {
    return fail('AdminOverviewData.enquiries is invalid');
  }
  if (
    !isPlainObject(value.pricing) ||
    !isFiniteNumber(value.pricing.totalServices) ||
    !isFiniteNumber(value.pricing.publishedCount) ||
    !isFiniteNumber(value.pricing.numericPublishedCount) ||
    !isNumberRecord(value.pricing.byStatus) ||
    !isBoolean(value.pricing.publicationGateEnabled)
  ) {
    return fail('AdminOverviewData.pricing is invalid');
  }
  if (
    !isPlainObject(value.cms) ||
    !isPlainObject(value.cms.articles) ||
    !isFiniteNumber(value.cms.articles.total) ||
    !isNumberRecord(value.cms.articles.byStatus) ||
    !isPlainObject(value.cms.caseStudies) ||
    !isFiniteNumber(value.cms.caseStudies.total) ||
    !isNumberRecord(value.cms.caseStudies.byStatus) ||
    !isNumberRecord(value.cms.caseStudies.byClassification) ||
    !isNumberRecord(value.cms.caseStudies.authorizationsByStatus) ||
    !isBoolean(value.cms.publicCmsGateEnabled)
  ) {
    return fail('AdminOverviewData.cms is invalid');
  }
  if (
    !isPlainObject(value.publicMedia) ||
    !isFiniteNumber(value.publicMedia.totalAssets) ||
    !isNumberRecord(value.publicMedia.byStatus)
  ) {
    return fail('AdminOverviewData.publicMedia is invalid');
  }
  const pubStorage = validateOverviewStorageSummary(
    value.publicMedia.storage,
    'AdminOverviewData.publicMedia.storage'
  );
  if (!pubStorage.valid) return fail(pubStorage.reason);

  if (
    !isPlainObject(value.assistant) ||
    !isBoolean(value.assistant.enabled) ||
    !isBoolean(value.assistant.aiBackendEnabled) ||
    !isBoolean(value.assistant.runtimeAiEnabled) ||
    !isString(value.assistant.providerMode) ||
    !isString(value.assistant.activeModelId) ||
    !isFiniteNumber(value.assistant.dailyAiBudgetRequests) ||
    !isFiniteNumber(value.assistant.dailyNeuronBudget) ||
    !isPlainObject(value.assistant.todayUsage) ||
    !isString(value.assistant.todayUsage.dayBucket) ||
    !isFiniteNumber(value.assistant.todayUsage.aiRequestCount) ||
    !isFiniteNumber(value.assistant.todayUsage.faqInterceptCount) ||
    !isFiniteNumber(value.assistant.todayUsage.quotaRejectedCount) ||
    !isFiniteNumber(value.assistant.todayUsage.neuronsEstimated) ||
    !isFiniteNumber(value.assistant.todayUsage.neuronsReserved) ||
    !isFiniteNumber(value.assistant.todayUsage.neuronsProviderConfirmed) ||
    !isFiniteNumber(value.assistant.todayUsage.aiFailureCount) ||
    !isFiniteNumber(value.assistant.todayUsage.promptInjectionBlockedCount) ||
    !isFiniteNumber(value.assistant.todayUsage.sensitiveDataBlockedCount) ||
    !isString(value.assistant.circuitBreakerState) ||
    !isFiniteNumber(value.assistant.circuitBreakerFailures) ||
    !isFiniteNumber(value.assistant.knowledgeTotal) ||
    !isNumberRecord(value.assistant.knowledgeByStatus)
  ) {
    return fail('AdminOverviewData.assistant is invalid');
  }

  if (value.privateAttachments !== null) {
    if (
      !isPlainObject(value.privateAttachments) ||
      !isNumberRecord(value.privateAttachments.byStatus) ||
      !isFiniteNumber(value.privateAttachments.totalAssets)
    ) {
      return fail('AdminOverviewData.privateAttachments must be null or valid object');
    }
    const privStorage = validateOverviewStorageSummary(
      value.privateAttachments.storage,
      'AdminOverviewData.privateAttachments.storage'
    );
    if (!privStorage.valid) return fail(privStorage.reason);
  }

  if (value.auditSummary !== null) {
    if (
      !isPlainObject(value.auditSummary) ||
      !isFiniteNumber(value.auditSummary.totalEvents) ||
      !isFiniteNumber(value.auditSummary.deniedEvents) ||
      !isFiniteNumber(value.auditSummary.errorEvents) ||
      !isNullableString(value.auditSummary.latestEventAt)
    ) {
      return fail('AdminOverviewData.auditSummary must be null or valid object');
    }
  }

  if (value.readinessGates !== null) {
    if (
      !isPlainObject(value.readinessGates) ||
      !isBoolean(value.readinessGates.enableEnquiryIntake) ||
      !isBoolean(value.readinessGates.enablePublicCmsApi) ||
      !isBoolean(value.readinessGates.enablePricingPublication) ||
      !isBoolean(value.readinessGates.enableMediaStorage) ||
      !isBoolean(value.readinessGates.enablePublicMediaDelivery) ||
      !isBoolean(value.readinessGates.enablePrivateAttachments) ||
      !isBoolean(value.readinessGates.enableAssistantAi) ||
      !isString(value.readinessGates.assistantProviderMode) ||
      !isBoolean(value.readinessGates.enforceZeroTrust) ||
      !isBoolean(value.readinessGates.enforceTurnstile)
    ) {
      return fail('AdminOverviewData.readinessGates must be null or valid object');
    }
  }

  return ok(value as unknown as AdminOverviewData);
};

export function validatePaginatedResult<T>(
  itemValidator: ResponseValidator<T>,
  label = 'PaginatedResult'
): ResponseValidator<PaginatedResult<T>> {
  return (value) => {
    if (!isPlainObject(value)) return fail(`${label} must be an object`);
    if (!isFiniteNumber(value.limit) || !isFiniteNumber(value.offset) || !isBoolean(value.hasMore)) {
      return fail(`${label} pagination metadata (limit, offset, hasMore) is invalid`);
    }
    const itemsRes = validateArray(value.items, `${label}.items`, itemValidator);
    if (!itemsRes.valid) return fail(itemsRes.reason);
    return ok({
      items: itemsRes.data,
      limit: value.limit,
      offset: value.offset,
      hasMore: value.hasMore,
    });
  };
}

export const validateEnquiryListItem: ResponseValidator<AdminEnquiryListItem> = (value) => {
  if (!isPlainObject(value)) return fail('AdminEnquiryListItem must be an object');
  if (
    !isNonEmptyString(value.id) ||
    !isNonEmptyString(value.referenceCode) ||
    !isString(value.sourceChannel) ||
    !isString(value.fullName) ||
    !isString(value.email) ||
    !isNullableString(value.companyName) ||
    !isStringArray(value.services) ||
    !isString(value.budgetRange) ||
    !isString(value.timeline) ||
    !isString(value.status) ||
    !isString(value.notificationStatus) ||
    !isFiniteNumber(value.version) ||
    !isBoolean(value.legalHold) ||
    !isString(value.createdAt) ||
    !isString(value.updatedAt)
  ) {
    return fail('AdminEnquiryListItem contains invalid or missing fields');
  }
  return ok(value as unknown as AdminEnquiryListItem);
};

export const validateEnquiryDetail: ResponseValidator<AdminEnquiryDetail> = (value) => {
  const baseRes = validateEnquiryListItem(value);
  if (!baseRes.valid) return fail(baseRes.reason);
  const obj = value as Record<string, unknown>;
  if (
    !isNullableString(obj.phone) ||
    !isNullableString(obj.projectDescription) ||
    !isString(obj.lawfulBasis) ||
    !isBoolean(obj.enquiryNoticeAcknowledged) ||
    !isBoolean(obj.processingConsent) ||
    !isBoolean(obj.marketingConsent) ||
    !isString(obj.privacyNoticeVersion) ||
    !isNullableString(obj.consentRecordedAt) ||
    !isNullableString(obj.internalNotes) ||
    !isNullableString(obj.retentionUntil) ||
    !isNullableString(obj.deletionRequestedAt)
  ) {
    return fail('AdminEnquiryDetail contains invalid or missing fields');
  }
  return ok(value as unknown as AdminEnquiryDetail);
};

export const validateEnquiryDetailWrapper: ResponseValidator<{ enquiry: AdminEnquiryDetail }> = (
  value
) => {
  if (!isPlainObject(value)) return fail('Enquiry wrapper must be an object');
  const res = validateEnquiryDetail(value.enquiry);
  if (!res.valid) return fail(res.reason);
  return ok({ enquiry: res.data });
};

export const validatePricingConfig: ResponseValidator<AdminPricingConfig> = (value) => {
  if (!isPlainObject(value)) return fail('AdminPricingConfig must be an object');
  if (
    !isNonEmptyString(value.serviceId) ||
    !isString(value.pricingType) ||
    !isNullableNumber(value.startingPrice) ||
    value.currency !== 'INR' ||
    value.locale !== 'en-IN' ||
    !isString(value.billingInterval) ||
    !isString(value.pricingStatus) ||
    !isNullableString(value.estimatedDuration) ||
    !isString(value.includedDeliverablesJson) ||
    !isString(value.exclusionsJson) ||
    !isFiniteNumber(value.isPublished) ||
    !isFiniteNumber(value.version) ||
    !isNullableString(value.currentDraftRevisionId) ||
    !isNullableString(value.publishedRevisionId) ||
    !isNullableString(value.publishedAt) ||
    !isNullableString(value.unpublishedAt) ||
    !isString(value.updatedByActor) ||
    !isString(value.updatedAt)
  ) {
    return fail('AdminPricingConfig violates INR/en-IN or schema contract');
  }
  return ok(value as unknown as AdminPricingConfig);
};

export const validatePricingRevision: ResponseValidator<PricingRevision> = (value) => {
  if (!isPlainObject(value)) return fail('PricingRevision must be an object');
  if (
    !isNonEmptyString(value.id) ||
    !isNonEmptyString(value.serviceId) ||
    !isFiniteNumber(value.revisionNumber) ||
    !isString(value.pricingType) ||
    !isNullableNumber(value.startingPrice) ||
    value.currency !== 'INR' ||
    value.locale !== 'en-IN' ||
    !isString(value.billingInterval) ||
    !isNullableString(value.estimatedDuration) ||
    !isString(value.includedDeliverablesJson) ||
    !isString(value.exclusionsJson) ||
    !isString(value.reviewStatus) ||
    !isString(value.changeSummary) ||
    !isString(value.createdByActor) ||
    !isNullableString(value.submittedByActor) ||
    !isNullableString(value.submittedAt) ||
    !isNullableString(value.approvedByActor) ||
    !isNullableString(value.approvedAt) ||
    !isNullableString(value.approvalNote) ||
    !isNullableString(value.rejectedReason) ||
    !isNullableString(value.rejectedAt) ||
    !isNullableString(value.publishedAt) ||
    !isString(value.createdAt) ||
    !isString(value.updatedAt)
  ) {
    return fail('PricingRevision violates INR/en-IN or schema contract');
  }
  return ok(value as unknown as PricingRevision);
};

export const validatePricingListWrapper: ResponseValidator<{ items: AdminPricingConfig[] }> = (
  value
) => {
  if (!isPlainObject(value)) return fail('Pricing list wrapper must be an object');
  const itemsRes = validateArray(value.items, 'pricing.items', validatePricingConfig);
  if (!itemsRes.valid) return fail(itemsRes.reason);
  return ok({ items: itemsRes.data });
};

export const validatePricingDetail: ResponseValidator<AdminPricingDetail> = (value) => {
  if (!isPlainObject(value)) return fail('AdminPricingDetail must be an object');
  const cfg = validatePricingConfig(value.config);
  if (!cfg.valid) return fail(cfg.reason);
  let draftRev: PricingRevision | null = null;
  if (value.currentDraftRevision !== null) {
    const res = validatePricingRevision(value.currentDraftRevision);
    if (!res.valid) return fail(`currentDraftRevision: ${res.reason}`);
    draftRev = res.data;
  }
  let pubRev: PricingRevision | null = null;
  if (value.publishedRevision !== null) {
    const res = validatePricingRevision(value.publishedRevision);
    if (!res.valid) return fail(`publishedRevision: ${res.reason}`);
    pubRev = res.data;
  }
  return ok({
    config: cfg.data,
    currentDraftRevision: draftRev,
    publishedRevision: pubRev,
  });
};

export const validateAdminPricingMutationDetail: ResponseValidator<AdminPricingDetail> = (
  value
) => {
  if (!isPlainObject(value)) return fail('AdminPricingMutationDetail must be an object');
  const cfg = validatePricingConfig(value.config);
  if (!cfg.valid) return fail(cfg.reason);

  let draftRev: PricingRevision | null = null;
  if (value.currentDraftRevision !== undefined && value.currentDraftRevision !== null) {
    const res = validatePricingRevision(value.currentDraftRevision);
    if (!res.valid) return fail(`currentDraftRevision: ${res.reason}`);
    draftRev = res.data;
  } else if (value.revision !== undefined && value.revision !== null) {
    const res = validatePricingRevision(value.revision);
    if (!res.valid) return fail(`revision: ${res.reason}`);
    draftRev = res.data;
  }

  let pubRev: PricingRevision | null = null;
  if (value.publishedRevision !== undefined && value.publishedRevision !== null) {
    const res = validatePricingRevision(value.publishedRevision);
    if (!res.valid) return fail(`publishedRevision: ${res.reason}`);
    pubRev = res.data;
  }

  return ok({
    config: cfg.data,
    currentDraftRevision: draftRev,
    publishedRevision: pubRev,
  });
};

const validateCmsArticleRecord: ResponseValidator<CmsArticleRecord> = (value) => {
  if (!isPlainObject(value)) return fail('CmsArticleRecord must be an object');
  if (
    !isNonEmptyString(value.id) ||
    !isNonEmptyString(value.slug) ||
    !isString(value.status) ||
    !isFiniteNumber(value.version) ||
    !isNullableString(value.currentRevisionId) ||
    !isNullableString(value.publishedRevisionId) ||
    !isNullableString(value.publishedAt) ||
    !isNullableString(value.unpublishedAt) ||
    !isNullableString(value.archivedAt) ||
    !isString(value.createdByActor) ||
    !isString(value.updatedByActor) ||
    !isString(value.createdAt) ||
    !isString(value.updatedAt)
  ) {
    return fail('CmsArticleRecord contains invalid fields');
  }
  return ok(value as unknown as CmsArticleRecord);
};

export const validateCmsArticleRevision: ResponseValidator<CmsArticleRevision> = (value) => {
  if (!isPlainObject(value)) return fail('CmsArticleRevision must be an object');
  if (
    !isNonEmptyString(value.id) ||
    !isNonEmptyString(value.articleId) ||
    !isFiniteNumber(value.revisionNumber) ||
    !isString(value.title) ||
    !isString(value.category) ||
    !isString(value.summary) ||
    !isString(value.readTime) ||
    !isString(value.authorAttribution) ||
    !isString(value.sectionsJson) ||
    !isString(value.relatedSlugsJson) ||
    !isNullableString(value.mediaRef) ||
    !isNullableString(value.mediaAssetId) ||
    !isString(value.seoTitle) ||
    !isString(value.seoDescription) ||
    !isString(value.canonicalPath) ||
    !isFiniteNumber(value.noindex) ||
    !isString(value.reviewStatus) ||
    !isString(value.changeSummary) ||
    !isString(value.createdByActor) ||
    !isNullableString(value.submittedByActor) ||
    !isNullableString(value.submittedAt) ||
    !isNullableString(value.approvedByActor) ||
    !isNullableString(value.approvedAt) ||
    !isNullableString(value.rejectedReason) ||
    !isNullableString(value.rejectedAt) ||
    !isString(value.createdAt) ||
    !isString(value.updatedAt)
  ) {
    return fail('CmsArticleRevision contains invalid fields');
  }
  return ok(value as unknown as CmsArticleRevision);
};

export const validateAdminArticleListItem: ResponseValidator<AdminArticleListItem> = (value) => {
  if (!isPlainObject(value)) return fail('AdminArticleListItem must be an object');
  const articleRes = validateCmsArticleRecord(value.article);
  if (!articleRes.valid) return fail(articleRes.reason);
  if (value.currentRevision !== null) {
    const rev = value.currentRevision;
    if (
      !isPlainObject(rev) ||
      !isNonEmptyString(rev.id) ||
      !isFiniteNumber(rev.revisionNumber) ||
      !isString(rev.title) ||
      !isString(rev.category) ||
      !isString(rev.reviewStatus) ||
      !isString(rev.updatedAt)
    ) {
      return fail('AdminArticleListItem.currentRevision contains invalid fields');
    }
  }
  return ok(value as unknown as AdminArticleListItem);
};

export const validateAdminArticleDetail: ResponseValidator<AdminArticleDetail> = (value) => {
  if (!isPlainObject(value)) return fail('AdminArticleDetail must be an object');
  const articleRes = validateCmsArticleRecord(value.article);
  if (!articleRes.valid) return fail(articleRes.reason);
  if (value.currentRevision !== null) {
    const res = validateCmsArticleRevision(value.currentRevision);
    if (!res.valid) return fail(`currentRevision: ${res.reason}`);
  }
  if (value.publishedRevision !== null) {
    const res = validateCmsArticleRevision(value.publishedRevision);
    if (!res.valid) return fail(`publishedRevision: ${res.reason}`);
  }
  return ok(value as unknown as AdminArticleDetail);
};

export const validateAdminArticleMutationDetail: ResponseValidator<AdminArticleDetail> = (
  value
) => {
  if (!isPlainObject(value)) return fail('AdminArticleMutationDetail must be an object');
  const articleRes = validateCmsArticleRecord(value.article);
  if (!articleRes.valid) return fail(articleRes.reason);

  let currentRev: CmsArticleRevision | null = null;
  if (value.currentRevision !== undefined && value.currentRevision !== null) {
    const res = validateCmsArticleRevision(value.currentRevision);
    if (!res.valid) return fail(`currentRevision: ${res.reason}`);
    currentRev = res.data;
  } else if (value.revision !== undefined && value.revision !== null) {
    const res = validateCmsArticleRevision(value.revision);
    if (!res.valid) return fail(`revision: ${res.reason}`);
    currentRev = res.data;
  }

  let publishedRev: CmsArticleRevision | null = null;
  if (value.publishedRevision !== undefined && value.publishedRevision !== null) {
    const res = validateCmsArticleRevision(value.publishedRevision);
    if (!res.valid) return fail(`publishedRevision: ${res.reason}`);
    publishedRev = res.data;
  }

  return ok({
    article: articleRes.data,
    currentRevision: currentRev,
    publishedRevision: publishedRev,
  });
};

const validateCmsCaseStudyRecord: ResponseValidator<CmsCaseStudyRecord> = (value) => {
  if (!isPlainObject(value)) return fail('CmsCaseStudyRecord must be an object');
  if (
    !isNonEmptyString(value.id) ||
    !isNonEmptyString(value.slug) ||
    !isString(value.status) ||
    !isString(value.projectClassification) ||
    !isFiniteNumber(value.isConcept) ||
    !isFiniteNumber(value.version) ||
    !isNullableString(value.currentRevisionId) ||
    !isNullableString(value.publishedRevisionId) ||
    !isNullableString(value.publishedAt) ||
    !isNullableString(value.unpublishedAt) ||
    !isNullableString(value.archivedAt) ||
    !isString(value.createdByActor) ||
    !isString(value.updatedByActor) ||
    !isString(value.createdAt) ||
    !isString(value.updatedAt)
  ) {
    return fail('CmsCaseStudyRecord contains invalid fields');
  }
  return ok(value as unknown as CmsCaseStudyRecord);
};

export const validateCmsCaseStudyRevision: ResponseValidator<CmsCaseStudyRevision> = (value) => {
  if (!isPlainObject(value)) return fail('CmsCaseStudyRevision must be an object');
  if (
    !isNonEmptyString(value.id) ||
    !isNonEmptyString(value.caseStudyId) ||
    !isFiniteNumber(value.revisionNumber) ||
    !isString(value.title) ||
    !isString(value.category) ||
    !isString(value.displayLabel) ||
    !isString(value.summary) ||
    !isString(value.challenge) ||
    !isString(value.approach) ||
    !isString(value.implementationJson) ||
    !isString(value.intendedOutcomesJson) ||
    !isString(value.stackJson) ||
    !isNullableString(value.mediaRef) ||
    !isNullableString(value.mediaAssetId) ||
    !isNullableString(value.clientAuthorizationId) ||
    !isString(value.seoTitle) ||
    !isString(value.seoDescription) ||
    !isString(value.canonicalPath) ||
    !isFiniteNumber(value.noindex) ||
    !isString(value.reviewStatus) ||
    !isString(value.changeSummary) ||
    !isString(value.createdByActor) ||
    !isNullableString(value.submittedByActor) ||
    !isNullableString(value.submittedAt) ||
    !isNullableString(value.approvedByActor) ||
    !isNullableString(value.approvedAt) ||
    !isNullableString(value.rejectedReason) ||
    !isNullableString(value.rejectedAt) ||
    !isString(value.createdAt) ||
    !isString(value.updatedAt)
  ) {
    return fail('CmsCaseStudyRevision contains invalid fields');
  }
  return ok(value as unknown as CmsCaseStudyRevision);
};

export const validateClientAuthorizationRecord: ResponseValidator<ClientAuthorizationRecord> = (
  value
) => {
  if (!isPlainObject(value)) return fail('ClientAuthorizationRecord must be an object');
  if (
    !isNonEmptyString(value.id) ||
    !isNonEmptyString(value.caseStudyId) ||
    !isString(value.clientReference) ||
    !isString(value.authorizationScope) ||
    !isString(value.verificationStatus) ||
    !isNullableString(value.verifiedByActor) ||
    !isNullableString(value.verifiedAt) ||
    !isNullableString(value.expiresAt) ||
    !isNullableString(value.revokedByActor) ||
    !isNullableString(value.revokedAt) ||
    !isNullableString(value.revocationReason) ||
    !isString(value.internalEvidenceRef) ||
    !isString(value.createdAt) ||
    !isString(value.updatedAt)
  ) {
    return fail('ClientAuthorizationRecord contains invalid fields');
  }
  return ok(value as unknown as ClientAuthorizationRecord);
};

export const validateClientAuthorizationWrapper: ResponseValidator<{
  authorization: ClientAuthorizationRecord;
}> = (value) => {
  if (!isPlainObject(value)) return fail('ClientAuthorization wrapper must be an object');
  const res = validateClientAuthorizationRecord(value.authorization);
  if (!res.valid) return fail(res.reason);
  return ok({ authorization: res.data });
};

export const validateAdminCaseStudyListItem: ResponseValidator<AdminCaseStudyListItem> = (value) => {
  if (!isPlainObject(value)) return fail('AdminCaseStudyListItem must be an object');
  const csRes = validateCmsCaseStudyRecord(value.caseStudy);
  if (!csRes.valid) return fail(csRes.reason);
  if (value.currentRevision !== null) {
    const rev = value.currentRevision;
    if (
      !isPlainObject(rev) ||
      !isNonEmptyString(rev.id) ||
      !isFiniteNumber(rev.revisionNumber) ||
      !isString(rev.title) ||
      !isString(rev.category) ||
      !isString(rev.displayLabel) ||
      !isString(rev.reviewStatus) ||
      !isString(rev.updatedAt)
    ) {
      return fail('AdminCaseStudyListItem.currentRevision contains invalid fields');
    }
  }
  return ok(value as unknown as AdminCaseStudyListItem);
};

export const validateAdminCaseStudyDetail: ResponseValidator<AdminCaseStudyDetail> = (value) => {
  if (!isPlainObject(value)) return fail('AdminCaseStudyDetail must be an object');
  const csRes = validateCmsCaseStudyRecord(value.caseStudy);
  if (!csRes.valid) return fail(csRes.reason);
  if (value.currentRevision !== null) {
    const res = validateCmsCaseStudyRevision(value.currentRevision);
    if (!res.valid) return fail(`currentRevision: ${res.reason}`);
  }
  if (value.publishedRevision !== null) {
    const res = validateCmsCaseStudyRevision(value.publishedRevision);
    if (!res.valid) return fail(`publishedRevision: ${res.reason}`);
  }
  const auths = validateArray(
    value.authorizations,
    'AdminCaseStudyDetail.authorizations',
    validateClientAuthorizationRecord
  );
  if (!auths.valid) return fail(auths.reason);
  return ok(value as unknown as AdminCaseStudyDetail);
};

export const validateAdminCaseStudyMutationDetail: ResponseValidator<AdminCaseStudyDetail> = (
  value
) => {
  if (!isPlainObject(value)) return fail('AdminCaseStudyMutationDetail must be an object');
  const csRes = validateCmsCaseStudyRecord(value.caseStudy);
  if (!csRes.valid) return fail(csRes.reason);

  let currentRev: CmsCaseStudyRevision | null = null;
  if (value.currentRevision !== undefined && value.currentRevision !== null) {
    const res = validateCmsCaseStudyRevision(value.currentRevision);
    if (!res.valid) return fail(`currentRevision: ${res.reason}`);
    currentRev = res.data;
  } else if (value.revision !== undefined && value.revision !== null) {
    const res = validateCmsCaseStudyRevision(value.revision);
    if (!res.valid) return fail(`revision: ${res.reason}`);
    currentRev = res.data;
  }

  let publishedRev: CmsCaseStudyRevision | null = null;
  if (value.publishedRevision !== undefined && value.publishedRevision !== null) {
    const res = validateCmsCaseStudyRevision(value.publishedRevision);
    if (!res.valid) return fail(`publishedRevision: ${res.reason}`);
    publishedRev = res.data;
  }

  let auths: ClientAuthorizationRecord[] = [];
  if (value.authorizations !== undefined) {
    const authRes = validateArray(
      value.authorizations,
      'AdminCaseStudyMutationDetail.authorizations',
      validateClientAuthorizationRecord
    );
    if (!authRes.valid) return fail(authRes.reason);
    auths = authRes.data;
  }

  return ok({
    caseStudy: csRes.data,
    currentRevision: currentRev,
    publishedRevision: publishedRev,
    authorizations: auths,
  });
};

export const validateAdminMediaAsset: ResponseValidator<AdminMediaAsset> = (value) => {
  if (!isPlainObject(value)) return fail('AdminMediaAsset must be an object');
  if (
    !isNonEmptyString(value.id) ||
    (value.bucketScope !== 'public_cms' && value.bucketScope !== 'private_attachments') ||
    !isString(value.category) ||
    !isString(value.storageTier) ||
    !isString(value.objectKey) ||
    !isString(value.originalFilenameSanitized) ||
    !isString(value.declaredMimeType) ||
    !isNullableString(value.sniffedMimeType) ||
    !isString(value.fileExtension) ||
    !isFiniteNumber(value.byteSize) ||
    !isNullableString(value.sha256) ||
    !isNullableNumber(value.width) ||
    !isNullableNumber(value.height) ||
    !isNullableString(value.altText) ||
    !isNullableString(value.caption) ||
    !isString(value.lifecycleStatus) ||
    !isString(value.validationStatus) ||
    !isString(value.screeningStatus) ||
    !isNullableString(value.screeningProvider) ||
    !isBoolean(value.isClientAuthorizedProject) ||
    !isNullableString(value.clientAuthorizationId) ||
    !isNullableString(value.linkedResourceType) ||
    !isNullableString(value.linkedResourceId) ||
    !isBoolean(value.legalHold) ||
    !isNullableString(value.retentionUntil) ||
    !isFiniteNumber(value.version) ||
    !isString(value.createdByActor) ||
    !isNullableString(value.submittedByActor) ||
    !isNullableString(value.submittedAt) ||
    !isNullableString(value.approvedByActor) ||
    !isNullableString(value.approvedAt) ||
    !isNullableString(value.withdrawnByActor) ||
    !isNullableString(value.withdrawnAt) ||
    !isNullableString(value.withdrawalReason) ||
    !isNullableString(value.deletedAt) ||
    !isString(value.createdAt) ||
    !isString(value.updatedAt) ||
    !isNullableString(value.publicDeliveryUrl)
  ) {
    return fail('AdminMediaAsset contains invalid fields');
  }
  return ok(value as unknown as AdminMediaAsset);
};

export const validateMediaListResponse: ResponseValidator<
  PaginatedResult<AdminMediaAsset> & { storageCounters: StorageBucketCounter[] }
> = (value) => {
  const pageRes = validatePaginatedResult(validateAdminMediaAsset, 'MediaList')(value);
  if (!pageRes.valid) return fail(pageRes.reason);
  const obj = value as Record<string, unknown>;
  const countersRes = validateArray(
    obj.storageCounters,
    'MediaList.storageCounters',
    validateStorageBucketCounter
  );
  if (!countersRes.valid) return fail(countersRes.reason);
  return ok({
    ...pageRes.data,
    storageCounters: countersRes.data,
  });
};

export const validateMediaAssetWrapper: ResponseValidator<{ asset: AdminMediaAsset }> = (value) => {
  if (!isPlainObject(value)) return fail('MediaAsset wrapper must be an object');
  const res = validateAdminMediaAsset(value.asset);
  if (!res.valid) return fail(res.reason);
  return ok({ asset: res.data });
};

export const validateMediaUploadInitiation: ResponseValidator<MediaUploadInitiation> = (value) => {
  if (!isPlainObject(value)) return fail('MediaUploadInitiation must be an object');
  if (
    !isNonEmptyString(value.uploadId) ||
    !isNonEmptyString(value.assetId) ||
    !isNonEmptyString(value.uploadStatus) ||
    !isNonEmptyString(value.bucketScope) ||
    !isNonEmptyString(value.category) ||
    !isNonEmptyString(value.storageTier) ||
    !isNonEmptyString(value.objectKey) ||
    !isNonEmptyString(value.uploadUrl) ||
    !isNonEmptyString(value.uploadToken) ||
    !isNonEmptyString(value.expiresAt) ||
    !isFiniteNumber(value.maxBytes) ||
    !isNonEmptyString(value.expectedMimeType) ||
    !isNonEmptyString(value.sanitizedFilename)
  ) {
    return fail('MediaUploadInitiation contains invalid fields');
  }
  return ok(value as unknown as MediaUploadInitiation);
};

export const validateMediaBinaryUploadResult: ResponseValidator<{
  asset?: AdminMediaAsset;
  uploadId?: string;
  assetId?: string;
}> = (value) => {
  if (!isPlainObject(value)) return fail('MediaBinaryUploadResult must be an object');
  if (value.asset !== undefined) {
    const assetRes = validateAdminMediaAsset(value.asset);
    if (!assetRes.valid) return fail(assetRes.reason);
    return ok({ asset: assetRes.data });
  }
  if (
    !isNonEmptyString(value.uploadId) ||
    !isNonEmptyString(value.assetId) ||
    !isString(value.uploadStatus) ||
    !isString(value.validationStatus) ||
    !isString(value.screeningStatus) ||
    !isFiniteNumber(value.byteSize) ||
    !isString(value.sha256)
  ) {
    return fail('MediaBinaryUploadResult quarantine fields are invalid');
  }
  return ok({
    uploadId: value.uploadId,
    assetId: value.assetId,
  });
};

export const validateMediaReconciliationReport: ResponseValidator<MediaReconciliationReport> = (
  value
) => {
  if (!isPlainObject(value)) return fail('MediaReconciliationReport must be an object');
  if (!isBoolean(value.dryRun) || !isString(value.reconciledAt)) {
    return fail('MediaReconciliationReport dryRun and reconciledAt are invalid');
  }

  if (Array.isArray(value.buckets)) {
    let expiredSessionsCleared = 0;
    let orphanedAssetsFlagged = 0;
    let publicCounterAdjusted = false;
    let privateCounterAdjusted = false;

    for (let i = 0; i < value.buckets.length; i += 1) {
      const bucket = value.buckets[i];
      if (!isPlainObject(bucket) || !isString(bucket.bucketScope)) {
        return fail(`MediaReconciliationReport.buckets[${i}] is invalid`);
      }
      if (
        !isFiniteNumber(bucket.expiredSessionsCleaned) ||
        !isFiniteNumber(bucket.orphanedR2ObjectsFound) ||
        !isStringArray(bucket.missingR2ObjectAssetIds)
      ) {
        return fail(`MediaReconciliationReport.buckets[${i}] numeric counts are invalid`);
      }
      expiredSessionsCleared += bucket.expiredSessionsCleaned;
      orphanedAssetsFlagged +=
        bucket.orphanedR2ObjectsFound + bucket.missingR2ObjectAssetIds.length;
      if (!value.dryRun) {
        if (bucket.bucketScope === 'public_cms') publicCounterAdjusted = true;
        if (bucket.bucketScope === 'private_attachments') privateCounterAdjusted = true;
      }
    }

    return ok({
      dryRun: value.dryRun,
      expiredSessionsCleared,
      orphanedAssetsFlagged,
      publicCounterAdjusted,
      privateCounterAdjusted,
      reconciledAt: value.reconciledAt,
      counters: [],
    });
  }

  if (
    !isFiniteNumber(value.expiredSessionsCleared) ||
    !isFiniteNumber(value.orphanedAssetsFlagged) ||
    !isBoolean(value.publicCounterAdjusted) ||
    !isBoolean(value.privateCounterAdjusted)
  ) {
    return fail('MediaReconciliationReport contains invalid fields');
  }
  const counters = validateArray(
    value.counters,
    'MediaReconciliationReport.counters',
    validateStorageBucketCounter
  );
  if (!counters.valid) return fail(counters.reason);
  return ok(value as unknown as MediaReconciliationReport);
};

export const validateDownloadTokenResponse: ResponseValidator<{
  assetId: string;
  downloadUrl: string;
  downloadToken: string;
  expiresAt: string;
}> = (value) => {
  if (!isPlainObject(value)) return fail('DownloadTokenResponse must be an object');
  if (
    !isNonEmptyString(value.assetId) ||
    !isNonEmptyString(value.downloadUrl) ||
    !isNonEmptyString(value.downloadToken) ||
    !isNonEmptyString(value.expiresAt)
  ) {
    return fail('DownloadTokenResponse contains invalid fields');
  }
  return ok(
    value as { assetId: string; downloadUrl: string; downloadToken: string; expiresAt: string }
  );
};

export const validateAssistantConfigRow: ResponseValidator<AssistantConfigRow> = (value) => {
  if (!isPlainObject(value)) return fail('AssistantConfigRow must be an object');
  if (
    !isNonEmptyString(value.id) ||
    !isFiniteNumber(value.enabled) ||
    !isFiniteNumber(value.aiBackendEnabled) ||
    !isString(value.activeModelId) ||
    !isFiniteNumber(value.maxInputChars) ||
    !isFiniteNumber(value.maxOutputTokens) ||
    !isFiniteNumber(value.maxContextTurns) ||
    !isFiniteNumber(value.maxSessionAiRequests) ||
    !isFiniteNumber(value.sessionWindowSeconds) ||
    !isFiniteNumber(value.dailyAiBudgetRequests) ||
    !isFiniteNumber(value.dailyNeuronBudget) ||
    !isFiniteNumber(value.maxConcurrentAi) ||
    !isFiniteNumber(value.requestTimeoutMs) ||
    !isString(value.welcomeMessage) ||
    !isString(value.fallbackMessage) ||
    !isFiniteNumber(value.version) ||
    !isString(value.updatedByActor) ||
    !isString(value.updatedAt)
  ) {
    return fail('AssistantConfigRow contains invalid fields');
  }
  return ok(value as unknown as AssistantConfigRow);
};

export const validateAssistantUsageLogRow: ResponseValidator<AssistantUsageLogRow> = (value) => {
  if (!isPlainObject(value)) return fail('AssistantUsageLogRow must be an object');
  if (
    !isNonEmptyString(value.dayBucket) ||
    !isFiniteNumber(value.aiRequestCount) ||
    !isFiniteNumber(value.faqInterceptCount) ||
    !isFiniteNumber(value.quotaRejectedCount) ||
    !isFiniteNumber(value.neuronsEstimated) ||
    !isFiniteNumber(value.neuronsReserved) ||
    !isFiniteNumber(value.neuronsProviderConfirmed) ||
    !isFiniteNumber(value.aiFailureCount) ||
    !isFiniteNumber(value.aiTimeoutCount) ||
    !isFiniteNumber(value.promptInjectionBlockedCount) ||
    !isFiniteNumber(value.sensitiveDataBlockedCount) ||
    !isFiniteNumber(value.accountingOvershootCount) ||
    !isFiniteNumber(value.tokensInputEstimated) ||
    !isFiniteNumber(value.tokensOutputEstimated) ||
    !isString(value.updatedAt)
  ) {
    return fail('AssistantUsageLogRow contains invalid fields');
  }
  return ok(value as unknown as AssistantUsageLogRow);
};

const validateAssistantCircuitBreakerRow: ResponseValidator<AssistantCircuitBreakerRow> = (
  value
) => {
  if (!isPlainObject(value)) return fail('AssistantCircuitBreakerRow must be an object');
  if (
    !isNonEmptyString(value.id) ||
    !isString(value.state) ||
    !isFiniteNumber(value.consecutiveFailures) ||
    !isNullableString(value.lastFailureCode) ||
    !isNullableString(value.lastFailureAt) ||
    !isNullableString(value.openedAt) ||
    !isNullableString(value.openedUntil) ||
    !isFiniteNumber(value.overshootTrippedCount) ||
    !isString(value.updatedAt)
  ) {
    return fail('AssistantCircuitBreakerRow contains invalid fields');
  }
  return ok(value as unknown as AssistantCircuitBreakerRow);
};

const validateWorkersAiModelSpec: ResponseValidator<WorkersAiModelSpec> = (value) => {
  if (!isPlainObject(value)) return fail('WorkersAiModelSpec must be an object');
  if (
    !isNonEmptyString(value.id) ||
    !isNonEmptyString(value.displayName) ||
    !isFiniteNumber(value.inputNeuronsPer1MTokens) ||
    !isFiniteNumber(value.outputNeuronsPer1MTokens) ||
    !isFiniteNumber(value.contextWindowTokens) ||
    !isBoolean(value.supportsMultilingual) ||
    !isBoolean(value.recommendedDefault) ||
    !isString(value.verificationNote)
  ) {
    return fail('WorkersAiModelSpec contains invalid fields');
  }
  return ok(value as unknown as WorkersAiModelSpec);
};

export const validateAdminAssistantResponse: ResponseValidator<AdminAssistantResponse> = (
  value
) => {
  if (!isPlainObject(value)) return fail('AdminAssistantResponse must be an object');
  const cfg = validateAssistantConfigRow(value.config);
  if (!cfg.valid) return fail(cfg.reason);
  const usage = validateAssistantUsageLogRow(value.todayUsage);
  if (!usage.valid) return fail(usage.reason);
  const cb = validateAssistantCircuitBreakerRow(value.circuitBreaker);
  if (!cb.valid) return fail(cb.reason);

  if (!isPlainObject(value.runtimeGate)) return fail('AdminAssistantResponse.runtimeGate invalid');
  const rg = value.runtimeGate;
  if (
    !isBoolean(rg.enableAssistantAi) ||
    (rg.assistantProviderMode !== 'disabled' &&
      rg.assistantProviderMode !== 'synthetic_local' &&
      rg.assistantProviderMode !== 'workers_ai') ||
    !isBoolean(rg.hasAiBinding) ||
    !isPlainObject(rg.hardCaps) ||
    !isFiniteNumber(rg.hardCaps.maxDailyRequests) ||
    !isFiniteNumber(rg.hardCaps.maxDailyNeurons) ||
    !isFiniteNumber(rg.hardCaps.maxConcurrentAi) ||
    !isFiniteNumber(rg.hardCaps.maxSessionRequests) ||
    !isFiniteNumber(rg.hardCaps.sessionWindowSeconds) ||
    !isFiniteNumber(rg.hardCaps.requestTimeoutMs) ||
    !isFiniteNumber(rg.hardCaps.maxInputChars) ||
    !isFiniteNumber(rg.hardCaps.maxOutputTokens) ||
    !isFiniteNumber(rg.hardCaps.maxContextTurns)
  ) {
    return fail('AdminAssistantResponse.runtimeGate contains invalid fields');
  }

  const models = validateArray(
    value.models,
    'AdminAssistantResponse.models',
    validateWorkersAiModelSpec
  );
  if (!models.valid) return fail(models.reason);

  return ok(value as unknown as AdminAssistantResponse);
};

export const validateAssistantUsageResponse: ResponseValidator<{
  days: number;
  dailyLogs: AssistantUsageLogRow[];
  modelCatalog: WorkersAiModelSpec[];
}> = (value) => {
  if (!isPlainObject(value)) return fail('AssistantUsageResponse must be an object');
  if (!isFiniteNumber(value.days)) return fail('AssistantUsageResponse.days must be a number');
  const logs = validateArray(
    value.dailyLogs,
    'AssistantUsageResponse.dailyLogs',
    validateAssistantUsageLogRow
  );
  if (!logs.valid) return fail(logs.reason);
  const models = validateArray(
    value.modelCatalog,
    'AssistantUsageResponse.modelCatalog',
    validateWorkersAiModelSpec
  );
  if (!models.valid) return fail(models.reason);
  return ok({
    days: value.days,
    dailyLogs: logs.data,
    modelCatalog: models.data,
  });
};

const validateAiKnowledgeEntryRow: ResponseValidator<AiKnowledgeEntryRow> = (value) => {
  if (!isPlainObject(value)) return fail('AiKnowledgeEntryRow must be an object');
  if (
    !isNonEmptyString(value.id) ||
    !isNonEmptyString(value.slug) ||
    !isString(value.category) ||
    !isNullableString(value.serviceSlug) ||
    !isString(value.title) ||
    !isString(value.summaryEn) ||
    !isNullableString(value.summaryHi) ||
    !isNullableString(value.summaryHinglish) ||
    !isString(value.keywordsJson) ||
    !isNullableString(value.internalRoute) ||
    !isString(value.sourceType) ||
    !isNullableString(value.sourceId) ||
    !isNullableString(value.sourceRevisionId) ||
    !isNullableString(value.clientAuthorizationId) ||
    !isString(value.status) ||
    !isFiniteNumber(value.version) ||
    !isNullableString(value.currentRevisionId) ||
    !isNullableString(value.publishedRevisionId) ||
    !isNullableString(value.publishedAt) ||
    !isNullableString(value.unpublishedAt) ||
    !isNullableString(value.archivedAt) ||
    !isString(value.createdByActor) ||
    !isString(value.updatedByActor) ||
    !isString(value.createdAt) ||
    !isString(value.updatedAt)
  ) {
    return fail('AiKnowledgeEntryRow contains invalid fields');
  }
  return ok(value as unknown as AiKnowledgeEntryRow);
};

export const validateAiKnowledgeRevisionRow: ResponseValidator<AiKnowledgeRevisionRow> = (
  value
) => {
  if (!isPlainObject(value)) return fail('AiKnowledgeRevisionRow must be an object');
  if (
    !isNonEmptyString(value.id) ||
    !isNonEmptyString(value.entryId) ||
    !isFiniteNumber(value.revisionNumber) ||
    !isString(value.title) ||
    !isString(value.category) ||
    !isNullableString(value.serviceSlug) ||
    !isString(value.summaryEn) ||
    !isNullableString(value.summaryHi) ||
    !isNullableString(value.summaryHinglish) ||
    !isString(value.keywordsJson) ||
    !isNullableString(value.internalRoute) ||
    !isString(value.sourceType) ||
    !isNullableString(value.sourceId) ||
    !isNullableString(value.sourceRevisionId) ||
    !isNullableString(value.clientAuthorizationId) ||
    !isString(value.reviewStatus) ||
    !isString(value.changeSummary) ||
    !isString(value.createdByActor) ||
    !isNullableString(value.submittedByActor) ||
    !isNullableString(value.submittedAt) ||
    !isNullableString(value.approvedByActor) ||
    !isNullableString(value.approvedAt) ||
    !isNullableString(value.rejectedReason) ||
    !isNullableString(value.rejectedAt) ||
    !isString(value.createdAt) ||
    !isString(value.updatedAt)
  ) {
    return fail('AiKnowledgeRevisionRow contains invalid fields');
  }
  return ok(value as unknown as AiKnowledgeRevisionRow);
};

export const validateAdminAiKnowledgeListItem: ResponseValidator<AdminAiKnowledgeListItem> = (
  value
) => {
  if (!isPlainObject(value)) return fail('AdminAiKnowledgeListItem must be an object');
  const entryRes = validateAiKnowledgeEntryRow(value.entry);
  if (!entryRes.valid) return fail(entryRes.reason);
  if (value.currentRevision !== null) {
    const rev = value.currentRevision;
    if (
      !isPlainObject(rev) ||
      !isNonEmptyString(rev.id) ||
      !isFiniteNumber(rev.revisionNumber) ||
      !isString(rev.title) ||
      !isString(rev.category) ||
      !isString(rev.reviewStatus) ||
      !isString(rev.updatedAt)
    ) {
      return fail('AdminAiKnowledgeListItem.currentRevision contains invalid fields');
    }
  }
  return ok(value as unknown as AdminAiKnowledgeListItem);
};

export const validateAdminAiKnowledgeDetail: ResponseValidator<AdminAiKnowledgeDetail> = (
  value
) => {
  if (!isPlainObject(value)) return fail('AdminAiKnowledgeDetail must be an object');
  const entryRes = validateAiKnowledgeEntryRow(value.entry);
  if (!entryRes.valid) return fail(entryRes.reason);
  if (value.currentRevision !== null) {
    const res = validateAiKnowledgeRevisionRow(value.currentRevision);
    if (!res.valid) return fail(`currentRevision: ${res.reason}`);
  }
  if (value.publishedRevision !== null) {
    const res = validateAiKnowledgeRevisionRow(value.publishedRevision);
    if (!res.valid) return fail(`publishedRevision: ${res.reason}`);
  }
  return ok(value as unknown as AdminAiKnowledgeDetail);
};

export const validateAdminAiKnowledgeMutationDetail: ResponseValidator<AdminAiKnowledgeDetail> = (
  value
) => {
  if (!isPlainObject(value)) return fail('AdminAiKnowledgeMutationDetail must be an object');
  const entryRes = validateAiKnowledgeEntryRow(value.entry);
  if (!entryRes.valid) return fail(entryRes.reason);

  let currentRev: AiKnowledgeRevisionRow | null = null;
  if (value.currentRevision !== undefined && value.currentRevision !== null) {
    const res = validateAiKnowledgeRevisionRow(value.currentRevision);
    if (!res.valid) return fail(`currentRevision: ${res.reason}`);
    currentRev = res.data;
  } else if (value.revision !== undefined && value.revision !== null) {
    const res = validateAiKnowledgeRevisionRow(value.revision);
    if (!res.valid) return fail(`revision: ${res.reason}`);
    currentRev = res.data;
  }

  let publishedRev: AiKnowledgeRevisionRow | null = null;
  if (value.publishedRevision !== undefined && value.publishedRevision !== null) {
    const res = validateAiKnowledgeRevisionRow(value.publishedRevision);
    if (!res.valid) return fail(`publishedRevision: ${res.reason}`);
    publishedRev = res.data;
  }

  return ok({
    entry: entryRes.data,
    currentRevision: currentRev,
    publishedRevision: publishedRev,
  });
};

export const validateAuditLogRow: ResponseValidator<AuditLogRow> = (value) => {
  if (!isPlainObject(value)) return fail('AuditLogRow must be an object');
  if (
    !isNonEmptyString(value.id) ||
    !isNonEmptyString(value.requestId) ||
    !isString(value.eventCategory) ||
    !isString(value.eventType) ||
    !isNullableString(value.actorIdentityId) ||
    !isNullableString(value.actorEmailMasked) ||
    !isNullableString(value.actorRole) ||
    !isString(value.targetCategory) ||
    !isString(value.targetId) ||
    !isString(value.outcome) ||
    !isNullableString(value.reasonCode) ||
    !isNullableString(value.ipHashPrefix) ||
    !isNullableString(value.metadataJson) ||
    !isString(value.createdAt)
  ) {
    return fail('AuditLogRow contains invalid fields');
  }
  return ok(value as unknown as AuditLogRow);
};
