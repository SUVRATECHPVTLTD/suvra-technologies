import { useCallback, useEffect, useState } from 'react';
import {
  BookPlus,
  Check,
  History,
  RefreshCw,
  RotateCcw,
  Send,
  X,
} from 'lucide-react';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { ConflictBanner } from '../components/ConflictBanner';
import { StatusBadge } from '../components/StatusBadge';
import {
  AI_KNOWLEDGE_CATEGORIES,
  AI_KNOWLEDGE_SOURCE_TYPES,
  VERIFIED_SERVICES_CATALOG,
} from '../config/site';
import { adminApi } from '../lib/apiClient';
import { useAuth } from '../lib/authContext';
import { formatShortDate, parseJsonStringArray } from '../lib/format';
import type {
  AdminAiKnowledgeDetail,
  AdminAiKnowledgeListItem,
  AiKnowledgeRevisionRow,
} from '../types/admin';

export function AiKnowledgePage() {
  const { isOwner, can } = useAuth();
  const [items, setItems] = useState<AdminAiKnowledgeListItem[]>([]);
  const [statusFilter, setStatusFilter] = useState('');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [detail, setDetail] = useState<AdminAiKnowledgeDetail | null>(null);
  const [revisions, setRevisions] = useState<AiKnowledgeRevisionRow[]>([]);

  const [loadingList, setLoadingList] = useState(true);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [conflictMsg, setConflictMsg] = useState<string | null>(null);

  const [createOpen, setCreateOpen] = useState(false);
  const [creating, setCreating] = useState(false);
  const [saving, setSaving] = useState(false);

  // Form State
  const [slug, setSlug] = useState('');
  const [category, setCategory] = useState<string>(AI_KNOWLEDGE_CATEGORIES[0]);
  const [serviceSlug, setServiceSlug] = useState('');
  const [title, setTitle] = useState('');
  const [summaryEn, setSummaryEn] = useState('');
  const [summaryHi, setSummaryHi] = useState('');
  const [summaryHinglish, setSummaryHinglish] = useState('');
  const [keywordsStr, setKeywordsStr] = useState('');
  const [internalRoute, setInternalRoute] = useState('/services');
  const [sourceType, setSourceType] = useState<string>(AI_KNOWLEDGE_SOURCE_TYPES[0]);
  const [changeSummary, setChangeSummary] = useState('Updated AI knowledge draft');

  const [actionModal, setActionModal] = useState<
    null | 'approve' | 'reject' | 'publish' | 'unpublish' | 'archive'
  >(null);
  const [actionBusy, setActionBusy] = useState(false);

  const loadList = useCallback(async () => {
    setLoadingList(true);
    const res = await adminApi.listAiKnowledge({
      ...(statusFilter ? { status: statusFilter } : {}),
      limit: 50,
    });
    setLoadingList(false);
    if (!res.ok || !res.data) {
      setError(res.error?.message ?? 'Failed to load AI knowledge entries.');
      return;
    }
    setItems(res.data.items);
  }, [statusFilter]);

  const populateForm = (d: AdminAiKnowledgeDetail) => {
    const rev = d.currentRevision ?? d.publishedRevision;
    setSlug(d.entry.slug);
    if (!rev) return;
    setCategory(rev.category);
    setServiceSlug(rev.serviceSlug ?? '');
    setTitle(rev.title);
    setSummaryEn(rev.summaryEn);
    setSummaryHi(rev.summaryHi ?? '');
    setSummaryHinglish(rev.summaryHinglish ?? '');
    setKeywordsStr(parseJsonStringArray(rev.keywordsJson).join(', '));
    setInternalRoute(rev.internalRoute ?? '');
    setSourceType(rev.sourceType);
    setChangeSummary('Updated AI knowledge draft');
  };

  const loadDetail = useCallback(async (id: string) => {
    setLoadingDetail(true);
    setConflictMsg(null);
    setError(null);
    const [detRes, revRes] = await Promise.all([
      adminApi.getAiKnowledge(id),
      adminApi.listAiKnowledgeRevisions(id),
    ]);
    setLoadingDetail(false);
    if (!detRes.ok || !detRes.data) {
      setError(detRes.error?.message ?? 'Failed to load knowledge entry.');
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

  const openNewForm = () => {
    setSelectedId(null);
    setDetail(null);
    setSlug('');
    setCategory('company_profile');
    setServiceSlug('');
    setTitle('');
    setSummaryEn('');
    setSummaryHi('');
    setSummaryHinglish('');
    setKeywordsStr('suvra technologies, engineering');
    setInternalRoute('/about');
    setSourceType('curated');
    setChangeSummary('Initial AI knowledge draft');
    setError(null);
    setCreateOpen(true);
  };

  const buildPayload = () => ({
    category,
    serviceSlug: serviceSlug ? serviceSlug : null,
    title: title.trim(),
    summaryEn: summaryEn.trim(),
    summaryHi: summaryHi.trim() ? summaryHi.trim() : null,
    summaryHinglish: summaryHinglish.trim() ? summaryHinglish.trim() : null,
    keywords: keywordsStr
      .split(',')
      .map((k) => k.trim())
      .filter(Boolean),
    internalRoute: internalRoute.trim() ? internalRoute.trim() : null,
    sourceType,
    changeSummary: changeSummary.trim() || 'Updated AI knowledge draft',
  });

  const handleCreate = async () => {
    setCreating(true);
    setError(null);
    setNotice(null);
    const res = await adminApi.createAiKnowledge({
      slug: slug.trim(),
      ...buildPayload(),
    });
    setCreating(false);
    if (!res.ok || !res.data) {
      setError(res.error?.message ?? 'Failed to create knowledge draft.');
      return;
    }
    setCreateOpen(false);
    setNotice(`Created knowledge entry "${res.data.entry.slug}".`);
    await loadList();
    setSelectedId(res.data.entry.id);
  };

  const handleSaveDraft = async () => {
    if (!detail) return;
    setSaving(true);
    setError(null);
    setNotice(null);
    setConflictMsg(null);
    const res = await adminApi.saveAiKnowledgeDraft(detail.entry.id, {
      ...buildPayload(),
      expectedVersion: detail.entry.version,
    });
    setSaving(false);
    if (res.status === 409) {
      setConflictMsg(res.error?.message ?? 'Version conflict.');
      return;
    }
    if (!res.ok || !res.data) {
      setError(res.error?.message ?? 'Failed to save knowledge draft.');
      return;
    }
    setNotice(`Saved draft revision (v${res.data.entry.version}).`);
    await Promise.all([loadList(), loadDetail(detail.entry.id)]);
  };

  const handleSubmitReview = async () => {
    if (!detail) return;
    const res = await adminApi.submitAiKnowledgeReview(detail.entry.id, {
      expectedVersion: detail.entry.version,
      ...(detail.currentRevision ? { revisionId: detail.currentRevision.id } : {}),
    });
    if (!res.ok) {
      setError(res.error?.message ?? 'Failed to submit for review.');
      return;
    }
    setNotice('Submitted knowledge entry for Owner review.');
    await Promise.all([loadList(), loadDetail(detail.entry.id)]);
  };

  const handleWorkflowConfirm = async (reason?: string) => {
    if (!detail || !actionModal) return;
    const revId = detail.currentRevision?.id;
    setActionBusy(true);
    setError(null);
    setNotice(null);

    let res;
    if (actionModal === 'approve' && revId) {
      res = await adminApi.approveAiKnowledge(detail.entry.id, {
        revisionId: revId,
        expectedVersion: detail.entry.version,
      });
    } else if (actionModal === 'reject' && revId) {
      res = await adminApi.rejectAiKnowledge(detail.entry.id, {
        revisionId: revId,
        expectedVersion: detail.entry.version,
        reason: reason ?? 'Needs factual verification',
      });
    } else if (actionModal === 'publish' && revId) {
      res = await adminApi.publishAiKnowledge(detail.entry.id, {
        revisionId: revId,
        expectedVersion: detail.entry.version,
      });
    } else if (actionModal === 'unpublish') {
      res = await adminApi.unpublishAiKnowledge(detail.entry.id, {
        expectedVersion: detail.entry.version,
      });
    } else if (actionModal === 'archive') {
      res = await adminApi.archiveAiKnowledge(detail.entry.id, {
        expectedVersion: detail.entry.version,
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
      setError(res.error?.message ?? `Failed to ${actionModal} knowledge entry.`);
      return;
    }
    setNotice(`Knowledge ${actionModal} completed.`);
    await Promise.all([loadList(), loadDetail(detail.entry.id)]);
  };

  const handleRestore = async (revNumber: number) => {
    if (!detail) return;
    const res = await adminApi.restoreAiKnowledgeRevision(detail.entry.id, revNumber, {
      expectedVersion: detail.entry.version,
    });
    if (!res.ok) {
      setError(res.error?.message ?? 'Failed to restore revision.');
      return;
    }
    setNotice(`Restored revision #${revNumber} into draft.`);
    await Promise.all([loadList(), loadDetail(detail.entry.id)]);
  };

  const renderFormFields = (isCreate: boolean) => (
    <div className="space-y-4">
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <div>
          <label className="block text-xs font-medium">Slug</label>
          <input
            type="text"
            readOnly={!isCreate}
            value={slug}
            onChange={(e) => setSlug(e.target.value)}
            placeholder="e.g. cloudflare-edge-policy"
            className={`mt-1.5 w-full rounded-lg border px-3 py-2 font-mono text-xs ${
              isCreate
                ? 'border-slate-300 bg-white dark:border-slate-700 dark:bg-[#071426]'
                : 'border-slate-200 bg-slate-100 text-slate-500 dark:border-slate-700 dark:bg-slate-800/70'
            }`}
          />
        </div>

        <div>
          <label className="block text-xs font-medium">Category</label>
          <select
            aria-label="Knowledge Category"
            value={category}
            onChange={(e) => setCategory(e.target.value)}
            className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-[#071426]"
          >
            {AI_KNOWLEDGE_CATEGORIES.map((c) => (
              <option key={c} value={c}>
                {c.replace(/_/g, ' ')}
              </option>
            ))}
          </select>
        </div>

        <div>
          <label className="block text-xs font-medium">Linked Service (optional)</label>
          <select
            aria-label="Linked Service Slug"
            value={serviceSlug}
            onChange={(e) => setServiceSlug(e.target.value)}
            className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-[#071426]"
          >
            <option value="">General / Not service-specific</option>
            {VERIFIED_SERVICES_CATALOG.map((s) => (
              <option key={s.slug} value={s.slug}>
                {s.title}
              </option>
            ))}
          </select>
        </div>

        <div>
          <label className="block text-xs font-medium">Source Type</label>
          <select
            aria-label="Knowledge Source Type"
            value={sourceType}
            onChange={(e) => setSourceType(e.target.value)}
            className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-[#071426]"
          >
            {AI_KNOWLEDGE_SOURCE_TYPES.map((st) => (
              <option key={st} value={st}>
                {st.replace(/_/g, ' ')}
              </option>
            ))}
          </select>
        </div>

        <div className="sm:col-span-2">
          <label className="block text-xs font-medium">Title (3–160 chars)</label>
          <input
            aria-label="Knowledge Entry Title"
            type="text"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-[#071426]"
          />
        </div>

        <div className="sm:col-span-2">
          <label className="block text-xs font-medium">English Summary (15–1800 chars)</label>
          <textarea
            aria-label="Knowledge English Summary"
            rows={3}
            value={summaryEn}
            onChange={(e) => setSummaryEn(e.target.value)}
            className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-[#071426]"
          />
        </div>

        <div>
          <label className="block text-xs font-medium">Hindi Summary (optional, min 10 chars)</label>
          <textarea
            rows={3}
            value={summaryHi}
            onChange={(e) => setSummaryHi(e.target.value)}
            className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-[#071426]"
          />
        </div>

        <div>
          <label className="block text-xs font-medium">
            Hinglish Summary (optional, min 10 chars)
          </label>
          <textarea
            rows={3}
            value={summaryHinglish}
            onChange={(e) => setSummaryHinglish(e.target.value)}
            className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-[#071426]"
          />
        </div>

        <div>
          <label className="block text-xs font-medium">Keywords (comma-separated, min 1)</label>
          <input
            type="text"
            value={keywordsStr}
            onChange={(e) => setKeywordsStr(e.target.value)}
            className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-[#071426]"
          />
        </div>

        <div>
          <label className="block text-xs font-medium">Internal Route (starts with /)</label>
          <input
            type="text"
            value={internalRoute}
            onChange={(e) => setInternalRoute(e.target.value)}
            className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-xs dark:border-slate-700 dark:bg-[#071426]"
          />
        </div>

        <div className="sm:col-span-2">
          <label className="block text-xs font-medium">Change Summary</label>
          <input
            type="text"
            value={changeSummary}
            onChange={(e) => setChangeSummary(e.target.value)}
            className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-[#071426]"
          />
        </div>
      </div>
    </div>
  );

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-[#0D1E35]">
        <div className="flex flex-wrap items-center gap-2.5">
          <select
            aria-label="Filter knowledge entries by status"
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium dark:border-slate-700 dark:bg-[#071426]"
          >
            <option value="">All Statuses</option>
            {['draft', 'in_review', 'approved', 'published', 'unpublished', 'archived'].map((s) => (
              <option key={s} value={s}>
                {s.replace(/_/g, ' ')}
              </option>
            ))}
          </select>

          <button
            type="button"
            onClick={() => void loadList()}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium dark:border-slate-700 dark:bg-[#071426]"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loadingList ? 'animate-spin' : ''}`} />
            Refresh
          </button>
        </div>

        {can('assistant:knowledge_draft') && (
          <button
            type="button"
            onClick={openNewForm}
            className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-3.5 py-2 text-xs font-medium text-white hover:bg-blue-700"
          >
            <BookPlus className="h-3.5 w-3.5" />
            New Knowledge Entry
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
        <div className="rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-[#0D1E35] xl:col-span-4">
          <div className="border-b border-slate-200 px-4 py-3 text-sm font-semibold dark:border-slate-800">
            Grounded KB Entries ({items.length})
          </div>
          <ul className="max-h-[70vh] divide-y divide-slate-200 overflow-y-auto dark:divide-slate-800">
            {items.map((row) => (
              <li key={row.entry.id}>
                <button
                  type="button"
                  onClick={() => setSelectedId(row.entry.id)}
                  className={`flex w-full items-start justify-between gap-3 px-4 py-3 text-left ${
                    selectedId === row.entry.id
                      ? 'bg-blue-50 dark:bg-[#112642]'
                      : 'hover:bg-slate-50 dark:hover:bg-[#112642]/50'
                  }`}
                >
                  <div className="min-w-0">
                    <p className="truncate text-sm font-medium">
                      {row.currentRevision?.title ?? row.entry.title}
                    </p>
                    <p className="mt-0.5 truncate font-mono text-[11px] text-slate-500">
                      {row.entry.slug} · {row.entry.category}
                    </p>
                  </div>
                  <StatusBadge value={row.entry.status} />
                </button>
              </li>
            ))}
          </ul>
        </div>

        <div className="space-y-5 xl:col-span-8">
          {conflictMsg && detail && (
            <ConflictBanner
              message={conflictMsg}
              onReload={() => void loadDetail(detail.entry.id)}
              reloading={loadingDetail}
            />
          )}

          {!selectedId ? (
            <div className="rounded-xl border border-slate-200 bg-white p-10 text-center text-sm text-slate-500 dark:border-slate-800 dark:bg-[#0D1E35]">
              Select a knowledge entry to edit multilingual facts (EN/HI/Hinglish) or manage
              publication.
            </div>
          ) : loadingDetail || !detail ? (
            <div className="rounded-xl border border-slate-200 bg-white p-10 text-center text-sm text-slate-500 dark:border-slate-800 dark:bg-[#0D1E35]">
              Loading knowledge entry...
            </div>
          ) : (
            <>
              <div className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-[#0D1E35]">
                <div className="mb-4 flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-3 dark:border-slate-800">
                  <div className="flex items-center gap-2">
                    <StatusBadge value={detail.entry.status} />
                    {detail.currentRevision && (
                      <StatusBadge value={detail.currentRevision.reviewStatus} />
                    )}
                    <span className="font-mono text-xs text-slate-500">
                      v{detail.entry.version}
                    </span>
                  </div>
                  <span className="text-xs text-slate-500">
                    {detail.entry.status === 'published'
                      ? 'Active in Assistant RAG index'
                      : 'Excluded from public AI grounding'}
                  </span>
                </div>

                {renderFormFields(false)}

                <div className="mt-5 flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 pt-4 dark:border-slate-800">
                  <div className="flex flex-wrap gap-2">
                    {can('assistant:knowledge_draft') && (
                      <button
                        type="button"
                        disabled={saving}
                        onClick={() => void handleSaveDraft()}
                        className="rounded-lg bg-blue-600 px-3.5 py-2 text-xs font-medium text-white hover:bg-blue-700 disabled:opacity-50"
                      >
                        {saving ? 'Saving...' : 'Save Knowledge Draft'}
                      </button>
                    )}

                    {can('assistant:knowledge_draft') &&
                      detail.currentRevision &&
                      (detail.currentRevision.reviewStatus === 'draft' ||
                        detail.currentRevision.reviewStatus === 'rejected') && (
                        <button
                          type="button"
                          onClick={() => void handleSubmitReview()}
                          className="inline-flex items-center gap-1.5 rounded-lg border border-amber-500 bg-amber-50 px-3.5 py-2 text-xs font-medium text-amber-900 dark:border-amber-700 dark:bg-amber-950/60 dark:text-amber-200"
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
                            className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-3 py-2 text-xs font-medium text-white"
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
                          className="rounded-lg bg-blue-700 px-3.5 py-2 text-xs font-medium text-white"
                        >
                          Publish to AI Grounding
                        </button>
                      )}

                      {detail.entry.status === 'published' && (
                        <button
                          type="button"
                          onClick={() => setActionModal('unpublish')}
                          className="rounded-lg border border-amber-500 px-3 py-2 text-xs font-medium text-amber-800 dark:text-amber-300"
                        >
                          Unpublish
                        </button>
                      )}

                      {detail.entry.status !== 'archived' && (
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
                        </div>
                        <p className="mt-0.5 text-slate-500">
                          {rev.changeSummary} · {formatShortDate(rev.createdAt)}
                        </p>
                      </div>
                      {can('assistant:knowledge_draft') && (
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

      {createOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-xs"
          role="dialog"
          aria-modal="true"
          aria-label="Create new AI knowledge entry"
        >
          <div className="flex max-h-[90vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl dark:border-slate-800 dark:bg-[#0D1E35]">
            <div className="flex items-center justify-between border-b border-slate-200 px-6 py-4 dark:border-slate-800">
              <h2 className="text-base font-bold">New Multilingual AI Knowledge Entry</h2>
              <button
                type="button"
                onClick={() => setCreateOpen(false)}
                className="rounded p-1 text-slate-500"
                aria-label="Close modal"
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
                {creating ? 'Creating...' : 'Create Knowledge Draft'}
              </button>
            </div>
          </div>
        </div>
      )}

      <ConfirmDialog
        open={actionModal === 'approve'}
        title="Approve Knowledge Revision"
        description={`Approve revision #${detail?.currentRevision?.revisionNumber ?? ''} of "${title}"?`}
        confirmLabel="Approve"
        busy={actionBusy}
        onCancel={() => setActionModal(null)}
        onConfirm={() => void handleWorkflowConfirm()}
      />
      <ConfirmDialog
        open={actionModal === 'reject'}
        title="Reject Knowledge Revision"
        description="Return this knowledge revision to draft."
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
        title="Publish Knowledge Entry"
        description={`Make "${title}" active in the grounded AI knowledge base immediately?`}
        confirmLabel="Publish"
        variant="warning"
        busy={actionBusy}
        onCancel={() => setActionModal(null)}
        onConfirm={() => void handleWorkflowConfirm()}
      />
      <ConfirmDialog
        open={actionModal === 'unpublish'}
        title="Unpublish Knowledge Entry"
        description={`Remove "${title}" from public AI assistant grounding?`}
        confirmLabel="Unpublish"
        variant="warning"
        busy={actionBusy}
        onCancel={() => setActionModal(null)}
        onConfirm={() => void handleWorkflowConfirm()}
      />
      <ConfirmDialog
        open={actionModal === 'archive'}
        title="Archive Knowledge Entry"
        description={`Archive "${title}"?`}
        confirmLabel="Archive"
        variant="danger"
        busy={actionBusy}
        onCancel={() => setActionModal(null)}
        onConfirm={() => void handleWorkflowConfirm()}
      />
    </div>
  );
}
