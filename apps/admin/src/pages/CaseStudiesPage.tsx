import { useCallback, useEffect, useState } from 'react';
import {
  Check,
  Eye,
  FilePlus,
  History,
  Plus,
  RefreshCw,
  RotateCcw,
  Send,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  X,
} from 'lucide-react';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { ConflictBanner } from '../components/ConflictBanner';
import { StatusBadge } from '../components/StatusBadge';
import { CASE_STUDY_CATEGORIES, PROJECT_CLASSIFICATIONS } from '../config/site';
import { adminApi } from '../lib/apiClient';
import { useAuth } from '../lib/authContext';
import { formatShortDate, parseJsonStringArray } from '../lib/format';
import type {
  AdminCaseStudyDetail,
  AdminCaseStudyListItem,
  AdminMediaAsset,
  ClientAuthorizationRecord,
  CmsCaseStudyRevision,
} from '../types/admin';

function StringListEditor({
  label,
  items,
  maxItems,
  placeholder,
  onChange,
}: {
  label: string;
  items: string[];
  maxItems: number;
  placeholder: string;
  onChange: (next: string[]) => void;
}) {
  return (
    <div>
      <div className="flex items-center justify-between">
        <label className="text-xs font-medium text-slate-700 dark:text-slate-300">
          {label} ({items.length}/{maxItems})
        </label>
        <button
          type="button"
          onClick={() => onChange([...items, ''])}
          className="inline-flex items-center gap-1 text-xs font-medium text-blue-600 hover:underline dark:text-blue-400"
        >
          <Plus className="h-3.5 w-3.5" /> Add
        </button>
      </div>
      <div className="mt-2 space-y-2">
        {items.map((val, idx) => (
          <div key={idx} className="flex gap-1.5">
            <input
              type="text"
              value={val}
              onChange={(e) => {
                const next = [...items];
                next[idx] = e.target.value;
                onChange(next);
              }}
              placeholder={placeholder}
              className="flex-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs dark:border-slate-700 dark:bg-[#071426]"
            />
            {items.length > 1 && (
              <button
                type="button"
                onClick={() => onChange(items.filter((_, i) => i !== idx))}
                aria-label="Remove item"
                className="rounded border border-slate-300 p-1.5 text-slate-500 hover:text-rose-600 dark:border-slate-700"
              >
                <Trash2 className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}

export function CaseStudiesPage() {
  const { isOwner, can } = useAuth();
  const [items, setItems] = useState<AdminCaseStudyListItem[]>([]);
  const [statusFilter, setStatusFilter] = useState('');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [detail, setDetail] = useState<AdminCaseStudyDetail | null>(null);
  const [revisions, setRevisions] = useState<CmsCaseStudyRevision[]>([]);
  const [approvedImages, setApprovedImages] = useState<AdminMediaAsset[]>([]);

  const [loadingList, setLoadingList] = useState(true);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [conflictMsg, setConflictMsg] = useState<string | null>(null);

  // Create Modal
  const [createOpen, setCreateOpen] = useState(false);
  const [creating, setCreating] = useState(false);

  // Editor Form State
  const [slug, setSlug] = useState('');
  const [title, setTitle] = useState('');
  const [category, setCategory] = useState<string>(CASE_STUDY_CATEGORIES[0]);
  const [classification, setClassification] = useState<string>(PROJECT_CLASSIFICATIONS[0]);
  const [summary, setSummary] = useState('');
  const [challenge, setChallenge] = useState('');
  const [approach, setApproach] = useState('');
  const [implementation, setImplementation] = useState<string[]>(['']);
  const [intendedOutcomes, setIntendedOutcomes] = useState<string[]>(['']);
  const [stack, setStack] = useState<string[]>(['TypeScript']);
  const [mediaAssetId, setMediaAssetId] = useState('');
  const [clientAuthorizationId, setClientAuthorizationId] = useState('');
  const [seoTitle, setSeoTitle] = useState('');
  const [seoDescription, setSeoDescription] = useState('');
  const [noindex, setNoindex] = useState(false);
  const [changeSummary, setChangeSummary] = useState('Updated case study draft');
  const [saving, setSaving] = useState(false);

  // Client Authorizations Form (Owner-only)
  const [authClientRef, setAuthClientRef] = useState('');
  const [authScope, setAuthScope] = useState('');
  const [authEvidenceRef, setAuthEvidenceRef] = useState('');
  const [authVerifyNow, setAuthVerifyNow] = useState(true);
  const [creatingAuth, setCreatingAuth] = useState(false);
  const [revokeTarget, setRevokeTarget] = useState<ClientAuthorizationRecord | null>(null);

  const [previewOpen, setPreviewOpen] = useState(false);
  const [actionModal, setActionModal] = useState<
    null | 'approve' | 'reject' | 'publish' | 'unpublish' | 'archive'
  >(null);
  const [actionBusy, setActionBusy] = useState(false);

  const loadList = useCallback(async () => {
    setLoadingList(true);
    const [csRes, mediaRes] = await Promise.all([
      adminApi.listCaseStudies({ ...(statusFilter ? { status: statusFilter } : {}), limit: 50 }),
      adminApi.listMedia({ bucketScope: 'public_cms', lifecycleStatus: 'approved', limit: 50 }),
    ]);
    setLoadingList(false);
    if (!csRes.ok || !csRes.data) {
      setError(csRes.error?.message ?? 'Failed to load case studies.');
      return;
    }
    setItems(csRes.data.items);
    if (mediaRes.ok && mediaRes.data) {
      setApprovedImages(mediaRes.data.items);
    }
  }, [statusFilter]);

  const populateForm = (d: AdminCaseStudyDetail) => {
    const rev = d.currentRevision ?? d.publishedRevision;
    setSlug(d.caseStudy.slug);
    setClassification(d.caseStudy.projectClassification);
    if (!rev) return;
    setTitle(rev.title);
    setCategory(rev.category);
    setSummary(rev.summary);
    setChallenge(rev.challenge);
    setApproach(rev.approach);
    const imp = parseJsonStringArray(rev.implementationJson);
    setImplementation(imp.length > 0 ? imp : ['']);
    const out = parseJsonStringArray(rev.intendedOutcomesJson);
    setIntendedOutcomes(out.length > 0 ? out : ['']);
    const stk = parseJsonStringArray(rev.stackJson);
    setStack(stk.length > 0 ? stk : ['TypeScript']);
    setMediaAssetId(rev.mediaAssetId ?? '');
    setClientAuthorizationId(rev.clientAuthorizationId ?? '');
    setSeoTitle(rev.seoTitle);
    setSeoDescription(rev.seoDescription);
    setNoindex(rev.noindex === 1);
    setChangeSummary('Updated case study draft');
  };

  const loadDetail = useCallback(async (id: string) => {
    setLoadingDetail(true);
    setConflictMsg(null);
    setError(null);
    const [detRes, revRes] = await Promise.all([
      adminApi.getCaseStudy(id),
      adminApi.listCaseStudyRevisions(id),
    ]);
    setLoadingDetail(false);
    if (!detRes.ok || !detRes.data) {
      setError(detRes.error?.message ?? 'Failed to load case study details.');
      return;
    }
    setDetail(detRes.data);
    populateForm(detRes.data);
    setRevisions(revRes.ok && revRes.data ? revRes.data.items : []);
  }, []);

  useEffect(() => {
    void loadList();
  }, [loadList]);

  useEffect(() => {
    if (selectedId) {
      void loadDetail(selectedId);
    } else {
      setDetail(null);
      setRevisions([]);
    }
  }, [selectedId, loadDetail]);

  const openCreateForm = () => {
    setSelectedId(null);
    setDetail(null);
    setSlug('');
    setTitle('');
    setCategory(CASE_STUDY_CATEGORIES[0]);
    setClassification('concept_demonstration');
    setSummary('');
    setChallenge('');
    setApproach('');
    setImplementation(['']);
    setIntendedOutcomes(['']);
    setStack(['Cloudflare Workers', 'TypeScript']);
    setMediaAssetId('');
    setClientAuthorizationId('');
    setSeoTitle('');
    setSeoDescription('');
    setNoindex(false);
    setChangeSummary('Initial case study draft');
    setError(null);
    setNotice(null);
    setCreateOpen(true);
  };

  const buildPayload = () => ({
    title: title.trim(),
    category,
    projectClassification: classification,
    summary: summary.trim(),
    challenge: challenge.trim(),
    approach: approach.trim(),
    implementation: implementation.map((s) => s.trim()).filter(Boolean),
    intendedOutcomes: intendedOutcomes.map((s) => s.trim()).filter(Boolean),
    stack: stack.map((s) => s.trim()).filter(Boolean),
    mediaAssetId: mediaAssetId ? mediaAssetId : null,
    clientAuthorizationId: clientAuthorizationId ? clientAuthorizationId : null,
    seoTitle: seoTitle.trim(),
    seoDescription: seoDescription.trim(),
    noindex,
    changeSummary: changeSummary.trim() || 'Updated case study draft',
  });

  const handleCreate = async () => {
    setCreating(true);
    setError(null);
    setNotice(null);
    const res = await adminApi.createCaseStudy({
      slug: slug.trim(),
      ...buildPayload(),
    });
    setCreating(false);
    if (!res.ok || !res.data) {
      setError(res.error?.message ?? 'Failed to create case study draft.');
      return;
    }
    setCreateOpen(false);
    setNotice(`Created case study draft "/case-studies/${res.data.caseStudy.slug}".`);
    await loadList();
    setSelectedId(res.data.caseStudy.id);
  };

  const handleSaveDraft = async () => {
    if (!detail) return;
    setSaving(true);
    setError(null);
    setNotice(null);
    setConflictMsg(null);
    const res = await adminApi.saveCaseStudyDraft(detail.caseStudy.id, {
      ...buildPayload(),
      expectedVersion: detail.caseStudy.version,
    });
    setSaving(false);
    if (res.status === 409) {
      setConflictMsg(res.error?.message ?? 'Version conflict saving case study.');
      return;
    }
    if (!res.ok || !res.data) {
      setError(res.error?.message ?? 'Failed to save case study draft.');
      return;
    }
    setNotice(`Saved draft revision (v${res.data.caseStudy.version}).`);
    await Promise.all([loadList(), loadDetail(detail.caseStudy.id)]);
  };

  const handleSubmitReview = async () => {
    if (!detail) return;
    setError(null);
    setNotice(null);
    const res = await adminApi.submitCaseStudyReview(detail.caseStudy.id, {
      expectedVersion: detail.caseStudy.version,
      ...(detail.currentRevision ? { revisionId: detail.currentRevision.id } : {}),
    });
    if (res.status === 409) {
      setConflictMsg(res.error?.message ?? 'Version conflict.');
      return;
    }
    if (!res.ok) {
      setError(res.error?.message ?? 'Failed to submit case study for review.');
      return;
    }
    setNotice('Submitted case study for Owner approval.');
    await Promise.all([loadList(), loadDetail(detail.caseStudy.id)]);
  };

  const handleWorkflowConfirm = async (reason?: string) => {
    if (!detail || !actionModal) return;
    const revId = detail.currentRevision?.id;
    setActionBusy(true);
    setError(null);
    setNotice(null);

    let res;
    if (actionModal === 'approve' && revId) {
      res = await adminApi.approveCaseStudy(detail.caseStudy.id, {
        revisionId: revId,
        expectedVersion: detail.caseStudy.version,
      });
    } else if (actionModal === 'reject' && revId) {
      res = await adminApi.rejectCaseStudy(detail.caseStudy.id, {
        revisionId: revId,
        expectedVersion: detail.caseStudy.version,
        reason: reason ?? 'Returned for revision',
      });
    } else if (actionModal === 'publish' && revId) {
      res = await adminApi.publishCaseStudy(detail.caseStudy.id, {
        revisionId: revId,
        expectedVersion: detail.caseStudy.version,
      });
    } else if (actionModal === 'unpublish') {
      res = await adminApi.unpublishCaseStudy(detail.caseStudy.id, {
        expectedVersion: detail.caseStudy.version,
      });
    } else if (actionModal === 'archive') {
      res = await adminApi.archiveCaseStudy(detail.caseStudy.id, {
        expectedVersion: detail.caseStudy.version,
      });
    }

    setActionBusy(false);
    setActionModal(null);
    if (!res) return;
    if (res.status === 409) {
      setConflictMsg(res.error?.message ?? 'Version conflict.');
      return;
    }
    if (!res.ok) {
      setError(res.error?.message ?? `Failed to ${actionModal} case study.`);
      return;
    }
    setNotice(`Case study ${actionModal} action completed.`);
    await Promise.all([loadList(), loadDetail(detail.caseStudy.id)]);
  };

  const handleCreateAuthorization = async () => {
    if (!detail) return;
    setCreatingAuth(true);
    setError(null);
    setNotice(null);
    const res = await adminApi.createClientAuthorization(detail.caseStudy.id, {
      clientReference: authClientRef.trim(),
      authorizationScope: authScope.trim(),
      internalEvidenceRef: authEvidenceRef.trim(),
      verifyImmediately: authVerifyNow,
    });
    setCreatingAuth(false);
    if (!res.ok || !res.data) {
      setError(res.error?.message ?? 'Failed to record client authorization.');
      return;
    }
    setAuthClientRef('');
    setAuthScope('');
    setAuthEvidenceRef('');
    const createdAuthId = res.data.authorization.id;
    await loadDetail(detail.caseStudy.id);
    setClientAuthorizationId(createdAuthId);
    setNotice('Recorded client authorization.');
  };

  const handleRevokeAuthorization = async (reason?: string) => {
    if (!detail || !revokeTarget) return;
    setActionBusy(true);
    setError(null);
    const res = await adminApi.revokeClientAuthorization(detail.caseStudy.id, revokeTarget.id, {
      revocationReason: reason ?? 'Client authorization withdrawn',
    });
    setActionBusy(false);
    setRevokeTarget(null);
    if (!res.ok) {
      setError(res.error?.message ?? 'Failed to revoke client authorization.');
      return;
    }
    setNotice(
      'Client authorization revoked. Linked published case studies are automatically unpublished.'
    );
    await Promise.all([loadList(), loadDetail(detail.caseStudy.id)]);
  };

  const handleRestore = async (revNumber: number) => {
    if (!detail) return;
    const res = await adminApi.restoreCaseStudyRevision(detail.caseStudy.id, revNumber, {
      expectedVersion: detail.caseStudy.version,
    });
    if (!res.ok) {
      setError(res.error?.message ?? 'Failed to restore case study revision.');
      return;
    }
    setNotice(`Restored revision #${revNumber} into draft.`);
    await Promise.all([loadList(), loadDetail(detail.caseStudy.id)]);
  };

  const renderFormFields = (isCreate: boolean) => (
    <div className="space-y-4">
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        {isCreate ? (
          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
              Slug
            </label>
            <input
              type="text"
              value={slug}
              onChange={(e) => setSlug(e.target.value)}
              placeholder="e.g. logistics-edge-blueprint"
              className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-xs dark:border-slate-700 dark:bg-[#071426]"
            />
          </div>
        ) : (
          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
              Canonical Path (read-only)
            </label>
            <input
              type="text"
              readOnly
              value={`/case-studies/${slug}`}
              className="mt-1.5 w-full rounded-lg border border-slate-200 bg-slate-100 px-3 py-2 font-mono text-xs text-slate-600 dark:border-slate-700 dark:bg-slate-800/70 dark:text-slate-300"
            />
          </div>
        )}

        <div>
          <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
            Category
          </label>
          <select
            aria-label="Case Study Category"
            value={category}
            onChange={(e) => setCategory(e.target.value)}
            className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-[#071426]"
          >
            {CASE_STUDY_CATEGORIES.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>
        </div>

        <div>
          <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
            Project Classification (Truthfulness Rule)
          </label>
          <select
            aria-label="Project Classification"
            value={classification}
            onChange={(e) => setClassification(e.target.value)}
            className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-[#071426]"
          >
            {PROJECT_CLASSIFICATIONS.map((p) => (
              <option key={p} value={p}>
                {p.replace(/_/g, ' ')}
              </option>
            ))}
          </select>
        </div>

        <div>
          <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
            Linked Client Authorization (required for authorized_client_project)
          </label>
          <select
            aria-label="Linked Client Authorization"
            value={clientAuthorizationId}
            onChange={(e) => setClientAuthorizationId(e.target.value)}
            className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-[#071426]"
          >
            <option value="">None / Concept Demonstration</option>
            {(detail?.authorizations ?? []).map((auth) => (
              <option key={auth.id} value={auth.id}>
                {auth.clientReference} ({auth.verificationStatus}) — {auth.id}
              </option>
            ))}
          </select>
        </div>

        <div className="sm:col-span-2">
          <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
            Title (5–180 chars)
          </label>
          <input
            type="text"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="Case study or architecture blueprint title..."
            className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-[#071426]"
          />
        </div>

        <div className="sm:col-span-2">
          <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
            Summary (20–600 chars)
          </label>
          <textarea
            aria-label="Case Study Summary"
            rows={2}
            value={summary}
            onChange={(e) => setSummary(e.target.value)}
            className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-[#071426]"
          />
        </div>

        <div>
          <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
            Challenge (15–2500 chars)
          </label>
          <textarea
            aria-label="Case Study Challenge"
            rows={3}
            value={challenge}
            onChange={(e) => setChallenge(e.target.value)}
            className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-[#071426]"
          />
        </div>

        <div>
          <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
            Engineering Approach (15–2500 chars)
          </label>
          <textarea
            aria-label="Engineering Approach"
            rows={3}
            value={approach}
            onChange={(e) => setApproach(e.target.value)}
            className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-[#071426]"
          />
        </div>
      </div>

      <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
        <StringListEditor
          label="Implementation (min 5 chars)"
          items={implementation}
          maxItems={12}
          placeholder="Implementation highlight..."
          onChange={setImplementation}
        />
        <StringListEditor
          label="Intended Outcomes (min 5 chars)"
          items={intendedOutcomes}
          maxItems={12}
          placeholder="Verified or intended outcome..."
          onChange={setIntendedOutcomes}
        />
        <StringListEditor
          label="Technology Stack"
          items={stack}
          maxItems={15}
          placeholder="Technology tag..."
          onChange={setStack}
        />
      </div>

      <div className="grid grid-cols-1 gap-4 rounded-xl border border-slate-200 p-4 sm:grid-cols-2 dark:border-slate-800">
        <div className="sm:col-span-2">
          <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
            Visual Media Asset (Approved public_cms images only)
          </label>
          <select
            aria-label="Case Study Visual Media"
            value={mediaAssetId}
            onChange={(e) => setMediaAssetId(e.target.value)}
            className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-[#071426]"
          >
            <option value="">No media asset attached</option>
            {approvedImages.map((img) => (
              <option key={img.id} value={img.id}>
                {img.originalFilenameSanitized} ({img.category}) — {img.id}
              </option>
            ))}
          </select>
        </div>

        <div>
          <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
            SEO Title
          </label>
          <input
            aria-label="SEO Title"
            type="text"
            value={seoTitle}
            onChange={(e) => setSeoTitle(e.target.value)}
            className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-[#071426]"
          />
        </div>

        <div>
          <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
            Change Summary
          </label>
          <input
            aria-label="Change Summary"
            type="text"
            value={changeSummary}
            onChange={(e) => setChangeSummary(e.target.value)}
            className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-[#071426]"
          />
        </div>

        <div className="sm:col-span-2">
          <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
            SEO Description
          </label>
          <textarea
            aria-label="SEO Description"
            rows={2}
            value={seoDescription}
            onChange={(e) => setSeoDescription(e.target.value)}
            className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-[#071426]"
          />
        </div>

        <label className="flex items-center gap-2 text-xs font-medium text-slate-700 dark:text-slate-300">
          <input
            type="checkbox"
            checked={noindex}
            onChange={(e) => setNoindex(e.target.checked)}
            className="rounded border-slate-300"
          />
          Set meta robots noindex on published page
        </label>
      </div>
    </div>
  );

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-[#0D1E35]">
        <div className="flex flex-wrap items-center gap-2.5">
          <select
            aria-label="Filter case studies by status"
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium dark:border-slate-700 dark:bg-[#071426]"
          >
            <option value="">All Lifecycle Statuses</option>
            {['draft', 'in_review', 'approved', 'published', 'unpublished', 'archived'].map((s) => (
              <option key={s} value={s}>
                {s.replace(/_/g, ' ')}
              </option>
            ))}
          </select>

          <button
            type="button"
            onClick={() => void loadList()}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium hover:bg-slate-50 dark:border-slate-700 dark:bg-[#071426]"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loadingList ? 'animate-spin' : ''}`} />
            Refresh
          </button>
        </div>

        {can('cms:draft_write') && (
          <button
            type="button"
            onClick={openCreateForm}
            className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-3.5 py-2 text-xs font-medium text-white hover:bg-blue-700"
          >
            <FilePlus className="h-3.5 w-3.5" />
            New Case Study Draft
          </button>
        )}
      </div>

      {error && (
        <div
          role="alert"
          className="rounded-xl border border-rose-300 bg-rose-50 p-4 text-sm text-rose-800 dark:border-rose-800 dark:bg-rose-950/60 dark:text-rose-200"
        >
          {error}
        </div>
      )}

      {notice && (
        <div className="rounded-xl border border-emerald-300 bg-emerald-50 p-3.5 text-xs font-medium text-emerald-800 dark:border-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-200">
          {notice}
        </div>
      )}

      <div className="grid grid-cols-1 gap-5 xl:grid-cols-12">
        {/* Left List */}
        <div className="rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-[#0D1E35] xl:col-span-4">
          <div className="border-b border-slate-200 px-4 py-3 text-sm font-semibold dark:border-slate-800">
            Case Studies & Blueprints ({items.length})
          </div>
          {items.length === 0 ? (
            <p className="p-6 text-center text-xs text-slate-500">
              No case studies found. Create a concept demonstration or architecture blueprint draft.
            </p>
          ) : (
            <ul className="divide-y divide-slate-200 dark:divide-slate-800">
              {items.map((row) => (
                <li key={row.caseStudy.id}>
                  <button
                    type="button"
                    onClick={() => setSelectedId(row.caseStudy.id)}
                    className={`flex w-full items-start justify-between gap-3 px-4 py-3 text-left ${
                      selectedId === row.caseStudy.id
                        ? 'bg-blue-50 dark:bg-[#112642]'
                        : 'hover:bg-slate-50 dark:hover:bg-[#112642]/50'
                    }`}
                  >
                    <div className="min-w-0">
                      <p className="truncate text-sm font-medium">
                        {row.currentRevision?.title ?? row.caseStudy.slug}
                      </p>
                      <p className="mt-0.5 truncate text-[11px] text-slate-500">
                        {row.caseStudy.projectClassification.replace(/_/g, ' ')}
                      </p>
                    </div>
                    <StatusBadge value={row.caseStudy.status} />
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>

        {/* Right Detail */}
        <div className="space-y-5 xl:col-span-8">
          {conflictMsg && detail && (
            <ConflictBanner
              message={conflictMsg}
              onReload={() => void loadDetail(detail.caseStudy.id)}
              reloading={loadingDetail}
            />
          )}

          {!selectedId ? (
            <div className="rounded-xl border border-slate-200 bg-white p-10 text-center text-sm text-slate-500 dark:border-slate-800 dark:bg-[#0D1E35]">
              Select a case study or create a new draft.
            </div>
          ) : loadingDetail || !detail ? (
            <div className="rounded-xl border border-slate-200 bg-white p-10 text-center text-sm text-slate-500 dark:border-slate-800 dark:bg-[#0D1E35]">
              Loading case study...
            </div>
          ) : (
            <>
              <div className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-[#0D1E35]">
                <div className="mb-4 flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 pb-4 dark:border-slate-800">
                  <div className="flex flex-wrap items-center gap-2">
                    <StatusBadge value={detail.caseStudy.status} />
                    <StatusBadge
                      value={detail.caseStudy.projectClassification}
                      tone={
                        detail.caseStudy.projectClassification === 'authorized_client_project'
                          ? 'success'
                          : 'info'
                      }
                    />
                    {detail.currentRevision && (
                      <StatusBadge value={detail.currentRevision.reviewStatus} />
                    )}
                    <span className="font-mono text-xs text-slate-500 tabular-nums">
                      v{detail.caseStudy.version}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => setPreviewOpen(true)}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium hover:bg-slate-50 dark:border-slate-700 dark:bg-[#071426]"
                  >
                    <Eye className="h-3.5 w-3.5" /> Draft Preview
                  </button>
                </div>

                {renderFormFields(false)}

                <div className="mt-5 flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 pt-4 dark:border-slate-800">
                  <div className="flex flex-wrap gap-2">
                    {can('cms:draft_write') && (
                      <button
                        type="button"
                        disabled={saving}
                        onClick={() => void handleSaveDraft()}
                        className="rounded-lg bg-blue-600 px-3.5 py-2 text-xs font-medium text-white hover:bg-blue-700 disabled:opacity-50"
                      >
                        {saving ? 'Saving...' : 'Save Case Study Draft'}
                      </button>
                    )}

                    {can('cms:submit_review') &&
                      detail.currentRevision &&
                      (detail.currentRevision.reviewStatus === 'draft' ||
                        detail.currentRevision.reviewStatus === 'rejected') && (
                        <button
                          type="button"
                          onClick={() => void handleSubmitReview()}
                          className="inline-flex items-center gap-1.5 rounded-lg border border-amber-500 bg-amber-50 px-3.5 py-2 text-xs font-medium text-amber-900 hover:bg-amber-100 dark:border-amber-700 dark:bg-amber-950/60 dark:text-amber-200"
                        >
                          <Send className="h-3.5 w-3.5" /> Submit for Review
                        </button>
                      )}
                  </div>

                  {isOwner && (
                    <div className="flex flex-wrap gap-2">
                      {detail.currentRevision?.reviewStatus === 'submitted_for_review' && (
                        <>
                          <button
                            type="button"
                            onClick={() => setActionModal('approve')}
                            className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-2 text-xs font-medium text-white hover:bg-emerald-700"
                          >
                            <Check className="h-3.5 w-3.5" /> Approve
                          </button>
                          <button
                            type="button"
                            onClick={() => setActionModal('reject')}
                            className="rounded-lg border border-rose-500 px-3 py-2 text-xs font-medium text-rose-700 dark:text-rose-300"
                          >
                            Reject
                          </button>
                        </>
                      )}

                      {detail.currentRevision?.reviewStatus === 'approved' && (
                        <button
                          type="button"
                          onClick={() => setActionModal('publish')}
                          className="rounded-lg bg-blue-700 px-3.5 py-2 text-xs font-medium text-white hover:bg-blue-800"
                        >
                          Publish Case Study
                        </button>
                      )}

                      {detail.caseStudy.status === 'published' && (
                        <button
                          type="button"
                          onClick={() => setActionModal('unpublish')}
                          className="rounded-lg border border-amber-500 px-3 py-2 text-xs font-medium text-amber-800 dark:text-amber-300"
                        >
                          Unpublish
                        </button>
                      )}

                      {detail.caseStudy.status !== 'archived' && (
                        <button
                          type="button"
                          onClick={() => setActionModal('archive')}
                          className="rounded-lg border border-slate-300 px-3 py-2 text-xs font-medium text-slate-700 dark:border-slate-700 dark:text-slate-300"
                        >
                          Archive
                        </button>
                      )}
                    </div>
                  )}
                </div>
              </div>

              {/* Client Authorizations Governance Panel */}
              <div className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-[#0D1E35]">
                <div className="flex items-center justify-between border-b border-slate-200 pb-3 dark:border-slate-800">
                  <div className="flex items-center gap-2">
                    <ShieldCheck className="h-4 w-4 text-emerald-600" />
                    <h3 className="text-sm font-semibold">
                      Client Authorizations ({detail.authorizations.length})
                    </h3>
                  </div>
                  {!isOwner && (
                    <span className="text-[11px] text-slate-500">
                      Evidence references redacted for Editor role
                    </span>
                  )}
                </div>

                {detail.authorizations.length === 0 ? (
                  <p className="py-4 text-xs text-slate-500">
                    No client authorizations recorded for this case study. Concept Demonstrations
                    and Architecture Blueprints do not require client authorization.
                  </p>
                ) : (
                  <div className="mt-3 space-y-2.5">
                    {detail.authorizations.map((auth) => (
                      <div
                        key={auth.id}
                        className="flex flex-wrap items-start justify-between gap-3 rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs dark:border-slate-800 dark:bg-[#071426]"
                      >
                        <div className="space-y-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-semibold">{auth.clientReference}</span>
                            <StatusBadge value={auth.verificationStatus} />
                            <span className="font-mono text-[11px] text-slate-500">{auth.id}</span>
                          </div>
                          <p className="text-slate-600 dark:text-slate-300">
                            Scope: {auth.authorizationScope}
                          </p>
                          <p className="font-mono text-[11px] text-slate-500">
                            Evidence Ref: {auth.internalEvidenceRef}
                          </p>
                          {auth.revocationReason && (
                            <p className="text-rose-600 dark:text-rose-400">
                              Revocation Reason: {auth.revocationReason}
                            </p>
                          )}
                        </div>
                        {isOwner && auth.verificationStatus === 'verified' && (
                          <button
                            type="button"
                            onClick={() => setRevokeTarget(auth)}
                            className="inline-flex items-center gap-1 rounded border border-rose-500 bg-rose-50 px-2.5 py-1 text-xs font-medium text-rose-700 hover:bg-rose-100 dark:border-rose-800 dark:bg-rose-950/60 dark:text-rose-200"
                          >
                            <ShieldAlert className="h-3.5 w-3.5" /> Revoke
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                )}

                {isOwner && (
                  <div className="mt-4 space-y-3 rounded-lg border border-slate-200 p-3.5 dark:border-slate-800">
                    <h4 className="text-xs font-semibold uppercase tracking-wider text-slate-600 dark:text-slate-300">
                      Record Owner-Verified Client Authorization
                    </h4>
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                      <input
                        type="text"
                        value={authClientRef}
                        onChange={(e) => setAuthClientRef(e.target.value)}
                        placeholder="Client Reference (min 3 chars)"
                        aria-label="Client Reference"
                        className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs dark:border-slate-700 dark:bg-[#071426]"
                      />
                      <input
                        type="text"
                        value={authEvidenceRef}
                        onChange={(e) => setAuthEvidenceRef(e.target.value)}
                        placeholder="Internal Evidence Ref (min 4 chars)"
                        aria-label="Internal Evidence Ref"
                        className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs dark:border-slate-700 dark:bg-[#071426]"
                      />
                      <input
                        type="text"
                        value={authScope}
                        onChange={(e) => setAuthScope(e.target.value)}
                        placeholder="Written authorization scope (min 5 chars)"
                        aria-label="Authorization Scope"
                        className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs sm:col-span-2 dark:border-slate-700 dark:bg-[#071426]"
                      />
                    </div>
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <label className="flex items-center gap-2 text-xs">
                        <input
                          type="checkbox"
                          checked={authVerifyNow}
                          onChange={(e) => setAuthVerifyNow(e.target.checked)}
                        />
                        Verify immediately as Owner
                      </label>
                      <button
                        type="button"
                        disabled={creatingAuth}
                        onClick={() => void handleCreateAuthorization()}
                        className="rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-emerald-700 disabled:opacity-50"
                      >
                        {creatingAuth ? 'Recording...' : 'Record Authorization'}
                      </button>
                    </div>
                  </div>
                )}
              </div>

              {/* Revisions */}
              <div className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-[#0D1E35]">
                <div className="flex items-center gap-2 border-b border-slate-200 pb-3 dark:border-slate-800">
                  <History className="h-4 w-4 text-slate-500" />
                  <h3 className="text-sm font-semibold">Revision History ({revisions.length})</h3>
                </div>
                <div className="mt-3 divide-y divide-slate-200 dark:divide-slate-800">
                  {revisions.map((rev) => (
                    <div
                      key={rev.id}
                      className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-xs"
                    >
                      <div>
                        <div className="flex items-center gap-2">
                          <span className="font-mono font-semibold">Rev #{rev.revisionNumber}</span>
                          <StatusBadge value={rev.reviewStatus} />
                          <span className="font-medium">{rev.title}</span>
                        </div>
                        <p className="mt-0.5 text-slate-500">
                          {rev.changeSummary} · {formatShortDate(rev.createdAt)}
                        </p>
                      </div>
                      {can('cms:draft_write') && (
                        <button
                          type="button"
                          onClick={() => void handleRestore(rev.revisionNumber)}
                          className="inline-flex items-center gap-1 rounded border border-slate-300 px-2.5 py-1 hover:bg-slate-50 dark:border-slate-700"
                        >
                          <RotateCcw className="h-3 w-3" /> Restore
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            </>
          )}
        </div>
      </div>

      {/* Create Modal */}
      {createOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-xs"
          role="dialog"
          aria-modal="true"
          aria-label="Create new case study draft"
        >
          <div className="flex max-h-[90vh] w-full max-w-3xl flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl dark:border-slate-800 dark:bg-[#0D1E35]">
            <div className="flex items-center justify-between border-b border-slate-200 px-6 py-4 dark:border-slate-800">
              <h2 className="text-base font-bold">New Case Study Draft</h2>
              <button
                type="button"
                onClick={() => setCreateOpen(false)}
                className="rounded p-1 text-slate-500 hover:bg-slate-100"
                aria-label="Close create modal"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <div className="flex-1 overflow-y-auto p-6">{renderFormFields(true)}</div>
            <div className="flex justify-end gap-2 border-t border-slate-200 px-6 py-4 dark:border-slate-800">
              <button
                type="button"
                onClick={() => setCreateOpen(false)}
                className="rounded-lg border border-slate-300 px-4 py-2 text-xs font-medium dark:border-slate-700"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={creating}
                onClick={() => void handleCreate()}
                className="rounded-lg bg-blue-600 px-4 py-2 text-xs font-medium text-white hover:bg-blue-700 disabled:opacity-50"
              >
                {creating ? 'Creating...' : 'Create Case Study'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Authenticated Draft Preview Modal */}
      {previewOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-xs"
          role="dialog"
          aria-modal="true"
          aria-label="Authenticated case study preview"
        >
          <div className="flex max-h-[90vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl dark:border-slate-800 dark:bg-[#0D1E35]">
            <div className="flex items-center justify-between border-b border-slate-200 px-6 py-4 dark:border-slate-800">
              <span className="text-xs font-semibold uppercase tracking-wider text-blue-600">
                Authenticated Draft Preview (Not Public)
              </span>
              <button
                type="button"
                onClick={() => setPreviewOpen(false)}
                className="rounded p-1 text-slate-500 hover:bg-slate-100"
                aria-label="Close preview"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <div className="flex-1 space-y-4 overflow-y-auto p-6">
              <div className="flex items-center gap-2">
                <StatusBadge value={classification} />
                <span className="text-xs text-slate-500">{category}</span>
              </div>
              <h2 className="text-2xl font-bold">{title || 'Untitled Case Study'}</h2>
              <p className="text-sm text-slate-600 dark:text-slate-300">{summary}</p>
              <div>
                <h3 className="text-sm font-semibold">Challenge</h3>
                <p className="mt-1 text-sm text-slate-700 dark:text-slate-300">{challenge}</p>
              </div>
              <div>
                <h3 className="text-sm font-semibold">Approach</h3>
                <p className="mt-1 text-sm text-slate-700 dark:text-slate-300">{approach}</p>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {stack
                  .filter(Boolean)
                  .map((s) => (
                    <span
                      key={s}
                      className="rounded border border-slate-300 px-2 py-0.5 text-xs dark:border-slate-700"
                    >
                      {s}
                    </span>
                  ))}
              </div>
            </div>
          </div>
        </div>
      )}

      <ConfirmDialog
        open={actionModal === 'approve'}
        title="Approve Case Study Revision"
        description={`Approve revision #${detail?.currentRevision?.revisionNumber ?? ''} of "${title}"?`}
        confirmLabel="Approve"
        busy={actionBusy}
        onCancel={() => setActionModal(null)}
        onConfirm={() => void handleWorkflowConfirm()}
      />
      <ConfirmDialog
        open={actionModal === 'reject'}
        title="Reject Case Study Revision"
        description="Return this case study revision to draft status with feedback."
        confirmLabel="Reject"
        variant="danger"
        requireReason={true}
        reasonLabel="Rejection Reason"
        reasonMinLength={4}
        busy={actionBusy}
        onCancel={() => setActionModal(null)}
        onConfirm={(r) => void handleWorkflowConfirm(r)}
      />
      <ConfirmDialog
        open={actionModal === 'publish'}
        title="Publish Case Study"
        description={`Publish "${title}" (${classification.replace(/_/g, ' ')})? Authorized client projects require an active verified authorization.`}
        confirmLabel="Publish"
        variant="warning"
        busy={actionBusy}
        onCancel={() => setActionModal(null)}
        onConfirm={() => void handleWorkflowConfirm()}
      />
      <ConfirmDialog
        open={actionModal === 'unpublish'}
        title="Unpublish Case Study"
        description={`Remove "${title}" from public CMS endpoints?`}
        confirmLabel="Unpublish"
        variant="warning"
        busy={actionBusy}
        onCancel={() => setActionModal(null)}
        onConfirm={() => void handleWorkflowConfirm()}
      />
      <ConfirmDialog
        open={actionModal === 'archive'}
        title="Archive Case Study"
        description={`Archive "${title}"?`}
        confirmLabel="Archive"
        variant="danger"
        busy={actionBusy}
        onCancel={() => setActionModal(null)}
        onConfirm={() => void handleWorkflowConfirm()}
      />
      <ConfirmDialog
        open={Boolean(revokeTarget)}
        title="Revoke Client Authorization"
        description={`Revoking authorization "${revokeTarget?.clientReference ?? ''}" will IMMEDIATELY auto-unpublish any linked live case studies and prevent republication without fresh authorization.`}
        confirmLabel="Revoke Authorization & Auto-Unpublish"
        variant="danger"
        requireReason={true}
        reasonLabel="Revocation Reason"
        reasonMinLength={5}
        busy={actionBusy}
        onCancel={() => setRevokeTarget(null)}
        onConfirm={(r) => void handleRevokeAuthorization(r)}
      />
    </div>
  );
}
