import { z } from 'zod';
import {
  ENQUIRY_CHANNELS,
  ENQUIRY_TIMELINES,
  VERIFIED_SERVICE_SLUGS,
  type EnquiryChannel,
  type EnquiryTimeline,
  type VerifiedServiceSlug,
} from '../../db/constants';
import { ApiError } from '../errors';
import type { RuntimeConfig } from '../../types/api';

const CROCKFORD_BASE32 = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
const CONTROL_CHAR_REGEX = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/;
const PHONE_ALLOWED_CHARS_REGEX = /^[+\d()\s-]+$/;
const NOTICE_VERSION_REGEX = /^[a-zA-Z0-9._-]{2,40}$/;

const VERIFIED_SLUG_SET = new Set<string>(VERIFIED_SERVICE_SLUGS);

function normalizeOptionalString(val: unknown): string | null | undefined {
  if (val === undefined) {
    return undefined;
  }
  if (val === null) {
    return null;
  }
  if (typeof val !== 'string') {
    return val as string;
  }
  const trimmed = val.trim();
  return trimmed.length === 0 ? null : trimmed;
}

const OptionalNormalizedString = (min: number, max: number, label: string) =>
  z.preprocess(
    normalizeOptionalString,
    z
      .string()
      .refine((s) => !CONTROL_CHAR_REGEX.test(s), {
        message: `${label} contains unsupported control characters.`,
      })
      .refine((s) => s.length >= min, {
        message: `${label} must be at least ${min} characters when provided.`,
      })
      .refine((s) => s.length <= max, {
        message: `${label} must not exceed ${max} characters.`,
      })
      .nullable()
      .optional()
  );

export const CanonicalEnquiryPayloadSchema = z
  .object({
    sourceChannel: z.enum(ENQUIRY_CHANNELS).optional(),
    fullName: z
      .string()
      .trim()
      .min(2, 'Full name must be at least 2 characters.')
      .max(120, 'Full name must not exceed 120 characters.')
      .refine((s) => !CONTROL_CHAR_REGEX.test(s), {
        message: 'Full name contains unsupported control characters.',
      }),
    email: z
      .string()
      .trim()
      .min(5, 'Email address is too short.')
      .max(160, 'Email address must not exceed 160 characters.')
      .email('Please provide a valid email address.')
      .transform((s) => s.toLowerCase()),
    phone: z.preprocess(
      normalizeOptionalString,
      z
        .string()
        .refine((s) => s.length >= 7 && s.length <= 32, {
          message: 'Phone number must be between 7 and 32 characters when provided.',
        })
        .refine((s) => PHONE_ALLOWED_CHARS_REGEX.test(s), {
          message: 'Phone number may only contain digits, +, spaces, parentheses, and hyphens.',
        })
        .refine(
          (s) => {
            const digits = s.replace(/\D/g, '').length;
            return digits >= 7 && digits <= 20;
          },
          {
            message: 'Phone number must include 7 to 20 digits.',
          }
        )
        .nullable()
        .optional()
    ),
    companyName: OptionalNormalizedString(1, 160, 'Company name'),
    services: z
      .array(
        z
          .string()
          .trim()
          .min(1, 'Service identifier cannot be empty.')
          .max(80, 'Service identifier is invalid.')
      )
      .max(VERIFIED_SERVICE_SLUGS.length, 'Too many services selected.')
      .default([]),
    projectDescription: OptionalNormalizedString(15, 4000, 'Project description'),
    budgetRange: z.preprocess(
      normalizeOptionalString,
      z
        .string()
        .refine((s) => !CONTROL_CHAR_REGEX.test(s), {
          message: 'Budget range contains unsupported control characters.',
        })
        .refine((s) => s.length >= 2 && s.length <= 120, {
          message: 'Budget range must be between 2 and 120 characters.',
        })
        .nullable()
        .optional()
    ),
    timeline: z.preprocess(
      normalizeOptionalString,
      z.enum(ENQUIRY_TIMELINES).nullable().optional()
    ),
    enquiryNoticeAcknowledged: z.boolean().refine((v) => v === true, {
      message: 'You must acknowledge the enquiry privacy notice before submitting.',
    }),
    processingConsent: z.boolean().optional().default(false),
    marketingConsent: z.boolean().optional().default(false),
    privacyNoticeVersion: z
      .string()
      .trim()
      .min(2, 'Privacy notice version is required.')
      .max(40, 'Privacy notice version must not exceed 40 characters.')
      .regex(NOTICE_VERSION_REGEX, 'Privacy notice version format is invalid.'),
    turnstileToken: z.preprocess(
      (v) => (typeof v === 'string' && v.trim() === '' ? undefined : typeof v === 'string' ? v.trim() : v),
      z.string().min(10).max(2048).optional()
    ),
  })
  .strict();

export type RawCanonicalEnquiryInput = z.input<typeof CanonicalEnquiryPayloadSchema>;

export interface NormalizedEnquirySubmission {
  sourceChannel: EnquiryChannel;
  fullName: string;
  email: string;
  phone: string | null;
  companyName: string | null;
  services: VerifiedServiceSlug[];
  projectDescription: string | null;
  budgetRange: string;
  timeline: EnquiryTimeline;
  enquiryNoticeAcknowledged: true;
  processingConsent: boolean;
  marketingConsent: boolean;
  privacyNoticeVersion: string;
  turnstileToken?: string;
}

