import { z } from 'zod';
import {
  APPROVED_AUTHOR_ATTRIBUTIONS,
  ARTICLE_CATEGORIES,
  BILLING_INTERVALS,
  CASE_STUDY_CATEGORIES,
  CASE_STUDY_DISPLAY_LABELS,
  MAX_PRICING_INR,
  MIN_PRICING_INR,
  PRICING_CURRENCY,
  PRICING_LOCALE,
  PRICING_TYPES,
  PROJECT_CLASSIFICATIONS,
  VERIFIED_SERVICE_SLUGS,
  type BillingInterval,
  type PricingType,
  type ProjectClassification,
} from '../../db/constants';

export const STRICT_SLUG_REGEX = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
export const RESERVED_CMS_SLUGS = new Set([
  'new',
  'admin',
  'api',
  'edit',
  'draft',
  'revisions',
  'approve',
  'publish',
  'unpublish',
  'archive',
]);

const CONTROL_CHAR_REGEX = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/;

const UNSAFE_MARKUP_PATTERNS: readonly RegExp[] = [
  /<\s*\/?\s*(?:script|iframe|object|embed|svg|style|link|meta|form|input|textarea|button|select|img|video|audio|base|applet|frame|frameset)\b/i,
  /\bon[a-z]{2,24}\s*=/i,
  /javascript\s*:/i,
  /vbscript\s*:/i,
  /data\s*:\s*(?:text\/html|application\/javascript|image\/svg\+xml)/i,
  /expression\s*\(/i,
  /srcdoc\s*=/i,
];

const UNSAFE_HTML_TAG_REGEX = /<\/?[a-zA-Z][a-zA-Z0-9-]*(\s[^>]*)?>/;

const SAFE_MEDIA_REF_REGEX =
  /^(?:\/assets\/[a-zA-Z0-9._/-]+\.(?:png|jpg|jpeg|webp)|(?:cms|public)\/[a-zA-Z0-9._/-]+\.(?:png|jpg|jpeg|webp))$/;

export function containsUnsafeMarkup(value: string): boolean {
  if (CONTROL_CHAR_REGEX.test(value)) {
    return true;
  }
  if (UNSAFE_HTML_TAG_REGEX.test(value)) {
    return true;
  }
  return UNSAFE_MARKUP_PATTERNS.some((pattern) => pattern.test(value));
}

export function SafeTextField(label: string, minLen: number, maxLen: number) {
  return z
    .string()
    .trim()
    .min(minLen, `${label} must be at least ${minLen} characters.`)
    .max(maxLen, `${label} must not exceed ${maxLen} characters.`)
    .refine((val) => !containsUnsafeMarkup(val), {
      message: `${label} contains unsupported HTML, script, or unsafe URL markup.`,
    });
}

export const SlugFieldSchema = z
  .string()
  .trim()
  .min(3, 'Slug must be at least 3 characters.')
  .max(120, 'Slug must not exceed 120 characters.')
  .regex(STRICT_SLUG_REGEX, 'Slug must contain only lowercase letters, numbers, and single hyphens.')
  .refine((slug) => !RESERVED_CMS_SLUGS.has(slug), {
    message: 'Slug uses a reserved system route identifier.',
  });

export const SafeMediaRefSchema = z
  .string()
  .trim()
  .max(200)
  .refine((val) => !val.includes('..') && SAFE_MEDIA_REF_REGEX.test(val), {
    message: 'Media reference must be a validated image path under /assets/ or cms/.',
  })
  .nullable()
  .optional();

export const MediaAssetIdSchema = z
  .string()
  .trim()
  .regex(/^[a-zA-Z0-9-]{8,64}$/, 'Media asset ID must be 8-64 alphanumeric or hyphen characters.')
  .nullable()
  .optional();

export function deriveArticleCanonicalPath(slug: string): string {
  return `/blog/${slug}`;
}

export function deriveCaseStudyCanonicalPath(slug: string): string {
  return `/case-studies/${slug}`;
}

export function getDisplayLabelForClassification(
  classification: ProjectClassification
): string {
  return CASE_STUDY_DISPLAY_LABELS[classification];
}

export function isBillingIntervalCompatible(
  pricingType: PricingType,
  billingInterval: BillingInterval
): boolean {
  switch (pricingType) {
    case 'monthly_retainer':
      return billingInterval === 'monthly';
    case 'annual_maintenance':
      return billingInterval === 'annual';
    case 'starting_price':
    case 'fixed_project':
      return billingInterval === 'one_time' || billingInterval === 'custom';
    case 'custom_quotation':
    case 'unpublished':
      return true;
  }
}

export function isPricingValueConsistent(
  pricingType: PricingType,
  startingPrice: number | null
): boolean {
  if (pricingType === 'custom_quotation' || pricingType === 'unpublished') {
    return startingPrice === null;
  }
  return (
    startingPrice !== null &&
    Number.isInteger(startingPrice) &&
    startingPrice >= MIN_PRICING_INR &&
    startingPrice <= MAX_PRICING_INR
  );
}

export const PricingDraftPayloadSchema = z
  .object({
    pricingType: z.enum(PRICING_TYPES),
    startingPrice: z
      .number()
      .int('Starting price must be a whole-rupee INR integer.')
      .min(MIN_PRICING_INR, 'Starting price must be at least ₹1.')
      .max(MAX_PRICING_INR, 'Starting price exceeds allowed INR bounds.')
      .nullable(),
    currency: z.literal(PRICING_CURRENCY, {
      error: 'Only INR currency is supported for Suvra Technologies pricing.',
    }).default(PRICING_CURRENCY),
    locale: z.literal(PRICING_LOCALE, {
      error: 'Only en-IN locale formatting is supported.',
    }).default(PRICING_LOCALE),
    billingInterval: z.enum(BILLING_INTERVALS),
    estimatedDuration: SafeTextField('Estimated duration', 2, 120).nullable().optional(),
    includedDeliverables: z
      .array(SafeTextField('Deliverable item', 2, 200))
      .max(25, 'Maximum 25 deliverables allowed.'),
    exclusions: z
      .array(SafeTextField('Exclusion item', 2, 200))
      .max(25, 'Maximum 25 exclusions allowed.'),
    changeSummary: SafeTextField('Change summary', 3, 300),
    expectedVersion: z.number().int().min(1).max(1_000_000),
  })
  .strict()
  .superRefine((val, ctx) => {
    if (!isBillingIntervalCompatible(val.pricingType, val.billingInterval)) {
      ctx.addIssue({
        code: 'custom',
        path: ['billingInterval'],
        message: `Billing interval '${val.billingInterval}' is incompatible with pricing type '${val.pricingType}'.`,
      });
    }
    if (!isPricingValueConsistent(val.pricingType, val.startingPrice)) {
      ctx.addIssue({
        code: 'custom',
        path: ['startingPrice'],
        message:
          val.pricingType === 'custom_quotation' || val.pricingType === 'unpublished'
            ? `Pricing type '${val.pricingType}' requires startingPrice to be null.`
            : `Pricing type '${val.pricingType}' requires a positive whole-rupee INR integer.`,
      });
    }
  });

export const ArticleSectionSchema = z
  .object({
    heading: SafeTextField('Section heading', 3, 180),
    body: z
      .array(SafeTextField('Paragraph', 10, 4_000))
      .min(1, 'Each article section must contain at least one paragraph.')
      .max(12, 'Maximum 12 paragraphs per section.'),
  })
  .strict();

export const ArticleDraftPayloadSchema = z
  .object({
    title: SafeTextField('Title', 5, 180),
    category: z.enum(ARTICLE_CATEGORIES),
    summary: SafeTextField('Summary', 20, 500),
    readTime: SafeTextField('Read time', 3, 40),
    authorAttribution: z
      .enum(APPROVED_AUTHOR_ATTRIBUTIONS)
      .default('Suvra Technologies Engineering'),
    sections: z
      .array(ArticleSectionSchema)
      .min(1, 'Article must contain at least one structured section.')
      .max(15, 'Article cannot exceed 15 sections.'),
    relatedSlugs: z.array(SlugFieldSchema).max(6, 'Maximum 6 related slugs allowed.').default([]),
    mediaRef: SafeMediaRefSchema,
    mediaAssetId: MediaAssetIdSchema,
    seoTitle: SafeTextField('SEO title', 5, 160),
    seoDescription: SafeTextField('SEO description', 20, 320),
    noindex: z.boolean().default(false),
    changeSummary: SafeTextField('Change summary', 3, 300),
  })
  .strict();

export const CreateArticlePayloadSchema = ArticleDraftPayloadSchema.extend({
  slug: SlugFieldSchema,
}).strict();

export const UpdateArticleDraftPayloadSchema = ArticleDraftPayloadSchema.extend({
  expectedVersion: z.number().int().min(1).max(1_000_000),
}).strict();

export const CaseStudyDraftPayloadSchema = z
  .object({
    title: SafeTextField('Title', 5, 180),
    category: z.enum(CASE_STUDY_CATEGORIES),
    projectClassification: z.enum(PROJECT_CLASSIFICATIONS),
    summary: SafeTextField('Summary', 20, 600),
    challenge: SafeTextField('Challenge', 15, 2_500),
    approach: SafeTextField('Approach', 15, 2_500),
    implementation: z
      .array(SafeTextField('Implementation item', 5, 300))
      .min(1, 'At least one implementation highlight is required.')
      .max(12, 'Maximum 12 implementation highlights allowed.'),
    intendedOutcomes: z
      .array(SafeTextField('Outcome item', 5, 300))
      .min(1, 'At least one intended or verified outcome is required.')
      .max(12, 'Maximum 12 outcome items allowed.'),
    stack: z
      .array(SafeTextField('Stack technology', 2, 80))
      .min(1, 'At least one technology stack tag is required.')
      .max(15, 'Maximum 15 technology tags allowed.'),
    mediaRef: SafeMediaRefSchema,
    mediaAssetId: MediaAssetIdSchema,
    clientAuthorizationId: z.string().trim().min(8).max(64).nullable().optional(),
    seoTitle: SafeTextField('SEO title', 5, 160),
    seoDescription: SafeTextField('SEO description', 20, 320),
    noindex: z.boolean().default(false),
    changeSummary: SafeTextField('Change summary', 3, 300),
  })
  .strict();

export const CreateCaseStudyPayloadSchema = CaseStudyDraftPayloadSchema.extend({
  slug: SlugFieldSchema,
}).strict();

export const UpdateCaseStudyDraftPayloadSchema = CaseStudyDraftPayloadSchema.extend({
  expectedVersion: z.number().int().min(1).max(1_000_000),
}).strict();

export const CreateClientAuthorizationSchema = z
  .object({
    clientReference: SafeTextField('Client reference', 3, 160),
    authorizationScope: SafeTextField('Authorization scope', 5, 500),
    internalEvidenceRef: SafeTextField('Internal evidence reference', 4, 240),
    verifyImmediately: z.boolean().default(true),
    expiresAt: z
      .string()
      .datetime({ offset: false })
      .refine((v) => v.endsWith('Z'), { message: 'expiresAt must be a UTC ISO-8601 timestamp.' })
      .nullable()
      .optional(),
  })
  .strict();

export const RevokeClientAuthorizationSchema = z
  .object({
    revocationReason: SafeTextField('Revocation reason', 5, 300),
  })
  .strict();

export const ServiceSlugParamSchema = z.enum(VERIFIED_SERVICE_SLUGS);

function stableSortValue(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(stableSortValue);
  }
  if (value && typeof value === 'object') {
    const sorted: Record<string, unknown> = {};
    for (const key of Object.keys(value as Record<string, unknown>).sort()) {
      sorted[key] = stableSortValue((value as Record<string, unknown>)[key]);
    }
    return sorted;
  }
  return value;
}

export async function computeContentHash(payload: unknown): Promise<string> {
  const canonicalJson = JSON.stringify(stableSortValue(payload));
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(canonicalJson));
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}
