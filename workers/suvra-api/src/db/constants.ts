export const VERIFIED_SERVICE_SLUGS = [
  'website-development',
  'mobile-app-development',
  'custom-software-development',
  'ecommerce-development',
  'ai-business-automation',
  'ai-chatbots-agents',
  'crm-erp-solutions',
  'ui-ux-design-branding',
  'digital-marketing',
  'seo-local-seo',
  'cloud-devops',
  'it-consulting',
  'api-development-integrations',
  'website-maintenance-support',
] as const;

export type VerifiedServiceSlug = (typeof VERIFIED_SERVICE_SLUGS)[number];

export const ENQUIRY_CHANNELS = ['start_project', 'contact_page', 'contact_quick'] as const;
export type EnquiryChannel = (typeof ENQUIRY_CHANNELS)[number];

export const ENQUIRY_STATUSES = ['new', 'reviewing', 'contacted', 'archived', 'spam'] as const;
export type EnquiryStatus = (typeof ENQUIRY_STATUSES)[number];

export const ENQUIRY_STATUS_TRANSITIONS: Record<EnquiryStatus, readonly EnquiryStatus[]> = {
  new: ['new', 'reviewing', 'contacted', 'archived', 'spam'],
  reviewing: ['reviewing', 'contacted', 'archived', 'spam'],
  contacted: ['contacted', 'reviewing', 'archived', 'spam'],
  archived: ['archived', 'reviewing'],
  spam: ['spam', 'archived'],
};

export const ENQUIRY_TIMELINES = [
  'Flexible / Exploratory',
  '4 – 8 Weeks',
  '2 – 4 Months',
  'Ongoing Partnership',
] as const;
export type EnquiryTimeline = (typeof ENQUIRY_TIMELINES)[number];

export const LAWFUL_BASES = [
  'consent',
  'pre_contractual_request',
  'legitimate_interest',
] as const;
export type LawfulBasis = (typeof LAWFUL_BASES)[number];

export const NOTIFICATION_STATUSES = ['pending', 'sent', 'failed', 'skipped'] as const;
export type NotificationStatus = (typeof NOTIFICATION_STATUSES)[number];

export const NOTIFICATION_CHANNELS = ['email_founder', 'whatsapp_alert', 'webhook_internal'] as const;
export type NotificationChannel = (typeof NOTIFICATION_CHANNELS)[number];

export const PRICING_TYPES = [
  'starting_price',
  'fixed_project',
  'monthly_retainer',
  'annual_maintenance',
  'custom_quotation',
  'unpublished',
] as const;
export type PricingType = (typeof PRICING_TYPES)[number];

export const BILLING_INTERVALS = ['one_time', 'monthly', 'annual', 'custom'] as const;
export type BillingInterval = (typeof BILLING_INTERVALS)[number];

export const PRICING_STATUSES = ['unpublished', 'internal_draft', 'approved'] as const;
export type PricingStatus = (typeof PRICING_STATUSES)[number];

export const REVISION_REVIEW_STATUSES = [
  'draft',
  'submitted_for_review',
  'approved',
  'rejected',
] as const;
export type RevisionReviewStatus = (typeof REVISION_REVIEW_STATUSES)[number];

export const CMS_RESOURCE_STATUSES = [
  'draft',
  'in_review',
  'approved',
  'published',
  'unpublished',
  'archived',
] as const;
export type CmsResourceStatus = (typeof CMS_RESOURCE_STATUSES)[number];

export const ARTICLE_CATEGORIES = [
  'Architecture',
  'Cloud Strategy',
  'AI & Automation',
  'Product Engineering',
] as const;
export type ArticleCategory = (typeof ARTICLE_CATEGORIES)[number];

export const CASE_STUDY_CATEGORIES = [
  'Web Platforms',
  'AI & Automation',
  'Enterprise Systems',
  'Mobile & SaaS',
] as const;
export type CaseStudyCategory = (typeof CASE_STUDY_CATEGORIES)[number];

