import { SITE_CONFIG } from '../config/site';
import {
  BLOG_ARTICLES,
  CAREERS_ROLES,
  CONCEPT_PROJECTS,
  GENERAL_FAQS,
  LOCATIONS_DATA,
  LOCATION_DIRECTORY_ENTRIES,
  PRODUCT_DIRECTIONS,
} from '../data/company';
import { INDUSTRIES_DATA, getIndustryBySlug } from '../data/industries';
import { SERVICES_DATA, getServiceBySlug } from '../data/services';
import type {
  ApiResult,
  BlogArticle,
  CareerRole,
  EnquiryPayload,
  FAQItem,
  IndustryItem,
  LocationCoverage,
  ProductDirection,
  ProjectConcept,
  ServiceItem,
} from '../types/cms';

const REQUEST_TIMEOUT_MS = 15_000;

function readEnvFlag(name: string): string {
  if (typeof import.meta !== 'undefined' && import.meta.env) {
    const val = (import.meta.env as Record<string, unknown>)[name];
    return typeof val === 'string' ? val.trim() : '';
  }
  return '';
}

const API_BASE_URL = readEnvFlag('VITE_API_BASE_URL').replace(/\/$/, '');
const ENABLE_ENQUIRY_API = readEnvFlag('VITE_ENABLE_ENQUIRY_API') === 'true';
const TURNSTILE_SITE_KEY = readEnvFlag('VITE_TURNSTILE_SITE_KEY');
const PRIVACY_NOTICE_VERSION = readEnvFlag('VITE_PRIVACY_NOTICE_VERSION') || 'b04-local-test-v1';

export interface EnquirySubmissionResponse {
  mode: 'preview-draft' | 'submitted';
  referenceCode: string;
  status?: string;
  timestampIso: string;
  notice: string;
}

export interface SubmitEnquiryOptions {
  endpoint?: 'enquiries' | 'contact';
  idempotencyKey?: string;
  simulateFailure?: boolean;
  signal?: AbortSignal;
}

interface WorkerSuccessEnvelope {
  success: true;
  data: {
    mode: 'submitted';
    referenceCode: string;
    status: string;
    timestampIso: string;
    notice: string;
  };
}

interface WorkerErrorEnvelope {
  success: false;
  error: {
    code: string;
    message: string;
    requestId?: string;
    details?: Record<string, string[]>;
  };
}

function isWorkerSuccessEnvelope(val: unknown): val is WorkerSuccessEnvelope {
  if (!val || typeof val !== 'object') return false;
  const record = val as Record<string, unknown>;
  if (record.success !== true || !record.data || typeof record.data !== 'object') {
    return false;
  }
  const data = record.data as Record<string, unknown>;
  return (
    data.mode === 'submitted' &&
    typeof data.referenceCode === 'string' &&
    data.referenceCode.length > 0 &&
    typeof data.status === 'string' &&
    typeof data.timestampIso === 'string' &&
    typeof data.notice === 'string'
  );
}

function isWorkerErrorEnvelope(val: unknown): val is WorkerErrorEnvelope {
  if (!val || typeof val !== 'object') return false;
  const record = val as Record<string, unknown>;
  if (record.success !== false || !record.error || typeof record.error !== 'object') {
    return false;
  }
  const error = record.error as Record<string, unknown>;
  return typeof error.code === 'string' && typeof error.message === 'string';
}

function mapHttpErrorMessage(status: number, code: string, fallbackMessage: string): string {
  switch (status) {
    case 400:
      return fallbackMessage || 'Please review the highlighted fields and try again.';
    case 403:
      return code === 'TURNSTILE_FAILED'
        ? 'Human verification could not be completed. Please retry.'
        : 'Submission was rejected by origin or security policy.';
    case 409:
      return 'An identical enquiry request is already being processed or used this key with different details. Please wait a moment and retry.';
    case 413:
      return 'Submitted enquiry details exceed the maximum allowed payload size.';
    case 415:
      return 'Unsupported request media format.';
    case 429:
      return 'Too many enquiry attempts were received recently. Please wait before retrying or use Email/WhatsApp below.';
    case 503:
      return 'The enquiry intake service is temporarily unavailable or disabled in this environment.';
    default:
      return fallbackMessage || 'Unable to submit enquiry right now.';
  }
}

