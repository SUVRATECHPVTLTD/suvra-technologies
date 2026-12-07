import type {
  AdminAiKnowledgeDetail,
  AdminAiKnowledgeListItem,
  AdminActor,
  AdminArticleDetail,
  AdminArticleListItem,
  AdminAssistantResponse,
  AdminCaseStudyDetail,
  AdminCaseStudyListItem,
  AdminEnquiryDetail,
  AdminEnquiryListItem,
  AdminMediaAsset,
  AdminOverviewData,
  AdminPricingDetail,
  AdminPricingConfig,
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
} from '../types/admin';

function getApiBaseUrl(): string {
  const raw = (import.meta.env.VITE_API_BASE_URL as string | undefined) || '';
  return raw.trim().replace(/\/$/, '');
}

export const LOCAL_DEV_AUTH_UI_ENABLED =
  import.meta.env.DEV === true || import.meta.env.VITE_ENABLE_LOCAL_DEV_AUTH === 'true';

let inMemoryDevAuthEmail: string | undefined;

export function setInMemoryDevAuthEmail(email: string | undefined): void {
  inMemoryDevAuthEmail = LOCAL_DEV_AUTH_UI_ENABLED && email ? email.trim().toLowerCase() : undefined;
}

export function getInMemoryDevAuthEmail(): string | undefined {
  return LOCAL_DEV_AUTH_UI_ENABLED ? inMemoryDevAuthEmail : undefined;
}

export function resolveApiUrl(path: string): string {
  const base = getApiBaseUrl();
  if (!base) return path;
  return `${base}${path.startsWith('/') ? path : `/${path}`}`;
}

function buildAuthHeaders(extra?: Record<string, string>): HeadersInit {
  const headers: Record<string, string> = {
    Accept: 'application/json',
    ...extra,
  };
  if (LOCAL_DEV_AUTH_UI_ENABLED && inMemoryDevAuthEmail) {
    headers['X-Dev-Auth-Email'] = inMemoryDevAuthEmail;
  }
  return headers;
}

async function requestJson<T>(
  path: string,
  init?: RequestInit & { jsonBody?: unknown }
): Promise<ApiResponse<T>> {
  const url = resolveApiUrl(path);
  const headers: Record<string, string> = {
    ...(buildAuthHeaders() as Record<string, string>),
  };

  if (init?.jsonBody !== undefined) {
    headers['Content-Type'] = 'application/json';
  }
  if (init?.headers && typeof init.headers === 'object' && !Array.isArray(init.headers)) {
    Object.assign(headers, init.headers);
  }

  try {
    const response = await fetch(url, {
      ...init,
      credentials: 'include',
      cache: 'no-store',
      headers,
      ...(init?.jsonBody !== undefined ? { body: JSON.stringify(init.jsonBody) } : {}),
    });

    const parsed = (await response.json().catch(() => null)) as
      | { success: true; data: T }
      | {
          success: false;
          error: {
            code: string;
            message: string;
            requestId?: string;
            details?: Record<string, string[]>;
          };
        }
      | null;

    if (!response.ok || !parsed || parsed.success !== true) {
      const errorObj =
        parsed && parsed.success === false && parsed.error
          ? parsed.error
          : {
              code: response.status === 401 ? 'UNAUTHORIZED' : `HTTP_${response.status}`,
              message:
                response.status === 401
                  ? 'Zero Trust authentication assertion missing or session expired.'
                  : response.status === 403
                    ? 'Insufficient role permissions or forbidden origin.'
                    : `Request failed with HTTP ${response.status}.`,
            };
      return {
        ok: false,
        status: response.status,
        error: errorObj,
      };
    }

    return {
      ok: true,
      status: response.status,
      data: parsed.data,
    };
  } catch {
    return {
      ok: false,
      status: 0,
      error: {
        code: 'NETWORK_ERROR',
        message:
          'Unable to reach Suvra API Worker. Verify Worker runtime availability and CORS configuration.',
      },
    };
  }
}