export const PROJECT_CLASSIFICATIONS = [
  'concept_demonstration',
  'architecture_blueprint',
  'authorized_client_project',
] as const;
export type ProjectClassification = (typeof PROJECT_CLASSIFICATIONS)[number];

export const CASE_STUDY_DISPLAY_LABELS = {
  concept_demonstration: 'Concept Demonstration',
  architecture_blueprint: 'Architecture Blueprint',
  authorized_client_project: 'Authorized Client Project',
} as const satisfies Record<ProjectClassification, string>;

export const CLIENT_AUTHORIZATION_STATUSES = [
  'pending',
  'verified',
  'expired',
  'revoked',
] as const;
export type ClientAuthorizationStatus = (typeof CLIENT_AUTHORIZATION_STATUSES)[number];

export const APPROVED_AUTHOR_ATTRIBUTIONS = [
  'Suvra Technologies Engineering',
  'Ravi Ranjan',
] as const;
export type ApprovedAuthorAttribution = (typeof APPROVED_AUTHOR_ATTRIBUTIONS)[number];

export const MIN_PRICING_INR = 1;
export const MAX_PRICING_INR = 100_000_000;

export const ADMIN_PROVIDERS = ['cloudflare_access'] as const;
export type AdminIdentityProvider = (typeof ADMIN_PROVIDERS)[number];

export const ADMIN_ROLES = ['owner', 'editor'] as const;
export type AdminIdentityRole = (typeof ADMIN_ROLES)[number];

export const IDEMPOTENCY_STATUSES = ['in_progress', 'completed', 'failed'] as const;
export type IdempotencyStatus = (typeof IDEMPOTENCY_STATUSES)[number];

export const MEDIA_BUCKET_SCOPES = ['public_cms', 'private_attachments'] as const;
export type MediaBucketScope = (typeof MEDIA_BUCKET_SCOPES)[number];

export const PUBLIC_CMS_MEDIA_CATEGORIES = [
  'cms_article_cover',
  'cms_case_study_visual',
  'cms_portfolio_asset',
] as const;

export const PRIVATE_MEDIA_CATEGORIES = [
  'client_authorization_evidence',
  'private_client_attachment',
  'private_admin_document',
] as const;

export const MEDIA_CATEGORIES = [
  ...PUBLIC_CMS_MEDIA_CATEGORIES,
  ...PRIVATE_MEDIA_CATEGORIES,
] as const;
export type MediaCategory = (typeof MEDIA_CATEGORIES)[number];

export const MEDIA_LIFECYCLE_STATUSES = [
  'quarantined',
  'validated',
  'in_review',
  'approved',
  'withdrawn',
  'delete_pending',
  'deleted',
  'rejected',
] as const;
export type MediaLifecycleStatus = (typeof MEDIA_LIFECYCLE_STATUSES)[number];

export const MEDIA_VALIDATION_STATUSES = ['pending', 'passed', 'failed'] as const;
export type MediaValidationStatus = (typeof MEDIA_VALIDATION_STATUSES)[number];

export const MEDIA_SCREENING_STATUSES = [
  'pending',
  'passed_synthetic_local',
  'passed_external',
  'quarantined_flagged',
  'unconfigured_blocked',
] as const;
export type MediaScreeningStatus = (typeof MEDIA_SCREENING_STATUSES)[number];

export const MEDIA_UPLOAD_SESSION_STATUSES = [
  'initiated',
  'uploaded_quarantine',
  'completed',
  'expired',
  'failed',
  'cancelled',
] as const;
export type MediaUploadSessionStatus = (typeof MEDIA_UPLOAD_SESSION_STATUSES)[number];

export const ALLOWED_IMAGE_MIME_TYPES = ['image/png', 'image/jpeg', 'image/webp'] as const;
export const ALLOWED_PRIVATE_MIME_TYPES = [
  'image/png',
  'image/jpeg',
  'image/webp',
  'application/pdf',
] as const;
export const ALLOWED_MEDIA_EXTENSIONS = ['png', 'jpg', 'jpeg', 'webp', 'pdf'] as const;

