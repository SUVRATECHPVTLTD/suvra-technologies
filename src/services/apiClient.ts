import { parsePublicPricingApiItem } from '../config/pricing';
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
  AdminSafeMediaSummary,
  ApiResult,
  BlogArticle,
  CareerRole,
  CaseStudyClassification,
  EnquiryPayload,
  FAQItem,
  IndustryItem,
  LocationCoverage,
  MediaBucketScope,
  MediaCategory,
  MediaDownloadTokenResult,
  MediaLifecycleStatus,
  MediaReconciliationReport,
  MediaUploadInitiationResult,
  ProductDirection,
  ProjectConcept,
  PublicArticleDetail,
  PublicArticleSummary,
  PublicCaseStudyDetail,
  PublicCaseStudySummary,
  PublicListPagination,
  PublicSafeMediaProjection,
  ServiceItem,
} from '../types/cms';
import type { PublicPricingCollectionResponse } from '../types/pricing';

const REQUEST_TIMEOUT_MS = 15_000;
const TRANSIENT_GET_RETRY_DELAY_MS = 350;

function readEnvFlag(name: string): string {
  if (typeof import.meta !== 'undefined' && import.meta.env) {
    const val = (import.meta.env as Record<string, unknown>)[name];
    return typeof val === 'string' ? val.trim() : '';
  }
  return '';
}

const API_BASE_URL = readEnvFlag('VITE_API_BASE_URL').replace(/\/$/, '');
const ENABLE_ENQUIRY_API = readEnvFlag('VITE_ENABLE_ENQUIRY_API') === 'true';
const ENABLE_CMS_API = readEnvFlag('VITE_ENABLE_CMS_API') === 'true';
const ENABLE_PRICING_API = readEnvFlag('VITE_ENABLE_PRICING_API') === 'true';
const ENABLE_MEDIA_API = readEnvFlag('VITE_ENABLE_MEDIA_API') === 'true';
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

export interface PublicArticlesListPayload {
  items: PublicArticleSummary[];
  pagination: PublicListPagination;
}

