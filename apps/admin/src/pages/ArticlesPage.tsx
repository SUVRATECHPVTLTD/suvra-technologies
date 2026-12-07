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
  Trash2,
  X,
} from 'lucide-react';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { ConflictBanner } from '../components/ConflictBanner';
import { StatusBadge } from '../components/StatusBadge';
import { ARTICLE_CATEGORIES, AUTHOR_ATTRIBUTIONS } from '../config/site';
import { adminApi } from '../lib/apiClient';
import { useAuth } from '../lib/authContext';
import { formatShortDate, parseJsonStringArray } from '../lib/format';
import type {
  AdminArticleDetail,
  AdminArticleListItem,
  AdminMediaAsset,
  CmsArticleRevision,
} from '../types/admin';

interface ArticleSection {
  heading: string;
  body: string[];
}

function parseSections(json: string | null | undefined): ArticleSection[] {
  if (!json) return [{ heading: 'Overview', body: [''] }];
  try {
    const parsed = JSON.parse(json) as unknown;
    if (Array.isArray(parsed) && parsed.length > 0) {
      return parsed.map((item) => {
        const rec = item as { heading?: unknown; body?: unknown };
        return {
          heading: typeof rec.heading === 'string' ? rec.heading : 'Section',
          body:
            Array.isArray(rec.body) && rec.body.length > 0
              ? rec.body.filter((p): p is string => typeof p === 'string')
              : [''],
        };
      });
    }
  } catch {
    // ignore malformed json
  }
  return [{ heading: 'Overview', body: [''] }];
}

