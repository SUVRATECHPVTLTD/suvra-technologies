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
  | 'diagnostic.verify_request'
  | 'admin.me'
  | 'admin.security_context'
  | 'admin.enquiries_list'
  | 'admin.enquiry_detail'
  | 'admin.enquiry_status'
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
  | 'pricing:publish'
  | 'assistant:manage'
  | 'cms:write'
  | 'cms:delete'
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

export type RouteScope = 'public_meta' | 'public_intake' | 'admin_protected' | 'unknown';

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
