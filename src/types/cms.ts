export type ServiceCategoryId = 'engineering' | 'intelligence' | 'digital' | 'infrastructure';

export type DiagramKind =
  | 'website'
  | 'mobile'
  | 'custom-software'
  | 'ecommerce'
  | 'ai-automation'
  | 'ai-agents'
  | 'crm-erp'
  | 'ui-ux'
  | 'digital-marketing'
  | 'seo'
  | 'cloud-devops'
  | 'it-consulting'
  | 'api-integrations'
  | 'maintenance';

export interface FAQItem {
  question: string;
  answer: string;
}

export interface ServiceItem {
  slug: string;
  name: string;
  category: ServiceCategoryId;
  categoryLabel: string;
  shortDescription: string;
  heroSummary: string;
  overview: string;
  challenges: string[];
  approach: string[];
  capabilities: string[];
  benefits: string[];
  methodology: { step: string; detail: string }[];
  techStack: string[];
  diagramKind: DiagramKind;
  diagramCaption: string;
  relatedSlugs: string[];
  faqs: FAQItem[];
}

export interface IndustryItem {
  slug: string;
  name: string;
  shortDescription: string;
  sectorContext: string;
  challenges: string[];
  solutions: string[];
  recommendedServices: string[];
  complianceFocus: string;
}

export interface ProductDirection {
  id: string;
  category: string;
  title: string;
  status: 'Concept & Research' | 'Architecture Phase' | 'Planned Initiative';
  summary: string;
  focusAreas: string[];
}

export interface ProjectConcept {
  slug: string;
  title: string;
  category: 'Web Platforms' | 'AI & Automation' | 'Enterprise Systems' | 'Mobile & SaaS';
  label: 'Concept Demonstration' | 'Architecture Blueprint';
  summary: string;
  challenge: string;
  approach: string;
  implementation: string[];
  intendedOutcomes: string[];
  stack: string[];
}

export interface BlogArticle {
  slug: string;
  title: string;
  category: 'Architecture' | 'AI & Automation' | 'Product Engineering' | 'Cloud Strategy';
  readTime: string;
  summary: string;
  sections: { heading: string; body: string[] }[];
  relatedSlugs: string[];
}

export type LocationRegionGroup =
  | 'Bihar & Regional Coverage'
  | 'North India'
  | 'West India'
  | 'South India'
  | 'East India'
  | 'Broader Coverage';

export type LocationCoverageType =
  | 'headquarters'
  | 'remote_city'
  | 'regional_coverage'
  | 'national_coverage'
  | 'global_coverage';

export type LocationIndexabilityStatus = 'indexable' | 'directory_anchor';

export interface LocationCoverage {
  id: string;
  slug: string;
  name: string;
  aliases?: string[];
  state: string;
  country: string;
  region: LocationRegionGroup;
  coverageType: LocationCoverageType;
  isHeadquarters: boolean;
  serviceDeliveryMode: string;
  directoryPath: string;
  seoTitle: string;
  seoDescription: string;
  indexabilityStatus: LocationIndexabilityStatus;
  regionType: 'Headquarters Region' | 'State Coverage' | 'National Coverage' | 'Global Coverage';
  headline: string;
  summary: string;
  officeNotice: string;
  priorities: string[];
  recommendedServices: string[];
}

export interface CareerRole {
  id: string;
  title: string;
  type: string;
  status: string;
  summary: string;
}

export interface EnquiryPayload {
  sourceChannel?: 'start_project' | 'contact_page' | 'contact_quick';
  fullName: string;
  email: string;
  phone: string;
  companyName: string;
  services: string[];
  projectDescription: string;
  budgetRange: string;
  timeline: string;
  consent: boolean;
  enquiryNoticeAcknowledged?: boolean;
  processingConsent?: boolean;
  marketingConsent?: boolean;
  privacyNoticeVersion?: string;
  turnstileToken?: string;
}