export interface PublicCaseStudiesListPayload {
  items: PublicCaseStudySummary[];
  pagination: PublicListPagination;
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

const VALID_ARTICLE_CATEGORIES = new Set<BlogArticle['category']>([
  'Architecture',
  'AI & Automation',
  'Product Engineering',
  'Cloud Strategy',
]);

const VALID_CASE_STUDY_CATEGORIES = new Set<ProjectConcept['category']>([
  'Web Platforms',
  'AI & Automation',
  'Enterprise Systems',
  'Mobile & SaaS',
]);

const VALID_CASE_STUDY_CLASSIFICATIONS = new Set<CaseStudyClassification>([
  'concept_demonstration',
  'architecture_blueprint',
  'authorized_client_project',
]);

const VALID_CASE_STUDY_LABELS = new Set<PublicCaseStudySummary['label']>([
  'Concept Demonstration',
  'Architecture Blueprint',
  'Authorized Client Project',
]);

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

function isPlainSuccessEnvelope(val: unknown): val is { success: true; data: Record<string, unknown> } {
  if (!val || typeof val !== 'object') return false;
  const record = val as Record<string, unknown>;
  return record.success === true && typeof record.data === 'object' && record.data !== null;
}

function parsePublicPricingCollectionPayload(raw: unknown): PublicPricingCollectionResponse | null {
  if (!isPlainSuccessEnvelope(raw)) return null;
  const d = raw.data;
  if (typeof d.publicationEnabled !== 'boolean') return null;
  if (d.mode !== 'published_only') return null;
  if (d.currency !== 'INR') return null;
  if (d.locale !== 'en-IN') return null;
  if (!Array.isArray(d.services)) return null;

  const validatedServices = d.services
    .map((item) => parsePublicPricingApiItem(item))
    .filter((item): item is NonNullable<typeof item> => Boolean(item));

  return {
    publicationEnabled: d.publicationEnabled,
    mode: 'published_only',
    currency: 'INR',
    locale: 'en-IN',
    services: d.publicationEnabled ? validatedServices : [],
  };
}

const VALID_PUBLIC_MEDIA_MIME_TYPES = new Set<string>([
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/avif',
]);

const VALID_PUBLIC_MEDIA_URL_REGEX = /^\/?api\/media\/([a-zA-Z0-9-]{8,64})$/;
const VALID_MEDIA_ASSET_ID_REGEX = /^[a-zA-Z0-9-]{8,64}$/;

function parsePublicMediaProjection(raw: unknown): PublicSafeMediaProjection | null {
  if (!ENABLE_MEDIA_API || !raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  if (
    typeof r.assetId !== 'string' ||
    !VALID_MEDIA_ASSET_ID_REGEX.test(r.assetId) ||
    typeof r.url !== 'string' ||
    !VALID_PUBLIC_MEDIA_URL_REGEX.test(r.url) ||
    typeof r.mimeType !== 'string' ||
    !VALID_PUBLIC_MEDIA_MIME_TYPES.has(r.mimeType)
  ) {
    return null;
  }

  return {
    assetId: r.assetId,
    url: r.url.startsWith('/') ? r.url : `/${r.url}`,
    mimeType: r.mimeType,
    width: typeof r.width === 'number' && r.width > 0 ? r.width : null,
    height: typeof r.height === 'number' && r.height > 0 ? r.height : null,
    altText: typeof r.altText === 'string' && r.altText.trim() ? r.altText.trim() : null,
    caption: typeof r.caption === 'string' && r.caption.trim() ? r.caption.trim() : null,
  };
}

function parseArticleSummary(raw: unknown): PublicArticleSummary | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  if (
    typeof r.slug !== 'string' ||
    !r.slug ||
    typeof r.title !== 'string' ||
    !r.title ||
    typeof r.category !== 'string' ||
    !VALID_ARTICLE_CATEGORIES.has(r.category as BlogArticle['category']) ||
    typeof r.readTime !== 'string' ||
    typeof r.summary !== 'string'
  ) {
    return null;
  }

  return {
    slug: r.slug,
    title: r.title,
    category: r.category as BlogArticle['category'],
    readTime: r.readTime,
    summary: r.summary,
    sectionsPreview: Array.isArray(r.sectionsPreview)
      ? r.sectionsPreview.filter((s): s is string => typeof s === 'string')
      : undefined,
    mediaAssetId:
      typeof r.mediaAssetId === 'string' && VALID_MEDIA_ASSET_ID_REGEX.test(r.mediaAssetId)
        ? r.mediaAssetId
        : null,
    media: parsePublicMediaProjection(r.media),
    publishedAt: typeof r.publishedAt === 'string' ? r.publishedAt : null,
    updatedAt: typeof r.updatedAt === 'string' ? r.updatedAt : '',
  };
}

function parseArticleDetail(raw: unknown): PublicArticleDetail | null {
  const base = parseArticleSummary(raw);
  if (!base) return null;
  const r = raw as Record<string, unknown>;
  if (!Array.isArray(r.sections)) return null;

  const sections: { heading: string; body: string[] }[] = [];
  for (const sec of r.sections) {
    if (!sec || typeof sec !== 'object') return null;
    const s = sec as Record<string, unknown>;
    if (typeof s.heading !== 'string' || !Array.isArray(s.body)) return null;
    const paragraphs = s.body.filter((p): p is string => typeof p === 'string');
    if (paragraphs.length === 0) return null;
    sections.push({ heading: s.heading, body: paragraphs });
  }
  if (sections.length === 0) return null;

  return {
    ...base,
    sections,
    relatedSlugs: Array.isArray(r.relatedSlugs)
      ? r.relatedSlugs.filter((item): item is string => typeof item === 'string')
      : [],
    seoTitle: typeof r.seoTitle === 'string' && r.seoTitle ? r.seoTitle : base.title,
    seoDescription:
      typeof r.seoDescription === 'string' && r.seoDescription ? r.seoDescription : base.summary,
    canonicalPath:
      typeof r.canonicalPath === 'string' && r.canonicalPath.startsWith('/')
        ? r.canonicalPath
        : `/blog/${base.slug}`,
    noindex: r.noindex === true,
  };
}

function parseCaseStudySummary(raw: unknown): PublicCaseStudySummary | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  if (
    typeof r.slug !== 'string' ||
    !r.slug ||
    typeof r.title !== 'string' ||
    !r.title ||
    typeof r.category !== 'string' ||
    !VALID_CASE_STUDY_CATEGORIES.has(r.category as ProjectConcept['category']) ||
    typeof r.projectClassification !== 'string' ||
    !VALID_CASE_STUDY_CLASSIFICATIONS.has(r.projectClassification as CaseStudyClassification) ||
    typeof r.label !== 'string' ||
    !VALID_CASE_STUDY_LABELS.has(r.label as PublicCaseStudySummary['label']) ||
    typeof r.isConcept !== 'boolean' ||
    typeof r.summary !== 'string' ||
    !Array.isArray(r.stack)
  ) {
    return null;
  }

