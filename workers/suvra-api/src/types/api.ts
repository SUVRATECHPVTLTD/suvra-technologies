import type { SecurityAuditSink } from '../lib/security/audit';

export type AppEnvironment = 'local' | 'staging' | 'production';

export type DatabaseProvisionState =
  | 'local_ready'
  | 'provisioned_ready'
  | 'not_provisioned'
  | 'unavailable'
  | 'invalid_binding';

export type CanonicalRouteId =
  | 'public.health'
  | 'public.ready'
  | 'public.version'
  | 'public.enquiries'
  | 'public.contact'
  | 'public.pricing_list'
  | 'public.pricing_detail'
  | 'public.articles_list'
  | 'public.article_detail'
  | 'public.case_studies_list'
  | 'public.case_study_detail'
  | 'public.media_get'
  | 'public.chat'
  | 'diagnostic.verify_request'
  | 'admin.me'
  | 'admin.overview'
  | 'admin.security_context'
  | 'admin.audit_logs'
  | 'admin.enquiries_list'
  | 'admin.enquiries_export'
  | 'admin.enquiry_detail'
  | 'admin.enquiry_status'
  | 'admin.pricing_list'
  | 'admin.pricing_detail'
  | 'admin.pricing_revisions'
  | 'admin.pricing_draft'
  | 'admin.pricing_submit_review'
  | 'admin.pricing_approve'
  | 'admin.pricing_reject'
  | 'admin.pricing_publish'
  | 'admin.pricing_unpublish'
  | 'admin.pricing_restore'
  | 'admin.articles_list'
  | 'admin.articles_create'
  | 'admin.article_detail'
  | 'admin.article_draft'
  | 'admin.article_revisions'
  | 'admin.article_submit_review'
  | 'admin.article_approve'
  | 'admin.article_reject'
  | 'admin.article_publish'
  | 'admin.article_unpublish'
  | 'admin.article_archive'
  | 'admin.article_restore'
  | 'admin.case_studies_list'
  | 'admin.case_studies_create'
  | 'admin.case_study_detail'
  | 'admin.case_study_draft'
  | 'admin.case_study_revisions'
  | 'admin.case_study_submit_review'
  | 'admin.case_study_approve'
  | 'admin.case_study_reject'
  | 'admin.case_study_publish'
  | 'admin.case_study_unpublish'
  | 'admin.case_study_archive'
  | 'admin.case_study_restore'
  | 'admin.case_study_authorizations_create'
  | 'admin.case_study_authorization_revoke'
  | 'admin.media_uploads_create'
  | 'admin.media_upload_status'
  | 'admin.media_upload_content'
  | 'admin.media_upload_complete'
  | 'admin.media_list'
  | 'admin.media_reconcile'
  | 'admin.media_detail'
  | 'admin.media_metadata'
  | 'admin.media_submit_review'
  | 'admin.media_approve'
  | 'admin.media_withdraw'
  | 'admin.media_delete'
  | 'admin.media_download_token'
  | 'admin.media_download'
  | 'admin.assistant_kill_switch'
  | 'admin.assistant_usage'
  | 'admin.assistant_config'
  | 'admin.ai_knowledge_list'
  | 'admin.ai_knowledge_restore'
  | 'admin.ai_knowledge_revisions'
  | 'admin.ai_knowledge_draft'
  | 'admin.ai_knowledge_submit_review'
  | 'admin.ai_knowledge_approve'
  | 'admin.ai_knowledge_reject'
  | 'admin.ai_knowledge_publish'
  | 'admin.ai_knowledge_unpublish'
  | 'admin.ai_knowledge_archive'
  | 'admin.ai_knowledge_detail'
  | 'unknown_route';

export type ApiErrorCode =
  | 'VALIDATION_ERROR'
  | 'UNSUPPORTED_MEDIA_TYPE'
  | 'UNAUTHORIZED'
  | 'FORBIDDEN'
  | 'TURNSTILE_FAILED'
  | 'NOT_FOUND'
  | 'METHOD_NOT_ALLOWED'
  | 'CONFLICT'
  | 'PAYLOAD_TOO_LARGE'
  | 'RATE_LIMITED'
  | 'AI_QUOTA_EXHAUSTED'
  | 'CONFIG_ERROR'
  | 'SERVICE_UNAVAILABLE'
  | 'INTERNAL_ERROR';

export interface ApiSuccessResponse<T> {
  success: true;
  data: T;
}

export interface ApiErrorDetail {
  code: ApiErrorCode;
  message: string;
  requestId: string;
  details?: Record<string, string[]>;
}

export interface ApiErrorResponse {
  success: false;
  error: ApiErrorDetail;
}

