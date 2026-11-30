export type LegalReviewStatus =
  | 'draft'
  | 'pending_review'
  | 'approved'
  | 'published';

export type CommercialApprovalStatus =
  | 'pending_confirmation'
  | 'milestone_principle_approved_details_pending'
  | 'approved';

export type LegalReviewStage =
  | 'pending_counsel_review'
  | 'reviewed_with_notes'
  | 'approved';

export type LegalPublicationStatus = 'draft_preview' | 'published';

export type LegalPolicySlug =
  | 'privacy-policy'
  | 'terms-and-conditions'
  | 'refund-policy'
  | 'cookie-policy';

export interface PolicyVersionRecord {
  version: string;
  date: string;
  summary: string;
}

export interface LegalPolicySection {
  id: string;
  number: string;
  heading: string;
  paragraphs: string[];
  bullets?: string[];
}

export interface LegalActionItem {
  id: string;
  label: string;
  description: string;
  subject: string;
  bodyTemplate: string;
}

export interface LegalPolicyDocument {
  policyId: string;
  slug: LegalPolicySlug;
  route: `/${LegalPolicySlug}`;
  title: string;
  shortLabel: string;
  eyebrow: string;
  seoTitle: string;
  seoDescription: string;
  version: string;
  commercialApproval: CommercialApprovalStatus;
  legalReviewStatus: LegalReviewStage;
  publicationStatus: LegalPublicationStatus;
  reviewStatus: LegalReviewStatus;
  reviewStatusLabel: string;
  reviewNoticeTitle: string;
  reviewNoticeBody: string;
  effectiveDate: string | null;
  lastSubstantiveUpdate: string | null;
  lastModifiedIso?: string;
  isIndexable: boolean;
  versionHistory: ReadonlyArray<PolicyVersionRecord>;
  summary: string;
  sections: LegalPolicySection[];
  actionPanelTitle?: string;
  actionPanelIntro?: string;
  actionSecurityWarning?: string;
  actions?: LegalActionItem[];
}
