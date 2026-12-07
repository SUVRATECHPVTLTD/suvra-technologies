import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Activity,
  ArrowRight,
  Bot,
  Briefcase,
  Database,
  FileText,
  HardDrive,
  IndianRupee,
  Lock,
  RefreshCw,
  Users,
} from 'lucide-react';
import { StatusBadge } from '../components/StatusBadge';
import { ADMIN_SITE_CONFIG } from '../config/site';
import { adminApi } from '../lib/apiClient';
import { useAuth } from '../lib/authContext';
import { formatBytes, formatNumber, formatUtcAndIst } from '../lib/format';
import type { AdminOverviewData } from '../types/admin';

export function OverviewPage() {
  const { isOwner } = useAuth();
  const [data, setData] = useState<AdminOverviewData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadOverview = useCallback(async () => {
    setLoading(true);
    setError(null);
    const res = await adminApi.getOverview();
    if (!res.ok || !res.data) {
      setError(res.error?.message ?? 'Failed to load executive overview.');
      setLoading(false);
      return;
    }
    setData(res.data);
    setLoading(false);
  }, []);

  useEffect(() => {
    void loadOverview();
  }, [loadOverview]);

  const storagePct =
    data && data.publicMedia.storage.maxBucketBytes > 0
      ? Math.min(
          100,
          Math.round(
            ((data.publicMedia.storage.activeBytes + data.publicMedia.storage.reservedBytes) /
              data.publicMedia.storage.maxBucketBytes) *
              100
          )
        )
      : 0;

  const privateStoragePct =
    data?.privateAttachments && data.privateAttachments.storage.maxBucketBytes > 0
      ? Math.min(
          100,
          Math.round(
            ((data.privateAttachments.storage.activeBytes +
              data.privateAttachments.storage.reservedBytes) /
              data.privateAttachments.storage.maxBucketBytes) *
              100
          )
        )
      : 0;

  const aiReqPct =
    data && data.assistant.dailyAiBudgetRequests > 0
      ? Math.min(
          100,
          Math.round(
            (data.assistant.todayUsage.aiRequestCount / data.assistant.dailyAiBudgetRequests) * 100
          )
        )
      : 0;

  const neuronPct =
    data && data.assistant.dailyNeuronBudget > 0
      ? Math.min(
          100,
          Math.round(
            ((data.assistant.todayUsage.neuronsReserved +
              data.assistant.todayUsage.neuronsEstimated) /
              data.assistant.dailyNeuronBudget) *
              100
          )
        )
      : 0;

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-[#0D1E35] sm:flex-row sm:items-center sm:justify-between">
        <div>
          <p className="text-xs font-semibold uppercase tracking-wider text-blue-600 dark:text-blue-400">
            {ADMIN_SITE_CONFIG.companyName} · Operations Command
          </p>
          <h2 className="mt-0.5 text-lg font-bold tracking-tight">
            {ADMIN_SITE_CONFIG.tagline}
          </h2>
          {data && (
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
              Snapshot generated: {formatUtcAndIst(data.generatedAt)}
            </p>
          )}
        </div>
        <button
          type="button"
          onClick={() => void loadOverview()}
          disabled={loading}
          className="inline-flex items-center gap-2 self-start rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50 dark:border-slate-700 dark:bg-[#071426] dark:text-slate-200 dark:hover:bg-slate-800"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
          Refresh Overview
        </button>
      </div>

      {error && (
        <div
          role="alert"
          className="rounded-xl border border-rose-300 bg-rose-50 p-4 text-sm text-rose-800 dark:border-rose-800 dark:bg-rose-950/60 dark:text-rose-200"
        >
          {error}
        </div>
      )}

      {loading && !data ? (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
          {[1, 2, 3, 4].map((idx) => (
            <div
              key={idx}
              className="h-36 animate-pulse rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-[#0D1E35]"
            />
          ))}
        </div>
      ) : (
        data && (
          <>
            {/* Top 4 Executive KPI Cards */}
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
              {/* Enquiries */}
              <div className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-[#0D1E35]">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                    Business Enquiries
                  </span>
                  <Users className="h-4 w-4 text-blue-600 dark:text-blue-400" />
                </div>
                <p className="mt-3 text-3xl font-bold tabular-nums">
                  {formatNumber(data.enquiries.total)}
                </p>
                <div className="mt-2 flex flex-wrap gap-2 text-xs text-slate-600 dark:text-slate-300">
                  <span className="tabular-nums">New: {formatNumber(data.enquiries.newCount)}</span>
                  <span>·</span>
                  <span className="tabular-nums">
                    Reviewing: {formatNumber(data.enquiries.reviewingCount)}
                  </span>
                </div>
                <Link
                  to="/enquiries"
                  className="mt-4 inline-flex items-center gap-1 text-xs font-medium text-blue-600 hover:underline dark:text-blue-400"
                >
                  Open Enquiry Queue <ArrowRight className="h-3.5 w-3.5" />
                </Link>
              </div>

              {/* Pricing Governance */}
              <div className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-[#0D1E35]">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                    INR Pricing Catalog
                  </span>
                  <IndianRupee className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
                </div>
                <p className="mt-3 text-3xl font-bold tabular-nums">
                  {formatNumber(data.pricing.publishedCount)}{' '}
                  <span className="text-sm font-medium text-slate-500 dark:text-slate-400">
                    / {formatNumber(data.pricing.totalServices)} published
                  </span>
                </p>
                <div className="mt-2 flex flex-wrap items-center gap-2 text-xs text-slate-600 dark:text-slate-300">
                  <span>Gate:</span>
                  <StatusBadge
                    value={data.pricing.publicationGateEnabled ? 'published' : 'unpublished'}
                    tone={data.pricing.publicationGateEnabled ? 'success' : 'neutral'}
                  />
                  <span className="tabular-nums">
                    Numeric INR: {formatNumber(data.pricing.numericPublishedCount)}
                  </span>
                </div>
                <Link
                  to="/pricing"
                  className="mt-4 inline-flex items-center gap-1 text-xs font-medium text-blue-600 hover:underline dark:text-blue-400"
                >
                  Manage INR Pricing <ArrowRight className="h-3.5 w-3.5" />
                </Link>
              </div>

              {/* Editorial Articles */}
              <div className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-[#0D1E35]">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                    CMS Content
                  </span>
                  <FileText className="h-4 w-4 text-cyan-600 dark:text-cyan-400" />
                </div>
                <p className="mt-3 text-3xl font-bold tabular-nums">
                  {formatNumber(data.cms.articles.total + data.cms.caseStudies.total)}
                </p>
                <div className="mt-2 flex flex-wrap gap-2 text-xs text-slate-600 dark:text-slate-300">
                  <span className="tabular-nums">
                    Articles: {formatNumber(data.cms.articles.total)}
                  </span>
                  <span>·</span>
                  <span className="tabular-nums">
                    Case Studies: {formatNumber(data.cms.caseStudies.total)}
                  </span>
                </div>
                <div className="mt-4 flex items-center gap-4">
                  <Link
                    to="/articles"
                    className="inline-flex items-center gap-1 text-xs font-medium text-blue-600 hover:underline dark:text-blue-400"
                  >
                    Articles <ArrowRight className="h-3 w-3" />
                  </Link>
                  <Link
                    to="/case-studies"
                    className="inline-flex items-center gap-1 text-xs font-medium text-blue-600 hover:underline dark:text-blue-400"
                  >
                    Case Studies <ArrowRight className="h-3 w-3" />
                  </Link>
                </div>
              </div>

              {/* Client Authorizations */}
              <div className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-[#0D1E35]">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                    Client Authorizations
                  </span>
                  <Briefcase className="h-4 w-4 text-amber-600 dark:text-amber-400" />
                </div>
                <p className="mt-3 text-3xl font-bold tabular-nums">
                  {formatNumber(data.cms.caseStudies.authorizationsByStatus.verified ?? 0)}{' '}
                  <span className="text-sm font-medium text-slate-500 dark:text-slate-400">
                    verified
                  </span>
                </p>
                <div className="mt-2 flex flex-wrap gap-2 text-xs text-slate-600 dark:text-slate-300">
                  <span className="tabular-nums">
                    Pending: {formatNumber(data.cms.caseStudies.authorizationsByStatus.pending ?? 0)}
                  </span>
                  <span>·</span>
                  <span className="tabular-nums">
                    Revoked: {formatNumber(data.cms.caseStudies.authorizationsByStatus.revoked ?? 0)}
                  </span>
                </div>
                <Link
                  to="/case-studies"
                  className="mt-4 inline-flex items-center gap-1 text-xs font-medium text-blue-600 hover:underline dark:text-blue-400"
                >
                  Review Authorizations <ArrowRight className="h-3.5 w-3.5" />
                </Link>
              </div>
            </div>

            {/* Middle Row: Public Media Quota + AI Assistant Budget */}
            <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
              <div className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-[#0D1E35]">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <HardDrive className="h-4 w-4 text-blue-600 dark:text-blue-400" />
                    <h3 className="text-sm font-semibold">Public CMS Media Storage</h3>
                  </div>
                  <span className="text-xs font-medium text-slate-500 tabular-nums dark:text-slate-400">
                    {formatNumber(data.publicMedia.totalAssets)} active records
                  </span>
                </div>
                <div className="mt-4">
                  <div className="flex items-center justify-between text-xs">
                    <span className="text-slate-600 dark:text-slate-300">
                      Used + Reserved:{' '}
                      <strong className="tabular-nums">
                        {formatBytes(
                          data.publicMedia.storage.activeBytes +
                            data.publicMedia.storage.reservedBytes
                        )}
                      </strong>
                    </span>
                    <span className="tabular-nums text-slate-500 dark:text-slate-400">
                      Ceiling: {formatBytes(data.publicMedia.storage.maxBucketBytes)} ({storagePct}%)
                    </span>
                  </div>
                  <div className="mt-2 h-2.5 w-full overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800">
                    <div
                      className="h-full rounded-full bg-blue-600 transition-all"
                      style={{ width: `${storagePct}%` }}
                    />
                  </div>
                </div>
                <div className="mt-4 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600 dark:text-slate-300">
                  <div className="flex flex-wrap gap-3 tabular-nums">
                    <span>Approved: {formatNumber(data.publicMedia.byStatus.approved ?? 0)}</span>
                    <span>In Review: {formatNumber(data.publicMedia.byStatus.in_review ?? 0)}</span>
                    <span>
                      Validated: {formatNumber(data.publicMedia.byStatus.validated ?? 0)}
                    </span>
                  </div>
                  <Link
                    to="/media"
                    className="font-medium text-blue-600 hover:underline dark:text-blue-400"
                  >
                    Open Media Library →
                  </Link>
                </div>
              </div>

              <div className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-[#0D1E35]">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <Bot className="h-4 w-4 text-cyan-600 dark:text-cyan-400" />
                    <h3 className="text-sm font-semibold">AI Assistant & Daily Quota</h3>
                  </div>
                  <div className="flex items-center gap-2">
                    <StatusBadge
                      value={data.assistant.aiBackendEnabled ? 'published' : 'unpublished'}
                      tone={data.assistant.aiBackendEnabled ? 'success' : 'neutral'}
                    />
                    <StatusBadge value={data.assistant.circuitBreakerState} />
                  </div>
                </div>
                <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div>
                    <div className="flex justify-between text-xs">
                      <span className="text-slate-500 dark:text-slate-400">AI Requests Today</span>
                      <span className="font-medium tabular-nums">
                        {formatNumber(data.assistant.todayUsage.aiRequestCount)} /{' '}
                        {formatNumber(data.assistant.dailyAiBudgetRequests)}
                      </span>
                    </div>
                    <div className="mt-1.5 h-2 overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800">
                      <div
                        className="h-full rounded-full bg-cyan-600"
                        style={{ width: `${aiReqPct}%` }}
                      />
                    </div>
                  </div>
                  <div>
                    <div className="flex justify-between text-xs">
                      <span className="text-slate-500 dark:text-slate-400">Neurons Used</span>
                      <span className="font-medium tabular-nums">
                        {formatNumber(
                          data.assistant.todayUsage.neuronsReserved +
                            data.assistant.todayUsage.neuronsEstimated
                        )}{' '}
                        / {formatNumber(data.assistant.dailyNeuronBudget)}
                      </span>
                    </div>
                    <div className="mt-1.5 h-2 overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800">
                      <div
                        className="h-full rounded-full bg-blue-600"
                        style={{ width: `${neuronPct}%` }}
                      />
                    </div>
                  </div>
                </div>
                <div className="mt-4 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600 dark:text-slate-300">
                  <span className="tabular-nums">
                    Published KB: {formatNumber(data.assistant.knowledgeByStatus.published ?? 0)} /{' '}
                    {formatNumber(data.assistant.knowledgeTotal)} · Mode:{' '}
                    {data.assistant.providerMode}
                  </span>
                  <div className="flex gap-3">
                    <Link
                      to="/assistant"
                      className="font-medium text-blue-600 hover:underline dark:text-blue-400"
                    >
                      Assistant Ops →
                    </Link>
                    <Link
                      to="/ai-knowledge"
                      className="font-medium text-blue-600 hover:underline dark:text-blue-400"
                    >
                      KB →
                    </Link>
                  </div>
                </div>
              </div>
            </div>

            {/* Owner-Only Governance Row (hidden cleanly for Editors) */}
            {isOwner && data.privateAttachments && data.auditSummary && data.readinessGates && (
              <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
                <div className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-[#0D1E35]">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <Lock className="h-4 w-4 text-amber-600 dark:text-amber-400" />
                      <h3 className="text-sm font-semibold">Private R2 Attachments</h3>
                    </div>
                    <StatusBadge value="owner" />
                  </div>
                  <p className="mt-3 text-2xl font-bold tabular-nums">
                    {formatNumber(data.privateAttachments.totalAssets)} records
                  </p>
                  <p className="mt-1 text-xs text-slate-500 tabular-nums dark:text-slate-400">
                    Storage:{' '}
                    {formatBytes(
                      data.privateAttachments.storage.activeBytes +
                        data.privateAttachments.storage.reservedBytes
                    )}{' '}
                    / {formatBytes(data.privateAttachments.storage.maxBucketBytes)} ({privateStoragePct}
                    %)
                  </p>
                  <Link
                    to="/media"
                    className="mt-3 inline-flex items-center gap-1 text-xs font-medium text-blue-600 hover:underline dark:text-blue-400"
                  >
                    Manage Private Vault →
                  </Link>
                </div>

                <div className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-[#0D1E35]">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <Activity className="h-4 w-4 text-rose-600 dark:text-rose-400" />
                      <h3 className="text-sm font-semibold">Security Audit Trail</h3>
                    </div>
                    <StatusBadge value="owner" />
                  </div>
                  <p className="mt-3 text-2xl font-bold tabular-nums">
                    {formatNumber(data.auditSummary.totalEvents)} events
                  </p>
                  <p className="mt-1 text-xs text-slate-500 tabular-nums dark:text-slate-400">
                    Denied: {formatNumber(data.auditSummary.deniedEvents)} · Errors:{' '}
                    {formatNumber(data.auditSummary.errorEvents)}
                  </p>
                  <Link
                    to="/audit-logs"
                    className="mt-3 inline-flex items-center gap-1 text-xs font-medium text-blue-600 hover:underline dark:text-blue-400"
                  >
                    Inspect Audit Logs →
                  </Link>
                </div>

                <div className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-[#0D1E35]">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <Database className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
                      <h3 className="text-sm font-semibold">Runtime Feature Gates</h3>
                    </div>
                    <StatusBadge value="owner" />
                  </div>
                  <div className="mt-3 flex flex-wrap gap-1.5 text-[11px]">
                    <StatusBadge
                      value={`ZeroTrust:${data.readinessGates.enforceZeroTrust ? 'ON' : 'LOCAL'}`}
                      tone={data.readinessGates.enforceZeroTrust ? 'success' : 'warning'}
                    />
                    <StatusBadge
                      value={`PublicCMS:${data.readinessGates.enablePublicCmsApi ? 'ON' : 'OFF'}`}
                      tone={data.readinessGates.enablePublicCmsApi ? 'info' : 'neutral'}
                    />
                    <StatusBadge
                      value={`Media:${data.readinessGates.enableMediaStorage ? 'ON' : 'OFF'}`}
                      tone={data.readinessGates.enableMediaStorage ? 'info' : 'neutral'}
                    />
                    <StatusBadge
                      value={`AI:${data.readinessGates.enableAssistantAi ? 'ON' : 'OFF'}`}
                      tone={data.readinessGates.enableAssistantAi ? 'info' : 'neutral'}
                    />
                  </div>
                  <Link
                    to="/security"
                    className="mt-3 inline-flex items-center gap-1 text-xs font-medium text-blue-600 hover:underline dark:text-blue-400"
                  >
                    Security & Release Posture →
                  </Link>
                </div>
              </div>
            )}
          </>
        )
      )}
    </div>
  );
}
