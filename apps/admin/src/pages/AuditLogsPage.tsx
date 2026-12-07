import { Fragment, useCallback, useEffect, useState } from 'react';
import { Activity, ChevronDown, ChevronRight, Lock, RefreshCw } from 'lucide-react';
import { StatusBadge } from '../components/StatusBadge';
import { adminApi } from '../lib/apiClient';
import { useAuth } from '../lib/authContext';
import { formatUtcAndIst } from '../lib/format';
import type { AuditLogRow } from '../types/admin';

const AUDIT_CATEGORIES = [
  'security',
  'auth',
  'rbac',
  'data_access',
  'commercial',
  'cms',
  'media',
  'assistant',
  'system',
] as const;

const AUDIT_OUTCOMES = ['allow', 'deny', 'error'] as const;

const PAGE_SIZE = 25;

export function AuditLogsPage() {
  const { isOwner, can } = useAuth();
  const [items, setItems] = useState<AuditLogRow[]>([]);
  const [hasMore, setHasMore] = useState(false);
  const [offset, setOffset] = useState(0);
  const [category, setCategory] = useState('');
  const [outcome, setOutcome] = useState('');
  const [eventType, setEventType] = useState('');
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadLogs = useCallback(async () => {
    if (!isOwner || !can('audit:read')) {
      setLoading(false);
      return;
    }
    setLoading(true);
    setError(null);
    const res = await adminApi.listAuditLogs({
      ...(category ? { eventCategory: category } : {}),
      ...(outcome ? { outcome } : {}),
      ...(eventType.trim() ? { eventType: eventType.trim() } : {}),
      limit: PAGE_SIZE,
      offset,
    });
    setLoading(false);
    if (!res.ok || !res.data) {
      setError(res.error?.message ?? 'Failed to load audit logs.');
      return;
    }
    setItems(res.data.items);
    setHasMore(res.data.hasMore);
  }, [isOwner, can, category, outcome, eventType, offset]);

  useEffect(() => {
    void loadLogs();
  }, [loadLogs]);

  if (!isOwner || !can('audit:read')) {
    return (
      <div className="rounded-xl border border-amber-300 bg-amber-50 p-6 text-sm text-amber-950 dark:border-amber-800 dark:bg-amber-950/50 dark:text-amber-200">
        <div className="flex items-center gap-2 font-semibold">
          <Lock className="h-4 w-4" />
          <span>Owner Role Required</span>
        </div>
        <p className="mt-1.5 text-xs">
          Security audit logs are restricted to the Owner role (`audit:read`). Your current role (
          <strong>editor</strong>) cannot inspect audit telemetry.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-[#0D1E35]">
        <div className="flex flex-wrap items-center gap-2.5">
          <select
            aria-label="Filter audit logs by category"
            value={category}
            onChange={(e) => {
              setOffset(0);
              setCategory(e.target.value);
            }}
            className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium dark:border-slate-700 dark:bg-[#071426]"
          >
            <option value="">All Categories</option>
            {AUDIT_CATEGORIES.map((c) => (
              <option key={c} value={c}>
                {c.replace(/_/g, ' ')}
              </option>
            ))}
          </select>

          <select
            aria-label="Filter audit logs by outcome"
            value={outcome}
            onChange={(e) => {
              setOffset(0);
              setOutcome(e.target.value);
            }}
            className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium dark:border-slate-700 dark:bg-[#071426]"
          >
            <option value="">All Outcomes</option>
            {AUDIT_OUTCOMES.map((o) => (
              <option key={o} value={o}>
                {o}
              </option>
            ))}
          </select>

          <input
            type="text"
            value={eventType}
            onChange={(e) => {
              setOffset(0);
              setEventType(e.target.value);
            }}
            placeholder="Exact eventType (optional)..."
            aria-label="Filter by exact event type"
            className="rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-xs dark:border-slate-700 dark:bg-[#071426]"
          />
        </div>

        <button
          type="button"
          onClick={() => void loadLogs()}
          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium dark:border-slate-700 dark:bg-[#071426]"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
          Refresh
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

      <div className="overflow-hidden rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-[#0D1E35]">
        <div className="flex items-center gap-2 border-b border-slate-200 px-4 py-3 text-sm font-semibold dark:border-slate-800">
          <Activity className="h-4 w-4 text-blue-600" />
          <span>Immutable Security Audit Events</span>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-slate-200 bg-slate-50 uppercase tracking-wider text-slate-500 dark:border-slate-800 dark:bg-[#071426] dark:text-slate-400">
              <tr>
                <th className="px-4 py-3">Timestamp (UTC · IST)</th>
                <th className="px-4 py-3">Category / Event</th>
                <th className="px-4 py-3">Masked Actor</th>
                <th className="px-4 py-3">Target</th>
                <th className="px-4 py-3">Outcome</th>
                <th className="px-4 py-3 text-right">Details</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
              {loading ? (
                <tr>
                  <td colSpan={6} className="px-4 py-8 text-center text-slate-500">
                    Loading audit trail...
                  </td>
                </tr>
              ) : items.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-4 py-8 text-center text-slate-500">
                    No audit events matched the selected filters.
                  </td>
                </tr>
              ) : (
                items.map((row) => {
                  const isOpen = expandedId === row.id;
                  return (
                    <Fragment key={row.id}>
                      <tr className="hover:bg-slate-50 dark:hover:bg-[#112642]/50">
                        <td className="px-4 py-2.5 whitespace-nowrap text-slate-600 dark:text-slate-300">
                          {formatUtcAndIst(row.createdAt)}
                        </td>
                        <td className="px-4 py-2.5">
                          <span className="font-mono font-semibold text-slate-900 dark:text-slate-100">
                            {row.eventType}
                          </span>
                          <div className="mt-0.5 text-[11px] text-slate-500">
                            {row.eventCategory}
                          </div>
                        </td>
                        <td className="px-4 py-2.5">
                          <span className="font-mono">{row.actorEmailMasked ?? 'anonymous'}</span>
                          {row.actorRole && (
                            <span className="ml-1.5 text-[11px] text-slate-500">
                              ({row.actorRole})
                            </span>
                          )}
                        </td>
                        <td className="px-4 py-2.5 font-mono text-[11px]">
                          {row.targetCategory}: {row.targetId}
                        </td>
                        <td className="px-4 py-2.5">
                          <StatusBadge value={row.outcome} />
                          {row.reasonCode && (
                            <div className="mt-0.5 font-mono text-[10px] text-slate-500">
                              {row.reasonCode}
                            </div>
                          )}
                        </td>
                        <td className="px-4 py-2.5 text-right">
                          <button
                            type="button"
                            onClick={() => setExpandedId(isOpen ? null : row.id)}
                            className="inline-flex items-center gap-1 rounded border border-slate-300 px-2 py-1 text-[11px] dark:border-slate-700"
                          >
                            {isOpen ? (
                              <ChevronDown className="h-3 w-3" />
                            ) : (
                              <ChevronRight className="h-3 w-3" />
                            )}
                            JSON
                          </button>
                        </td>
                      </tr>
                      {isOpen && (
                        <tr key={`${row.id}-meta`} className="bg-slate-50 dark:bg-[#071426]">
                          <td colSpan={6} className="px-4 py-3">
                            <p className="mb-1 font-mono text-[11px] text-slate-500">
                              Request ID: {row.requestId} · IP Prefix: {row.ipHashPrefix ?? '—'}
                            </p>
                            <pre className="overflow-x-auto rounded border border-slate-200 bg-white p-3 font-mono text-[11px] dark:border-slate-800 dark:bg-[#0D1E35]">
                              {row.metadataJson ?? '{}'}
                            </pre>
                          </td>
                        </tr>
                      )}
                    </Fragment>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        <div className="flex items-center justify-between border-t border-slate-200 px-4 py-3 text-xs text-slate-500 dark:border-slate-800">
          <span className="tabular-nums">
            Offset {offset} · {items.length} events
          </span>
          <div className="flex gap-2">
            <button
              type="button"
              disabled={offset === 0 || loading}
              onClick={() => setOffset((p) => Math.max(0, p - PAGE_SIZE))}
              className="rounded border border-slate-300 px-2.5 py-1 disabled:opacity-40 dark:border-slate-700"
            >
              Previous
            </button>
            <button
              type="button"
              disabled={!hasMore || loading}
              onClick={() => setOffset((p) => p + PAGE_SIZE)}
              className="rounded border border-slate-300 px-2.5 py-1 disabled:opacity-40 dark:border-slate-700"
            >
              Next
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