  // Enforce truthful concept classification consistency
  const classification = r.projectClassification as CaseStudyClassification;
  if (classification !== 'authorized_client_project' && r.isConcept !== true) {
    return null;
  }

  return {
    slug: r.slug,
    title: r.title,
    category: r.category as ProjectConcept['category'],
    projectClassification: classification,
    label: r.label as PublicCaseStudySummary['label'],
    isConcept: r.isConcept,
    summary: r.summary,
    stack: r.stack.filter((item): item is string => typeof item === 'string'),
    mediaAssetId:
      typeof r.mediaAssetId === 'string' && VALID_MEDIA_ASSET_ID_REGEX.test(r.mediaAssetId)
        ? r.mediaAssetId
        : null,
    media: parsePublicMediaProjection(r.media),
    publishedAt: typeof r.publishedAt === 'string' ? r.publishedAt : null,
    updatedAt: typeof r.updatedAt === 'string' ? r.updatedAt : '',
  };
}

function parseCaseStudyDetail(raw: unknown): PublicCaseStudyDetail | null {
  const base = parseCaseStudySummary(raw);
  if (!base) return null;
  const r = raw as Record<string, unknown>;
  if (
    typeof r.challenge !== 'string' ||
    typeof r.approach !== 'string' ||
    !Array.isArray(r.implementation) ||
    !Array.isArray(r.intendedOutcomes)
  ) {
    return null;
  }

  return {
    ...base,
    challenge: r.challenge,
    approach: r.approach,
    implementation: r.implementation.filter((item): item is string => typeof item === 'string'),
    intendedOutcomes: r.intendedOutcomes.filter((item): item is string => typeof item === 'string'),
    seoTitle: typeof r.seoTitle === 'string' && r.seoTitle ? r.seoTitle : base.title,
    seoDescription:
      typeof r.seoDescription === 'string' && r.seoDescription ? r.seoDescription : base.summary,
    canonicalPath:
      typeof r.canonicalPath === 'string' && r.canonicalPath.startsWith('/')
        ? r.canonicalPath
        : `/case-studies/${base.slug}`,
    noindex: r.noindex === true,
  };
}

function parsePagination(raw: unknown, fallbackCount: number): PublicListPagination {
  if (!raw || typeof raw !== 'object') {
    return { total: fallbackCount, limit: fallbackCount || 50, offset: 0 };
  }
  const source =
    'pagination' in raw && raw.pagination && typeof raw.pagination === 'object'
      ? (raw.pagination as Record<string, unknown>)
      : (raw as Record<string, unknown>);
  return {
    total: typeof source.total === 'number' && source.total >= 0 ? source.total : fallbackCount,
    limit: typeof source.limit === 'number' && source.limit > 0 ? source.limit : 50,
    offset: typeof source.offset === 'number' && source.offset >= 0 ? source.offset : 0,
  };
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
      return 'Too many requests were received recently. Please wait before retrying.';
    case 503:
      return 'This remote service is temporarily unavailable or disabled in this environment.';
    default:
      return fallbackMessage || 'Unable to reach remote API right now.';
  }
}