export function ArticlesPage() {
  const { isOwner, can } = useAuth();
  const [items, setItems] = useState<AdminArticleListItem[]>([]);
  const [statusFilter, setStatusFilter] = useState('');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [detail, setDetail] = useState<AdminArticleDetail | null>(null);
  const [revisions, setRevisions] = useState<CmsArticleRevision[]>([]);
  const [approvedImages, setApprovedImages] = useState<AdminMediaAsset[]>([]);

  const [loadingList, setLoadingList] = useState(true);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [conflictMsg, setConflictMsg] = useState<string | null>(null);

  // Create Modal
  const [createOpen, setCreateOpen] = useState(false);
  const [creating, setCreating] = useState(false);

  // Shared Editor Form State
  const [slug, setSlug] = useState('');
  const [title, setTitle] = useState('');
  const [category, setCategory] = useState<string>(ARTICLE_CATEGORIES[0]);
  const [summary, setSummary] = useState('');
  const [readTime, setReadTime] = useState('5 min read');
  const [authorAttribution, setAuthorAttribution] = useState<string>(AUTHOR_ATTRIBUTIONS[0]);
  const [sections, setSections] = useState<ArticleSection[]>([
    { heading: 'Architecture & Context', body: [''] },
  ]);
  const [relatedSlugsStr, setRelatedSlugsStr] = useState('');
  const [mediaAssetId, setMediaAssetId] = useState('');
  const [seoTitle, setSeoTitle] = useState('');
  const [seoDescription, setSeoDescription] = useState('');
  const [noindex, setNoindex] = useState(false);
  const [changeSummary, setChangeSummary] = useState('Updated article editorial draft');
  const [saving, setSaving] = useState(false);

  const [previewOpen, setPreviewOpen] = useState(false);
  const [actionModal, setActionModal] = useState<
    null | 'approve' | 'reject' | 'publish' | 'unpublish' | 'archive'
  >(null);
  const [actionBusy, setActionBusy] = useState(false);

  const loadList = useCallback(async () => {
    setLoadingList(true);
    const [artRes, mediaRes] = await Promise.all([
      adminApi.listArticles({ ...(statusFilter ? { status: statusFilter } : {}), limit: 50 }),
      adminApi.listMedia({ bucketScope: 'public_cms', lifecycleStatus: 'approved', limit: 50 }),
    ]);
    setLoadingList(false);
    if (!artRes.ok || !artRes.data) {
      setError(artRes.error?.message ?? 'Failed to load articles.');
      return;
    }
    setItems(artRes.data.items);
    if (mediaRes.ok && mediaRes.data) {
      setApprovedImages(mediaRes.data.items);
    }
  }, [statusFilter]);

  const populateForm = (d: AdminArticleDetail) => {
    const rev = d.currentRevision ?? d.publishedRevision;
    setSlug(d.article.slug);
    if (!rev) return;
    setTitle(rev.title);
    setCategory(rev.category);
    setSummary(rev.summary);
    setReadTime(rev.readTime);
    setAuthorAttribution(rev.authorAttribution);
    setSections(parseSections(rev.sectionsJson));
    setRelatedSlugsStr(parseJsonStringArray(rev.relatedSlugsJson).join(', '));
    setMediaAssetId(rev.mediaAssetId ?? '');
    setSeoTitle(rev.seoTitle);
    setSeoDescription(rev.seoDescription);
    setNoindex(rev.noindex === 1);
    setChangeSummary('Updated article draft revision');
  };

  const loadDetail = useCallback(async (id: string) => {
    setLoadingDetail(true);
    setConflictMsg(null);
    setError(null);
    const [detRes, revRes] = await Promise.all([
      adminApi.getArticle(id),
      adminApi.listArticleRevisions(id),
    ]);
    setLoadingDetail(false);
    if (!detRes.ok || !detRes.data) {
      setError(detRes.error?.message ?? 'Failed to load article details.');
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

  const openNewArticleForm = () => {
    setSelectedId(null);
    setDetail(null);
    setSlug('');
    setTitle('');
    setCategory(ARTICLE_CATEGORIES[0]);
    setSummary('');
    setReadTime('5 min read');
    setAuthorAttribution(AUTHOR_ATTRIBUTIONS[0]);
    setSections([{ heading: 'Engineering Overview', body: [''] }]);
    setRelatedSlugsStr('');
    setMediaAssetId('');
    setSeoTitle('');
    setSeoDescription('');
    setNoindex(false);
    setChangeSummary('Initial article draft');
    setError(null);
    setNotice(null);
    setCreateOpen(true);
  };

  const buildPayload = () => ({
    title: title.trim(),
    category,
    summary: summary.trim(),
    readTime: readTime.trim(),
    authorAttribution,
    sections: sections.map((sec) => ({
      heading: sec.heading.trim(),
      body: sec.body.map((p) => p.trim()).filter(Boolean),
    })),
    relatedSlugs: relatedSlugsStr
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean),
    mediaAssetId: mediaAssetId ? mediaAssetId : null,
    seoTitle: seoTitle.trim(),
    seoDescription: seoDescription.trim(),
    noindex,
    changeSummary: changeSummary.trim() || 'Updated article draft',
  });

  const handleCreate = async () => {
    setCreating(true);
    setError(null);
    setNotice(null);
    const res = await adminApi.createArticle({
      slug: slug.trim(),
      ...buildPayload(),
    });
    setCreating(false);
    if (!res.ok || !res.data) {
      setError(res.error?.message ?? 'Failed to create article draft.');
      return;
    }
    setCreateOpen(false);
    setNotice(`Created article draft "/blog/${res.data.article.slug}".`);
    await loadList();
    setSelectedId(res.data.article.id);
  };

  const handleSaveDraft = async () => {
    if (!detail) return;
    setSaving(true);
    setError(null);
    setNotice(null);
    setConflictMsg(null);
    const res = await adminApi.saveArticleDraft(detail.article.id, {
      ...buildPayload(),
      expectedVersion: detail.article.version,
    });
    setSaving(false);
    if (res.status === 409) {
      setConflictMsg(res.error?.message ?? 'Concurrency conflict saving article.');
      return;
    }
    if (!res.ok || !res.data) {
      setError(res.error?.message ?? 'Failed to save article draft.');
      return;
    }
    setNotice(`Saved draft revision (v${res.data.article.version}).`);
    await Promise.all([loadList(), loadDetail(detail.article.id)]);
  };

  const handleSubmitReview = async () => {
    if (!detail) return;
    setError(null);
    setNotice(null);
    const res = await adminApi.submitArticleReview(detail.article.id, {
      expectedVersion: detail.article.version,
      ...(detail.currentRevision ? { revisionId: detail.currentRevision.id } : {}),
    });
    if (res.status === 409) {
      setConflictMsg(res.error?.message ?? 'Concurrency conflict.');
      return;
    }
    if (!res.ok) {
      setError(res.error?.message ?? 'Failed to submit article for review.');
      return;
    }
    setNotice('Article submitted for Owner editorial review.');
    await Promise.all([loadList(), loadDetail(detail.article.id)]);
  };

  const handleWorkflowConfirm = async (reason?: string) => {
    if (!detail || !actionModal) return;
    const revId = detail.currentRevision?.id;
    setActionBusy(true);
    setError(null);
    setNotice(null);

    let res;
    if (actionModal === 'approve' && revId) {
      res = await adminApi.approveArticle(detail.article.id, {
        revisionId: revId,
        expectedVersion: detail.article.version,
      });
    } else if (actionModal === 'reject' && revId) {
      res = await adminApi.rejectArticle(detail.article.id, {
        revisionId: revId,
        expectedVersion: detail.article.version,
        reason: reason ?? 'Needs editorial revision',
      });
    } else if (actionModal === 'publish' && revId) {
      res = await adminApi.publishArticle(detail.article.id, {
        revisionId: revId,
        expectedVersion: detail.article.version,
      });
    } else if (actionModal === 'unpublish') {
      res = await adminApi.unpublishArticle(detail.article.id, {
        expectedVersion: detail.article.version,
      });
    } else if (actionModal === 'archive') {
      res = await adminApi.archiveArticle(detail.article.id, {
        expectedVersion: detail.article.version,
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
      setError(res.error?.message ?? `Failed to ${actionModal} article.`);
      return;
    }
    setNotice(`Article ${actionModal} action completed.`);
    await Promise.all([loadList(), loadDetail(detail.article.id)]);
  };

  const handleRestore = async (revNumber: number) => {
    if (!detail) return;
    const res = await adminApi.restoreArticleRevision(detail.article.id, revNumber, {
      expectedVersion: detail.article.version,
    });
    if (res.status === 409) {
      setConflictMsg(res.error?.message ?? 'Version conflict.');
      return;
    }
    if (!res.ok) {
      setError(res.error?.message ?? 'Failed to restore revision.');
      return;
    }
    setNotice(`Restored revision #${revNumber} into a new draft.`);
    await Promise.all([loadList(), loadDetail(detail.article.id)]);
  };

  const selectedMediaObj = approvedImages.find((m) => m.id === mediaAssetId) ?? null;

  const renderFormFields = (isCreate: boolean) => (
    <div className="space-y-4">
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        {isCreate ? (
          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
              Slug (lowercase letters, numbers, hyphens)
            </label>
            <input
              type="text"
              value={slug}
              onChange={(e) => setSlug(e.target.value)}
              placeholder="e.g. cloudflare-d1-architecture"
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
              value={`/blog/${slug}`}
              className="mt-1.5 w-full rounded-lg border border-slate-200 bg-slate-100 px-3 py-2 font-mono text-xs text-slate-600 dark:border-slate-700 dark:bg-slate-800/70 dark:text-slate-300"
            />
          </div>
        )}

        <div>
          <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
            Category
          </label>
          <select
            aria-label="Article Category"
            value={category}
            onChange={(e) => setCategory(e.target.value)}
            className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-[#071426]"
          >
            {ARTICLE_CATEGORIES.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>
        </div>

        <div className="sm:col-span-2">
          <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
            Article Title (5–180 chars)
          </label>
          <input
            type="text"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="Engineering article title..."
            className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-[#071426]"
          />
        </div>

        <div>
          <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
            Author Attribution
          </label>
          <select
            aria-label="Author Attribution"
            value={authorAttribution}
            onChange={(e) => setAuthorAttribution(e.target.value)}
            className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-[#071426]"
          >
            {AUTHOR_ATTRIBUTIONS.map((a) => (
              <option key={a} value={a}>
                {a}
              </option>
            ))}
          </select>
        </div>

        <div>
          <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
            Read Time
          </label>
          <input
            type="text"
            value={readTime}
            onChange={(e) => setReadTime(e.target.value)}
            placeholder="5 min read"
            className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-[#071426]"
          />
        </div>

        <div className="sm:col-span-2">
          <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
            Summary (20–500 chars)
          </label>
          <textarea
            rows={2}
            value={summary}
            onChange={(e) => setSummary(e.target.value)}
            placeholder="Concise executive summary of the engineering article..."
            className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-[#071426]"
          />
        </div>
      </div>

      {/* Sections Editor */}
      <div className="rounded-xl border border-slate-200 p-4 dark:border-slate-800">
        <div className="flex items-center justify-between">
          <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-600 dark:text-slate-300">
            Structured Sections ({sections.length}/15)
          </h3>
          <button
            type="button"
            onClick={() =>
              setSections((prev) => [...prev, { heading: 'New Section', body: [''] }])
            }
            className="inline-flex items-center gap-1 text-xs font-medium text-blue-600 hover:underline dark:text-blue-400"
          >
            <Plus className="h-3.5 w-3.5" /> Add Section
          </button>
        </div>

        <div className="mt-3 space-y-4">
          {sections.map((sec, sIdx) => (
            <div
              key={sIdx}
              className="rounded-lg border border-slate-200 bg-slate-50 p-3 dark:border-slate-800 dark:bg-[#071426]"
            >
              <div className="flex items-center gap-2">
                <input
                  type="text"
                  value={sec.heading}
                  onChange={(e) => {
                    const next = [...sections];
                    next[sIdx] = { ...sec, heading: e.target.value };
                    setSections(next);
                  }}
                  placeholder="Section heading..."
                  className="flex-1 rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-semibold dark:border-slate-700 dark:bg-[#0D1E35]"
                />
                {sections.length > 1 && (
                  <button
                    type="button"
                    onClick={() => setSections((prev) => prev.filter((_, i) => i !== sIdx))}
                    className="rounded border border-slate-300 p-1.5 text-slate-500 hover:text-rose-600 dark:border-slate-700"
                    aria-label="Remove section"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>

              <div className="mt-2.5 space-y-2">
                {sec.body.map((para, pIdx) => (
                  <div key={pIdx} className="flex gap-2">
                    <textarea
                      rows={2}
                      value={para}
                      onChange={(e) => {
                        const next = [...sections];
                        const bodyCopy = [...sec.body];
                        bodyCopy[pIdx] = e.target.value;
                        next[sIdx] = { ...sec, body: bodyCopy };
                        setSections(next);
                      }}
                      placeholder="Paragraph text (min 10 chars, plain text — no raw HTML)..."
                      className="flex-1 rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs dark:border-slate-700 dark:bg-[#0D1E35]"
                    />
                    {sec.body.length > 1 && (
                      <button
                        type="button"
                        onClick={() => {
                          const next = [...sections];
                          next[sIdx] = {
                            ...sec,
                            body: sec.body.filter((_, idx) => idx !== pIdx),
                          };
                          setSections(next);
                        }}
                        className="self-start rounded border border-slate-300 p-1.5 text-slate-500 hover:text-rose-600 dark:border-slate-700"
                        aria-label="Remove paragraph"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>
                ))}
                <button
                  type="button"
                  onClick={() => {
                    const next = [...sections];
                    next[sIdx] = { ...sec, body: [...sec.body, ''] };
                    setSections(next);
                  }}
                  className="text-[11px] font-medium text-blue-600 hover:underline dark:text-blue-400"
                >
                  + Add Paragraph
                </button>
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* Media Picker & SEO */}
      <div className="grid grid-cols-1 gap-4 rounded-xl border border-slate-200 p-4 sm:grid-cols-2 dark:border-slate-800">
        <div className="sm:col-span-2">
          <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
            Cover Media Asset (Approved public_cms images only)
          </label>
          <select
            aria-label="Cover Media Asset"
            value={mediaAssetId}
            onChange={(e) => setMediaAssetId(e.target.value)}
            className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-[#071426]"
          >
            <option value="">No cover media attached</option>
            {approvedImages.map((img) => (
              <option key={img.id} value={img.id}>
                {img.originalFilenameSanitized} ({img.category}) — {img.id}
              </option>
            ))}
          </select>
          {selectedMediaObj?.publicDeliveryUrl && (
            <p className="mt-1 font-mono text-[11px] text-slate-500">
              Delivery path: {selectedMediaObj.publicDeliveryUrl}
            </p>
          )}
        </div>

        <div>
          <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
            SEO Title (5–160 chars)
          </label>
          <input
            type="text"
            value={seoTitle}
            onChange={(e) => setSeoTitle(e.target.value)}
            placeholder="SEO meta title..."
            className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-[#071426]"
          />
        </div>

        <div>
          <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
            Related Article Slugs (comma-separated)
          </label>
          <input
            type="text"
            value={relatedSlugsStr}
            onChange={(e) => setRelatedSlugsStr(e.target.value)}
            placeholder="slug-one, slug-two"
            className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-xs dark:border-slate-700 dark:bg-[#071426]"
          />
        </div>

        <div className="sm:col-span-2">
          <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
            SEO Description (20–320 chars)
          </label>
          <textarea
            rows={2}
            value={seoDescription}
            onChange={(e) => setSeoDescription(e.target.value)}
            placeholder="Search meta description..."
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

        <div>
          <input
            type="text"
            value={changeSummary}
            onChange={(e) => setChangeSummary(e.target.value)}
            placeholder="Change summary (3–300 chars)..."
            aria-label="Change Summary"
            className="w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs dark:border-slate-700 dark:bg-[#071426]"
          />
        </div>
      </div>
    </div>
  );

  return (
    <div className="space-y-5">
      {/* Header Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-[#0D1E35]">
        <div className="flex flex-wrap items-center gap-2.5">
          <select
            aria-label="Filter articles by status"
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
            onClick={openNewArticleForm}
            className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-3.5 py-2 text-xs font-medium text-white hover:bg-blue-700"
          >
            <FilePlus className="h-3.5 w-3.5" />
            New Article Draft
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
        {/* Articles List */}
        <div className="rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-[#0D1E35] xl:col-span-4">
          <div className="border-b border-slate-200 px-4 py-3 text-sm font-semibold dark:border-slate-800">
            Articles ({items.length})
          </div>
          {items.length === 0 ? (
            <p className="p-6 text-center text-xs text-slate-500">
              No CMS articles found. Create an editorial draft to begin.
            </p>
          ) : (
            <ul className="divide-y divide-slate-200 dark:divide-slate-800">
              {items.map((row) => (
                <li key={row.article.id}>
                  <button
                    type="button"
                    onClick={() => setSelectedId(row.article.id)}
                    className={`flex w-full items-start justify-between gap-3 px-4 py-3 text-left ${
                      selectedId === row.article.id
                        ? 'bg-blue-50 dark:bg-[#112642]'
                        : 'hover:bg-slate-50 dark:hover:bg-[#112642]/50'
                    }`}
                  >
                    <div className="min-w-0">
                      <p className="truncate text-sm font-medium">
                        {row.currentRevision?.title ?? row.article.slug}
                      </p>
                      <p className="mt-0.5 truncate font-mono text-[11px] text-slate-500">
                        /blog/{row.article.slug}
                      </p>
                    </div>
                    <StatusBadge value={row.article.status} />
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>

        {/* Editor Detail */}
        <div className="space-y-5 xl:col-span-8">
          {conflictMsg && detail && (
            <ConflictBanner
              message={conflictMsg}
              onReload={() => void loadDetail(detail.article.id)}
              reloading={loadingDetail}
            />
          )}

          {!selectedId ? (
            <div className="rounded-xl border border-slate-200 bg-white p-10 text-center text-sm text-slate-500 dark:border-slate-800 dark:bg-[#0D1E35]">
              Select an article on the left or click &ldquo;New Article Draft&rdquo;.
            </div>
          ) : loadingDetail || !detail ? (
            <div className="rounded-xl border border-slate-200 bg-white p-10 text-center text-sm text-slate-500 dark:border-slate-800 dark:bg-[#0D1E35]">
              Loading article...
            </div>
          ) : (
            <>
              <div className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-[#0D1E35]">
                <div className="mb-4 flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 pb-4 dark:border-slate-800">
                  <div className="flex flex-wrap items-center gap-2">
                    <StatusBadge value={detail.article.status} />
                    {detail.currentRevision && (
                      <StatusBadge value={detail.currentRevision.reviewStatus} />
                    )}
                    <span className="font-mono text-xs text-slate-500 tabular-nums">
                      v{detail.article.version}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => setPreviewOpen(true)}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium hover:bg-slate-50 dark:border-slate-700 dark:bg-[#071426]"
                  >
                    <Eye className="h-3.5 w-3.5" />
                    Draft Preview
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
                        {saving ? 'Saving...' : 'Save Article Draft'}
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
                          <Send className="h-3.5 w-3.5" />
                          Submit for Review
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
                          Publish Article
                        </button>
                      )}

                      {detail.article.status === 'published' && (
                        <button
                          type="button"
                          onClick={() => setActionModal('unpublish')}
                          className="rounded-lg border border-amber-500 px-3 py-2 text-xs font-medium text-amber-800 dark:text-amber-300"
                        >
                          Unpublish
                        </button>
                      )}

                      {detail.article.status !== 'archived' && (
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

      {/* Create New Article Modal */}
      {createOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-xs"
          role="dialog"
          aria-modal="true"
          aria-label="Create new article draft"
        >
          <div className="flex max-h-[90vh] w-full max-w-3xl flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl dark:border-slate-800 dark:bg-[#0D1E35]">
            <div className="flex items-center justify-between border-b border-slate-200 px-6 py-4 dark:border-slate-800">
              <h2 className="text-base font-bold">New Editorial Article Draft</h2>
              <button
                type="button"
                onClick={() => setCreateOpen(false)}
                className="rounded p-1 text-slate-500 hover:bg-slate-100"
                aria-label="Close create dialog"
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
                {creating ? 'Creating...' : 'Create Draft'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Authenticated Draft Preview Modal (Safe React JSX — never writes public routes) */}
      {previewOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-xs"
          role="dialog"
          aria-modal="true"
          aria-label="Authenticated article draft preview"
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
            <article className="flex-1 space-y-5 overflow-y-auto p-6">
              <div>
                <span className="rounded bg-blue-50 px-2 py-0.5 text-xs font-medium text-blue-700 dark:bg-blue-950/60 dark:text-blue-300">
                  {category}
                </span>
                <h2 className="mt-2 text-2xl font-bold tracking-tight">{title || 'Untitled Draft'}</h2>
                <p className="mt-1 text-xs text-slate-500">
                  By {authorAttribution} · {readTime} · /blog/{slug}
                </p>
              </div>
              <p className="rounded-lg border border-slate-200 bg-slate-50 p-3.5 text-sm italic text-slate-700 dark:border-slate-800 dark:bg-[#071426] dark:text-slate-300">
                {summary}
              </p>
              {sections.map((sec, idx) => (
                <section key={idx} className="space-y-2">
                  <h3 className="text-lg font-semibold">{sec.heading}</h3>
                  {sec.body.map((p, pIdx) => (
                    <p key={pIdx} className="text-sm leading-relaxed text-slate-700 dark:text-slate-300">
                      {p}
                    </p>
                  ))}
                </section>
              ))}
            </article>
          </div>
        </div>
      )}

      <ConfirmDialog
        open={actionModal === 'approve'}
        title="Approve Article Revision"
        description={`Approve revision #${detail?.currentRevision?.revisionNumber ?? ''} of "${title}"?`}
        confirmLabel="Approve Revision"
        busy={actionBusy}
        onCancel={() => setActionModal(null)}
        onConfirm={() => void handleWorkflowConfirm()}
      />
      <ConfirmDialog
        open={actionModal === 'reject'}
        title="Reject Article Revision"
        description="Return this article revision to draft status with editorial feedback."
        confirmLabel="Reject Revision"
        variant="danger"
        requireReason={true}
        reasonLabel="Editorial Rejection Reason"
        reasonMinLength={4}
        busy={actionBusy}
        onCancel={() => setActionModal(null)}
        onConfirm={(r) => void handleWorkflowConfirm(r)}
      />
      <ConfirmDialog
        open={actionModal === 'publish'}
        title="Publish Article to Public CMS"
        description={`Publish "${title}" at /blog/${slug}?`}
        confirmLabel="Publish Article"
        variant="warning"
        busy={actionBusy}
        onCancel={() => setActionModal(null)}
        onConfirm={() => void handleWorkflowConfirm()}
      />
      <ConfirmDialog
        open={actionModal === 'unpublish'}
        title="Unpublish Article"
        description={`Remove "${title}" from public API responses immediately?`}
        confirmLabel="Unpublish"
        variant="warning"
        busy={actionBusy}
        onCancel={() => setActionModal(null)}
        onConfirm={() => void handleWorkflowConfirm()}
      />
      <ConfirmDialog
        open={actionModal === 'archive'}
        title="Archive Article"
        description={`Archive "${title}"? Archived articles remain in audit history and cannot be publicly served.`}
        confirmLabel="Archive"
        variant="danger"
        busy={actionBusy}
        onCancel={() => setActionModal(null)}
        onConfirm={() => void handleWorkflowConfirm()}
      />
    </div>
  );
}