export type AdminRole = 'owner' | 'editor';

export type AdminPermission =
  | 'enquiries:read'
  | 'enquiries:triage'
  | 'enquiries:export'
  | 'pricing:read'
  | 'pricing:draft_write'
  | 'pricing:submit_review'
  | 'pricing:approve'
  | 'pricing:publish'
  | 'pricing:unpublish'
  | 'pricing:history'
  | 'assistant:read'
  | 'assistant:manage'
  | 'assistant:knowledge_draft'
  | 'assistant:knowledge_approve'
  | 'assistant:knowledge_publish'
  | 'assistant:knowledge_unpublish'
  | 'assistant:knowledge_archive'
  | 'cms:read'
  | 'cms:write'
  | 'cms:draft_write'
  | 'cms:submit_review'
  | 'cms:approve'
  | 'cms:publish'
  | 'cms:unpublish'
  | 'cms:archive'
  | 'cms:history'
  | 'cms:delete'
  | 'seo:draft_write'
  | 'seo:approve'
  | 'seo:publish'
  | 'media:read'
  | 'media:upload'
  | 'media:edit_metadata'
  | 'media:submit_review'
  | 'media:approve'
  | 'media:withdraw'
  | 'media:delete'
  | 'media:private_read'
  | 'media:private_upload'
  | 'media:reconcile'
  | 'media:audit'
  | 'audit:read'
  | 'security:inspect';

export interface AuthenticatedActor {
  identityId?: string;
  email: string;
  role: AdminRole;
  permissions: readonly AdminPermission[];
  authMethod: 'cloudflare_zero_trust' | 'local_dev_bypass';
  tokenSubject?: string;
  issuedAt?: number;
  expiresAt?: number;
}

export type RouteScope =
  | 'public_meta'
  | 'public_intake'
  | 'public_content'
  | 'admin_protected'
  | 'unknown';

export type PublicProcessingBasis = 'consent' | 'pre_contractual_request';
export type MediaStorageTierPolicy = 'standard_only';
export type MediaScreeningMode = 'synthetic_local' | 'fail_closed_unconfigured' | 'external_webhook';

export interface CloudflareRateLimiterBinding {
  limit(options: { key: string }): Promise<{ success: boolean }>;
}

export type AssistantProviderMode = 'disabled' | 'synthetic_local' | 'workers_ai';

export type AssistantMode = 'ai' | 'faq' | 'fallback' | 'unavailable';

export type AssistantLanguage = 'en' | 'hi' | 'hinglish';

export type AssistantAvailability = 'faq_only' | 'ai_available' | 'quota_exhausted';

export type AssistantExecutionProvenance =
  | 'local_faq'
  | 'server_faq'
  | 'synthetic_local'
  | 'workers_ai'
  | 'fallback';

export interface AssistantAction {
  label: string;
  type: 'route' | 'whatsapp' | 'start_project' | 'reset';
  to?: string;
  prefillMessage?: string;
}

export interface ChatContextTurn {
  role: 'user' | 'assistant';
  content: string;
}

export interface CloudflareAiBinding {
  run(model: string, inputs: Record<string, unknown>, options?: Record<string, unknown>): Promise<unknown>;
}