async function fetchJsonWithTimeoutAndRetry(
  url: string,
  options?: { signal?: AbortSignal; maxRetries?: number }
): Promise<{ ok: true; status: number; body: unknown } | { ok: false; status?: number; code: string; message: string }> {
  const maxRetries = options?.maxRetries ?? 1;

  for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
    if (options?.signal?.aborted) {
      return { ok: false, code: 'ABORTED', message: 'Request was cancelled.' };
    }

    const timeoutController = new AbortController();
    const timerId = globalThis.setTimeout(() => timeoutController.abort(), REQUEST_TIMEOUT_MS);
    const onExternalAbort = () => timeoutController.abort();
    options?.signal?.addEventListener('abort', onExternalAbort, { once: true });

    try {
      const response = await fetch(url, {
        method: 'GET',
        headers: { Accept: 'application/json' },
        cache: 'no-store',
        signal: timeoutController.signal,
      });

      let rawBody: unknown = null;
      try {
        rawBody = await response.json();
      } catch {
        rawBody = null;
      }

      if (response.ok) {
        return { ok: true, status: response.status, body: rawBody };
      }

      const parsedErr = isWorkerErrorEnvelope(rawBody) ? rawBody.error : undefined;
      const errCode = parsedErr?.code ?? `HTTP_${response.status}`;
      const errMsg = mapHttpErrorMessage(response.status, errCode, parsedErr?.message ?? '');

      // Never retry client errors (4xx) or explicit 503 disabled states
      const retryable = response.status >= 500 && response.status !== 503;
      if (!retryable || attempt >= maxRetries) {
        return { ok: false, status: response.status, code: errCode, message: errMsg };
      }
    } catch {
      if (options?.signal?.aborted) {
        return { ok: false, code: 'ABORTED', message: 'Request was cancelled.' };
      }
      if (attempt >= maxRetries) {
        return {
          ok: false,
          code: 'NETWORK_OR_TIMEOUT',
          message: 'Remote content service could not be reached before timeout.',
        };
      }
    } finally {
      globalThis.clearTimeout(timerId);
      options?.signal?.removeEventListener('abort', onExternalAbort);
    }

    await new Promise((resolve) => globalThis.setTimeout(resolve, TRANSIENT_GET_RETRY_DELAY_MS));
  }

  return {
    ok: false,
    code: 'NETWORK_OR_TIMEOUT',
    message: 'Remote content service could not be reached.',
  };
}

let inflightPricingRequest: Promise<ApiResult<PublicPricingCollectionResponse>> | null = null;
let inflightArticlesRequest: Promise<ApiResult<PublicArticlesListPayload>> | null = null;
let inflightCaseStudiesRequest: Promise<ApiResult<PublicCaseStudiesListPayload>> | null = null;

