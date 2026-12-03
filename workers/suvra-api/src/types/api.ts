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
  | 'diagnostic.verify_request'
  | 'admin.me'
  | 'admin.security_context'
  | 'admin.audit_logs'
  | 'admin.enquiries_list'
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
  | 'assistant:manage'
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

export interface CloudflareRateLimiterBinding {
  limit(options: { key: string }): Promise<{ success: boolean }>;
}

export interface WorkerBindings {
  APP_ENV?: string;
  APP_NAME?: string;
  APP_VERSION?: string;
  ALLOWED_ORIGINS?: string;
  ADMIN_ALLOWED_ORIGINS?: string;
  ENABLE_ASSISTANT_AI?: string;
  ENABLE_ENQUIRY_INTAKE?: string;
  ENABLE_PUBLIC_CMS_API?: string;
  ENABLE_PRICING_PUBLICATION?: string;
  ENQUIRY_PROCESSING_BASIS?: string;
  ALLOWED_PRIVACY_NOTICE_VERSIONS?: string;
  ENQUIRY_RETENTION_DAYS?: string;
  MAX_BODY_BYTES?: string;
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
  RATE_LIMITER?: CloudflareRateLimiterBinding;
}

export interface RuntimeConfig {
  appEnv: AppEnvironment;
  appName: string;
  appVersion: string;
  allowedOrigins: readonly string[];
  adminAllowedOrigins: readonly string[];
  enableAssistantAi: boolean;
  enableEnquiryIntake: boolean;
  enablePublicCmsApi: boolean;
  enablePricingPublication: boolean;
  enquiryProcessingBasis: PublicProcessingBasis;
  allowedPrivacyNoticeVersions: readonly string[];
  enquiryRetentionDays?: number;
  maxBodyBytes: number;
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
