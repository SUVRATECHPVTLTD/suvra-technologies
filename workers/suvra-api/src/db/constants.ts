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

export const ADMIN_PROVIDERS = ['cloudflare_access'] as const;
export type AdminIdentityProvider = (typeof ADMIN_PROVIDERS)[number];

export const ADMIN_ROLES = ['owner', 'editor'] as const;
export type AdminIdentityRole = (typeof ADMIN_ROLES)[number];

export const IDEMPOTENCY_STATUSES = ['in_progress', 'completed', 'failed'] as const;
export type IdempotencyStatus = (typeof IDEMPOTENCY_STATUSES)[number];

export const AUDIT_CATEGORIES = [
  'security',
  'auth',
  'rbac',
  'data_access',
  'commercial',
  'system',
] as const;
export type AuditCategory = (typeof AUDIT_CATEGORIES)[number];

export const AUDIT_TARGET_CATEGORIES = [
  'route',
  'enquiry',
  'enquiry_notification',
  'pricing',
  'admin_identity',
  'assistant_config',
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
  'ENQUIRY_NOTIFICATION_FAILED',
  'ENQUIRY_RETENTION_CLEANUP',
] as const;

export const PRIVACY_NOTICE_DEFAULT_VERSION = 'v0.2.0-draft';
export const LOCAL_TEST_PRIVACY_NOTICE_VERSION = 'b04-local-test-v1';

export const PRICING_CURRENCY = 'INR' as const;
export const PRICING_LOCALE = 'en-IN' as const;

export const ASSISTANT_SINGLETON_ID = 'default' as const;
export const ASSISTANT_DEFAULT_WELCOME_MESSAGE = [
  'Hello! Welcome to Suvra Technologies.',
  '',
  "I'm your technology guide. I can help you explore our services, understand development options and discuss your project requirements.",
  '',
  'How can I help you today?',
].join('\n');

export const ASSISTANT_DEFAULT_FALLBACK_MESSAGE =
  'I can help with information about Suvra Technologies and our services. For more specific assistance, please contact our team.';