export const suvraApi = {
  isRemoteApiEnabled(): boolean {
    return ENABLE_ENQUIRY_API && Boolean(API_BASE_URL);
  },

  isRemoteApiConfigured(): boolean {
    return this.isRemoteApiEnabled();
  },

  isCmsApiEnabled(): boolean {
    return ENABLE_CMS_API && Boolean(API_BASE_URL);
  },

  isPricingApiEnabled(): boolean {
    return ENABLE_PRICING_API && Boolean(API_BASE_URL);
  },

  isMediaApiEnabled(): boolean {
    return ENABLE_MEDIA_API && ENABLE_CMS_API && Boolean(API_BASE_URL);
  },

  resolvePublicMediaUrl(url: string | null | undefined): string | null {
    if (!this.isMediaApiEnabled() || typeof url !== 'string') {
      return null;
    }
    const match = VALID_PUBLIC_MEDIA_URL_REGEX.exec(url.trim());
    if (!match) {
      return null;
    }
    return `${API_BASE_URL}/api/media/${match[1]}`;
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

  async fetchPublicPricing(): Promise<ApiResult<PublicPricingCollectionResponse>> {
    if (!this.isPricingApiEnabled()) {
      return {
        ok: true,
        source: 'local-fixture',
        data: {
          publicationEnabled: false,
          mode: 'published_only',
          currency: 'INR',
          locale: 'en-IN',
          services: [],
        },
      };
    }

    if (inflightPricingRequest) {
      return inflightPricingRequest;
    }

    const request = (async (): Promise<ApiResult<PublicPricingCollectionResponse>> => {
      const result = await fetchJsonWithTimeoutAndRetry(`${API_BASE_URL}/api/pricing`, { maxRetries: 1 });
      if (!result.ok) {
        return {
          ok: false,
          source: 'cloudflare-worker',
          status: result.status,
          code: result.code,
          message: result.message,
          data: {
            publicationEnabled: false,
            mode: 'published_only',
            currency: 'INR',
            locale: 'en-IN',
            services: [],
          },
        };
      }

      const parsed = parsePublicPricingCollectionPayload(result.body);
      if (!parsed) {
        return {
          ok: false,
          source: 'cloudflare-worker',
          status: result.status,
          code: 'INVALID_RESPONSE_CONTRACT',
          message: 'Pricing endpoint returned an unexpected payload contract.',
          data: {
            publicationEnabled: false,
            mode: 'published_only',
            currency: 'INR',
            locale: 'en-IN',
            services: [],
          },
        };
      }

      return {
        ok: true,
        source: 'cloudflare-worker',
        status: result.status,
        data: parsed,
      };
    })();

    inflightPricingRequest = request.finally(() => {
      inflightPricingRequest = null;
    });

    return inflightPricingRequest;
  },

  async fetchPublicArticles(): Promise<ApiResult<PublicArticlesListPayload>> {
    if (!this.isCmsApiEnabled()) {
      const staticItems: PublicArticleSummary[] = BLOG_ARTICLES.map((a) => ({
        slug: a.slug,
        title: a.title,
        category: a.category,
        readTime: a.readTime,
        summary: a.summary,
        sectionsPreview: a.sections.map((s) => s.heading),
        publishedAt: null,
        updatedAt: '',
      }));
      return {
        ok: true,
        source: 'local-fixture',
        data: {
          items: staticItems,
          pagination: { total: staticItems.length, limit: staticItems.length, offset: 0 },
        },
      };
    }

    if (inflightArticlesRequest) {
      return inflightArticlesRequest;
    }

    const request = (async (): Promise<ApiResult<PublicArticlesListPayload>> => {
      const result = await fetchJsonWithTimeoutAndRetry(`${API_BASE_URL}/api/articles?limit=50`, {
        maxRetries: 1,
      });

      if (!result.ok) {
        return {
          ok: false,
          source: 'cloudflare-worker',
          status: result.status,
          code: result.code,
          message: result.message,
          data: { items: [], pagination: { total: 0, limit: 50, offset: 0 } },
        };
      }

      if (!isPlainSuccessEnvelope(result.body) || !Array.isArray(result.body.data.items)) {
        return {
          ok: false,
          source: 'cloudflare-worker',
          status: result.status,
          code: 'INVALID_RESPONSE_CONTRACT',
          message: 'Articles endpoint returned an unexpected payload contract.',
          data: { items: [], pagination: { total: 0, limit: 50, offset: 0 } },
        };
      }

      const items = result.body.data.items
        .map((item) => parseArticleSummary(item))
        .filter((item): item is PublicArticleSummary => Boolean(item));

      return {
        ok: true,
        source: 'cloudflare-worker',
        status: result.status,
        data: {
          items,
          pagination: parsePagination(result.body.data, items.length),
        },
      };
    })();

    inflightArticlesRequest = request.finally(() => {
      inflightArticlesRequest = null;
    });

    return inflightArticlesRequest;
  },

  async fetchPublicArticleBySlug(
    slug: string,
    signal?: AbortSignal
  ): Promise<ApiResult<PublicArticleDetail | null>> {
    const cleanSlug = slug.trim();

    if (!this.isCmsApiEnabled()) {
      const staticMatch = BLOG_ARTICLES.find((a) => a.slug === cleanSlug);
      if (!staticMatch) {
        return {
          ok: false,
          source: 'local-fixture',
          status: 404,
          code: 'NOT_FOUND',
          data: null,
        };
      }
      return {
        ok: true,
        source: 'local-fixture',
        data: {
          slug: staticMatch.slug,
          title: staticMatch.title,
          category: staticMatch.category,
          readTime: staticMatch.readTime,
          summary: staticMatch.summary,
          sections: staticMatch.sections,
          relatedSlugs: staticMatch.relatedSlugs,
          publishedAt: null,
          updatedAt: '',
          seoTitle: staticMatch.title,
          seoDescription: staticMatch.summary,
          canonicalPath: `/blog/${staticMatch.slug}`,
          noindex: false,
        },
      };
    }

    const result = await fetchJsonWithTimeoutAndRetry(
      `${API_BASE_URL}/api/articles/${encodeURIComponent(cleanSlug)}`,
      { signal, maxRetries: 1 }
    );

    if (!result.ok) {
      return {
        ok: false,
        source: 'cloudflare-worker',
        status: result.status,
        code: result.code,
        message: result.message,
        data: null,
      };
    }

    const detail = isPlainSuccessEnvelope(result.body)
      ? parseArticleDetail(result.body.data.article)
      : null;

    if (!detail) {
      return {
        ok: false,
        source: 'cloudflare-worker',
        status: result.status,
        code: 'INVALID_RESPONSE_CONTRACT',
        message: 'Article detail endpoint returned an unexpected payload contract.',
        data: null,
      };
    }

    return {
      ok: true,
      source: 'cloudflare-worker',
      status: result.status,
      data: detail,
    };
  },

  async fetchPublicCaseStudies(): Promise<ApiResult<PublicCaseStudiesListPayload>> {
    if (!this.isCmsApiEnabled()) {
      const staticItems: PublicCaseStudySummary[] = CONCEPT_PROJECTS.map((p) => ({
        slug: p.slug,
        title: p.title,
        category: p.category,
        projectClassification:
          p.label === 'Architecture Blueprint' ? 'architecture_blueprint' : 'concept_demonstration',
        label: p.label,
        isConcept: true,
        summary: p.summary,
        stack: p.stack,
        publishedAt: null,
        updatedAt: '',
      }));
      return {
        ok: true,
        source: 'local-fixture',
        data: {
          items: staticItems,
          pagination: { total: staticItems.length, limit: staticItems.length, offset: 0 },
        },
      };
    }

    if (inflightCaseStudiesRequest) {
      return inflightCaseStudiesRequest;
    }

    const request = (async (): Promise<ApiResult<PublicCaseStudiesListPayload>> => {
      const result = await fetchJsonWithTimeoutAndRetry(`${API_BASE_URL}/api/case-studies?limit=50`, {
        maxRetries: 1,
      });

      if (!result.ok) {
        return {
          ok: false,
          source: 'cloudflare-worker',
          status: result.status,
          code: result.code,
          message: result.message,
          data: { items: [], pagination: { total: 0, limit: 50, offset: 0 } },
        };
      }

      if (!isPlainSuccessEnvelope(result.body) || !Array.isArray(result.body.data.items)) {
        return {
          ok: false,
          source: 'cloudflare-worker',
          status: result.status,
          code: 'INVALID_RESPONSE_CONTRACT',
          message: 'Case studies endpoint returned an unexpected payload contract.',
          data: { items: [], pagination: { total: 0, limit: 50, offset: 0 } },
        };
      }

      const items = result.body.data.items
        .map((item) => parseCaseStudySummary(item))
        .filter((item): item is PublicCaseStudySummary => Boolean(item));

      return {
        ok: true,
        source: 'cloudflare-worker',
        status: result.status,
        data: {
          items,
          pagination: parsePagination(result.body.data, items.length),
        },
      };
    })();

    inflightCaseStudiesRequest = request.finally(() => {
      inflightCaseStudiesRequest = null;
    });

    return inflightCaseStudiesRequest;
  },

  async fetchPublicCaseStudyBySlug(
    slug: string,
    signal?: AbortSignal
  ): Promise<ApiResult<PublicCaseStudyDetail | null>> {
    const cleanSlug = slug.trim();

    if (!this.isCmsApiEnabled()) {
      const staticMatch = CONCEPT_PROJECTS.find((p) => p.slug === cleanSlug);
      if (!staticMatch) {
        return {
          ok: false,
          source: 'local-fixture',
          status: 404,
          code: 'NOT_FOUND',
          data: null,
        };
      }
      return {
        ok: true,
        source: 'local-fixture',
        data: {
          slug: staticMatch.slug,
          title: staticMatch.title,
          category: staticMatch.category,
          projectClassification:
            staticMatch.label === 'Architecture Blueprint'
              ? 'architecture_blueprint'
              : 'concept_demonstration',
          label: staticMatch.label,
          isConcept: true,
          summary: staticMatch.summary,
          challenge: staticMatch.challenge,
          approach: staticMatch.approach,
          implementation: staticMatch.implementation,
          intendedOutcomes: staticMatch.intendedOutcomes,
          stack: staticMatch.stack,
          publishedAt: null,
          updatedAt: '',
          seoTitle: staticMatch.title,
          seoDescription: staticMatch.summary,
          canonicalPath: `/case-studies/${staticMatch.slug}`,
          noindex: false,
        },
      };
    }

    const result = await fetchJsonWithTimeoutAndRetry(
      `${API_BASE_URL}/api/case-studies/${encodeURIComponent(cleanSlug)}`,
      { signal, maxRetries: 1 }
    );

    if (!result.ok) {
      return {
        ok: false,
        source: 'cloudflare-worker',
        status: result.status,
        code: result.code,
        message: result.message,
        data: null,
      };
    }

    const detail = isPlainSuccessEnvelope(result.body)
      ? parseCaseStudyDetail(result.body.data.caseStudy)
      : null;

    if (!detail) {
      return {
        ok: false,
        source: 'cloudflare-worker',
        status: result.status,
        code: 'INVALID_RESPONSE_CONTRACT',
        message: 'Case study detail endpoint returned an unexpected payload contract.',
        data: null,
      };
    }

    return {
      ok: true,
      source: 'cloudflare-worker',
      status: result.status,
      data: detail,
    };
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

  // Future B08 Admin Media API contract methods (never invoked by public routes)
  async listAdminMediaAssets(filters?: {
    bucketScope?: MediaBucketScope;
    category?: MediaCategory;
    lifecycleStatus?: MediaLifecycleStatus;
    limit?: number;
    offset?: number;
  }): Promise<ApiResult<{ items: AdminSafeMediaSummary[]; hasMore: boolean }>> {
    if (!API_BASE_URL) {
      return {
        ok: false,
        source: 'local-fixture',
        code: 'SERVICE_UNAVAILABLE',
        message: 'Worker API base URL is not configured.',
        data: { items: [], hasMore: false },
      };
    }
    const query = new URLSearchParams();
    if (filters?.bucketScope) query.set('bucketScope', filters.bucketScope);
    if (filters?.category) query.set('category', filters.category);
    if (filters?.lifecycleStatus) query.set('lifecycleStatus', filters.lifecycleStatus);
    if (filters?.limit !== undefined) query.set('limit', String(filters.limit));
    if (filters?.offset !== undefined) query.set('offset', String(filters.offset));
    const qs = query.toString();

    const result = await fetchJsonWithTimeoutAndRetry(
      `${API_BASE_URL}/api/admin/media${qs ? `?${qs}` : ''}`,
      { maxRetries: 0 }
    );
    if (!result.ok || !isPlainSuccessEnvelope(result.body)) {
      return {
        ok: false,
        source: 'cloudflare-worker',
        status: result.ok ? result.status : result.status,
        code: result.ok ? 'INVALID_RESPONSE_CONTRACT' : result.code,
        message: result.ok ? 'Unexpected admin media response.' : result.message,
        data: { items: [], hasMore: false },
      };
    }
    const items = Array.isArray(result.body.data.items)
      ? (result.body.data.items as AdminSafeMediaSummary[])
      : [];
    return {
      ok: true,
      source: 'cloudflare-worker',
      status: result.status,
      data: {
        items,
        hasMore: result.body.data.hasMore === true,
      },
    };
  },

  async initiateAdminMediaUpload(payload: {
    bucketScope: MediaBucketScope;
    category: MediaCategory;
    originalFilename: string;
    declaredMimeType: string;
    declaredMaxBytes: number;
    altText?: string;
    caption?: string;
    isClientAuthorizedProject?: boolean;
    clientAuthorizationId?: string;
  }): Promise<ApiResult<MediaUploadInitiationResult | null>> {
    if (!API_BASE_URL) {
      return {
        ok: false,
        source: 'local-fixture',
        code: 'SERVICE_UNAVAILABLE',
        message: 'Worker API base URL is not configured.',
        data: null,
      };
    }
    const res = await fetch(`${API_BASE_URL}/api/admin/media/uploads`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify(payload),
    });
    const raw = await res.json().catch(() => null);
    if (!res.ok || !isPlainSuccessEnvelope(raw)) {
      const err = isWorkerErrorEnvelope(raw) ? raw.error : undefined;
      return {
        ok: false,
        source: 'cloudflare-worker',
        status: res.status,
        code: err?.code ?? `HTTP_${res.status}`,
        message: err?.message ?? 'Failed to initiate upload session.',
        data: null,
      };
    }
    return {
      ok: true,
      source: 'cloudflare-worker',
      status: res.status,
      data: raw.data as unknown as MediaUploadInitiationResult,
    };
  },

  async issueAdminMediaDownloadToken(
    assetId: string
  ): Promise<ApiResult<MediaDownloadTokenResult | null>> {
    if (!API_BASE_URL || !VALID_MEDIA_ASSET_ID_REGEX.test(assetId)) {
      return {
        ok: false,
        source: 'local-fixture',
        code: 'VALIDATION_ERROR',
        message: 'Invalid media asset ID or API base URL.',
        data: null,
      };
    }
    const res = await fetch(`${API_BASE_URL}/api/admin/media/${encodeURIComponent(assetId)}/download-token`, {
      method: 'POST',
      headers: { Accept: 'application/json' },
    });
    const raw = await res.json().catch(() => null);
    if (!res.ok || !isPlainSuccessEnvelope(raw)) {
      const err = isWorkerErrorEnvelope(raw) ? raw.error : undefined;
      return {
        ok: false,
        source: 'cloudflare-worker',
        status: res.status,
        code: err?.code ?? `HTTP_${res.status}`,
        message: err?.message ?? 'Failed to issue download token.',
        data: null,
      };
    }
    return {
      ok: true,
      source: 'cloudflare-worker',
      status: res.status,
      data: raw.data as unknown as MediaDownloadTokenResult,
    };
  },

  async triggerAdminMediaReconciliation(dryRun = true): Promise<ApiResult<MediaReconciliationReport | null>> {
    if (!API_BASE_URL) {
      return {
        ok: false,
        source: 'local-fixture',
        code: 'SERVICE_UNAVAILABLE',
        message: 'Worker API base URL is not configured.',
        data: null,
      };
    }
    const res = await fetch(`${API_BASE_URL}/api/admin/media/reconcile`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ dryRun }),
    });
    const raw = await res.json().catch(() => null);
    if (!res.ok || !isPlainSuccessEnvelope(raw)) {
      const err = isWorkerErrorEnvelope(raw) ? raw.error : undefined;
      return {
        ok: false,
        source: 'cloudflare-worker',
        status: res.status,
        code: err?.code ?? `HTTP_${res.status}`,
        message: err?.message ?? 'Failed to execute media reconciliation.',
        data: null,
      };
    }
    return {
      ok: true,
      source: 'cloudflare-worker',
      status: res.status,
      data: raw.data as unknown as MediaReconciliationReport,
    };
  },
};