export const AI_KNOWLEDGE_CATEGORIES = [
  'company_profile',
  'service',
  'industry',
  'process',
  'technology',
  'pricing_policy',
  'contact_handoff',
  'faq_general',
] as const;
export type AiKnowledgeCategory = (typeof AI_KNOWLEDGE_CATEGORIES)[number];

export const VERIFIED_WORKERS_AI_MODELS = [
  '@cf/meta/llama-3.1-8b-instruct-fp8-fast',
  '@cf/meta/llama-3.2-3b-instruct',
  '@cf/meta/llama-3.2-1b-instruct',
] as const;
export type VerifiedWorkersAiModel = (typeof VERIFIED_WORKERS_AI_MODELS)[number];

export const DEFAULT_WORKERS_AI_MODEL: VerifiedWorkersAiModel =
  '@cf/meta/llama-3.1-8b-instruct-fp8-fast';

export const AUDIT_CATEGORIES = [
  'security',
  'auth',
  'rbac',
  'data_access',
  'commercial',
  'cms',
  'media',
  'assistant',
  'system',
] as const;
export type AuditCategory = (typeof AUDIT_CATEGORIES)[number];

export const AUDIT_TARGET_CATEGORIES = [
  'route',
  'enquiry',
  'enquiry_notification',
  'pricing',
  'pricing_revision',
  'article',
  'article_revision',
  'case_study',
  'case_study_revision',
  'client_authorization',
  'media_asset',
  'media_upload',
  'storage_quota',
  'admin_identity',
  'assistant_config',
  'assistant_usage',
  'assistant_session',
  'assistant_circuit_breaker',
  'ai_knowledge',
  'ai_knowledge_revision',
  'idempotency',
  'database',
  'system',
] as const;
export type AuditTargetCategory = (typeof AUDIT_TARGET_CATEGORIES)[number];

export const AUDIT_OUTCOMES = ['allow', 'deny', 'error'] as const;
export type AuditOutcome = (typeof AUDIT_OUTCOMES)[number];

