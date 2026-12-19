import type {
  AdminActor,
  AdminAiKnowledgeDetail,
  AdminAiKnowledgeListItem,
  AdminArticleDetail,
  AdminArticleListItem,
  AdminAssistantResponse,
  AdminCaseStudyDetail,
  AdminCaseStudyListItem,
  AdminEnquiryDetail,
  AdminEnquiryListItem,
  AdminMediaAsset,
  AdminOverviewData,
  AdminPricingConfig,
  AdminPricingDetail,
  AiKnowledgeRevisionRow,
  ApiResponse,
  AssistantUsageLogRow,
  AuditLogRow,
  ClientAuthorizationRecord,
  CmsArticleRevision,
  CmsCaseStudyRevision,
  MediaReconciliationReport,
  MediaUploadInitiation,
  PaginatedResult,
  PricingRevision,
  SecurityContextData,
  StorageBucketCounter,
  WorkersAiModelSpec,
} from '../types/admin';
import {
  isLoopbackHostname,
  validateAdminActor,
  validateAdminAiKnowledgeDetail,
  validateAdminAiKnowledgeListItem,
  validateAdminAiKnowledgeMutationDetail,
  validateAdminArticleDetail,
  validateAdminArticleListItem,
  validateAdminArticleMutationDetail,
  validateAdminAssistantResponse,
  validateAdminCaseStudyDetail,
  validateAdminCaseStudyListItem,
  validateAdminCaseStudyMutationDetail,
  validateAdminMediaAsset,
  validateAdminOverview,
  validateAdminPricingMutationDetail,
  validateAiKnowledgeRevisionRow,
  validateApiBaseUrl,
  validateApiRelativePath,
  validateAssistantConfigRow,
  validateAssistantUsageResponse,
  validateAuditLogRow,
  validateClientAuthorizationWrapper,
  validateCmsArticleRevision,
  validateCmsCaseStudyRevision,
  validateDownloadTokenResponse,
  validateEnquiryDetailWrapper,
  validateEnquiryListItem,
  validateErrorEnvelope,
  validateMediaAssetWrapper,
  validateMediaBinaryUploadResult,
  validateMediaListResponse,
  validateMediaReconciliationReport,
  validateMediaUploadInitiation,
  validatePaginatedResult,
  validatePricingDetail,
  validatePricingListWrapper,
  validatePricingRevision,
  validateSecurityContext,
  validateSuccessEnvelope,
  type ResponseValidator,
} from './validators';

export const DEFAULT_JSON_TIMEOUT_MS = 15_000;
export const BINARY_TRANSFER_TIMEOUT_MS = 30_000;

export function isLoopbackBrowserOrigin(hostname?: string): boolean {
  const host =
    hostname ?? (typeof window !== 'undefined' ? window.location.hostname : '127.0.0.1');
  return isLoopbackHostname(host);
}

export function isLocalDevAuthBuildAllowed(env: Record<string, unknown>): boolean {
  return (
    env.VITE_LOCAL_DEV_UNTRUSTED_HOST !== 'true' &&
    ((env.DEV === true && env.MODE === 'development') ||
      (env.MODE === 'e2e' &&
        env.VITE_ADMIN_BUILD_PROFILE === 'e2e' &&
        env.VITE_ENABLE_LOCAL_DEV_AUTH === 'true'))
  );
}

const BUILD_ALLOWS_LOCAL_DEV_AUTH: boolean =
  import.meta.env.VITE_LOCAL_DEV_UNTRUSTED_HOST !== 'true' &&
  ((import.meta.env.DEV === true && import.meta.env.MODE === 'development') ||
    (import.meta.env.MODE === 'e2e' &&
      import.meta.env.VITE_ADMIN_BUILD_PROFILE === 'e2e' &&
      import.meta.env.VITE_ENABLE_LOCAL_DEV_AUTH === 'true'));

export const LOCAL_DEV_AUTH_UI_ENABLED: boolean =
  BUILD_ALLOWS_LOCAL_DEV_AUTH && typeof window !== 'undefined' && isLoopbackBrowserOrigin();

let inMemoryDevAuthEmail: string | undefined;

export function setInMemoryDevAuthEmail(email: string | undefined): void {
  inMemoryDevAuthEmail = LOCAL_DEV_AUTH_UI_ENABLED && email ? email.trim().toLowerCase() : undefined;
}

export function getInMemoryDevAuthEmail(): string | undefined {
  return LOCAL_DEV_AUTH_UI_ENABLED ? inMemoryDevAuthEmail : undefined;
}

let activeRequestController = new AbortController();
let activeSessionGeneration = 0;
let onSessionInvalidatedHandler:
  | ((info: { status: number; code: string; message: string; generationAtRequest: number }) => void)
  | null = null;

export function registerSessionInvalidationHandler(
  handler:
    | ((info: { status: number; code: string; message: string; generationAtRequest: number }) => void)
    | null
): void {
  onSessionInvalidatedHandler = handler;
}

export function getActiveAdminAbortSignal(): AbortSignal {
  return activeRequestController.signal;
}

export function getActiveSessionGeneration(): number {
  return activeSessionGeneration;
}

export function setActiveSessionGeneration(generation: number): void {
  if (Number.isInteger(generation) && generation >= 0) {
    activeSessionGeneration = generation;
  }
}

export function abortAllAdminRequests(reason = 'SESSION_RESET', nextGeneration?: number): AbortController {
  activeRequestController.abort(reason);
  activeRequestController = new AbortController();
  if (typeof nextGeneration === 'number' && Number.isInteger(nextGeneration) && nextGeneration >= 0) {
    activeSessionGeneration = nextGeneration;
  } else {
    activeSessionGeneration += 1;
  }
  return activeRequestController;
}

export function resolveApiUrl(path: string): string {
  const safePath = validateApiRelativePath(path);
  const rawBase = (import.meta.env.VITE_API_BASE_URL as string | undefined) || '';
  const base = validateApiBaseUrl(rawBase);
  if (!base) return safePath;
  return `${base}${safePath}`;
}

function buildAuthHeaders(extra?: Record<string, string>): Record<string, string> {
  const headers: Record<string, string> = {
    Accept: 'application/json',
    ...extra,
  };
  if (LOCAL_DEV_AUTH_UI_ENABLED && inMemoryDevAuthEmail) {
    headers['X-Dev-Auth-Email'] = inMemoryDevAuthEmail;
  }
  return headers;
}