export const suvraApi = {
  isRemoteApiEnabled(): boolean {
    return ENABLE_ENQUIRY_API && Boolean(API_BASE_URL);
  },

  isRemoteApiConfigured(): boolean {
    return this.isRemoteApiEnabled();
  },

  getTurnstileSiteKey(): string {
    return TURNSTILE_SITE_KEY;
  },

  getPrivacyNoticeVersion(): string {
    return PRIVACY_NOTICE_VERSION;
  },

  getSiteConfig(): ApiResult<typeof SITE_CONFIG> {
    return { ok: true, source: 'local-fixture', data: SITE_CONFIG };
  },

  getServices(): ApiResult<ServiceItem[]> {
    return { ok: true, source: 'local-fixture', data: SERVICES_DATA };
  },

  getServiceBySlug(slug: string): ApiResult<ServiceItem | null> {
    return { ok: true, source: 'local-fixture', data: getServiceBySlug(slug) ?? null };
  },

  getIndustries(): ApiResult<IndustryItem[]> {
    return { ok: true, source: 'local-fixture', data: INDUSTRIES_DATA };
  },

  getIndustryBySlug(slug: string): ApiResult<IndustryItem | null> {
    return { ok: true, source: 'local-fixture', data: getIndustryBySlug(slug) ?? null };
  },

  getProducts(): ApiResult<ProductDirection[]> {
    return { ok: true, source: 'local-fixture', data: PRODUCT_DIRECTIONS };
  },

  getProjects(): ApiResult<ProjectConcept[]> {
    return { ok: true, source: 'local-fixture', data: CONCEPT_PROJECTS };
  },

  getArticles(): ApiResult<BlogArticle[]> {
    return { ok: true, source: 'local-fixture', data: BLOG_ARTICLES };
  },

  getFaqs(): ApiResult<FAQItem[]> {
    return { ok: true, source: 'local-fixture', data: GENERAL_FAQS };
  },

  getLocations(): ApiResult<LocationCoverage[]> {
    return { ok: true, source: 'local-fixture', data: LOCATIONS_DATA };
  },

  getLocationDirectory(): ApiResult<LocationCoverage[]> {
    return { ok: true, source: 'local-fixture', data: LOCATION_DIRECTORY_ENTRIES };
  },

  getCareers(): ApiResult<CareerRole[]> {
    return { ok: true, source: 'local-fixture', data: CAREERS_ROLES };
  },

  async submitEnquiry(
    payload: EnquiryPayload,
    options?: SubmitEnquiryOptions
  ): Promise<ApiResult<EnquirySubmissionResponse>> {
    if (options?.simulateFailure) {
      return {
        ok: false,
        source: 'local-fixture',
        data: {
          mode: 'preview-draft',
          referenceCode: '',
          timestampIso: new Date().toISOString(),
          notice:
            'Simulated delivery failure state: please use the direct Email Draft or WhatsApp enquiry actions below.',
        },
        message: 'Unable to reach remote intake endpoint in preview mode.',
      };
    }

    if (!this.isRemoteApiEnabled()) {
      await new Promise((resolve) => setTimeout(resolve, 250));
      const shortCode = `PREVIEW-${Math.random().toString(36).slice(2, 7).toUpperCase()}`;
      return {
        ok: true,
        source: 'local-fixture',
        data: {
          mode: 'preview-draft',
          referenceCode: shortCode,
          timestampIso: new Date().toISOString(),
          notice:
            'Frontend Preview Mode: This enquiry was validated locally and has NOT been transmitted to or stored in a remote database yet. Use the Email Draft or WhatsApp buttons below to send it directly to Suvra Technologies.',
        },
      };
    }

    const endpoint = options?.endpoint === 'contact' ? 'contact' : 'enquiries';
    const idempotencyKey = options?.idempotencyKey?.trim() || crypto.randomUUID();

    const canonicalRequestBody = {
      sourceChannel:
        payload.sourceChannel ?? (endpoint === 'contact' ? 'contact_page' : 'start_project'),
      fullName: payload.fullName.trim(),
      email: payload.email.trim(),
      phone: payload.phone.trim() || null,
      companyName: payload.companyName.trim() || null,
      services: Array.from(new Set(payload.services)),
      projectDescription: payload.projectDescription.trim() || null,
      budgetRange: payload.budgetRange,
      timeline: payload.timeline,
      enquiryNoticeAcknowledged: payload.enquiryNoticeAcknowledged ?? payload.consent,
      processingConsent: payload.processingConsent ?? payload.consent,
      marketingConsent: payload.marketingConsent === true,
      privacyNoticeVersion: payload.privacyNoticeVersion || PRIVACY_NOTICE_VERSION,
      ...(payload.turnstileToken ? { turnstileToken: payload.turnstileToken } : {}),
    };

    const timeoutController = new AbortController();
    const timerId = globalThis.setTimeout(() => timeoutController.abort(), REQUEST_TIMEOUT_MS);

    const onExternalAbort = () => timeoutController.abort();
    if (options?.signal) {
      if (options.signal.aborted) {
        timeoutController.abort();
      } else {
        options.signal.addEventListener('abort', onExternalAbort, { once: true });
      }
    }

    try {
      const response = await fetch(`${API_BASE_URL}/api/${endpoint}`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Idempotency-Key': idempotencyKey,
        },
        body: JSON.stringify(canonicalRequestBody),
        signal: timeoutController.signal,
      });

      let rawBody: unknown = null;
      try {
        rawBody = await response.json();
      } catch {
        rawBody = null;
      }

      if (response.ok) {
        if (!isWorkerSuccessEnvelope(rawBody)) {
          return {
            ok: false,
            source: 'cloudflare-worker',
            status: response.status,
            code: 'INVALID_RESPONSE_CONTRACT',
            uncertainDelivery: true,
            data: {
              mode: 'preview-draft',
              referenceCode: '',
              timestampIso: new Date().toISOString(),
              notice: 'Server returned an unrecognized confirmation format.',
            },
            message:
              'Delivery confirmation could not be verified because the server returned an unexpected response contract.',
          };
        }

        return {
          ok: true,
          source: 'cloudflare-worker',
          status: response.status,
          data: {
            mode: 'submitted',
            referenceCode: rawBody.data.referenceCode,
            status: rawBody.data.status,
            timestampIso: rawBody.data.timestampIso,
            notice: rawBody.data.notice,
          },
        };
      }

      const retryHeader = response.headers.get('Retry-After');
      const retryAfterSeconds =
        retryHeader && /^\d+$/.test(retryHeader.trim())
          ? Number.parseInt(retryHeader.trim(), 10)
          : undefined;

      const parsedErr = isWorkerErrorEnvelope(rawBody) ? rawBody.error : undefined;
      const friendlyMessage = mapHttpErrorMessage(
        response.status,
        parsedErr?.code ?? 'HTTP_ERROR',
        parsedErr?.message ?? ''
      );

      return {
        ok: false,
        source: 'cloudflare-worker',
        status: response.status,
        code: parsedErr?.code ?? `HTTP_${response.status}`,
        ...(parsedErr?.details ? { fieldErrors: parsedErr.details } : {}),
        ...(retryAfterSeconds !== undefined ? { retryAfterSeconds } : {}),
        data: {
          mode: 'preview-draft',
          referenceCode: '',
          timestampIso: new Date().toISOString(),
          notice: friendlyMessage,
        },
        message: friendlyMessage,
      };
    } catch {
      const uncertainMsg =
        'Delivery outcome could not be confirmed due to a network outage or timeout. Your submission key has been retained so you can retry safely without creating duplicate records.';
      return {
        ok: false,
        source: 'cloudflare-worker',
        code: 'NETWORK_OR_TIMEOUT',
        uncertainDelivery: true,
        data: {
          mode: 'preview-draft',
          referenceCode: '',
          timestampIso: new Date().toISOString(),
          notice: uncertainMsg,
        },
        message: uncertainMsg,
      };
    } finally {
      globalThis.clearTimeout(timerId);
      if (options?.signal) {
        options.signal.removeEventListener('abort', onExternalAbort);
      }
    }
  },
};
