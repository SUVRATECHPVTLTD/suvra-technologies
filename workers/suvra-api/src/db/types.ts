import type { InferInsertModel, InferSelectModel } from 'drizzle-orm';
import type {
  adminIdentities,
  assistantConfig,
  assistantUsageLogs,
  auditLogs,
  clientAuthorizations,
  cmsArticleRevisions,
  cmsArticles,
  cmsCaseStudies,
  cmsCaseStudyRevisions,
  enquiries,
  enquiryNotifications,
  idempotencyKeys,
  pricingConfigs,
  pricingRevisions,
} from './schema';

export type EnquiryRow = InferSelectModel<typeof enquiries>;
export type NewEnquiryRow = InferInsertModel<typeof enquiries>;

export type EnquiryNotificationRow = InferSelectModel<typeof enquiryNotifications>;
export type NewEnquiryNotificationRow = InferInsertModel<typeof enquiryNotifications>;

export interface PublicSafeEnquiryConfirmation {
  mode: 'submitted';
  referenceCode: string;
  status: string;
  timestampIso: string;
  notice: string;
}

export interface LegacyPublicEnquiryConfirmation {
  referenceCode: string;
  status: string;
  createdAt: string;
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

export interface AdminEnquirySummary {
  id: string;
  referenceCode: string;
  sourceChannel: string;
  fullName: string;
  email: string;
  phone: string | null;
  companyName: string | null;
  services: string[];
  projectDescription: string | null;
  budgetRange: string;
  timeline: string;
  lawfulBasis: string;
  enquiryNoticeAcknowledged: boolean;
  processingConsent: boolean;
  marketingConsent: boolean;
  privacyNoticeVersion: string;
  consentRecordedAt: string | null;
  status: string;
  internalNotes: string | null;
  notificationStatus: string;
  version: number;
  retentionUntil: string | null;
  deletionRequestedAt: string | null;
  legalHold: boolean;
  createdAt: string;
  updatedAt: string;
}

export type PricingConfigRow = InferSelectModel<typeof pricingConfigs>;
export type NewPricingConfigRow = InferInsertModel<typeof pricingConfigs>;

export type PricingRevisionRow = InferSelectModel<typeof pricingRevisions>;
export type NewPricingRevisionRow = InferInsertModel<typeof pricingRevisions>;

export interface PublicSafePricingProjection {
  serviceId: string;
  pricingType: string;
  startingPrice: number | null;
  currency: 'INR';
  locale: 'en-IN';
  billingInterval: string;
  estimatedDuration: string | null;
  includedDeliverables: string[];
  exclusions: string[];
  updatedAt: string;
}

export type CmsArticleRow = InferSelectModel<typeof cmsArticles>;
export type NewCmsArticleRow = InferInsertModel<typeof cmsArticles>;

export type CmsArticleRevisionRow = InferSelectModel<typeof cmsArticleRevisions>;
export type NewCmsArticleRevisionRow = InferInsertModel<typeof cmsArticleRevisions>;

export interface ArticleSectionBlock {
  heading: string;
  body: string[];
}

export interface PublicSafeArticleListItem {
  slug: string;
  title: string;
  category: string;
  summary: string;
  readTime: string;
  authorAttribution: string;
  publishedAt: string;
  updatedAt: string;
  canonicalPath: string;
  seoTitle: string;
  seoDescription: string;
}

export interface PublicSafeArticleDetail extends PublicSafeArticleListItem {
  sections: ArticleSectionBlock[];
  relatedSlugs: string[];
  mediaRef: string | null;
  noindex: boolean;
}

export type CmsCaseStudyRow = InferSelectModel<typeof cmsCaseStudies>;
export type NewCmsCaseStudyRow = InferInsertModel<typeof cmsCaseStudies>;

export type CmsCaseStudyRevisionRow = InferSelectModel<typeof cmsCaseStudyRevisions>;
export type NewCmsCaseStudyRevisionRow = InferInsertModel<typeof cmsCaseStudyRevisions>;

export type ClientAuthorizationRow = InferSelectModel<typeof clientAuthorizations>;
export type NewClientAuthorizationRow = InferInsertModel<typeof clientAuthorizations>;

export interface PublicSafeCaseStudyListItem {
  slug: string;
  title: string;
  category: string;
  projectClassification: string;
  isConcept: boolean;
  label: string;
  summary: string;
  stack: string[];
  publishedAt: string;
  updatedAt: string;
  canonicalPath: string;
  seoTitle: string;
  seoDescription: string;
}

export interface PublicSafeCaseStudyDetail extends PublicSafeCaseStudyListItem {
  challenge: string;
  approach: string;
  implementation: string[];
  intendedOutcomes: string[];
  mediaRef: string | null;
  noindex: boolean;
}

export type AdminIdentityRow = InferSelectModel<typeof adminIdentities>;
export type NewAdminIdentityRow = InferInsertModel<typeof adminIdentities>;

export type IdempotencyKeyRow = InferSelectModel<typeof idempotencyKeys>;
export type NewIdempotencyKeyRow = InferInsertModel<typeof idempotencyKeys>;

export type AuditLogRow = InferSelectModel<typeof auditLogs>;
export type NewAuditLogRow = InferInsertModel<typeof auditLogs>;

export type AssistantConfigRow = InferSelectModel<typeof assistantConfig>;
export type NewAssistantConfigRow = InferInsertModel<typeof assistantConfig>;

export interface PublicSafeAssistantConfig {
  enabled: boolean;
  aiBackendEnabled: boolean;
  maxInputChars: number;
  maxOutputTokens: number;
  maxSessionAiRequests: number;
  welcomeMessage: string;
  fallbackMessage: string;
}

export type AssistantUsageLogRow = InferSelectModel<typeof assistantUsageLogs>;
export type NewAssistantUsageLogRow = InferInsertModel<typeof assistantUsageLogs>;

export interface PaginatedResult<T> {
  items: T[];
  limit: number;
  offset: number;
  hasMore: boolean;
}