export interface WorkerBindings {
  APP_ENV?: string;
  APP_NAME?: string;
  APP_VERSION?: string;
  ALLOWED_ORIGINS?: string;
  ADMIN_ALLOWED_ORIGINS?: string;
  ENABLE_ASSISTANT_AI?: string;
  ASSISTANT_PROVIDER_MODE?: string;
  ASSISTANT_AI_MODEL?: string;
  ASSISTANT_MAX_DAILY_REQUESTS?: string;
  ASSISTANT_MAX_DAILY_NEURONS?: string;
  ASSISTANT_MAX_CONCURRENT_AI?: string;
  ASSISTANT_MAX_SESSION_REQUESTS?: string;
  ASSISTANT_SESSION_WINDOW_SECONDS?: string;
  ASSISTANT_REQUEST_TIMEOUT_MS?: string;
  ASSISTANT_MAX_INPUT_CHARS?: string;
  ASSISTANT_MAX_OUTPUT_TOKENS?: string;
  ASSISTANT_MAX_CONTEXT_TURNS?: string;
  ENABLE_ENQUIRY_INTAKE?: string;
  ENABLE_PUBLIC_CMS_API?: string;
  ENABLE_PRICING_PUBLICATION?: string;
  ENABLE_MEDIA_STORAGE?: string;
  ENABLE_PUBLIC_MEDIA_DELIVERY?: string;
  ENABLE_PRIVATE_ATTACHMENTS?: string;
  ENQUIRY_PROCESSING_BASIS?: string;
  ALLOWED_PRIVACY_NOTICE_VERSIONS?: string;
  ENQUIRY_RETENTION_DAYS?: string;
  MAX_BODY_BYTES?: string;
  MAX_IMAGE_UPLOAD_BYTES?: string;
  MAX_PRIVATE_DOC_BYTES?: string;
  MAX_PUBLIC_MEDIA_BUCKET_BYTES?: string;
  MAX_PRIVATE_ATTACHMENTS_BUCKET_BYTES?: string;
  MAX_PENDING_MEDIA_UPLOADS?: string;
  MEDIA_UPLOAD_TOKEN_TTL_SECONDS?: string;
  MEDIA_DOWNLOAD_TOKEN_TTL_SECONDS?: string;
  MEDIA_STORAGE_TIER_POLICY?: string;
  MEDIA_SCREENING_MODE?: string;
  MEDIA_SIGNING_SECRET?: string;
  ENFORCE_TURNSTILE?: string;
  ENABLE_DEV_TURNSTILE_BYPASS?: string;
  TURNSTILE_ALLOWED_HOSTNAMES?: string;
  TURNSTILE_SECRET_KEY?: string;
  ENFORCE_ZERO_TRUST?: string;
  DEV_AUTH_BYPASS?: string;
  DEV_AUTH_EMAIL?: string;
  CLOUDFLARE_ACCESS_AUD?: string;
  CLOUDFLARE_ACCESS_TEAM_DOMAIN?: string;
  ADMIN_OWNER_EMAILS?: string;
  ADMIN_EDITOR_EMAILS?: string;
  IP_HASH_SALT?: string;
  DB?: D1Database;
  PUBLIC_MEDIA_BUCKET?: R2Bucket;
  PRIVATE_ATTACHMENTS_BUCKET?: R2Bucket;
  RATE_LIMITER?: CloudflareRateLimiterBinding;
  AI?: CloudflareAiBinding;
}

export interface RuntimeConfig {
  appEnv: AppEnvironment;
  appName: string;
  appVersion: string;
  allowedOrigins: readonly string[];
  adminAllowedOrigins: readonly string[];
  enableAssistantAi: boolean;
  assistantProviderMode: AssistantProviderMode;
  assistantAiModel: string;
  assistantMaxDailyRequests: number;
  assistantMaxDailyNeurons: number;
  assistantMaxConcurrentAi: number;
  assistantMaxSessionRequests: number;
  assistantSessionWindowSeconds: number;
  assistantRequestTimeoutMs: number;
  assistantMaxInputChars: number;
  assistantMaxOutputTokens: number;
  assistantMaxContextTurns: number;
  enableEnquiryIntake: boolean;
  enablePublicCmsApi: boolean;
  enablePricingPublication: boolean;
  enableMediaStorage: boolean;
  enablePublicMediaDelivery: boolean;
  enablePrivateAttachments: boolean;
  enquiryProcessingBasis: PublicProcessingBasis;
  allowedPrivacyNoticeVersions: readonly string[];
  enquiryRetentionDays?: number;
  maxBodyBytes: number;
  maxImageUploadBytes: number;
  maxPrivateDocBytes: number;
  maxPublicMediaBucketBytes: number;
  maxPrivateAttachmentsBucketBytes: number;
  maxPendingMediaUploads: number;
  mediaUploadTokenTtlSeconds: number;
  mediaDownloadTokenTtlSeconds: number;
  mediaStorageTierPolicy: MediaStorageTierPolicy;
  mediaScreeningMode: MediaScreeningMode;
  mediaSigningSecret?: string;
  enforceTurnstile: boolean;
  enableDevTurnstileBypass: boolean;
  turnstileAllowedHostnames: readonly string[];
  turnstileSecretKey?: string;
  enforceZeroTrust: boolean;
  devAuthBypass: boolean;
  devAuthEmail?: string;
  cloudflareAccessAud?: string;
  cloudflareAccessTeamDomain?: string;
  adminOwnerEmails: readonly string[];
  adminEditorEmails: readonly string[];
  ipHashSalt: string;
}

export interface AppVariables {
  requestId: string;
  clientCorrelationId?: string;
  routeScope: RouteScope;
  canonicalRouteId: CanonicalRouteId;
  runtimeConfig: RuntimeConfig;
  rawBodyBytes?: Uint8Array;
  actor?: AuthenticatedActor;
  clientIpHash?: string;
  idempotencyReplayed?: boolean;
  requestAuditSink?: SecurityAuditSink;
}

export interface AppContextEnv {
  Bindings: WorkerBindings;
  Variables: AppVariables;
}