export interface FounderProfile {
  name: string;
  designation: string;
  company: string;
  positioning: string;
  establishedYear: number;
  headquarters: string;
  founderLocation: string;
  linkedInUrl: string;
  suvrixaUrl: string;
  suvrixaAboutUrl: string;
  email: string;
  supportingHeadline: string;
  founderIntroduction: string;
  supportingBiography: string;
  suvrixaDisclosure: string;
  displayMode: 'editorial_typography';
  /** Optional future media configuration; disabled by default per permanent privacy preference. */
  optionalMedia?: {
    enabled: boolean;
    imageUrl?: string | null;
  };
}

export interface ApiResult<T> {
  ok: boolean;
  source: 'local-fixture' | 'cloudflare-worker';
  data: T;
  message?: string;
  status?: number;
  code?: string;
  fieldErrors?: Record<string, string[]>;
  retryAfterSeconds?: number;
  uncertainDelivery?: boolean;
}

export type MediaBucketScope = 'public_cms' | 'private_attachments';

export type MediaCategory =
  | 'cms_article_cover'
  | 'cms_case_study_visual'
  | 'cms_portfolio_asset'
  | 'client_authorization_evidence'
  | 'private_client_attachment'
  | 'private_admin_document';

export type MediaLifecycleStatus =
  | 'quarantined'
  | 'validated'
  | 'in_review'
  | 'approved'
  | 'rejected'
  | 'withdrawn'
  | 'delete_pending'
  | 'deleted';

export interface PublicSafeMediaProjection {
  assetId: string;
  url: string;
  mimeType: string;
  width: number | null;
  height: number | null;
  altText: string | null;
  caption: string | null;
}

export interface AdminSafeMediaSummary {
  id: string;
  bucketScope: MediaBucketScope;
  category: MediaCategory;
  storageTier: 'standard';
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
  lifecycleStatus: MediaLifecycleStatus;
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

export interface MediaUploadInitiationResult {
  uploadId: string;
  assetId: string;
  bucketScope: MediaBucketScope;
  category: MediaCategory;
  uploadUrl: string;
  uploadToken: string;
  expiresAt: string;
  declaredMaxBytes: number;
}

export interface MediaDownloadTokenResult {
  assetId: string;
  downloadUrl: string;
  downloadToken: string;
  expiresAt: string;
  expiresInSeconds: number;
}

export interface MediaReconciliationReport {
  dryRun: boolean;
  scannedUploadSessions: number;
  expiredUploadSessions: number;
  reconciledBuckets: number;
  orphanQuarantineObjectsRemoved: number;
  deletePendingCleaned: number;
  completedAt: string;
}

export interface PublicArticleSummary {
  slug: string;
  title: string;
  category: BlogArticle['category'];
  readTime: string;
  summary: string;
  sectionsPreview?: string[];
  mediaAssetId?: string | null;
  media?: PublicSafeMediaProjection | null;
  publishedAt: string | null;
  updatedAt: string;
}

export interface PublicArticleDetail extends PublicArticleSummary {
  sections: { heading: string; body: string[] }[];
  relatedSlugs: string[];
  seoTitle: string;
  seoDescription: string;
  canonicalPath: string;
  noindex: boolean;
}

export type CaseStudyClassification =
  | 'concept_demonstration'
  | 'architecture_blueprint'
  | 'authorized_client_project';

export interface PublicCaseStudySummary {
  slug: string;
  title: string;
  category: ProjectConcept['category'];
  projectClassification: CaseStudyClassification;
  label: 'Concept Demonstration' | 'Architecture Blueprint' | 'Authorized Client Project';
  isConcept: boolean;
  summary: string;
  stack: string[];
  mediaAssetId?: string | null;
  media?: PublicSafeMediaProjection | null;
  publishedAt: string | null;
  updatedAt: string;
}

export interface PublicCaseStudyDetail extends PublicCaseStudySummary {
  challenge: string;
  approach: string;
  implementation: string[];
  intendedOutcomes: string[];
  seoTitle: string;
  seoDescription: string;
  canonicalPath: string;
  noindex: boolean;
}

export interface PublicListPagination {
  total: number;
  limit: number;
  offset: number;
}

export type AuthoritativeContentStatus =
  | 'disabled'
  | 'loading'
  | 'ready'
  | 'error'
  | 'not_found';