function isAccessHtmlRedirectResponse(response: Response): boolean {
  const contentType = (response.headers.get('Content-Type') ?? '').toLowerCase();
  if (contentType.includes('text/html') || contentType.includes('application/xhtml+xml')) {
    return true;
  }
  if (
    response.redirected &&
    typeof response.url === 'string' &&
    /\/cdn-cgi\/access\/|cloudflareaccess\.com/i.test(response.url)
  ) {
    return true;
  }
  return false;
}

function createLinkedAbortController(
  callerSignal: AbortSignal | undefined,
  timeoutMs: number
) {
  const sessionSignal = activeRequestController.signal;
  const requestGeneration = activeSessionGeneration;
  const composed = new AbortController();
  let timedOut = false;

  const onSessionAbort = () => {
    if (!composed.signal.aborted) {
      composed.abort(sessionSignal.reason ?? 'SESSION_ABORTED');
    }
  };
  const onCallerAbort = () => {
    if (!composed.signal.aborted) {
      composed.abort(callerSignal?.reason ?? 'CALLER_ABORTED');
    }
  };

  if (sessionSignal.aborted) {
    composed.abort(sessionSignal.reason ?? 'SESSION_ABORTED');
  } else if (callerSignal?.aborted) {
    composed.abort(callerSignal.reason ?? 'CALLER_ABORTED');
  } else {
    sessionSignal.addEventListener('abort', onSessionAbort, { once: true });
    callerSignal?.addEventListener('abort', onCallerAbort, { once: true });
  }

  const timer = setTimeout(() => {
    timedOut = true;
    if (!composed.signal.aborted) {
      composed.abort('REQUEST_TIMEOUT');
    }
  }, timeoutMs);

  const cleanup = () => {
    clearTimeout(timer);
    sessionSignal.removeEventListener('abort', onSessionAbort);
    callerSignal?.removeEventListener('abort', onCallerAbort);
  };

  return {
    signal: composed.signal,
    requestGeneration,
    isStaleGeneration: () => requestGeneration !== activeSessionGeneration,
    isTimedOut: () => timedOut,
    isAbortedWithoutTimeout: () =>
      (composed.signal.aborted || requestGeneration !== activeSessionGeneration) && !timedOut,
    cleanup,
  };
}

function notifyUnauthorizedIfEnabled(
  status: number,
  errorObj: { code: string; message: string },
  notifySessionInvalidation: boolean,
  generationAtRequest: number
): void {
  if (
    status === 401 &&
    notifySessionInvalidation &&
    onSessionInvalidatedHandler &&
    generationAtRequest === activeSessionGeneration
  ) {
    onSessionInvalidatedHandler({
      status: 401,
      code: errorObj.code,
      message: errorObj.message,
      generationAtRequest,
    });
  }
}

interface RequestJsonOptions {
  method?: string;
  headers?: Record<string, string>;
  jsonBody?: unknown;
  signal?: AbortSignal;
  timeoutMs?: number;
  notifySessionInvalidation?: boolean;
}

async function requestJson<T>(
  path: string,
  validateData: ResponseValidator<T>,
  init?: RequestJsonOptions
): Promise<ApiResponse<T>> {
  let url: string;
  try {
    url = resolveApiUrl(path);
  } catch (err) {
    return {
      ok: false,
      status: 0,
      error: {
        code: 'INVALID_REQUEST_URL',
        message: err instanceof Error ? err.message : 'Invalid Admin API URL configuration.',
      },
    };
  }

  const headers: Record<string, string> = buildAuthHeaders();
  if (init?.jsonBody !== undefined) {
    headers['Content-Type'] = 'application/json';
  }
  if (init?.headers) {
    Object.assign(headers, init.headers);
  }

  const notifySessionInvalidation = init?.notifySessionInvalidation ?? true;
  const linked = createLinkedAbortController(
    init?.signal,
    init?.timeoutMs ?? DEFAULT_JSON_TIMEOUT_MS
  );

  if (linked.isAbortedWithoutTimeout()) {
    linked.cleanup();
    return {
      ok: false,
      status: 0,
      aborted: true,
      error: {
        code: 'REQUEST_ABORTED',
        message: 'Administrative request cancelled due to session change.',
      },
    };
  }

  try {
    const response = await fetch(url, {
      method: init?.method ?? 'GET',
      signal: linked.signal,
      credentials: 'include',
      cache: 'no-store',
      headers,
      ...(init?.jsonBody !== undefined ? { body: JSON.stringify(init.jsonBody) } : {}),
    });

    if (linked.isAbortedWithoutTimeout() || linked.isStaleGeneration()) {
      return {
        ok: false,
        status: 0,
        aborted: true,
        error: {
          code: 'REQUEST_ABORTED',
          message: 'Administrative request cancelled due to session change.',
        },
      };
    }

    if (isAccessHtmlRedirectResponse(response)) {
      const errorObj = {
        code: 'ACCESS_AUTH_REDIRECT',
        message: 'Zero Trust login redirect detected. Please re-authenticate via Cloudflare Access.',
      };
      notifyUnauthorizedIfEnabled(401, errorObj, notifySessionInvalidation, linked.requestGeneration);
      return {
        ok: false,
        status: response.status === 200 ? 401 : response.status,
        error: errorObj,
      };
    }

    const parsed: unknown = await response.json().catch(() => null);

    if (linked.isAbortedWithoutTimeout() || linked.isStaleGeneration()) {
      return {
        ok: false,
        status: 0,
        aborted: true,
        error: {
          code: 'REQUEST_ABORTED',
          message: 'Administrative request cancelled due to session change.',
        },
      };
    }

    if (!response.ok) {
      const parsedError = validateErrorEnvelope(parsed);
      const errorObj = parsedError.valid
        ? parsedError.data
        : {
            code: response.status === 401 ? 'UNAUTHORIZED' : `HTTP_${response.status}`,
            message:
              response.status === 401
                ? 'Zero Trust authentication assertion missing or session expired.'
                : response.status === 403
                  ? 'Insufficient role permissions or forbidden origin.'
                  : `Request failed with HTTP ${response.status}.`,
          };
      notifyUnauthorizedIfEnabled(
        response.status,
        errorObj,
        notifySessionInvalidation,
        linked.requestGeneration
      );
      return {
        ok: false,
        status: response.status,
        error: errorObj,
      };
    }

    const contractResult = validateSuccessEnvelope(parsed, validateData);
    if (!contractResult.valid) {
      return {
        ok: false,
        status: response.status,
        error: {
          code: 'INVALID_RESPONSE_CONTRACT',
          message: `API response rejected by runtime contract check: ${contractResult.reason}.`,
        },
      };
    }

    return {
      ok: true,
      status: response.status,
      data: contractResult.data,
    };
  } catch {
    if (linked.isTimedOut()) {
      return {
        ok: false,
        status: 0,
        error: {
          code: 'REQUEST_TIMEOUT',
          message: 'Timed out waiting for Suvra API Worker response.',
        },
      };
    }
    if (linked.isAbortedWithoutTimeout()) {
      return {
        ok: false,
        status: 0,
        aborted: true,
        error: {
          code: 'REQUEST_ABORTED',
          message: 'Administrative request cancelled due to session change.',
        },
      };
    }
    return {
      ok: false,
      status: 0,
      error: {
        code: 'NETWORK_ERROR',
        message:
          'Unable to reach Suvra API Worker. Verify Worker runtime availability and CORS configuration.',
      },
    };
  } finally {
    linked.cleanup();
  }
}