export const AUDIT_EVENT_TYPES = [
  'AUTH_SUCCESS',
  'AUTH_FAILURE',
  'RBAC_DENIED',
  'TURNSTILE_VERIFIED',
  'TURNSTILE_REJECTED',
  'RATE_LIMIT_EXCEEDED',
  'IDEMPOTENCY_REPLAYED',
  'IDEMPOTENCY_CONFLICT',
  'CORS_REJECTED',
  'JSON_REJECTED',
  'SECURITY_STATUS_INSPECTED',
  'REQUEST_INTEGRITY_VERIFIED',
  'DB_READINESS_FAILED',
  'RETENTION_CLEANUP_EXECUTED',
  'ENQUIRY_CREATED',
  'ENQUIRY_DUPLICATE_REPLAYED',
  'ENQUIRY_ACCESSED',
  'ENQUIRY_STATUS_UPDATED',
  'ENQUIRY_EXPORTED',
  'ENQUIRY_NOTIFICATION_FAILED',
  'ENQUIRY_RETENTION_CLEANUP',
  'PRICING_DRAFT_CREATED',
  'PRICING_DRAFT_UPDATED',
  'PRICING_REVIEW_SUBMITTED',
  'PRICING_APPROVED',
  'PRICING_REJECTED',
  'PRICING_PUBLISHED',
  'PRICING_UNPUBLISHED',
  'PRICING_REVISION_RESTORED',
  'CONTENT_DRAFT_CREATED',
  'CONTENT_DRAFT_UPDATED',
  'CONTENT_REVIEW_SUBMITTED',
  'CONTENT_APPROVED',
  'CONTENT_REJECTED',
  'CONTENT_PUBLISHED',
  'CONTENT_UNPUBLISHED',
  'CONTENT_ARCHIVED',
  'CONTENT_REVISION_RESTORED',
  'CLIENT_AUTHORIZATION_CREATED',
  'CLIENT_AUTHORIZATION_VERIFIED',
  'CLIENT_AUTHORIZATION_REVOKED',
  'MEDIA_UPLOAD_INITIATED',
  'MEDIA_UPLOAD_COMPLETED',
  'MEDIA_UPLOAD_FAILED',
  'MEDIA_VALIDATION_FAILED',
  'MEDIA_QUARANTINED',
  'MEDIA_REVIEW_SUBMITTED',
  'MEDIA_APPROVED',
  'MEDIA_WITHDRAWN',
  'MEDIA_DELETED',
  'MEDIA_DOWNLOAD_TOKEN_ISSUED',
  'MEDIA_DOWNLOADED',
  'MEDIA_PUBLIC_ACCESS_DENIED',
  'MEDIA_QUOTA_EXCEEDED',
  'MEDIA_RECONCILIATION_EXECUTED',
  'ASSISTANT_CHAT_FAQ_SERVED',
  'ASSISTANT_CHAT_AI_SERVED',
  'ASSISTANT_CHAT_FALLBACK',
  'ASSISTANT_PROMPT_INJECTION_BLOCKED',
  'ASSISTANT_SENSITIVE_DATA_BLOCKED',
  'ASSISTANT_QUOTA_EXHAUSTED',
  'ASSISTANT_CONCURRENCY_LIMITED',
  'ASSISTANT_AI_TIMEOUT',
  'ASSISTANT_AI_FAILURE',
  'ASSISTANT_CIRCUIT_OPENED',
  'ASSISTANT_CIRCUIT_CLOSED',
  'ASSISTANT_ACCOUNTING_DISCREPANCY',
  'ASSISTANT_STALE_RESERVATION_CANCELLED',
  'ASSISTANT_UNKNOWN_MODEL_BLOCKED',
  'ASSISTANT_CONFIG_UPDATED',
  'ASSISTANT_KILL_SWITCH_TOGGLED',
  'AI_KNOWLEDGE_DRAFT_CREATED',
  'AI_KNOWLEDGE_DRAFT_UPDATED',
  'AI_KNOWLEDGE_REVIEW_SUBMITTED',
  'AI_KNOWLEDGE_APPROVED',
  'AI_KNOWLEDGE_REJECTED',
  'AI_KNOWLEDGE_PUBLISHED',
  'AI_KNOWLEDGE_UNPUBLISHED',
  'AI_KNOWLEDGE_ARCHIVED',
  'AI_KNOWLEDGE_REVISION_RESTORED',
] as const;

export const AI_KNOWLEDGE_SOURCE_TYPES = [
  'curated',
  'cms_article',
  'cms_case_study',
  'client_authorization',
] as const;
export type AiKnowledgeSourceType = (typeof AI_KNOWLEDGE_SOURCE_TYPES)[number];

export const PRIVACY_NOTICE_DEFAULT_VERSION = 'v0.2.0-draft';
export const LOCAL_TEST_PRIVACY_NOTICE_VERSION = 'b04-local-test-v1';

export const PRICING_CURRENCY = 'INR' as const;
export const PRICING_LOCALE = 'en-IN' as const;

export const ASSISTANT_SINGLETON_ID = 'default' as const;
export const ASSISTANT_DEFAULT_MAX_NEURONS_PER_DAY = 8000;
export const ASSISTANT_HARD_MAX_REQUESTS_PER_DAY = 500;
export const ASSISTANT_HARD_MAX_NEURONS_PER_DAY = 8000;
export const ASSISTANT_CLOUDFLARE_FREE_NEURONS_PER_DAY = 10000;
export const ASSISTANT_DEFAULT_MAX_CONCURRENT_AI = 5;
export const ASSISTANT_DEFAULT_WELCOME_MESSAGE = [
  'Hello! Welcome to Suvra Technologies.',
  '',
  "I'm your technology guide. I can help you explore our services, understand development options and discuss your project requirements.",
  '',
  'How can I help you today?',
].join('\n');

export const ASSISTANT_DEFAULT_FALLBACK_MESSAGE =
  'I can help with information about Suvra Technologies and our services. For more specific assistance, please contact our team.';
