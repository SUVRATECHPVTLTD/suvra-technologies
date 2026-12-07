import { useCallback, useEffect, useState } from 'react';
import { Check, History, IndianRupee, Plus, RefreshCw, RotateCcw, Send, ShieldAlert, Trash2 } from 'lucide-react';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { ConflictBanner } from '../components/ConflictBanner';
import { StatusBadge } from '../components/StatusBadge';
import { BILLING_INTERVALS, PRICING_TYPES, VERIFIED_SERVICES_CATALOG } from '../config/site';
import { adminApi } from '../lib/apiClient';
import { useAuth } from '../lib/authContext';
import { formatINR, formatShortDate, formatUtcAndIst, parseJsonStringArray } from '../lib/format';
import type { AdminPricingConfig, AdminPricingDetail, PricingRevision } from '../types/admin';

function getServiceTitle(serviceId: string): string {
  return VERIFIED_SERVICES_CATALOG.find((s) => s.slug === serviceId)?.title ?? serviceId;
}

export function PricingPage() {
  const { isOwner, can, securityContext } = useAuth();
  const [items, setItems] = useState<AdminPricingConfig[]>([]);
  const [selectedId, setSelectedId] = useState<string>('website-development');
  const [detail, setDetail] = useState<AdminPricingDetail | null>(null);
  const [revisions, setRevisions] = useState<PricingRevision[]>([]);
  const [loadingList, setLoadingList] = useState(true);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [conflictMsg, setConflictMsg] = useState<string | null>(null);

  // Draft Editor Form State
  const [pricingType, setPricingType] = useState('custom_quotation');
  const [startingPriceStr, setStartingPriceStr] = useState('');
  const [billingInterval, setBillingInterval] = useState('custom');
  const [estimatedDuration, setEstimatedDuration] = useState('');
  const [deliverables, setDeliverables] = useState<string[]>([]);
  const [exclusions, setExclusions] = useState<string[]>([]);
  const [changeSummary, setChangeSummary] = useState('Updated INR pricing structure');
  const [saving, setSaving] = useState(false);

  // Modals
  const [actionModal, setActionModal] = useState<
    null | 'approve' | 'reject' | 'publish' | 'unpublish'
  >(null);
  const [actionBusy, setActionBusy] = useState(false);

  const loadList = useCallback(async () => {
    setLoadingList(true);
    const res = await adminApi.listPricing();
    setLoadingList(false);
    if (!res.ok || !res.data) {
      setError(res.error?.message ?? 'Failed to load pricing catalog.');
      return;
    }
    setItems(res.data.items);
  }, []);

  const populateFormFromDetail = (d: AdminPricingDetail) => {
    const rev = d.currentDraftRevision ?? d.publishedRevision;
    const pType = rev?.pricingType ?? d.config.pricingType;
    const price = rev ? rev.startingPrice : d.config.startingPrice;
    const interval = rev?.billingInterval ?? d.config.billingInterval;
    const duration = rev ? rev.estimatedDuration : d.config.estimatedDuration;
    const delivs = parseJsonStringArray(
      rev?.includedDeliverablesJson ?? d.config.includedDeliverablesJson
    );
    const excls = parseJsonStringArray(rev?.exclusionsJson ?? d.config.exclusionsJson);

    setPricingType(pType);
    setStartingPriceStr(price !== null && price !== undefined ? String(price) : '');
    setBillingInterval(interval);
    setEstimatedDuration(duration ?? '');
    setDeliverables(delivs);
    setExclusions(excls);
    setChangeSummary('Updated INR service pricing draft');
  };

  const loadDetail = useCallback(async (serviceId: string) => {
    setLoadingDetail(true);
    setError(null);
    setConflictMsg(null);
    const [detailRes, revRes] = await Promise.all([
      adminApi.getPricing(serviceId),
      adminApi.listPricingRevisions(serviceId),
    ]);
    setLoadingDetail(false);
    if (!detailRes.ok || !detailRes.data) {
      setError(detailRes.error?.message ?? 'Failed to load pricing details.');
      return;
    }
    setDetail(detailRes.data);
    populateFormFromDetail(detailRes.data);
    if (revRes.ok && revRes.data) {
      setRevisions(revRes.data.items);
    } else {
      setRevisions([]);
    }
  }, []);

  useEffect(() => {
    void loadList();
  }, [loadList]);

  useEffect(() => {
    if (selectedId) {
      void loadDetail(selectedId);
    }
  }, [selectedId, loadDetail]);

  const handlePricingTypeChange = (nextType: string) => {
    setPricingType(nextType);
    if (nextType === 'monthly_retainer') {
      setBillingInterval('monthly');
    } else if (nextType === 'annual_maintenance') {
      setBillingInterval('annual');
    } else if (nextType === 'starting_price' || nextType === 'fixed_project') {
      if (billingInterval === 'monthly' || billingInterval === 'annual') {
        setBillingInterval('one_time');
      }
    } else if (nextType === 'custom_quotation' || nextType === 'unpublished') {
      setStartingPriceStr('');
    }
  };

  const handleSaveDraft = async () => {
    if (!detail) return;
    setError(null);
    setNotice(null);
    setConflictMsg(null);

    const isCustomOrUnpub = pricingType === 'custom_quotation' || pricingType === 'unpublished';
    let parsedPrice: number | null = null;
    if (!isCustomOrUnpub) {
      const cleaned = startingPriceStr.replace(/[₹,\s]/g, '');
      if (!/^\d+$/.test(cleaned)) {
        setError('Numeric pricing types require a valid whole-rupee INR integer.');
        return;
      }
      parsedPrice = Number.parseInt(cleaned, 10);
      if (parsedPrice < 1 || parsedPrice > 100_000_000) {
        setError('INR amount must be between ₹1 and ₹10,00,00,000.');
        return;
      }
    }

    setSaving(true);
    const res = await adminApi.savePricingDraft(detail.config.serviceId, {
      pricingType,
      startingPrice: parsedPrice,
      currency: 'INR',
      locale: 'en-IN',
      billingInterval,
      estimatedDuration: estimatedDuration.trim() ? estimatedDuration.trim() : null,
      includedDeliverables: deliverables.map((d) => d.trim()).filter(Boolean),
      exclusions: exclusions.map((e) => e.trim()).filter(Boolean),
      changeSummary: changeSummary.trim() || 'Updated INR pricing draft',
      expectedVersion: detail.config.version,
    });
    setSaving(false);

    if (res.status === 409) {
      setConflictMsg(res.error?.message ?? 'Version conflict saving pricing draft.');
      return;
    }
    if (!res.ok || !res.data) {
      setError(res.error?.message ?? 'Failed to save pricing draft.');
      return;
    }

    setDetail(res.data);
    populateFormFromDetail(res.data);
    setNotice(`Saved draft revision (v${res.data.config.version}).`);
    await Promise.all([loadList(), loadDetail(detail.config.serviceId)]);
  };

  const handleSubmitReview = async () => {
    if (!detail) return;
    setError(null);
    setNotice(null);
    const res = await adminApi.submitPricingReview(detail.config.serviceId, {
      expectedVersion: detail.config.version,
      ...(detail.currentDraftRevision ? { revisionId: detail.currentDraftRevision.id } : {}),
    });
    if (res.status === 409) {
      setConflictMsg(res.error?.message ?? 'Concurrency conflict.');
      return;
    }
    if (!res.ok || !res.data) {
      setError(res.error?.message ?? 'Failed to submit pricing revision for review.');
      return;
    }
    setNotice('Submitted revision for Owner review.');
    await Promise.all([loadList(), loadDetail(detail.config.serviceId)]);
  };

  const handleConfirmAction = async (reason?: string) => {
    if (!detail || !actionModal) return;
    const revId = detail.currentDraftRevision?.id;
    setActionBusy(true);
    setError(null);
    setNotice(null);

    let res;
    if (actionModal === 'approve' && revId) {
      res = await adminApi.approvePricing(detail.config.serviceId, {
        revisionId: revId,
        expectedVersion: detail.config.version,
        ...(reason ? { approvalNote: reason } : {}),
      });
    } else if (actionModal === 'reject' && revId) {
      res = await adminApi.rejectPricing(detail.config.serviceId, {
        revisionId: revId,
        expectedVersion: detail.config.version,
        reason: reason ?? 'Returned for pricing revision',
      });
    } else if (actionModal === 'publish' && revId) {
      res = await adminApi.publishPricing(detail.config.serviceId, {
        revisionId: revId,
        expectedVersion: detail.config.version,
      });
    } else if (actionModal === 'unpublish') {
      res = await adminApi.unpublishPricing(detail.config.serviceId, {
        expectedVersion: detail.config.version,
        ...(reason ? { reason } : {}),
      });
    }

    setActionBusy(false);
    setActionModal(null);

    if (!res) return;
    if (res.status === 409) {
      setConflictMsg(res.error?.message ?? 'Concurrency conflict.');
      return;
    }
    if (!res.ok) {
      setError(res.error?.message ?? 'Pricing workflow action failed.');
      return;
    }
    setNotice(`Pricing workflow action "${actionModal}" completed.`);
    await Promise.all([loadList(), loadDetail(detail.config.serviceId)]);
  };

  const handleRestore = async (revisionNumber: number) => {
    if (!detail) return;
    setError(null);
    setNotice(null);
    const res = await adminApi.restorePricingRevision(detail.config.serviceId, revisionNumber, {
      expectedVersion: detail.config.version,
    });
    if (res.status === 409) {
      setConflictMsg(res.error?.message ?? 'Version conflict restoring revision.');
      return;
    }
    if (!res.ok) {
      setError(res.error?.message ?? 'Failed to restore revision.');
      return;
    }
    setNotice(
      `Restored revision #${revisionNumber} into a new unpublished draft (v${res.data?.config.version ?? ''}).`
    );
    await Promise.all([loadList(), loadDetail(detail.config.serviceId)]);
  };

  const pubGateEnabled = securityContext?.runtimeFlags?.enablePricingPublication;
  const activeDraft = detail?.currentDraftRevision;

  return (
    <div className="space-y-5">
      {pubGateEnabled === false && (
        <div className="flex items-start gap-2.5 rounded-xl border border-amber-300 bg-amber-50 p-4 text-xs text-amber-950 dark:border-amber-800 dark:bg-amber-950/50 dark:text-amber-200">
          <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-amber-700 dark:text-amber-400" />
          <div>
            <p className="font-semibold">
              Runtime Pricing Publication Gate (ENABLE_PRICING_PUBLICATION) is currently disabled
            </p>
            <p className="mt-0.5">
              Draft editing, review submission, and Owner approval operate normally. Public live
              publishing requires leadership approval and ENABLE_PRICING_PUBLICATION=true in Worker
              config. All prices remain strictly formatted in Indian Rupees (INR / ₹).
            </p>
          </div>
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
        {/* Left: 14 Services Selector */}
        <div className="rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-[#0D1E35] xl:col-span-4">
          <div className="flex items-center justify-between border-b border-slate-200 px-4 py-3 dark:border-slate-800">
            <h2 className="text-sm font-semibold">14 Verified Services (INR)</h2>
            <button
              type="button"
              onClick={() => void loadList()}
              className="rounded p-1 text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
              aria-label="Refresh services pricing list"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loadingList ? 'animate-spin' : ''}`} />
            </button>
          </div>
          <ul className="divide-y divide-slate-200 dark:divide-slate-800">
            {items.map((row) => {
              const selected = row.serviceId === selectedId;
              return (
                <li key={row.serviceId}>
                  <button
                    type="button"
                    onClick={() => setSelectedId(row.serviceId)}
                    className={`flex w-full items-center justify-between gap-3 px-4 py-3 text-left transition-colors ${
                      selected
                        ? 'bg-blue-50 dark:bg-[#112642]'
                        : 'hover:bg-slate-50 dark:hover:bg-[#112642]/50'
                    }`}
                  >
                    <div className="min-w-0">
                      <p className="truncate text-sm font-medium text-slate-900 dark:text-slate-100">
                        {getServiceTitle(row.serviceId)}
                      </p>
                      <p className="mt-0.5 text-xs text-slate-500 tabular-nums dark:text-slate-400">
                        {formatINR(row.startingPrice)} · {row.billingInterval.replace(/_/g, ' ')}
                      </p>
                    </div>
                    <div className="flex flex-col items-end gap-1 shrink-0">
                      <StatusBadge value={row.isPublished === 1 ? 'published' : row.pricingStatus} />
                      <span className="font-mono text-[10px] text-slate-400">v{row.version}</span>
                    </div>
                  </button>
                </li>
              );
            })}
          </ul>
        </div>

        {/* Right: Pricing Editor + Workflow + Revisions */}
        <div className="space-y-5 xl:col-span-8">
          {conflictMsg && (
            <ConflictBanner
              message={conflictMsg}
              onReload={() => void loadDetail(selectedId)}
              reloading={loadingDetail}
            />
          )}

          {loadingDetail || !detail ? (
            <div className="rounded-xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-500 dark:border-slate-800 dark:bg-[#0D1E35]">
              Loading pricing configuration...
            </div>
          ) : (
            <>
              <div className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-[#0D1E35]">
                <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-200 pb-4 dark:border-slate-800">
                  <div>
                    <div className="flex items-center gap-2">
                      <IndianRupee className="h-4 w-4 text-emerald-600" />
                      <h2 className="text-base font-bold">
                        {getServiceTitle(detail.config.serviceId)}
                      </h2>
                    </div>
                    <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                      Public Value: <strong className="tabular-nums">{detail.config.isPublished === 1 ? formatINR(detail.config.startingPrice) : 'Custom Pricing (Unpublished)'}</strong> · Record v{detail.config.version}
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <StatusBadge
                      value={detail.config.isPublished === 1 ? 'published' : detail.config.pricingStatus}
                    />
                    {activeDraft && <StatusBadge value={activeDraft.reviewStatus} />}
                  </div>
                </div>

                {/* Form Fields */}
                <div className="mt-5 grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                      Pricing Type
                    </label>
                    <select
                      aria-label="Pricing Type"
                      value={pricingType}
                      onChange={(e) => handlePricingTypeChange(e.target.value)}
                      className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-[#071426]"
                    >
                      {PRICING_TYPES.map((t) => (
                        <option key={t} value={t}>
                          {t.replace(/_/g, ' ')}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                      Billing Interval
                    </label>
                    <select
                      aria-label="Billing Interval"
                      value={billingInterval}
                      onChange={(e) => setBillingInterval(e.target.value)}
                      className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-[#071426]"
                    >
                      {BILLING_INTERVALS.map((b) => (
                        <option key={b} value={b}>
                          {b.replace(/_/g, ' ')}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                      Starting Price (INR ₹ only, en-IN)
                    </label>
                    <input
                      type="text"
                      inputMode="numeric"
                      aria-label="Starting Price INR"
                      disabled={pricingType === 'custom_quotation' || pricingType === 'unpublished'}
                      value={startingPriceStr}
                      onChange={(e) => setStartingPriceStr(e.target.value)}
                      placeholder={
                        pricingType === 'custom_quotation' || pricingType === 'unpublished'
                          ? 'Custom Pricing (null)'
                          : 'e.g. 25000'
                      }
                      className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm tabular-nums disabled:bg-slate-100 dark:border-slate-700 dark:bg-[#071426] dark:disabled:bg-slate-800/70"
                    />
                    <p className="mt-1 text-[11px] text-slate-500 tabular-nums dark:text-slate-400">
                      Formatted preview:{' '}
                      {pricingType === 'custom_quotation' || pricingType === 'unpublished'
                        ? 'Custom Pricing'
                        : /^\d+$/.test(startingPriceStr.trim())
                          ? formatINR(Number.parseInt(startingPriceStr.trim(), 10))
                          : '—'}
                    </p>
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                      Estimated Duration
                    </label>
                    <input
                      type="text"
                      value={estimatedDuration}
                      onChange={(e) => setEstimatedDuration(e.target.value)}
                      placeholder="e.g. 3 – 6 Weeks"
                      className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-[#071426]"
                    />
                  </div>
                </div>

                {/* Deliverables */}
                <div className="mt-5 grid grid-cols-1 gap-4 md:grid-cols-2">
                  <div>
                    <div className="flex items-center justify-between">
                      <label className="text-xs font-medium text-slate-700 dark:text-slate-300">
                        Included Deliverables ({deliverables.length}/25)
                      </label>
                      <button
                        type="button"
                        onClick={() => setDeliverables((prev) => [...prev, ''])}
                        className="inline-flex items-center gap-1 text-xs font-medium text-blue-600 hover:underline dark:text-blue-400"
                      >
                        <Plus className="h-3.5 w-3.5" /> Add
                      </button>
                    </div>
                    <div className="mt-2 space-y-2">
                      {deliverables.map((item, idx) => (
                        <div key={idx} className="flex gap-1.5">
                          <input
                            type="text"
                            value={item}
                            onChange={(e) => {
                              const next = [...deliverables];
                              next[idx] = e.target.value;
                              setDeliverables(next);
                            }}
                            placeholder="Deliverable item..."
                            className="flex-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs dark:border-slate-700 dark:bg-[#071426]"
                          />
                          <button
                            type="button"
                            onClick={() =>
                              setDeliverables((prev) => prev.filter((_, i) => i !== idx))
                            }
                            aria-label="Remove deliverable"
                            className="rounded border border-slate-300 p-1.5 text-slate-500 hover:text-rose-600 dark:border-slate-700"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      ))}
                    </div>
                  </div>

                  <div>
                    <div className="flex items-center justify-between">
                      <label className="text-xs font-medium text-slate-700 dark:text-slate-300">
                        Exclusions ({exclusions.length}/25)
                      </label>
                      <button
                        type="button"
                        onClick={() => setExclusions((prev) => [...prev, ''])}
                        className="inline-flex items-center gap-1 text-xs font-medium text-blue-600 hover:underline dark:text-blue-400"
                      >
                        <Plus className="h-3.5 w-3.5" /> Add
                      </button>
                    </div>
                    <div className="mt-2 space-y-2">
                      {exclusions.map((item, idx) => (
                        <div key={idx} className="flex gap-1.5">
                          <input
                            type="text"
                            value={item}
                            onChange={(e) => {
                              const next = [...exclusions];
                              next[idx] = e.target.value;
                              setExclusions(next);
                            }}
                            placeholder="Exclusion item..."
                            className="flex-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs dark:border-slate-700 dark:bg-[#071426]"
                          />
                          <button
                            type="button"
                            onClick={() =>
                              setExclusions((prev) => prev.filter((_, i) => i !== idx))
                            }
                            aria-label="Remove exclusion"
                            className="rounded border border-slate-300 p-1.5 text-slate-500 hover:text-rose-600 dark:border-slate-700"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      ))}
                    </div>
                  </div>
                </div>

                <div className="mt-4">
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                    Change Summary (audit log)
                  </label>
                  <input
                    type="text"
                    value={changeSummary}
                    onChange={(e) => setChangeSummary(e.target.value)}
                    className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-[#071426]"
                  />
                </div>

                {/* Action Buttons */}
                <div className="mt-5 flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 pt-4 dark:border-slate-800">
                  <div className="flex flex-wrap gap-2">
                    {can('pricing:draft_write') && (
                      <button
                        type="button"
                        disabled={saving}
                        onClick={() => void handleSaveDraft()}
                        className="rounded-lg bg-blue-600 px-3.5 py-2 text-xs font-medium text-white hover:bg-blue-700 disabled:opacity-50"
                      >
                        {saving ? 'Saving Draft...' : 'Save INR Draft'}
                      </button>
                    )}

                    {can('pricing:submit_review') &&
                      activeDraft &&
                      (activeDraft.reviewStatus === 'draft' ||
                        activeDraft.reviewStatus === 'rejected') && (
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
                      {activeDraft && activeDraft.reviewStatus === 'submitted_for_review' && (
                        <>
                          <button
                            type="button"
                            onClick={() => setActionModal('approve')}
                            className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3.5 py-2 text-xs font-medium text-white hover:bg-emerald-700"
                          >
                            <Check className="h-3.5 w-3.5" />
                            Approve Revision
                          </button>
                          <button
                            type="button"
                            onClick={() => setActionModal('reject')}
                            className="rounded-lg border border-rose-500 bg-rose-50 px-3 py-2 text-xs font-medium text-rose-700 hover:bg-rose-100 dark:border-rose-800 dark:bg-rose-950/60 dark:text-rose-200"
                          >
                            Reject
                          </button>
                        </>
                      )}

                      {activeDraft && activeDraft.reviewStatus === 'approved' && (
                        <button
                          type="button"
                          onClick={() => setActionModal('publish')}
                          className="rounded-lg bg-blue-700 px-3.5 py-2 text-xs font-medium text-white hover:bg-blue-800"
                        >
                          Publish Live (INR)
                        </button>
                      )}

                      {detail.config.isPublished === 1 && (
                        <button
                          type="button"
                          onClick={() => setActionModal('unpublish')}
                          className="rounded-lg border border-rose-500 px-3.5 py-2 text-xs font-medium text-rose-700 hover:bg-rose-50 dark:text-rose-300 dark:hover:bg-rose-950/40"
                        >
                          Unpublish
                        </button>
                      )}
                    </div>
                  )}
                </div>
              </div>

              {/* Revision History */}
              <div className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-[#0D1E35]">
                <div className="flex items-center gap-2 border-b border-slate-200 pb-3 dark:border-slate-800">
                  <History className="h-4 w-4 text-slate-500" />
                  <h3 className="text-sm font-semibold">Revision History ({revisions.length})</h3>
                </div>
                {revisions.length === 0 ? (
                  <p className="py-4 text-xs text-slate-500">
                    No saved pricing revisions yet. Save a draft above to create revision #1.
                  </p>
                ) : (
                  <div className="mt-3 divide-y divide-slate-200 dark:divide-slate-800">
                    {revisions.map((rev) => (
                      <div
                        key={rev.id}
                        className="flex flex-wrap items-center justify-between gap-3 py-3 text-xs"
                      >
                        <div>
                          <div className="flex items-center gap-2">
                            <span className="font-mono font-semibold">
                              Rev #{rev.revisionNumber}
                            </span>
                            <StatusBadge value={rev.reviewStatus} />
                            <span className="font-semibold tabular-nums">
                              {formatINR(rev.startingPrice)}
                            </span>
                          </div>
                          <p className="mt-1 text-slate-600 dark:text-slate-300">
                            {rev.changeSummary} · by {rev.createdByActor} ({formatShortDate(rev.createdAt)})
                          </p>
                          {rev.rejectedReason && (
                            <p className="mt-0.5 text-rose-600 dark:text-rose-400">
                              Rejection note: {rev.rejectedReason}
                            </p>
                          )}
                        </div>
                        {can('pricing:draft_write') && (
                          <button
                            type="button"
                            onClick={() => void handleRestore(rev.revisionNumber)}
                            className="inline-flex items-center gap-1 rounded border border-slate-300 px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
                          >
                            <RotateCcw className="h-3 w-3" />
                            Restore to Draft
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </>
          )}
        </div>
      </div>

      <ConfirmDialog
        open={actionModal === 'approve'}
        title="Approve INR Pricing Revision"
        description={`Approve revision #${activeDraft?.revisionNumber ?? ''} (${formatINR(activeDraft?.startingPrice)}) for ${getServiceTitle(selectedId)}.`}
        confirmLabel="Approve Revision"
        requireReason={false}
        busy={actionBusy}
        onCancel={() => setActionModal(null)}
        onConfirm={(note) => void handleConfirmAction(note)}
      />

      <ConfirmDialog
        open={actionModal === 'reject'}
        title="Reject Pricing Revision"
        description="Return this pricing revision to draft with a clear reason for the audit trail."
        confirmLabel="Reject Revision"
        variant="danger"
        requireReason={true}
        reasonLabel="Rejection Reason"
        reasonMinLength={4}
        busy={actionBusy}
        onCancel={() => setActionModal(null)}
        onConfirm={(reason) => void handleConfirmAction(reason)}
      />

      <ConfirmDialog
        open={actionModal === 'publish'}
        title="Publish Live Service Pricing (INR)"
        description={`Publishing makes ${formatINR(activeDraft?.startingPrice)} for ${getServiceTitle(selectedId)} publicly visible on the Suvra API & website when ENABLE_PRICING_PUBLICATION=true.`}
        confirmLabel="Confirm & Publish"
        variant="warning"
        busy={actionBusy}
        onCancel={() => setActionModal(null)}
        onConfirm={() => void handleConfirmAction()}
      />

      <ConfirmDialog
        open={actionModal === 'unpublish'}
        title="Unpublish Live Service Pricing"
        description={`Reverts public display for ${getServiceTitle(selectedId)} back to Custom Pricing / Request a Quote.`}
        confirmLabel="Unpublish Pricing"
        variant="warning"
        requireReason={true}
        reasonLabel="Unpublish Reason"
        reasonMinLength={3}
        busy={actionBusy}
        onCancel={() => setActionModal(null)}
        onConfirm={(reason) => void handleConfirmAction(reason)}
      />
    </div>
  );
}