export const adminApi = {
  getMe(signal?: AbortSignal): Promise<ApiResponse<AdminActor>> {
    return requestJson('/api/admin/me', validateAdminActor, {
      ...(signal ? { signal } : {}),
      notifySessionInvalidation: false,
    });
  },

  getSecurityContext(signal?: AbortSignal): Promise<ApiResponse<SecurityContextData>> {
    return requestJson('/api/admin/security/context', validateSecurityContext, {
      ...(signal ? { signal } : {}),
      notifySessionInvalidation: false,
    });
  },

  getOverview(signal?: AbortSignal): Promise<ApiResponse<AdminOverviewData>> {
    return requestJson('/api/admin/overview', validateAdminOverview, {
      ...(signal ? { signal } : {}),
    });
  },

  // Enquiries
  listEnquiries(params?: {
    status?: string;
    sourceChannel?: string;
    q?: string;
    limit?: number;
    offset?: number;
  }): Promise<ApiResponse<PaginatedResult<AdminEnquiryListItem>>> {
    const qs = new URLSearchParams();
    if (params?.status) qs.set('status', params.status);
    if (params?.sourceChannel) qs.set('sourceChannel', params.sourceChannel);
    if (params?.q?.trim()) qs.set('q', params.q.trim());
    if (params?.limit !== undefined) qs.set('limit', String(params.limit));
    if (params?.offset !== undefined) qs.set('offset', String(params.offset));
    const qStr = qs.toString();
    return requestJson(
      `/api/admin/enquiries${qStr ? `?${qStr}` : ''}`,
      validatePaginatedResult(validateEnquiryListItem, 'EnquiriesPage')
    );
  },

  getEnquiry(id: string): Promise<ApiResponse<{ enquiry: AdminEnquiryDetail }>> {
    return requestJson(
      `/api/admin/enquiries/${encodeURIComponent(id)}`,
      validateEnquiryDetailWrapper
    );
  },

  updateEnquiryStatus(
    id: string,
    payload: { status: string; expectedVersion: number; internalNotes?: string | null }
  ): Promise<ApiResponse<{ enquiry: AdminEnquiryDetail }>> {
    return requestJson(
      `/api/admin/enquiries/${encodeURIComponent(id)}/status`,
      validateEnquiryDetailWrapper,
      { method: 'PATCH', jsonBody: payload }
    );
  },

  async exportEnquiriesCsv(params?: {
    status?: string;
    sourceChannel?: string;
    q?: string;
    limit?: number;
  }): Promise<ApiResponse<{ filename: string; blob: Blob }>> {
    const qs = new URLSearchParams();
    if (params?.status) qs.set('status', params.status);
    if (params?.sourceChannel) qs.set('sourceChannel', params.sourceChannel);
    if (params?.q?.trim()) qs.set('q', params.q.trim());
    if (params?.limit !== undefined) qs.set('limit', String(params.limit));
    const qStr = qs.toString();

    let url: string;
    try {
      url = resolveApiUrl(`/api/admin/enquiries/export${qStr ? `?${qStr}` : ''}`);
    } catch (err) {
      return {
        ok: false,
        status: 0,
        error: {
          code: 'INVALID_REQUEST_URL',
          message: err instanceof Error ? err.message : 'Invalid export URL.',
        },
      };
    }

    const linked = createLinkedAbortController(undefined, BINARY_TRANSFER_TIMEOUT_MS);
    if (linked.isAbortedWithoutTimeout()) {
      linked.cleanup();
      return {
        ok: false,
        status: 0,
        aborted: true,
        error: { code: 'REQUEST_ABORTED', message: 'CSV export cancelled due to session change.' },
      };
    }

    try {
      const response = await fetch(url, {
        method: 'GET',
        signal: linked.signal,
        credentials: 'include',
        cache: 'no-store',
        headers: buildAuthHeaders({ Accept: 'text/csv' }),
      });

      if (linked.isAbortedWithoutTimeout() || linked.isStaleGeneration()) {
        return {
          ok: false,
          status: 0,
          aborted: true,
          error: { code: 'REQUEST_ABORTED', message: 'CSV export cancelled due to session change.' },
        };
      }

      if (!response.ok) {
        const parsedErr: unknown = await response.json().catch(() => null);
        const validatedErr = validateErrorEnvelope(parsedErr);
        const errorObj = validatedErr.valid
          ? validatedErr.data
          : {
              code: response.status === 401 ? 'UNAUTHORIZED' : `HTTP_${response.status}`,
              message: 'Failed to export enquiries CSV.',
            };
        notifyUnauthorizedIfEnabled(response.status, errorObj, true, linked.requestGeneration);
        return {
          ok: false,
          status: response.status,
          error: errorObj,
        };
      }

      const contentType = (response.headers.get('Content-Type') ?? '').toLowerCase();
      if (!contentType.includes('text/csv')) {
        return {
          ok: false,
          status: response.status,
          error: {
            code: 'INVALID_RESPONSE_CONTRACT',
            message: 'CSV export response did not declare text/csv content type.',
          },
        };
      }

      const disp = response.headers.get('Content-Disposition') ?? '';
      const match = /filename="([^"]+)"/.exec(disp);
      const filename =
        match?.[1] ?? `suvra-enquiries-export-${new Date().toISOString().slice(0, 10)}.csv`;
      const blob = await response.blob();
      return { ok: true, status: response.status, data: { filename, blob } };
    } catch {
      if (linked.isTimedOut()) {
        return {
          ok: false,
          status: 0,
          error: { code: 'REQUEST_TIMEOUT', message: 'Timed out waiting for enquiries CSV export.' },
        };
      }
      if (linked.isAbortedWithoutTimeout()) {
        return {
          ok: false,
          status: 0,
          aborted: true,
          error: { code: 'REQUEST_ABORTED', message: 'CSV export cancelled due to session change.' },
        };
      }
      return {
        ok: false,
        status: 0,
        error: { code: 'NETWORK_ERROR', message: 'Network error while exporting enquiries CSV.' },
      };
    } finally {
      linked.cleanup();
    }
  },

  // Pricing
  listPricing(): Promise<ApiResponse<{ items: AdminPricingConfig[] }>> {
    return requestJson('/api/admin/pricing', validatePricingListWrapper);
  },

  getPricing(serviceId: string): Promise<ApiResponse<AdminPricingDetail>> {
    return requestJson(
      `/api/admin/pricing/${encodeURIComponent(serviceId)}`,
      validatePricingDetail
    );
  },

  listPricingRevisions(serviceId: string): Promise<ApiResponse<PaginatedResult<PricingRevision>>> {
    return requestJson(
      `/api/admin/pricing/${encodeURIComponent(serviceId)}/revisions?limit=50`,
      validatePaginatedResult(validatePricingRevision, 'PricingRevisionsPage')
    );
  },

  savePricingDraft(
    serviceId: string,
    payload: {
      pricingType: string;
      startingPrice: number | null;
      currency: 'INR';
      locale: 'en-IN';
      billingInterval: string;
      estimatedDuration: string | null;
      includedDeliverables: string[];
      exclusions: string[];
      changeSummary: string;
      expectedVersion: number;
    }
  ): Promise<ApiResponse<AdminPricingDetail>> {
    return requestJson(
      `/api/admin/pricing/${encodeURIComponent(serviceId)}/draft`,
      validateAdminPricingMutationDetail,
      { method: 'PATCH', jsonBody: payload }
    );
  },

  submitPricingReview(
    serviceId: string,
    payload: { expectedVersion: number; revisionId?: string }
  ): Promise<ApiResponse<AdminPricingDetail>> {
    return requestJson(
      `/api/admin/pricing/${encodeURIComponent(serviceId)}/submit-review`,
      validateAdminPricingMutationDetail,
      { method: 'POST', jsonBody: payload }
    );
  },

  approvePricing(
    serviceId: string,
    payload: { revisionId: string; expectedVersion: number; approvalNote?: string | null }
  ): Promise<ApiResponse<AdminPricingDetail>> {
    return requestJson(
      `/api/admin/pricing/${encodeURIComponent(serviceId)}/approve`,
      validateAdminPricingMutationDetail,
      { method: 'POST', jsonBody: payload }
    );
  },

  rejectPricing(
    serviceId: string,
    payload: { revisionId: string; expectedVersion: number; reason: string }
  ): Promise<ApiResponse<AdminPricingDetail>> {
    return requestJson(
      `/api/admin/pricing/${encodeURIComponent(serviceId)}/reject`,
      validateAdminPricingMutationDetail,
      { method: 'POST', jsonBody: payload }
    );
  },

  publishPricing(
    serviceId: string,
    payload: { revisionId: string; expectedVersion: number }
  ): Promise<ApiResponse<AdminPricingDetail>> {
    return requestJson(
      `/api/admin/pricing/${encodeURIComponent(serviceId)}/publish`,
      validateAdminPricingMutationDetail,
      { method: 'POST', jsonBody: payload }
    );
  },

  unpublishPricing(
    serviceId: string,
    payload: { expectedVersion: number; reason?: string }
  ): Promise<ApiResponse<AdminPricingDetail>> {
    return requestJson(
      `/api/admin/pricing/${encodeURIComponent(serviceId)}/unpublish`,
      validateAdminPricingMutationDetail,
      { method: 'POST', jsonBody: payload }
    );
  },

  restorePricingRevision(
    serviceId: string,
    revisionNumber: number,
    payload: { expectedVersion: number }
  ): Promise<ApiResponse<AdminPricingDetail>> {
    return requestJson(
      `/api/admin/pricing/${encodeURIComponent(serviceId)}/revisions/${revisionNumber}/restore`,
      validateAdminPricingMutationDetail,
      { method: 'POST', jsonBody: payload }
    );
  },

  // Articles
  listArticles(params?: {
    status?: string;
    limit?: number;
    offset?: number;
  }): Promise<ApiResponse<PaginatedResult<AdminArticleListItem>>> {
    const qs = new URLSearchParams();
    if (params?.status) qs.set('status', params.status);
    if (params?.limit !== undefined) qs.set('limit', String(params.limit));
    if (params?.offset !== undefined) qs.set('offset', String(params.offset));
    const qStr = qs.toString();
    return requestJson(
      `/api/admin/articles${qStr ? `?${qStr}` : ''}`,
      validatePaginatedResult(validateAdminArticleListItem, 'ArticlesPage')
    );
  },

  getArticle(id: string): Promise<ApiResponse<AdminArticleDetail>> {
    return requestJson(
      `/api/admin/articles/${encodeURIComponent(id)}`,
      validateAdminArticleDetail
    );
  },

  createArticle(payload: Record<string, unknown>): Promise<ApiResponse<AdminArticleDetail>> {
    return requestJson('/api/admin/articles', validateAdminArticleMutationDetail, {
      method: 'POST',
      jsonBody: payload,
    });
  },

  saveArticleDraft(id: string, payload: Record<string, unknown>): Promise<ApiResponse<AdminArticleDetail>> {
    return requestJson(
      `/api/admin/articles/${encodeURIComponent(id)}/draft`,
      validateAdminArticleMutationDetail,
      { method: 'PATCH', jsonBody: payload }
    );
  },

  listArticleRevisions(id: string): Promise<ApiResponse<PaginatedResult<CmsArticleRevision>>> {
    return requestJson(
      `/api/admin/articles/${encodeURIComponent(id)}/revisions?limit=50`,
      validatePaginatedResult(validateCmsArticleRevision, 'ArticleRevisionsPage')
    );
  },

  submitArticleReview(
    id: string,
    payload: { expectedVersion: number; revisionId?: string }
  ): Promise<ApiResponse<AdminArticleDetail>> {
    return requestJson(
      `/api/admin/articles/${encodeURIComponent(id)}/submit-review`,
      validateAdminArticleMutationDetail,
      { method: 'POST', jsonBody: payload }
    );
  },

  approveArticle(
    id: string,
    payload: { revisionId: string; expectedVersion: number }
  ): Promise<ApiResponse<AdminArticleDetail>> {
    return requestJson(
      `/api/admin/articles/${encodeURIComponent(id)}/approve`,
      validateAdminArticleMutationDetail,
      { method: 'POST', jsonBody: payload }
    );
  },

  rejectArticle(
    id: string,
    payload: { revisionId: string; expectedVersion: number; reason: string }
  ): Promise<ApiResponse<AdminArticleDetail>> {
    return requestJson(
      `/api/admin/articles/${encodeURIComponent(id)}/reject`,
      validateAdminArticleMutationDetail,
      { method: 'POST', jsonBody: payload }
    );
  },

  publishArticle(
    id: string,
    payload: { revisionId: string; expectedVersion: number }
  ): Promise<ApiResponse<AdminArticleDetail>> {
    return requestJson(
      `/api/admin/articles/${encodeURIComponent(id)}/publish`,
      validateAdminArticleMutationDetail,
      { method: 'POST', jsonBody: payload }
    );
  },

  unpublishArticle(
    id: string,
    payload: { expectedVersion: number }
  ): Promise<ApiResponse<AdminArticleDetail>> {
    return requestJson(
      `/api/admin/articles/${encodeURIComponent(id)}/unpublish`,
      validateAdminArticleMutationDetail,
      { method: 'POST', jsonBody: payload }
    );
  },

  archiveArticle(
    id: string,
    payload: { expectedVersion: number }
  ): Promise<ApiResponse<AdminArticleDetail>> {
    return requestJson(
      `/api/admin/articles/${encodeURIComponent(id)}/archive`,
      validateAdminArticleMutationDetail,
      { method: 'POST', jsonBody: payload }
    );
  },

  restoreArticleRevision(
    id: string,
    revisionNumber: number,
    payload: { expectedVersion: number }
  ): Promise<ApiResponse<AdminArticleDetail>> {
    return requestJson(
      `/api/admin/articles/${encodeURIComponent(id)}/revisions/${revisionNumber}/restore`,
      validateAdminArticleMutationDetail,
      { method: 'POST', jsonBody: payload }
    );
  },

  // Case Studies & Client Authorizations
  listCaseStudies(params?: {
    status?: string;
    limit?: number;
    offset?: number;
  }): Promise<ApiResponse<PaginatedResult<AdminCaseStudyListItem>>> {
    const qs = new URLSearchParams();
    if (params?.status) qs.set('status', params.status);
    if (params?.limit !== undefined) qs.set('limit', String(params.limit));
    if (params?.offset !== undefined) qs.set('offset', String(params.offset));
    const qStr = qs.toString();
    return requestJson(
      `/api/admin/case-studies${qStr ? `?${qStr}` : ''}`,
      validatePaginatedResult(validateAdminCaseStudyListItem, 'CaseStudiesPage')
    );
  },

  getCaseStudy(id: string): Promise<ApiResponse<AdminCaseStudyDetail>> {
    return requestJson(
      `/api/admin/case-studies/${encodeURIComponent(id)}`,
      validateAdminCaseStudyDetail
    );
  },

  createCaseStudy(payload: Record<string, unknown>): Promise<ApiResponse<AdminCaseStudyDetail>> {
    return requestJson('/api/admin/case-studies', validateAdminCaseStudyMutationDetail, {
      method: 'POST',
      jsonBody: payload,
    });
  },

  saveCaseStudyDraft(id: string, payload: Record<string, unknown>): Promise<ApiResponse<AdminCaseStudyDetail>> {
    return requestJson(
      `/api/admin/case-studies/${encodeURIComponent(id)}/draft`,
      validateAdminCaseStudyMutationDetail,
      { method: 'PATCH', jsonBody: payload }
    );
  },

  listCaseStudyRevisions(id: string): Promise<ApiResponse<PaginatedResult<CmsCaseStudyRevision>>> {
    return requestJson(
      `/api/admin/case-studies/${encodeURIComponent(id)}/revisions?limit=50`,
      validatePaginatedResult(validateCmsCaseStudyRevision, 'CaseStudyRevisionsPage')
    );
  },

  submitCaseStudyReview(
    id: string,
    payload: { expectedVersion: number; revisionId?: string }
  ): Promise<ApiResponse<AdminCaseStudyDetail>> {
    return requestJson(
      `/api/admin/case-studies/${encodeURIComponent(id)}/submit-review`,
      validateAdminCaseStudyMutationDetail,
      { method: 'POST', jsonBody: payload }
    );
  },

  approveCaseStudy(
    id: string,
    payload: { revisionId: string; expectedVersion: number }
  ): Promise<ApiResponse<AdminCaseStudyDetail>> {
    return requestJson(
      `/api/admin/case-studies/${encodeURIComponent(id)}/approve`,
      validateAdminCaseStudyMutationDetail,
      { method: 'POST', jsonBody: payload }
    );
  },

  rejectCaseStudy(
    id: string,
    payload: { revisionId: string; expectedVersion: number; reason: string }
  ): Promise<ApiResponse<AdminCaseStudyDetail>> {
    return requestJson(
      `/api/admin/case-studies/${encodeURIComponent(id)}/reject`,
      validateAdminCaseStudyMutationDetail,
      { method: 'POST', jsonBody: payload }
    );
  },

  publishCaseStudy(
    id: string,
    payload: { revisionId: string; expectedVersion: number }
  ): Promise<ApiResponse<AdminCaseStudyDetail>> {
    return requestJson(
      `/api/admin/case-studies/${encodeURIComponent(id)}/publish`,
      validateAdminCaseStudyMutationDetail,
      { method: 'POST', jsonBody: payload }
    );
  },

  unpublishCaseStudy(
    id: string,
    payload: { expectedVersion: number }
  ): Promise<ApiResponse<AdminCaseStudyDetail>> {
    return requestJson(
      `/api/admin/case-studies/${encodeURIComponent(id)}/unpublish`,
      validateAdminCaseStudyMutationDetail,
      { method: 'POST', jsonBody: payload }
    );
  },

  archiveCaseStudy(
    id: string,
    payload: { expectedVersion: number }
  ): Promise<ApiResponse<AdminCaseStudyDetail>> {
    return requestJson(
      `/api/admin/case-studies/${encodeURIComponent(id)}/archive`,
      validateAdminCaseStudyMutationDetail,
      { method: 'POST', jsonBody: payload }
    );
  },

  restoreCaseStudyRevision(
    id: string,
    revisionNumber: number,
    payload: { expectedVersion: number }
  ): Promise<ApiResponse<AdminCaseStudyDetail>> {
    return requestJson(
      `/api/admin/case-studies/${encodeURIComponent(id)}/revisions/${revisionNumber}/restore`,
      validateAdminCaseStudyMutationDetail,
      { method: 'POST', jsonBody: payload }
    );
  },

  createClientAuthorization(
    caseStudyId: string,
    payload: {
      clientReference: string;
      authorizationScope: string;
      internalEvidenceRef: string;
      verifyImmediately?: boolean;
      expiresAt?: string | null;
    }
  ): Promise<ApiResponse<{ authorization: ClientAuthorizationRecord }>> {
    return requestJson(
      `/api/admin/case-studies/${encodeURIComponent(caseStudyId)}/authorizations`,
      validateClientAuthorizationWrapper,
      { method: 'POST', jsonBody: payload }
    );
  },

  revokeClientAuthorization(
    caseStudyId: string,
    authId: string,
    payload: { revocationReason: string }
  ): Promise<ApiResponse<{ authorization: ClientAuthorizationRecord }>> {
    return requestJson(
      `/api/admin/case-studies/${encodeURIComponent(caseStudyId)}/authorizations/${encodeURIComponent(authId)}/revoke`,
      validateClientAuthorizationWrapper,
      { method: 'POST', jsonBody: payload }
    );
  },

  // Media Assets & Private Attachments
  listMedia(params?: {
    bucketScope?: 'public_cms' | 'private_attachments';
    category?: string;
    lifecycleStatus?: string;
    limit?: number;
    offset?: number;
  }): Promise<ApiResponse<PaginatedResult<AdminMediaAsset> & { storageCounters: StorageBucketCounter[] }>> {
    const qs = new URLSearchParams();
    if (params?.bucketScope) qs.set('bucketScope', params.bucketScope);
    if (params?.category) qs.set('category', params.category);
    if (params?.lifecycleStatus) qs.set('lifecycleStatus', params.lifecycleStatus);
    if (params?.limit !== undefined) qs.set('limit', String(params.limit));
    if (params?.offset !== undefined) qs.set('offset', String(params.offset));
    const qStr = qs.toString();
    return requestJson(
      `/api/admin/media${qStr ? `?${qStr}` : ''}`,
      validateMediaListResponse
    );
  },

  initiateMediaUpload(payload: {
    bucketScope: 'public_cms' | 'private_attachments';
    category: string;
    originalFilename: string;
    declaredMimeType: string;
    declaredMaxBytes: number;
    altText?: string;
    caption?: string;
    isClientAuthorizedProject?: boolean;
    clientAuthorizationId?: string;
    legalHold?: boolean;
    retentionUntil?: string;
  }): Promise<ApiResponse<MediaUploadInitiation>> {
    return requestJson('/api/admin/media/uploads', validateMediaUploadInitiation, {
      method: 'POST',
      jsonBody: payload,
    });
  },

  async uploadMediaBinary(params: {
    uploadId: string;
    uploadToken: string;
    sha256Hex: string;
    contentType: string;
    bytes: ArrayBuffer;
  }): Promise<ApiResponse<{ asset?: AdminMediaAsset; uploadId?: string; assetId?: string }>> {
    let url: string;
    try {
      url = resolveApiUrl(`/api/admin/media/uploads/${encodeURIComponent(params.uploadId)}/content`);
    } catch (err) {
      return {
        ok: false,
        status: 0,
        error: {
          code: 'INVALID_REQUEST_URL',
          message: err instanceof Error ? err.message : 'Invalid upload URL.',
        },
      };
    }

    const linked = createLinkedAbortController(undefined, BINARY_TRANSFER_TIMEOUT_MS);
    if (linked.isAbortedWithoutTimeout()) {
      linked.cleanup();
      return {
        ok: false,
        status: 0,
        aborted: true,
        error: { code: 'REQUEST_ABORTED', message: 'Binary upload cancelled due to session change.' },
      };
    }

    try {
      const response = await fetch(url, {
        method: 'PUT',
        signal: linked.signal,
        credentials: 'include',
        cache: 'no-store',
        headers: buildAuthHeaders({
          'Content-Type': params.contentType,
          'X-Upload-Token': params.uploadToken,
          'X-Content-Sha256': params.sha256Hex,
        }),
        body: params.bytes,
      });

      if (linked.isAbortedWithoutTimeout() || linked.isStaleGeneration()) {
        return {
          ok: false,
          status: 0,
          aborted: true,
          error: { code: 'REQUEST_ABORTED', message: 'Binary upload cancelled due to session change.' },
        };
      }

      if (isAccessHtmlRedirectResponse(response)) {
        const errorObj = {
          code: 'ACCESS_AUTH_REDIRECT',
          message: 'Zero Trust login redirect detected during binary upload.',
        };
        notifyUnauthorizedIfEnabled(401, errorObj, true, linked.requestGeneration);
        return { ok: false, status: response.status === 200 ? 401 : response.status, error: errorObj };
      }

      const parsed: unknown = await response.json().catch(() => null);
      if (!response.ok) {
        const parsedErr = validateErrorEnvelope(parsed);
        const errorObj = parsedErr.valid
          ? parsedErr.data
          : {
              code: response.status === 401 ? 'UNAUTHORIZED' : `HTTP_${response.status}`,
              message: 'Binary quarantine upload failed.',
            };
        notifyUnauthorizedIfEnabled(response.status, errorObj, true, linked.requestGeneration);
        return { ok: false, status: response.status, error: errorObj };
      }

      const validated = validateSuccessEnvelope(parsed, validateMediaBinaryUploadResult);
      if (!validated.valid) {
        return {
          ok: false,
          status: response.status,
          error: {
            code: 'INVALID_RESPONSE_CONTRACT',
            message: `Binary upload response rejected by contract check: ${validated.reason}.`,
          },
        };
      }
      return { ok: true, status: response.status, data: validated.data };
    } catch {
      if (linked.isTimedOut()) {
        return {
          ok: false,
          status: 0,
          error: { code: 'REQUEST_TIMEOUT', message: 'Timed out during quarantine binary upload.' },
        };
      }
      if (linked.isAbortedWithoutTimeout()) {
        return {
          ok: false,
          status: 0,
          aborted: true,
          error: { code: 'REQUEST_ABORTED', message: 'Binary upload cancelled due to session change.' },
        };
      }
      return {
        ok: false,
        status: 0,
        error: { code: 'NETWORK_ERROR', message: 'Network error during quarantine binary upload.' },
      };
    } finally {
      linked.cleanup();
    }
  },

  completeMediaUpload(uploadId: string): Promise<ApiResponse<{ asset: AdminMediaAsset }>> {
    return requestJson(
      `/api/admin/media/uploads/${encodeURIComponent(uploadId)}/complete`,
      validateMediaAssetWrapper,
      { method: 'POST', jsonBody: {} }
    );
  },

  updateMediaMetadata(
    id: string,
    payload: Record<string, unknown>
  ): Promise<ApiResponse<{ asset: AdminMediaAsset }>> {
    return requestJson(
      `/api/admin/media/${encodeURIComponent(id)}/metadata`,
      validateMediaAssetWrapper,
      { method: 'PATCH', jsonBody: payload }
    );
  },

  submitMediaReview(id: string, expectedVersion: number): Promise<ApiResponse<{ asset: AdminMediaAsset }>> {
    return requestJson(
      `/api/admin/media/${encodeURIComponent(id)}/submit-review`,
      validateMediaAssetWrapper,
      { method: 'POST', jsonBody: { expectedVersion } }
    );
  },

  approveMedia(id: string, expectedVersion: number): Promise<ApiResponse<{ asset: AdminMediaAsset }>> {
    return requestJson(
      `/api/admin/media/${encodeURIComponent(id)}/approve`,
      validateMediaAssetWrapper,
      { method: 'POST', jsonBody: { expectedVersion } }
    );
  },

  withdrawMedia(
    id: string,
    expectedVersion: number,
    reason: string
  ): Promise<ApiResponse<{ asset: AdminMediaAsset }>> {
    return requestJson(
      `/api/admin/media/${encodeURIComponent(id)}/withdraw`,
      validateMediaAssetWrapper,
      { method: 'POST', jsonBody: { expectedVersion, reason } }
    );
  },

  deleteMedia(id: string, expectedVersion: number): Promise<ApiResponse<{ asset: AdminMediaAsset }>> {
    return requestJson(
      `/api/admin/media/${encodeURIComponent(id)}/delete`,
      validateMediaAssetWrapper,
      { method: 'POST', jsonBody: { expectedVersion } }
    );
  },

  reconcileMedia(dryRun: boolean): Promise<ApiResponse<MediaReconciliationReport>> {
    return requestJson('/api/admin/media/reconcile', validateMediaReconciliationReport, {
      method: 'POST',
      jsonBody: { dryRun },
    });
  },

  async downloadAuthorizedMediaBlob(
    assetId: string,
    fallbackFilename: string
  ): Promise<ApiResponse<{ filename: string; blob: Blob }>> {
    const tokenRes = await requestJson(
      `/api/admin/media/${encodeURIComponent(assetId)}/download-token`,
      validateDownloadTokenResponse,
      { method: 'POST', jsonBody: {} }
    );

    if (!tokenRes.ok || !tokenRes.data) {
      return {
        ok: false,
        status: tokenRes.status,
        ...(tokenRes.aborted ? { aborted: true } : {}),
        error: tokenRes.error ?? {
          code: 'TOKEN_ERROR',
          message: 'Failed to issue download token.',
        },
      };
    }

    let url: string;
    try {
      url = resolveApiUrl(`/api/admin/media/${encodeURIComponent(assetId)}/download`);
    } catch (err) {
      return {
        ok: false,
        status: 0,
        error: {
          code: 'INVALID_REQUEST_URL',
          message: err instanceof Error ? err.message : 'Invalid download URL.',
        },
      };
    }

    const linked = createLinkedAbortController(undefined, BINARY_TRANSFER_TIMEOUT_MS);
    if (linked.isAbortedWithoutTimeout()) {
      linked.cleanup();
      return {
        ok: false,
        status: 0,
        aborted: true,
        error: { code: 'REQUEST_ABORTED', message: 'Download cancelled due to session change.' },
      };
    }

    try {
      const response = await fetch(url, {
        method: 'GET',
        signal: linked.signal,
        credentials: 'include',
        cache: 'no-store',
        headers: buildAuthHeaders({
          Accept: '*/*',
          'X-Download-Token': tokenRes.data.downloadToken,
        }),
      });
      if (linked.isAbortedWithoutTimeout() || linked.isStaleGeneration()) {
        return {
          ok: false,
          status: 0,
          aborted: true,
          error: { code: 'REQUEST_ABORTED', message: 'Download cancelled due to session change.' },
        };
      }
      if (isAccessHtmlRedirectResponse(response)) {
        const errorObj = {
          code: 'ACCESS_AUTH_REDIRECT',
          message: 'Zero Trust login redirect detected during media download.',
        };
        notifyUnauthorizedIfEnabled(401, errorObj, true, linked.requestGeneration);
        return { ok: false, status: response.status === 200 ? 401 : response.status, error: errorObj };
      }
      if (!response.ok) {
        const parsedErr: unknown = await response.json().catch(() => null);
        const validatedErr = validateErrorEnvelope(parsedErr);
        const errorObj = validatedErr.valid
          ? validatedErr.data
          : {
              code: response.status === 401 ? 'UNAUTHORIZED' : `HTTP_${response.status}`,
              message: 'Authorized download failed.',
            };
        notifyUnauthorizedIfEnabled(response.status, errorObj, true, linked.requestGeneration);
        return {
          ok: false,
          status: response.status,
          error: errorObj,
        };
      }
      const disp = response.headers.get('Content-Disposition') ?? '';
      const match = /filename="([^"]+)"/.exec(disp);
      const filename = match?.[1] ?? fallbackFilename;
      const blob = await response.blob();
      return { ok: true, status: response.status, data: { filename, blob } };
    } catch {
      if (linked.isTimedOut()) {
        return {
          ok: false,
          status: 0,
          error: { code: 'REQUEST_TIMEOUT', message: 'Timed out during authorized media download.' },
        };
      }
      if (linked.isAbortedWithoutTimeout()) {
        return {
          ok: false,
          status: 0,
          aborted: true,
          error: { code: 'REQUEST_ABORTED', message: 'Download cancelled due to session change.' },
        };
      }
      return {
        ok: false,
        status: 0,
        error: { code: 'NETWORK_ERROR', message: 'Network error during authorized media download.' },
      };
    } finally {
      linked.cleanup();
    }
  },

  // AI Assistant Operations
  getAssistantConfig(): Promise<ApiResponse<AdminAssistantResponse>> {
    return requestJson('/api/admin/assistant', validateAdminAssistantResponse);
  },

  updateAssistantConfig(
    payload: Record<string, unknown>
  ): Promise<ApiResponse<AdminAssistantResponse['config']>> {
    return requestJson('/api/admin/assistant', validateAssistantConfigRow, {
      method: 'PATCH',
      jsonBody: payload,
    });
  },

  toggleAssistantKillSwitch(payload: {
    expectedVersion: number;
    aiBackendEnabled: boolean;
    reason?: string;
  }): Promise<ApiResponse<AdminAssistantResponse['config']>> {
    return requestJson('/api/admin/assistant/kill-switch', validateAssistantConfigRow, {
      method: 'POST',
      jsonBody: payload,
    });
  },

  getAssistantUsage(days = 30): Promise<
    ApiResponse<{
      days: number;
      dailyLogs: AssistantUsageLogRow[];
      modelCatalog: WorkersAiModelSpec[];
    }>
  > {
    return requestJson(
      `/api/admin/assistant/usage?days=${days}`,
      validateAssistantUsageResponse
    );
  },

  // AI Knowledge Base
  listAiKnowledge(params?: {
    status?: string;
    limit?: number;
    offset?: number;
  }): Promise<ApiResponse<PaginatedResult<AdminAiKnowledgeListItem>>> {
    const qs = new URLSearchParams();
    if (params?.status) qs.set('status', params.status);
    if (params?.limit !== undefined) qs.set('limit', String(params.limit));
    if (params?.offset !== undefined) qs.set('offset', String(params.offset));
    const qStr = qs.toString();
    return requestJson(
      `/api/admin/ai-knowledge${qStr ? `?${qStr}` : ''}`,
      validatePaginatedResult(validateAdminAiKnowledgeListItem, 'AiKnowledgePage')
    );
  },

  getAiKnowledge(id: string): Promise<ApiResponse<AdminAiKnowledgeDetail>> {
    return requestJson(
      `/api/admin/ai-knowledge/${encodeURIComponent(id)}`,
      validateAdminAiKnowledgeDetail
    );
  },

  createAiKnowledge(payload: Record<string, unknown>): Promise<ApiResponse<AdminAiKnowledgeDetail>> {
    return requestJson('/api/admin/ai-knowledge', validateAdminAiKnowledgeMutationDetail, {
      method: 'POST',
      jsonBody: payload,
    });
  },

  saveAiKnowledgeDraft(
    id: string,
    payload: Record<string, unknown>
  ): Promise<ApiResponse<AdminAiKnowledgeDetail>> {
    return requestJson(
      `/api/admin/ai-knowledge/${encodeURIComponent(id)}/draft`,
      validateAdminAiKnowledgeMutationDetail,
      { method: 'PATCH', jsonBody: payload }
    );
  },

  listAiKnowledgeRevisions(id: string): Promise<ApiResponse<PaginatedResult<AiKnowledgeRevisionRow>>> {
    return requestJson(
      `/api/admin/ai-knowledge/${encodeURIComponent(id)}/revisions?limit=50`,
      validatePaginatedResult(validateAiKnowledgeRevisionRow, 'AiKnowledgeRevisionsPage')
    );
  },

  submitAiKnowledgeReview(
    id: string,
    payload: { expectedVersion: number; revisionId?: string }
  ): Promise<ApiResponse<AdminAiKnowledgeDetail>> {
    return requestJson(
      `/api/admin/ai-knowledge/${encodeURIComponent(id)}/submit-review`,
      validateAdminAiKnowledgeMutationDetail,
      { method: 'POST', jsonBody: payload }
    );
  },

  approveAiKnowledge(
    id: string,
    payload: { revisionId: string; expectedVersion: number }
  ): Promise<ApiResponse<AdminAiKnowledgeDetail>> {
    return requestJson(
      `/api/admin/ai-knowledge/${encodeURIComponent(id)}/approve`,
      validateAdminAiKnowledgeMutationDetail,
      { method: 'POST', jsonBody: payload }
    );
  },

  rejectAiKnowledge(
    id: string,
    payload: { revisionId: string; expectedVersion: number; reason: string }
  ): Promise<ApiResponse<AdminAiKnowledgeDetail>> {
    return requestJson(
      `/api/admin/ai-knowledge/${encodeURIComponent(id)}/reject`,
      validateAdminAiKnowledgeMutationDetail,
      { method: 'POST', jsonBody: payload }
    );
  },

  publishAiKnowledge(
    id: string,
    payload: { revisionId: string; expectedVersion: number }
  ): Promise<ApiResponse<AdminAiKnowledgeDetail>> {
    return requestJson(
      `/api/admin/ai-knowledge/${encodeURIComponent(id)}/publish`,
      validateAdminAiKnowledgeMutationDetail,
      { method: 'POST', jsonBody: payload }
    );
  },

  unpublishAiKnowledge(
    id: string,
    payload: { expectedVersion: number }
  ): Promise<ApiResponse<AdminAiKnowledgeDetail>> {
    return requestJson(
      `/api/admin/ai-knowledge/${encodeURIComponent(id)}/unpublish`,
      validateAdminAiKnowledgeMutationDetail,
      { method: 'POST', jsonBody: payload }
    );
  },

  archiveAiKnowledge(
    id: string,
    payload: { expectedVersion: number }
  ): Promise<ApiResponse<AdminAiKnowledgeDetail>> {
    return requestJson(
      `/api/admin/ai-knowledge/${encodeURIComponent(id)}/archive`,
      validateAdminAiKnowledgeMutationDetail,
      { method: 'POST', jsonBody: payload }
    );
  },

  restoreAiKnowledgeRevision(
    id: string,
    revisionNumber: number,
    payload: { expectedVersion: number }
  ): Promise<ApiResponse<AdminAiKnowledgeDetail>> {
    return requestJson(
      `/api/admin/ai-knowledge/${encodeURIComponent(id)}/revisions/${revisionNumber}/restore`,
      validateAdminAiKnowledgeMutationDetail,
      { method: 'POST', jsonBody: payload }
    );
  },

  // Audit Logs
  listAuditLogs(params?: {
    eventCategory?: string;
    eventType?: string;
    outcome?: string;
    limit?: number;
    offset?: number;
  }): Promise<ApiResponse<PaginatedResult<AuditLogRow>>> {
    const qs = new URLSearchParams();
    if (params?.eventCategory) qs.set('eventCategory', params.eventCategory);
    if (params?.eventType) qs.set('eventType', params.eventType);
    if (params?.outcome) qs.set('outcome', params.outcome);
    if (params?.limit !== undefined) qs.set('limit', String(params.limit));
    if (params?.offset !== undefined) qs.set('offset', String(params.offset));
    const qStr = qs.toString();
    return requestJson(
      `/api/admin/audit-logs${qStr ? `?${qStr}` : ''}`,
      validatePaginatedResult(validateAuditLogRow, 'AuditLogsPage')
    );
  },
};

export type { AdminMediaAsset, ResponseValidator };