export function normalizeAndValidateEnquiry(
  parsed: z.output<typeof CanonicalEnquiryPayloadSchema>,
  options: {
    endpoint: 'enquiries' | 'contact';
    config: RuntimeConfig;
  }
): NormalizedEnquirySubmission {
  const details: Record<string, string[]> = {};
  const addError = (field: string, msg: string) => {
    if (!details[field]) {
      details[field] = [];
    }
    details[field].push(msg);
  };

  let sourceChannel: EnquiryChannel;
  if (options.endpoint === 'contact') {
    if (parsed.sourceChannel && parsed.sourceChannel !== 'contact_page' && parsed.sourceChannel !== 'contact_quick') {
      addError('sourceChannel', 'Contact endpoint only accepts contact_page or contact_quick channels.');
    }
    sourceChannel =
      parsed.sourceChannel === 'contact_quick' ? 'contact_quick' : 'contact_page';
  } else {
    sourceChannel = parsed.sourceChannel ?? 'start_project';
  }

  // Deduplicate and verify service slugs strictly against the official registry
  const uniqueServices: VerifiedServiceSlug[] = [];
  const seen = new Set<string>();
  const invalidSlugs: string[] = [];

  for (const slug of parsed.services) {
    if (!VERIFIED_SLUG_SET.has(slug)) {
      invalidSlugs.push(slug);
      continue;
    }
    if (!seen.has(slug)) {
      seen.add(slug);
      uniqueServices.push(slug as VerifiedServiceSlug);
    }
  }

  if (invalidSlugs.length > 0) {
    addError('services', 'One or more selected service identifiers are not recognized.');
  }

  if (sourceChannel === 'start_project' && uniqueServices.length === 0) {
    addError('services', 'Select at least one verified service area to submit a project enquiry.');
  }

  const budgetRange =
    parsed.budgetRange ??
    (sourceChannel === 'start_project' ? null : 'Custom Pricing — Request a Quote');
  if (!budgetRange) {
    addError('budgetRange', 'Estimated budget range is required for project enquiries.');
  }

  const timeline =
    parsed.timeline ??
    (sourceChannel === 'start_project' ? null : 'Flexible / Exploratory');
  if (!timeline) {
    addError('timeline', 'Estimated timeline is required for project enquiries.');
  }

  if (!options.config.allowedPrivacyNoticeVersions.includes(parsed.privacyNoticeVersion)) {
    addError(
      'privacyNoticeVersion',
      'Submitted privacy notice version is not approved or active in this environment.'
    );
  }

  if (options.config.enquiryProcessingBasis === 'consent' && parsed.processingConsent !== true) {
    addError(
      'processingConsent',
      'Explicit consent to process your enquiry details is required.'
    );
  }

  if (Object.keys(details).length > 0) {
    throw new ApiError(400, 'VALIDATION_ERROR', 'Enquiry request failed validation.', details);
  }

  return {
    sourceChannel,
    fullName: parsed.fullName,
    email: parsed.email,
    phone: parsed.phone ?? null,
    companyName: parsed.companyName ?? null,
    services: uniqueServices,
    projectDescription: parsed.projectDescription ?? null,
    budgetRange: budgetRange!,
    timeline: timeline!,
    enquiryNoticeAcknowledged: true,
    processingConsent: parsed.processingConsent === true,
    marketingConsent: parsed.marketingConsent === true,
    privacyNoticeVersion: parsed.privacyNoticeVersion,
    ...(parsed.turnstileToken ? { turnstileToken: parsed.turnstileToken } : {}),
  };
}

/**
 * Generates a collision-resistant reference code:
 * `SUV-<UTC_YEAR>-<10-char Crockford Base32 cryptographic identifier>` (19 chars total, 50 bits CSPRNG entropy).
 * Never serves as authentication or authorization to inspect private enquiry details.
 */
export function generateEnquiryReferenceCode(now = new Date()): string {
  const year = now.getUTCFullYear();
  const bytes = new Uint8Array(10);
  crypto.getRandomValues(bytes);
  let suffix = '';
  for (let i = 0; i < bytes.length; i += 1) {
    suffix += CROCKFORD_BASE32[bytes[i]! & 31];
  }
  return `SUV-${year}-${suffix}`;
}

export function buildCanonicalEnquiryBusinessPayload(
  normalized: NormalizedEnquirySubmission
): Record<string, unknown> {
  return {
    budgetRange: normalized.budgetRange,
    companyName: normalized.companyName,
    email: normalized.email,
    enquiryNoticeAcknowledged: normalized.enquiryNoticeAcknowledged,
    fullName: normalized.fullName,
    marketingConsent: normalized.marketingConsent,
    phone: normalized.phone,
    privacyNoticeVersion: normalized.privacyNoticeVersion,
    processingConsent: normalized.processingConsent,
    projectDescription: normalized.projectDescription,
    services: normalized.services,
    sourceChannel: normalized.sourceChannel,
    timeline: normalized.timeline,
  };
}
