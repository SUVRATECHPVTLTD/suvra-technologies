import { useCallback, useEffect, useState } from 'react';
import {
  Check,
  Download,
  HardDrive,
  Lock,
  RefreshCw,
  ShieldAlert,
  Trash2,
  Upload,
  Wrench,
  X,
} from 'lucide-react';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { ConflictBanner } from '../components/ConflictBanner';
import { StatusBadge } from '../components/StatusBadge';
import { MEDIA_PRIVATE_CATEGORIES, MEDIA_PUBLIC_CATEGORIES } from '../config/site';
import { adminApi } from '../lib/apiClient';
import { useAuth } from '../lib/authContext';
import { computeSha256Hex, formatBytes, formatShortDate } from '../lib/format';
import type {
  AdminMediaAsset,
  MediaReconciliationReport,
  StorageBucketCounter,
} from '../types/admin';

export function MediaPage() {
  const { isOwner, can, securityContext } = useAuth();
  const [bucketScope, setBucketScope] = useState<'public_cms' | 'private_attachments'>('public_cms');
  const [statusFilter, setStatusFilter] = useState('');
  const [assets, setAssets] = useState<AdminMediaAsset[]>([]);
  const [counters, setCounters] = useState<StorageBucketCounter[]>([]);
  const [selected, setSelected] = useState<AdminMediaAsset | null>(null);

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [conflictMsg, setConflictMsg] = useState<string | null>(null);

  // Upload Wizard State
  const [uploadOpen, setUploadOpen] = useState(false);
  const [uploadScope, setUploadScope] = useState<'public_cms' | 'private_attachments'>('public_cms');
  const [uploadCategory, setUploadCategory] = useState<string>(MEDIA_PUBLIC_CATEGORIES[0]);
  const [uploadFile, setUploadFile] = useState<File | null>(null);
  const [uploadAltText, setUploadAltText] = useState('');
  const [uploadCaption, setUploadCaption] = useState('');
  const [uploadLegalHold, setUploadLegalHold] = useState(false);
  const [uploadStepMsg, setUploadStepMsg] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);

  // Metadata Edit State
  const [editAltText, setEditAltText] = useState('');
  const [editCaption, setEditCaption] = useState('');
  const [editLegalHold, setEditLegalHold] = useState(false);
  const [savingMeta, setSavingMeta] = useState(false);

  // Reconciliation & Modals
  const [reconcileReport, setReconcileReport] = useState<MediaReconciliationReport | null>(null);
  const [commitReconcileOpen, setCommitReconcileOpen] = useState(false);
  const [actionModal, setActionModal] = useState<null | 'approve' | 'withdraw' | 'delete'>(null);
  const [actionBusy, setActionBusy] = useState(false);

  useEffect(() => {
    if (!isOwner && bucketScope === 'private_attachments') {
      setBucketScope('public_cms');
    }
  }, [isOwner, bucketScope]);

  const loadMedia = useCallback(async () => {
    setLoading(true);
    setError(null);
    const res = await adminApi.listMedia({
      bucketScope,
      ...(statusFilter ? { lifecycleStatus: statusFilter } : {}),
      limit: 50,
    });
    setLoading(false);
    if (!res.ok || !res.data) {
      setError(res.error?.message ?? 'Failed to load media library.');
      return;
    }
    setAssets(res.data.items);
    setCounters(res.data.storageCounters);
  }, [bucketScope, statusFilter]);

  useEffect(() => {
    void loadMedia();
  }, [loadMedia]);

  const selectAsset = (asset: AdminMediaAsset) => {
    setSelected(asset);
    setConflictMsg(null);
    setEditAltText(asset.altText ?? '');
    setEditCaption(asset.caption ?? '');
    setEditLegalHold(asset.legalHold);
  };

  const openUploadModal = () => {
    const scope = bucketScope === 'private_attachments' && isOwner ? 'private_attachments' : 'public_cms';
    setUploadScope(scope);
    setUploadCategory(
      scope === 'private_attachments' ? MEDIA_PRIVATE_CATEGORIES[0] : MEDIA_PUBLIC_CATEGORIES[0]
    );
    setUploadFile(null);
    setUploadAltText('');
    setUploadCaption('');
    setUploadLegalHold(false);
    setUploadStepMsg(null);
    setError(null);
    setUploadOpen(true);
  };

  const handleUploadSubmit = async () => {
    if (!uploadFile) {
      setError('Select a PNG, JPEG, WebP, or PDF file to upload.');
      return;
    }
    if (uploadFile.size < 1024) {
      setError('Backend requires uploaded media files to be at least 1,024 bytes.');
      return;
    }

    setUploading(true);
    setError(null);
    setNotice(null);
    setConflictMsg(null);

    try {
      setUploadStepMsg('Step 1/3: Computing SHA-256 & initiating quarantine session...');
      const buffer = await uploadFile.arrayBuffer();
      const sha256Hex = await computeSha256Hex(buffer);

      const initRes = await adminApi.initiateMediaUpload({
        bucketScope: uploadScope,
        category: uploadCategory,
        originalFilename: uploadFile.name,
        declaredMimeType: uploadFile.type || 'application/octet-stream',
        declaredMaxBytes: uploadFile.size,
        ...(uploadAltText.trim() ? { altText: uploadAltText.trim() } : {}),
        ...(uploadCaption.trim() ? { caption: uploadCaption.trim() } : {}),
        legalHold: uploadLegalHold,
      });

      if (!initRes.ok || !initRes.data) {
        setError(initRes.error?.message ?? 'Failed to initiate upload session.');
        setUploading(false);
        setUploadStepMsg(null);
        return;
      }

      setUploadStepMsg('Step 2/3: Uploading binary payload to R2 quarantine key...');
      const putRes = await adminApi.uploadMediaBinary({
        uploadId: initRes.data.uploadId,
        uploadToken: initRes.data.uploadToken,
        sha256Hex,
        contentType: uploadFile.type || 'application/octet-stream',
        bytes: buffer,
      });

      if (!putRes.ok) {
        setError(putRes.error?.message ?? 'Binary quarantine upload failed.');
        setUploading(false);
        setUploadStepMsg(null);
        return;
      }

      setUploadStepMsg('Step 3/3: Validating magic bytes & promoting to validated key...');
      const completeRes = await adminApi.completeMediaUpload(initRes.data.uploadId);
      if (!completeRes.ok || !completeRes.data) {
        setError(completeRes.error?.message ?? 'Failed to complete media upload.');
        setUploading(false);
        setUploadStepMsg(null);
        return;
      }

      setUploadOpen(false);
      setNotice(
        `Uploaded & validated "${completeRes.data.asset.originalFilenameSanitized}" (${completeRes.data.asset.id}).`
      );
      await loadMedia();
      selectAsset(completeRes.data.asset);
    } finally {
      setUploading(false);
      setUploadStepMsg(null);
    }
  };

  const handleSaveMetadata = async () => {
    if (!selected) return;
    setSavingMeta(true);
    setError(null);
    setNotice(null);
    setConflictMsg(null);
    const res = await adminApi.updateMediaMetadata(selected.id, {
      expectedVersion: selected.version,
      altText: editAltText.trim() ? editAltText.trim() : null,
      caption: editCaption.trim() ? editCaption.trim() : null,
      legalHold: editLegalHold,
    });
    setSavingMeta(false);
    if (res.status === 409) {
      setConflictMsg(res.error?.message ?? 'Version conflict.');
      return;
    }
    if (!res.ok || !res.data) {
      setError(res.error?.message ?? 'Failed to update media metadata.');
      return;
    }
    setSelected(res.data.asset);
    setNotice('Media metadata updated.');
    await loadMedia();
  };

  const handleSubmitReview = async () => {
    if (!selected) return;
    const res = await adminApi.submitMediaReview(selected.id, selected.version);
    if (!res.ok || !res.data) {
      setError(res.error?.message ?? 'Failed to submit media for review.');
      return;
    }
    setSelected(res.data.asset);
    setNotice('Submitted asset for Owner approval.');
    await loadMedia();
  };

  const handleConfirmAction = async (reason?: string) => {
    if (!selected || !actionModal) return;
    setActionBusy(true);
    setError(null);
    setNotice(null);

    let res;
    if (actionModal === 'approve') {
      res = await adminApi.approveMedia(selected.id, selected.version);
    } else if (actionModal === 'withdraw') {
      res = await adminApi.withdrawMedia(
        selected.id,
        selected.version,
        reason ?? 'Withdrawn by Owner'
      );
    } else {
      res = await adminApi.deleteMedia(selected.id, selected.version);
    }

    setActionBusy(false);
    setActionModal(null);

    if (res.status === 409) {
      setConflictMsg(res.error?.message ?? 'Concurrency conflict.');
      return;
    }
    if (!res.ok || !res.data) {
      setError(res.error?.message ?? `Failed to ${actionModal} media asset.`);
      return;
    }
    setSelected(res.data.asset);
    setNotice(`Media asset ${actionModal} action completed.`);
    await loadMedia();
  };

  const handleAuthorizedDownload = async (asset: AdminMediaAsset) => {
    setError(null);
    const res = await adminApi.downloadAuthorizedMediaBlob(
      asset.id,
      asset.originalFilenameSanitized
    );
    if (!res.ok || !res.data) {
      setError(res.error?.message ?? 'Authorized download failed.');
      return;
    }
    const blobUrl = URL.createObjectURL(res.data.blob);
    const a = document.createElement('a');
    a.href = blobUrl;
    a.download = res.data.filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(blobUrl), 1000);
  };

  const handleReconcile = async (dryRun: boolean) => {
    setError(null);
    const res = await adminApi.reconcileMedia(dryRun);
    setCommitReconcileOpen(false);
    if (!res.ok || !res.data) {
      setError(res.error?.message ?? 'Storage reconciliation failed.');
      return;
    }
    setReconcileReport(res.data);
    setNotice(
      dryRun
        ? 'Storage reconciliation dry-run inspection completed.'
        : 'Storage reconciliation adjustments committed.'
    );
    await loadMedia();
  };

  const activeCounter = counters.find((c) => c.bucketScope === bucketScope);
  const maxBytes =
    activeCounter?.maxBucketBytes ??
    (bucketScope === 'private_attachments'
      ? securityContext?.limits?.maxPrivateAttachmentsBucketBytes ?? 262_144_000
      : securityContext?.limits?.maxPublicMediaBucketBytes ?? 104_857_600);
  const usedBytes = (activeCounter?.activeBytes ?? 0) + (activeCounter?.reservedBytes ?? 0);
  const quotaPct = maxBytes > 0 ? Math.min(100, Math.round((usedBytes / maxBytes) * 100)) : 0;

  return (
    <div className="space-y-5">
      {/* Scope Tabs + Actions */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-[#0D1E35]">
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => {
              setBucketScope('public_cms');
              setSelected(null);
            }}
            className={`rounded-lg px-3.5 py-2 text-xs font-semibold ${
              bucketScope === 'public_cms'
                ? 'bg-blue-600 text-white'
                : 'border border-slate-300 bg-white text-slate-700 dark:border-slate-700 dark:bg-[#071426] dark:text-slate-300'
            }`}
          >
            Public CMS Media
          </button>

          {isOwner && can('media:private_read') && (
            <button
              type="button"
              onClick={() => {
                setBucketScope('private_attachments');
                setSelected(null);
              }}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-2 text-xs font-semibold ${
                bucketScope === 'private_attachments'
                  ? 'bg-blue-600 text-white'
                  : 'border border-slate-300 bg-white text-slate-700 dark:border-slate-700 dark:bg-[#071426] dark:text-slate-300'
              }`}
            >
              <Lock className="h-3.5 w-3.5" />
              Private Attachments (Owner)
            </button>
          )}

          <select
            aria-label="Filter media lifecycle status"
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-[#071426]"
          >
            <option value="">All Statuses</option>
            {['validated', 'in_review', 'approved', 'withdrawn', 'deleted'].map((st) => (
              <option key={st} value={st}>
                {st.replace(/_/g, ' ')}
              </option>
            ))}
          </select>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => void loadMedia()}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium dark:border-slate-700 dark:bg-[#071426]"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </button>

          {isOwner && can('media:reconcile') && (
            <button
              type="button"
              onClick={() => void handleReconcile(true)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium dark:border-slate-700 dark:bg-[#071426]"
            >
              <Wrench className="h-3.5 w-3.5" />
              Reconcile (Dry Run)
            </button>
          )}

          {can('media:upload') && (
            <button
              type="button"
              onClick={openUploadModal}
              className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-3.5 py-2 text-xs font-medium text-white hover:bg-blue-700"
            >
              <Upload className="h-3.5 w-3.5" />
              Quarantine Upload
            </button>
          )}
        </div>
      </div>

      {/* Quota Banner */}
      <div className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-[#0D1E35]">
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="flex items-center gap-2 font-semibold">
            <HardDrive className="h-4 w-4 text-blue-600" />
            <span>
              Bucket Quota ({bucketScope.replace(/_/g, ' ')})
            </span>
          </div>
          <span className="tabular-nums text-slate-600 dark:text-slate-300">
            Active: {formatBytes(activeCounter?.activeBytes)} · Reserved:{' '}
            {formatBytes(activeCounter?.reservedBytes)} / Ceiling: {formatBytes(maxBytes)} (
            {quotaPct}%)
          </span>
        </div>
        <div className="mt-2 h-2 w-full overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800">
          <div className="h-full rounded-full bg-blue-600" style={{ width: `${quotaPct}%` }} />
        </div>
      </div>

      {reconcileReport && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-blue-300 bg-blue-50 p-4 text-xs text-blue-950 dark:border-blue-800 dark:bg-blue-950/50 dark:text-blue-200">
          <div>
            <p className="font-semibold">
              Reconciliation Report ({reconcileReport.dryRun ? 'Dry-Run Inspection' : 'Committed'})
            </p>
            <p className="mt-0.5 tabular-nums">
              Expired sessions cleared: {reconcileReport.expiredSessionsCleared} · Orphaned assets
              flagged: {reconcileReport.orphanedAssetsFlagged}
            </p>
          </div>
          {reconcileReport.dryRun && isOwner && (
            <button
              type="button"
              onClick={() => setCommitReconcileOpen(true)}
              className="rounded-lg bg-blue-700 px-3 py-1.5 font-medium text-white hover:bg-blue-800"
            >
              Commit Reconciliation
            </button>
          )}
        </div>
      )}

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
        {/* Media Assets Table */}
        <div className="rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-[#0D1E35] xl:col-span-7">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-slate-200 bg-slate-50 uppercase tracking-wider text-slate-500 dark:border-slate-800 dark:bg-[#071426] dark:text-slate-400">
                <tr>
                  <th className="px-4 py-3 font-semibold">Asset</th>
                  <th className="px-4 py-3 font-semibold">Category / Size</th>
                  <th className="px-4 py-3 font-semibold">Status</th>
                  <th className="px-4 py-3 font-semibold text-right">Inspect</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                {assets.length === 0 ? (
                  <tr>
                    <td colSpan={4} className="px-4 py-10 text-center text-slate-500">
                      No media assets found in this scope.
                    </td>
                  </tr>
                ) : (
                  assets.map((asset) => (
                    <tr
                      key={asset.id}
                      className={
                        selected?.id === asset.id
                          ? 'bg-blue-50 dark:bg-[#112642]'
                          : 'hover:bg-slate-50 dark:hover:bg-[#112642]/50'
                      }
                    >
                      <td className="px-4 py-3">
                        <p className="font-medium text-slate-900 dark:text-slate-100">
                          {asset.originalFilenameSanitized}
                        </p>
                        <p className="mt-0.5 font-mono text-[10px] text-slate-500">{asset.id}</p>
                      </td>
                      <td className="px-4 py-3 tabular-nums">
                        <p>{asset.category.replace(/_/g, ' ')}</p>
                        <p className="text-slate-500">
                          {formatBytes(asset.byteSize)} · {asset.declaredMimeType}
                        </p>
                      </td>
                      <td className="px-4 py-3">
                        <StatusBadge value={asset.lifecycleStatus} />
                        {asset.legalHold && (
                          <span className="ml-1 rounded bg-rose-100 px-1.5 py-0.5 text-[10px] font-semibold text-rose-700 dark:bg-rose-950 dark:text-rose-300">
                            HOLD
                          </span>
                        )}
                      </td>
                      <td className="px-4 py-3 text-right">
                        <button
                          type="button"
                          onClick={() => selectAsset(asset)}
                          className="rounded border border-slate-300 px-2.5 py-1 font-medium hover:bg-slate-100 dark:border-slate-700 dark:hover:bg-slate-800"
                        >
                          Manage
                        </button>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>

        {/* Selected Asset Inspector */}
        <div className="space-y-4 rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-[#0D1E35] xl:col-span-5">
          {conflictMsg && selected && (
            <ConflictBanner message={conflictMsg} onReload={() => void loadMedia()} />
          )}

          {!selected ? (
            <p className="py-12 text-center text-xs text-slate-500">
              Select a media record to inspect SHA-256 checksums, edit metadata, approve, withdraw,
              or trigger authorized download.
            </p>
          ) : (
            <div className="space-y-4">
              <div className="flex items-start justify-between gap-2 border-b border-slate-200 pb-3 dark:border-slate-800">
                <div>
                  <h3 className="text-sm font-bold break-all">
                    {selected.originalFilenameSanitized}
                  </h3>
                  <p className="mt-0.5 font-mono text-[11px] text-slate-500">
                    v{selected.version} · Created {formatShortDate(selected.createdAt)}
                  </p>
                </div>
                <StatusBadge value={selected.lifecycleStatus} />
              </div>

              <div className="space-y-1.5 rounded-lg border border-slate-200 bg-slate-50 p-3 text-[11px] dark:border-slate-800 dark:bg-[#071426]">
                <div>
                  <span className="text-slate-500">SHA-256:</span>{' '}
                  <span className="font-mono break-all">{selected.sha256 ?? '—'}</span>
                </div>
                <div>
                  <span className="text-slate-500">Validation / Screening:</span>{' '}
                  <span>
                    {selected.validationStatus} / {selected.screeningStatus}
                  </span>
                </div>
                <div>
                  <span className="text-slate-500">Object Key:</span>{' '}
                  <span className="font-mono break-all">{selected.objectKey}</span>
                </div>
                {selected.publicDeliveryUrl && (
                  <div>
                    <span className="text-slate-500">Public Path:</span>{' '}
                    <span className="font-mono">{selected.publicDeliveryUrl}</span>
                  </div>
                )}
              </div>

              {/* Metadata Form */}
              <div className="space-y-3">
                <div>
                  <label className="block text-xs font-medium">Alt Text</label>
                  <input
                    type="text"
                    value={editAltText}
                    disabled={!can('media:edit_metadata')}
                    onChange={(e) => setEditAltText(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs disabled:opacity-60 dark:border-slate-700 dark:bg-[#071426]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium">Caption</label>
                  <input
                    type="text"
                    value={editCaption}
                    disabled={!can('media:edit_metadata')}
                    onChange={(e) => setEditCaption(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs disabled:opacity-60 dark:border-slate-700 dark:bg-[#071426]"
                  />
                </div>
                <label className="flex items-center gap-2 text-xs">
                  <input
                    type="checkbox"
                    checked={editLegalHold}
                    disabled={!can('media:edit_metadata')}
                    onChange={(e) => setEditLegalHold(e.target.checked)}
                  />
                  Legal Hold (blocks deletion until released)
                </label>

                {can('media:edit_metadata') && (
                  <button
                    type="button"
                    disabled={savingMeta}
                    onClick={() => void handleSaveMetadata()}
                    className="rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-blue-700 disabled:opacity-50"
                  >
                    {savingMeta ? 'Saving...' : 'Save Metadata'}
                  </button>
                )}
              </div>

              {/* Lifecycle Controls */}
              <div className="flex flex-wrap gap-2 border-t border-slate-200 pt-4 dark:border-slate-800">
                {selected.lifecycleStatus === 'validated' && can('media:submit_review') && (
                  <button
                    type="button"
                    onClick={() => void handleSubmitReview()}
                    className="rounded-lg border border-amber-500 bg-amber-50 px-3 py-1.5 text-xs font-medium text-amber-900 dark:border-amber-700 dark:bg-amber-950/60 dark:text-amber-200"
                  >
                    Submit for Review
                  </button>
                )}

                {isOwner &&
                  (selected.lifecycleStatus === 'in_review' ||
                    selected.lifecycleStatus === 'validated') && (
                    <button
                      type="button"
                      onClick={() => setActionModal('approve')}
                      className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-emerald-700"
                    >
                      <Check className="h-3.5 w-3.5" /> Approve Asset
                    </button>
                  )}

                {isOwner && selected.lifecycleStatus === 'approved' && (
                  <button
                    type="button"
                    onClick={() => setActionModal('withdraw')}
                    className="inline-flex items-center gap-1 rounded-lg border border-amber-500 px-3 py-1.5 text-xs font-medium text-amber-800 dark:text-amber-300"
                  >
                    <ShieldAlert className="h-3.5 w-3.5" /> Withdraw
                  </button>
                )}

                {isOwner && can('media:private_read') && selected.lifecycleStatus !== 'deleted' && (
                  <button
                    type="button"
                    onClick={() => void handleAuthorizedDownload(selected)}
                    className="inline-flex items-center gap-1 rounded-lg border border-blue-500 bg-blue-50 px-3 py-1.5 text-xs font-medium text-blue-800 dark:border-blue-700 dark:bg-blue-950/60 dark:text-blue-200"
                  >
                    <Download className="h-3.5 w-3.5" /> Signed Download
                  </button>
                )}

                {isOwner && selected.lifecycleStatus !== 'deleted' && (
                  <button
                    type="button"
                    onClick={() => setActionModal('delete')}
                    className="inline-flex items-center gap-1 rounded-lg border border-rose-500 px-3 py-1.5 text-xs font-medium text-rose-700 dark:text-rose-300"
                  >
                    <Trash2 className="h-3.5 w-3.5" /> Delete Safely
                  </button>
                )}
              </div>
            </div>
          )}
        </div>
      </div>

      {/* 3-Step Quarantine Upload Modal */}
      {uploadOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-xs"
          role="dialog"
          aria-modal="true"
          aria-label="3-Step Quarantine Media Upload"
        >
          <div className="w-full max-w-lg rounded-2xl border border-slate-200 bg-white p-6 shadow-2xl dark:border-slate-800 dark:bg-[#0D1E35]">
            <div className="flex items-center justify-between border-b border-slate-200 pb-3 dark:border-slate-800">
              <h2 className="text-base font-bold">Quarantine-First Media Upload (3 Steps)</h2>
              <button
                type="button"
                disabled={uploading}
                onClick={() => setUploadOpen(false)}
                className="rounded p-1 text-slate-500"
                aria-label="Close upload dialog"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="mt-4 space-y-3 text-xs">
              <div>
                <label className="block font-medium">Bucket Scope</label>
                <select
                  aria-label="Upload Bucket Scope"
                  value={uploadScope}
                  onChange={(e) => {
                    const next = e.target.value as 'public_cms' | 'private_attachments';
                    setUploadScope(next);
                    setUploadCategory(
                      next === 'private_attachments'
                        ? MEDIA_PRIVATE_CATEGORIES[0]
                        : MEDIA_PUBLIC_CATEGORIES[0]
                    );
                  }}
                  className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 dark:border-slate-700 dark:bg-[#071426]"
                >
                  <option value="public_cms">Public CMS Media (PNG / JPEG / WebP)</option>
                  {isOwner && can('media:private_upload') && (
                    <option value="private_attachments">
                      Private Attachments (Owner-only · PDF / Images)
                    </option>
                  )}
                </select>
              </div>

              <div>
                <label className="block font-medium">Category</label>
                <select
                  aria-label="Upload Media Category"
                  value={uploadCategory}
                  onChange={(e) => setUploadCategory(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 dark:border-slate-700 dark:bg-[#071426]"
                >
                  {(uploadScope === 'private_attachments'
                    ? MEDIA_PRIVATE_CATEGORIES
                    : MEDIA_PUBLIC_CATEGORIES
                  ).map((cat) => (
                    <option key={cat} value={cat}>
                      {cat.replace(/_/g, ' ')}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block font-medium">File (min 1,024 bytes, max 10 MB)</label>
                <input
                  type="file"
                  accept={
                    uploadScope === 'private_attachments'
                      ? '.png,.jpg,.jpeg,.webp,.pdf'
                      : '.png,.jpg,.jpeg,.webp'
                  }
                  onChange={(e) => setUploadFile(e.target.files?.[0] ?? null)}
                  className="mt-1 block w-full rounded-lg border border-slate-300 bg-white p-2 text-xs dark:border-slate-700 dark:bg-[#071426]"
                />
              </div>

              <input
                type="text"
                value={uploadAltText}
                onChange={(e) => setUploadAltText(e.target.value)}
                placeholder="Alt text (optional, recommended for CMS images)"
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 dark:border-slate-700 dark:bg-[#071426]"
              />

              <label className="flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={uploadLegalHold}
                  onChange={(e) => setUploadLegalHold(e.target.checked)}
                />
                Apply Legal Hold immediately
              </label>

              {uploadStepMsg && (
                <p className="rounded-lg border border-blue-200 bg-blue-50 px-3 py-2 font-medium text-blue-800 dark:border-blue-800 dark:bg-blue-950/60 dark:text-blue-200">
                  {uploadStepMsg}
                </p>
              )}
              {error && (
                <p
                  role="alert"
                  className="rounded-lg border border-rose-300 bg-rose-50 px-3 py-2 font-medium text-rose-800 dark:border-rose-800 dark:bg-rose-950/60 dark:text-rose-200"
                >
                  {error}
                </p>
              )}
            </div>

            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                disabled={uploading}
                onClick={() => setUploadOpen(false)}
                className="rounded-lg border border-slate-300 px-4 py-2 text-xs font-medium dark:border-slate-700"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={uploading || !uploadFile}
                onClick={() => void handleUploadSubmit()}
                className="rounded-lg bg-blue-600 px-4 py-2 text-xs font-medium text-white hover:bg-blue-700 disabled:opacity-50"
              >
                {uploading ? 'Uploading...' : 'Upload & Validate'}
              </button>
            </div>
          </div>
        </div>
      )}

      <ConfirmDialog
        open={actionModal === 'approve'}
        title="Approve Media Asset"
        description={`Approve "${selected?.originalFilenameSanitized ?? ''}"? Approved public_cms images can be attached to articles and case studies.`}
        confirmLabel="Approve"
        busy={actionBusy}
        onCancel={() => setActionModal(null)}
        onConfirm={() => void handleConfirmAction()}
      />
      <ConfirmDialog
        open={actionModal === 'withdraw'}
        title="Withdraw Media Asset"
        description={`Withdraw "${selected?.originalFilenameSanitized ?? ''}" from approved public delivery?`}
        confirmLabel="Withdraw Asset"
        variant="warning"
        requireReason={true}
        reasonLabel="Withdrawal Reason"
        reasonMinLength={3}
        busy={actionBusy}
        onCancel={() => setActionModal(null)}
        onConfirm={(r) => void handleConfirmAction(r)}
      />
      <ConfirmDialog
        open={actionModal === 'delete'}
        title="Safely Delete Media Asset"
        description={`Deletes "${selected?.originalFilenameSanitized ?? ''}" from R2 and adjusts quota counters. Blocked automatically if under legal hold or referenced by a published CMS item.`}
        confirmLabel="Delete Asset"
        variant="danger"
        busy={actionBusy}
        onCancel={() => setActionModal(null)}
        onConfirm={() => void handleConfirmAction()}
      />
      <ConfirmDialog
        open={commitReconcileOpen}
        title="Commit Storage Reconciliation"
        description="Commits expired session cleanup and recalculates authoritative D1 storage bucket counters against R2 state."
        confirmLabel="Commit Changes"
        variant="warning"
        onCancel={() => setCommitReconcileOpen(false)}
        onConfirm={() => void handleReconcile(false)}
      />
    </div>
  );
}