export const adminApi = {
  getMe(): Promise<ApiResponse<AdminActor>> {
    return requestJson<AdminActor>('/api/admin/me');
  },

  getSecurityContext(): Promise<ApiResponse<SecurityContextData>> {
    return requestJson<SecurityContextData>('/api/admin/security/context');
  },

  getOverview(): Promise<ApiResponse<AdminOverviewData>> {
    return requestJson<AdminOverviewData>('/api/admin/overview');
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
    return requestJson<PaginatedResult<AdminEnquiryListItem>>(
      `/api/admin/enquiries${qStr ? `?${qStr}` : ''}`
    );
  },

  getEnquiry(id: string): Promise<ApiResponse<{ enquiry: AdminEnquiryDetail }>> {
    return requestJson<{ enquiry: AdminEnquiryDetail }>(
      `/api/admin/enquiries/${encodeURIComponent(id)}`
    );
  },

  updateEnquiryStatus(
    id: string,
    payload: { status: string; expectedVersion: number; internalNotes?: string | null }
  ): Promise<ApiResponse<{ enquiry: AdminEnquiryDetail }>> {
    return requestJson<{ enquiry: AdminEnquiryDetail }>(
      `/api/admin/enquiries/${encodeURIComponent(id)}/status`,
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
    const url = resolveApiUrl(`/api/admin/enquiries/export${qStr ? `?${qStr}` : ''}`);
    try {
      const response = await fetch(url, {
        method: 'GET',
        credentials: 'include',
        cache: 'no-store',
        headers: buildAuthHeaders({ Accept: 'text/csv' }),
      });
      if (!response.ok) {
        const errBody = (await response.json().catch(() => null)) as
          | { error?: { code: string; message: string } }
          | null;
        return {
          ok: false,
          status: response.status,
          error: errBody?.error ?? {
            code: `HTTP_${response.status}`,
            message: 'Failed to export enquiries CSV.',
          },
        };
      }
      const disp = response.headers.get('Content-Disposition') ?? '';
      const match = /filename="([^"]+)"/.exec(disp);
      const filename = match?.[1] ?? `suvra-enquiries-export-${new Date().toISOString().slice(0, 10)}.csv`;
      const blob = await response.blob();
      return { ok: true, status: response.status, data: { filename, blob } };
    } catch {
      return {
        ok: false,
        status: 0,
        error: { code: 'NETWORK_ERROR', message: 'Network error while exporting enquiries CSV.' },
      };
    }
  },

  // Pricing
  listPricing(): Promise<ApiResponse<{ items: AdminPricingConfig[] }>> {
    return requestJson<{ items: AdminPricingConfig[] }>('/api/admin/pricing');
  },

  getPricing(serviceId: string): Promise<ApiResponse<AdminPricingDetail>> {
    return requestJson<AdminPricingDetail>(`/api/admin/pricing/${encodeURIComponent(serviceId)}`);
  },

  listPricingRevisions(serviceId: string): Promise<ApiResponse<PaginatedResult<PricingRevision>>> {
    return requestJson<PaginatedResult<PricingRevision>>(
      `/api/admin/pricing/${encodeURIComponent(serviceId)}/revisions?limit=50`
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
    return requestJson<AdminPricingDetail>(
      `/api/admin/pricing/${encodeURIComponent(serviceId)}/draft`,
      { method: 'PATCH', jsonBody: payload }
    );
  },

  submitPricingReview(
    serviceId: string,
    payload: { expectedVersion: number; revisionId?: string }
  ): Promise<ApiResponse<AdminPricingDetail>> {
    return requestJson<AdminPricingDetail>(
      `/api/admin/pricing/${encodeURIComponent(serviceId)}/submit-review`,
      { method: 'POST', jsonBody: payload }
    );
  },

  approvePricing(
    serviceId: string,
    payload: { revisionId: string; expectedVersion: number; approvalNote?: string | null }
  ): Promise<ApiResponse<AdminPricingDetail>> {
    return requestJson<AdminPricingDetail>(
      `/api/admin/pricing/${encodeURIComponent(serviceId)}/approve`,
      { method: 'POST', jsonBody: payload }
    );
  },

  rejectPricing(
    serviceId: string,
    payload: { revisionId: string; expectedVersion: number; reason: string }
  ): Promise<ApiResponse<AdminPricingDetail>> {
    return requestJson<AdminPricingDetail>(
      `/api/admin/pricing/${encodeURIComponent(serviceId)}/reject`,
      { method: 'POST', jsonBody: payload }
    );
  },

  publishPricing(
    serviceId: string,
    payload: { revisionId: string; expectedVersion: number }
  ): Promise<ApiResponse<AdminPricingDetail>> {
    return requestJson<AdminPricingDetail>(
      `/api/admin/pricing/${encodeURIComponent(serviceId)}/publish`,
      { method: 'POST', jsonBody: payload }
    );
  },

  unpublishPricing(
    serviceId: string,
    payload: { expectedVersion: number; reason?: string }
  ): Promise<ApiResponse<AdminPricingDetail>> {
    return requestJson<AdminPricingDetail>(
      `/api/admin/pricing/${encodeURIComponent(serviceId)}/unpublish`,
      { method: 'POST', jsonBody: payload }
    );
  },

  restorePricingRevision(
    serviceId: string,
    revisionNumber: number,
    payload: { expectedVersion: number }
  ): Promise<ApiResponse<AdminPricingDetail>> {
    return requestJson<AdminPricingDetail>(
      `/api/admin/pricing/${encodeURIComponent(serviceId)}/revisions/${revisionNumber}/restore`,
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
    return requestJson<PaginatedResult<AdminArticleListItem>>(
      `/api/admin/articles${qStr ? `?${qStr}` : ''}`
    );
  },

  getArticle(id: string): Promise<ApiResponse<AdminArticleDetail>> {
    return requestJson<AdminArticleDetail>(`/api/admin/articles/${encodeURIComponent(id)}`);
  },

  createArticle(payload: Record<string, unknown>): Promise<ApiResponse<AdminArticleDetail>> {
    return requestJson<AdminArticleDetail>('/api/admin/articles', {
      method: 'POST',
      jsonBody: payload,
    });
  },

  saveArticleDraft(id: string, payload: Record<string, unknown>): Promise<ApiResponse<AdminArticleDetail>> {
    return requestJson<AdminArticleDetail>(`/api/admin/articles/${encodeURIComponent(id)}/draft`, {
      method: 'PATCH',
      jsonBody: payload,
    });
  },

  listArticleRevisions(id: string): Promise<ApiResponse<PaginatedResult<CmsArticleRevision>>> {
    return requestJson<PaginatedResult<CmsArticleRevision>>(
      `/api/admin/articles/${encodeURIComponent(id)}/revisions?limit=50`
    );
  },

  submitArticleReview(
    id: string,
    payload: { expectedVersion: number; revisionId?: string }
  ): Promise<ApiResponse<AdminArticleDetail>> {
    return requestJson<AdminArticleDetail>(
      `/api/admin/articles/${encodeURIComponent(id)}/submit-review`,
      { method: 'POST', jsonBody: payload }
    );
  },

  approveArticle(
    id: string,
    payload: { revisionId: string; expectedVersion: number }
  ): Promise<ApiResponse<AdminArticleDetail>> {
    return requestJson<AdminArticleDetail>(
      `/api/admin/articles/${encodeURIComponent(id)}/approve`,
      { method: 'POST', jsonBody: payload }
    );
  },

  rejectArticle(
    id: string,
    payload: { revisionId: string; expectedVersion: number; reason: string }
  ): Promise<ApiResponse<AdminArticleDetail>> {
    return requestJson<AdminArticleDetail>(
      `/api/admin/articles/${encodeURIComponent(id)}/reject`,
      { method: 'POST', jsonBody: payload }
    );
  },

  publishArticle(
    id: string,
    payload: { revisionId: string; expectedVersion: number }
  ): Promise<ApiResponse<AdminArticleDetail>> {
    return requestJson<AdminArticleDetail>(
      `/api/admin/articles/${encodeURIComponent(id)}/publish`,
      { method: 'POST', jsonBody: payload }
    );
  },

  unpublishArticle(
    id: string,
    payload: { expectedVersion: number }
  ): Promise<ApiResponse<AdminArticleDetail>> {
    return requestJson<AdminArticleDetail>(
      `/api/admin/articles/${encodeURIComponent(id)}/unpublish`,
      { method: 'POST', jsonBody: payload }
    );
  },

  archiveArticle(
    id: string,
    payload: { expectedVersion: number }
  ): Promise<ApiResponse<AdminArticleDetail>> {
    return requestJson<AdminArticleDetail>(
      `/api/admin/articles/${encodeURIComponent(id)}/archive`,
      { method: 'POST', jsonBody: payload }
    );
  },

  restoreArticleRevision(
    id: string,
    revisionNumber: number,
    payload: { expectedVersion: number }
  ): Promise<ApiResponse<AdminArticleDetail>> {
    return requestJson<AdminArticleDetail>(
      `/api/admin/articles/${encodeURIComponent(id)}/revisions/${revisionNumber}/restore`,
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
    return requestJson<PaginatedResult<AdminCaseStudyListItem>>(
      `/api/admin/case-studies${qStr ? `?${qStr}` : ''}`
    );
  },

  getCaseStudy(id: string): Promise<ApiResponse<AdminCaseStudyDetail>> {
    return requestJson<AdminCaseStudyDetail>(
      `/api/admin/case-studies/${encodeURIComponent(id)}`
    );
  },

  createCaseStudy(payload: Record<string, unknown>): Promise<ApiResponse<AdminCaseStudyDetail>> {
    return requestJson<AdminCaseStudyDetail>('/api/admin/case-studies', {
      method: 'POST',
      jsonBody: payload,
    });
  },

  saveCaseStudyDraft(id: string, payload: Record<string, unknown>): Promise<ApiResponse<AdminCaseStudyDetail>> {
    return requestJson<AdminCaseStudyDetail>(
      `/api/admin/case-studies/${encodeURIComponent(id)}/draft`,
      { method: 'PATCH', jsonBody: payload }
    );
  },

  listCaseStudyRevisions(id: string): Promise<ApiResponse<PaginatedResult<CmsCaseStudyRevision>>> {
    return requestJson<PaginatedResult<CmsCaseStudyRevision>>(
      `/api/admin/case-studies/${encodeURIComponent(id)}/revisions?limit=50`
    );
  },

  submitCaseStudyReview(
    id: string,
    payload: { expectedVersion: number; revisionId?: string }
  ): Promise<ApiResponse<AdminCaseStudyDetail>> {
    return requestJson<AdminCaseStudyDetail>(
      `/api/admin/case-studies/${encodeURIComponent(id)}/submit-review`,
      { method: 'POST', jsonBody: payload }
    );
  },

  approveCaseStudy(
    id: string,
    payload: { revisionId: string; expectedVersion: number }
  ): Promise<ApiResponse<AdminCaseStudyDetail>> {
    return requestJson<AdminCaseStudyDetail>(
      `/api/admin/case-studies/${encodeURIComponent(id)}/approve`,
      { method: 'POST', jsonBody: payload }
    );
  },

  rejectCaseStudy(
    id: string,
    payload: { revisionId: string; expectedVersion: number; reason: string }
  ): Promise<ApiResponse<AdminCaseStudyDetail>> {
    return requestJson<AdminCaseStudyDetail>(
      `/api/admin/case-studies/${encodeURIComponent(id)}/reject`,
      { method: 'POST', jsonBody: payload }
    );
  },

  publishCaseStudy(
    id: string,
    payload: { revisionId: string; expectedVersion: number }
  ): Promise<ApiResponse<AdminCaseStudyDetail>> {
    return requestJson<AdminCaseStudyDetail>(
      `/api/admin/case-studies/${encodeURIComponent(id)}/publish`,
      { method: 'POST', jsonBody: payload }
    );
  },

  unpublishCaseStudy(
    id: string,
    payload: { expectedVersion: number }
  ): Promise<ApiResponse<AdminCaseStudyDetail>> {
    return requestJson<AdminCaseStudyDetail>(
      `/api/admin/case-studies/${encodeURIComponent(id)}/unpublish`,
      { method: 'POST', jsonBody: payload }
    );
  },

  archiveCaseStudy(
    id: string,
    payload: { expectedVersion: number }
  ): Promise<ApiResponse<AdminCaseStudyDetail>> {
    return requestJson<AdminCaseStudyDetail>(
      `/api/admin/case-studies/${encodeURIComponent(id)}/archive`,
      { method: 'POST', jsonBody: payload }
    );
  },

  restoreCaseStudyRevision(
    id: string,
    revisionNumber: number,
    payload: { expectedVersion: number }
  ): Promise<ApiResponse<AdminCaseStudyDetail>> {
    return requestJson<AdminCaseStudyDetail>(
      `/api/admin/case-studies/${encodeURIComponent(id)}/revisions/${revisionNumber}/restore`,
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
    return requestJson<{ authorization: ClientAuthorizationRecord }>(
      `/api/admin/case-studies/${encodeURIComponent(caseStudyId)}/authorizations`,
      { method: 'POST', jsonBody: payload }
    );
  },

  revokeClientAuthorization(
    caseStudyId: string,
    authId: string,
    payload: { revocationReason: string }
  ): Promise<ApiResponse<{ authorization: ClientAuthorizationRecord }>> {
    return requestJson<{ authorization: ClientAuthorizationRecord }>(
      `/api/admin/case-studies/${encodeURIComponent(caseStudyId)}/authorizations/${encodeURIComponent(authId)}/revoke`,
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
    return requestJson<PaginatedResult<AdminMediaAsset> & { storageCounters: StorageBucketCounter[] }>(
      `/api/admin/media${qStr ? `?${qStr}` : ''}`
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
    return requestJson<MediaUploadInitiation>('/api/admin/media/uploads', {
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
  }): Promise<ApiResponse<{ asset: AdminMediaAsset }>> {
    const url = resolveApiUrl(`/api/admin/media/uploads/${encodeURIComponent(params.uploadId)}/content`);
    try {
      const response = await fetch(url, {
        method: 'PUT',
        credentials: 'include',
        cache: 'no-store',
        headers: buildAuthHeaders({
          'Content-Type': params.contentType,
          'X-Upload-Token': params.uploadToken,
          'X-Content-Sha256': params.sha256Hex,
        }),
        body: params.bytes,
      });
      const parsed = (await response.json().catch(() => null)) as
        | { success: true; data: { asset: AdminMediaAsset } }
        | { success: false; error: { code: string; message: string; details?: Record<string, string[]> } }
        | null;
      if (!response.ok || !parsed || parsed.success !== true) {
        return {
          ok: false,
          status: response.status,
          error:
            parsed && parsed.success === false
              ? parsed.error
              : { code: `HTTP_${response.status}`, message: 'Binary quarantine upload failed.' },
        };
      }
      return { ok: true, status: response.status, data: parsed.data };
    } catch {
      return {
        ok: false,
        status: 0,
        error: { code: 'NETWORK_ERROR', message: 'Network error during quarantine binary upload.' },
      };
    }
  },

  completeMediaUpload(uploadId: string): Promise<ApiResponse<{ asset: AdminMediaAsset }>> {
    return requestJson<{ asset: AdminMediaAsset }>(
      `/api/admin/media/uploads/${encodeURIComponent(uploadId)}/complete`,
      { method: 'POST', jsonBody: {} }
    );
  },

  updateMediaMetadata(
    id: string,
    payload: Record<string, unknown>
  ): Promise<ApiResponse<{ asset: AdminMediaAsset }>> {
    return requestJson<{ asset: AdminMediaAsset }>(
      `/api/admin/media/${encodeURIComponent(id)}/metadata`,
      { method: 'PATCH', jsonBody: payload }
    );
  },

  submitMediaReview(id: string, expectedVersion: number): Promise<ApiResponse<{ asset: AdminMediaAsset }>> {
    return requestJson<{ asset: AdminMediaAsset }>(
      `/api/admin/media/${encodeURIComponent(id)}/submit-review`,
      { method: 'POST', jsonBody: { expectedVersion } }
    );
  },

  approveMedia(id: string, expectedVersion: number): Promise<ApiResponse<{ asset: AdminMediaAsset }>> {
    return requestJson<{ asset: AdminMediaAsset }>(
      `/api/admin/media/${encodeURIComponent(id)}/approve`,
      { method: 'POST', jsonBody: { expectedVersion } }
    );
  },

  withdrawMedia(
    id: string,
    expectedVersion: number,
    reason: string
  ): Promise<ApiResponse<{ asset: AdminMediaAsset }>> {
    return requestJson<{ asset: AdminMediaAsset }>(
      `/api/admin/media/${encodeURIComponent(id)}/withdraw`,
      { method: 'POST', jsonBody: { expectedVersion, reason } }
    );
  },

  deleteMedia(id: string, expectedVersion: number): Promise<ApiResponse<{ asset: AdminMediaAsset }>> {
    return requestJson<{ asset: AdminMediaAsset }>(
      `/api/admin/media/${encodeURIComponent(id)}/delete`,
      { method: 'POST', jsonBody: { expectedVersion } }
    );
  },

  reconcileMedia(dryRun: boolean): Promise<ApiResponse<MediaReconciliationReport>> {
    return requestJson<MediaReconciliationReport>('/api/admin/media/reconcile', {
      method: 'POST',
      jsonBody: { dryRun },
    });
  },

  async downloadAuthorizedMediaBlob(
    assetId: string,
    fallbackFilename: string
  ): Promise<ApiResponse<{ filename: string; blob: Blob }>> {
    const tokenRes = await requestJson<{
      assetId: string;
      downloadUrl: string;
      downloadToken: string;
      expiresAt: string;
    }>(`/api/admin/media/${encodeURIComponent(assetId)}/download-token`, {
      method: 'POST',
      jsonBody: {},
    });

    if (!tokenRes.ok || !tokenRes.data) {
      return {
        ok: false,
        status: tokenRes.status,
        error: tokenRes.error ?? {
          code: 'TOKEN_ERROR',
          message: 'Failed to issue download token.',
        },
      };
    }

    const url = resolveApiUrl(`/api/admin/media/${encodeURIComponent(assetId)}/download`);
    try {
      const response = await fetch(url, {
        method: 'GET',
        credentials: 'include',
        cache: 'no-store',
        headers: buildAuthHeaders({
          Accept: '*/*',
          'X-Download-Token': tokenRes.data.downloadToken,
        }),
      });
      if (!response.ok) {
        const err = (await response.json().catch(() => null)) as
          | { error?: { code: string; message: string } }
          | null;
        return {
          ok: false,
          status: response.status,
          error: err?.error ?? { code: `HTTP_${response.status}`, message: 'Authorized download failed.' },
        };
      }
      const disp = response.headers.get('Content-Disposition') ?? '';
      const match = /filename="([^"]+)"/.exec(disp);
      const filename = match?.[1] ?? fallbackFilename;
      const blob = await response.blob();
      return { ok: true, status: response.status, data: { filename, blob } };
    } catch {
      return {
        ok: false,
        status: 0,
        error: { code: 'NETWORK_ERROR', message: 'Network error during authorized media download.' },
      };
    }
  },

  // AI Assistant Operations
  getAssistantConfig(): Promise<ApiResponse<AdminAssistantResponse>> {
    return requestJson<AdminAssistantResponse>('/api/admin/assistant');
  },

  updateAssistantConfig(payload: Record<string, unknown>): Promise<ApiResponse<AdminAssistantResponse['config']>> {
    return requestJson<AdminAssistantResponse['config']>('/api/admin/assistant', {
      method: 'PATCH',
      jsonBody: payload,
    });
  },

  toggleAssistantKillSwitch(payload: {
    expectedVersion: number;
    aiBackendEnabled: boolean;
    reason?: string;
  }): Promise<ApiResponse<AdminAssistantResponse['config']>> {
    return requestJson<AdminAssistantResponse['config']>('/api/admin/assistant/kill-switch', {
      method: 'POST',
      jsonBody: payload,
    });
  },

  getAssistantUsage(days = 30): Promise<
    ApiResponse<{
      days: number;
      dailyLogs: AssistantUsageLogRow[];
      modelCatalog: AdminAssistantResponse['models'];
    }>
  > {
    return requestJson(`/api/admin/assistant/usage?days=${days}`);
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
    return requestJson<PaginatedResult<AdminAiKnowledgeListItem>>(
      `/api/admin/ai-knowledge${qStr ? `?${qStr}` : ''}`
    );
  },

  getAiKnowledge(id: string): Promise<ApiResponse<AdminAiKnowledgeDetail>> {
    return requestJson<AdminAiKnowledgeDetail>(
      `/api/admin/ai-knowledge/${encodeURIComponent(id)}`
    );
  },

  createAiKnowledge(payload: Record<string, unknown>): Promise<ApiResponse<AdminAiKnowledgeDetail>> {
    return requestJson<AdminAiKnowledgeDetail>('/api/admin/ai-knowledge', {
      method: 'POST',
      jsonBody: payload,
    });
  },

  saveAiKnowledgeDraft(id: string, payload: Record<string, unknown>): Promise<ApiResponse<AdminAiKnowledgeDetail>> {
    return requestJson<AdminAiKnowledgeDetail>(
      `/api/admin/ai-knowledge/${encodeURIComponent(id)}/draft`,
      { method: 'PATCH', jsonBody: payload }
    );
  },

  listAiKnowledgeRevisions(id: string): Promise<ApiResponse<PaginatedResult<AiKnowledgeRevisionRow>>> {
    return requestJson<PaginatedResult<AiKnowledgeRevisionRow>>(
      `/api/admin/ai-knowledge/${encodeURIComponent(id)}/revisions?limit=50`
    );
  },

  submitAiKnowledgeReview(
    id: string,
    payload: { expectedVersion: number; revisionId?: string }
  ): Promise<ApiResponse<AdminAiKnowledgeDetail>> {
    return requestJson<AdminAiKnowledgeDetail>(
      `/api/admin/ai-knowledge/${encodeURIComponent(id)}/submit-review`,
      { method: 'POST', jsonBody: payload }
    );
  },

  approveAiKnowledge(
    id: string,
    payload: { revisionId: string; expectedVersion: number }
  ): Promise<ApiResponse<AdminAiKnowledgeDetail>> {
    return requestJson<AdminAiKnowledgeDetail>(
      `/api/admin/ai-knowledge/${encodeURIComponent(id)}/approve`,
      { method: 'POST', jsonBody: payload }
    );
  },

  rejectAiKnowledge(
    id: string,
    payload: { revisionId: string; expectedVersion: number; reason: string }
  ): Promise<ApiResponse<AdminAiKnowledgeDetail>> {
    return requestJson<AdminAiKnowledgeDetail>(
      `/api/admin/ai-knowledge/${encodeURIComponent(id)}/reject`,
      { method: 'POST', jsonBody: payload }
    );
  },

  publishAiKnowledge(
    id: string,
    payload: { revisionId: string; expectedVersion: number }
  ): Promise<ApiResponse<AdminAiKnowledgeDetail>> {
    return requestJson<AdminAiKnowledgeDetail>(
      `/api/admin/ai-knowledge/${encodeURIComponent(id)}/publish`,
      { method: 'POST', jsonBody: payload }
    );
  },

  unpublishAiKnowledge(
    id: string,
    payload: { expectedVersion: number }
  ): Promise<ApiResponse<AdminAiKnowledgeDetail>> {
    return requestJson<AdminAiKnowledgeDetail>(
      `/api/admin/ai-knowledge/${encodeURIComponent(id)}/unpublish`,
      { method: 'POST', jsonBody: payload }
    );
  },

  archiveAiKnowledge(
    id: string,
    payload: { expectedVersion: number }
  ): Promise<ApiResponse<AdminAiKnowledgeDetail>> {
    return requestJson<AdminAiKnowledgeDetail>(
      `/api/admin/ai-knowledge/${encodeURIComponent(id)}/archive`,
      { method: 'POST', jsonBody: payload }
    );
  },

  restoreAiKnowledgeRevision(
    id: string,
    revisionNumber: number,
    payload: { expectedVersion: number }
  ): Promise<ApiResponse<AdminAiKnowledgeDetail>> {
    return requestJson<AdminAiKnowledgeDetail>(
      `/api/admin/ai-knowledge/${encodeURIComponent(id)}/revisions/${revisionNumber}/restore`,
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
    return requestJson<PaginatedResult<AuditLogRow>>(
      `/api/admin/audit-logs${qStr ? `?${qStr}` : ''}`
    );
  },
};
