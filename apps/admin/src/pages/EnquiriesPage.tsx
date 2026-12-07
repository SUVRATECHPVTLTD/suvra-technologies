import { useCallback, useEffect, useState } from 'react';
import {
  Download,
  ExternalLink,
  Mail,
  MessageSquare,
  RefreshCw,
  Search,
  X,
} from 'lucide-react';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { ConflictBanner } from '../components/ConflictBanner';
import { StatusBadge } from '../components/StatusBadge';
import { ENQUIRY_CHANNELS, ENQUIRY_STATUSES } from '../config/site';
import { adminApi } from '../lib/apiClient';
import { useAuth } from '../lib/authContext';
import {
  buildSafeMailto,
  buildSafeWhatsAppHref,
  formatShortDate,
  formatUtcAndIst,
} from '../lib/format';
import type { AdminEnquiryDetail, AdminEnquiryListItem } from '../types/admin';

const ALLOWED_TRANSITIONS: Record<string, readonly string[]> = {
  new: ['new', 'reviewing', 'contacted', 'archived', 'spam'],
  reviewing: ['reviewing', 'contacted', 'archived', 'spam'],
  contacted: ['contacted', 'reviewing', 'archived', 'spam'],
  archived: ['archived', 'reviewing'],
  spam: ['spam', 'archived'],
};

const PAGE_SIZE = 20;

export function EnquiriesPage() {
  const { isOwner, can } = useAuth();
  const [items, setItems] = useState<AdminEnquiryListItem[]>([]);
  const [hasMore, setHasMore] = useState(false);
  const [offset, setOffset] = useState(0);
  const [statusFilter, setStatusFilter] = useState('');
  const [channelFilter, setChannelFilter] = useState('');
  const [searchInput, setSearchInput] = useState('');
  const [appliedQuery, setAppliedQuery] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [selected, setSelected] = useState<AdminEnquiryDetail | null>(null);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [editStatus, setEditStatus] = useState('');
  const [editNotes, setEditNotes] = useState('');
  const [saving, setSaving] = useState(false);
  const [saveMessage, setSaveMessage] = useState<string | null>(null);
  const [conflictMessage, setConflictMessage] = useState<string | null>(null);

  const [exportOpen, setExportOpen] = useState(false);
  const [exporting, setExporting] = useState(false);

  const loadList = useCallback(async () => {
    setLoading(true);
    setError(null);
    const res = await adminApi.listEnquiries({
      ...(statusFilter ? { status: statusFilter } : {}),
      ...(channelFilter ? { sourceChannel: channelFilter } : {}),
      ...(appliedQuery ? { q: appliedQuery } : {}),
      limit: PAGE_SIZE,
      offset,
    });
    if (!res.ok || !res.data) {
      setError(res.error?.message ?? 'Failed to load enquiries.');
      setLoading(false);
      return;
    }
    setItems(res.data.items);
    setHasMore(res.data.hasMore);
    setLoading(false);
  }, [statusFilter, channelFilter, appliedQuery, offset]);

  useEffect(() => {
    void loadList();
  }, [loadList]);

  const openDetail = async (id: string) => {
    setLoadingDetail(true);
    setConflictMessage(null);
    setSaveMessage(null);
    const res = await adminApi.getEnquiry(id);
    setLoadingDetail(false);
    if (!res.ok || !res.data) {
      setError(res.error?.message ?? 'Failed to load enquiry details.');
      return;
    }
    const detail = res.data.enquiry;
    setSelected(detail);
    setEditStatus(detail.status);
    setEditNotes(detail.internalNotes ?? '');
  };

  const handleSaveTriage = async () => {
    if (!selected) return;
    setSaving(true);
    setSaveMessage(null);
    setConflictMessage(null);
    const res = await adminApi.updateEnquiryStatus(selected.id, {
      status: editStatus,
      expectedVersion: selected.version,
      internalNotes: editNotes.trim() ? editNotes.trim() : null,
    });
    setSaving(false);

    if (res.status === 409) {
      setConflictMessage(
        res.error?.message ?? 'Record was modified concurrently. Reload the latest version.'
      );
      return;
    }
    if (!res.ok || !res.data) {
      setError(res.error?.message ?? 'Failed to update enquiry.');
      return;
    }

    const updated = res.data.enquiry;
    setSelected(updated);
    setEditStatus(updated.status);
    setEditNotes(updated.internalNotes ?? '');
    setSaveMessage(`Updated to "${updated.status}" (v${updated.version}).`);
    await loadList();
  };

  const handleExportCsv = async () => {
    setExporting(true);
    setError(null);
    const res = await adminApi.exportEnquiriesCsv({
      ...(statusFilter ? { status: statusFilter } : {}),
      ...(channelFilter ? { sourceChannel: channelFilter } : {}),
      ...(appliedQuery ? { q: appliedQuery } : {}),
      limit: 250,
    });
    setExporting(false);
    setExportOpen(false);
    if (!res.ok || !res.data) {
      setError(res.error?.message ?? 'CSV export failed.');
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

  const allowedNextStatuses = selected
    ? ALLOWED_TRANSITIONS[selected.status] ?? [selected.status]
    : ENQUIRY_STATUSES;

  const whatsappHref = selected
    ? buildSafeWhatsAppHref(selected.phone, selected.referenceCode)
    : null;

  return (
    <div className="space-y-5">
      {/* Toolbar */}
      <div className="flex flex-col gap-3 rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-[#0D1E35] lg:flex-row lg:items-center lg:justify-between">
        <div className="flex flex-1 flex-wrap items-center gap-2.5">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              setOffset(0);
              setAppliedQuery(searchInput.trim());
            }}
            className="flex flex-1 items-center gap-2 min-w-[220px] max-w-md"
          >
            <div className="relative flex-1">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <input
                type="search"
                value={searchInput}
                onChange={(e) => setSearchInput(e.target.value)}
                placeholder="Search reference code, client name, email, or company..."
                aria-label="Search enquiries"
                className="w-full rounded-lg border border-slate-300 bg-white py-2 pl-9 pr-3 text-sm text-slate-900 placeholder:text-slate-400 dark:border-slate-700 dark:bg-[#071426] dark:text-slate-100"
              />
            </div>
            <button
              type="submit"
              className="rounded-lg bg-blue-600 px-3.5 py-2 text-xs font-medium text-white hover:bg-blue-700"
            >
              Search
            </button>
          </form>

          <select
            aria-label="Filter enquiries by status"
            value={statusFilter}
            onChange={(e) => {
              setOffset(0);
              setStatusFilter(e.target.value);
            }}
            className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 dark:border-slate-700 dark:bg-[#071426] dark:text-slate-200"
          >
            <option value="">All Statuses</option>
            {ENQUIRY_STATUSES.map((s) => (
              <option key={s} value={s}>
                Status: {s}
              </option>
            ))}
          </select>

          <select
            aria-label="Filter enquiries by source channel"
            value={channelFilter}
            onChange={(e) => {
              setOffset(0);
              setChannelFilter(e.target.value);
            }}
            className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 dark:border-slate-700 dark:bg-[#071426] dark:text-slate-200"
          >
            <option value="">All Channels</option>
            {ENQUIRY_CHANNELS.map((ch) => (
              <option key={ch} value={ch}>
                {ch.replace(/_/g, ' ')}
              </option>
            ))}
          </select>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => void loadList()}
            disabled={loading}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-[#071426] dark:text-slate-200"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </button>

          {isOwner && can('enquiries:export') && (
            <button
              type="button"
              onClick={() => setExportOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-blue-600 bg-blue-600 px-3.5 py-2 text-xs font-medium text-white hover:bg-blue-700"
            >
              <Download className="h-3.5 w-3.5" />
              Export CSV
            </button>
          )}
        </div>
      </div>

      {error && (
        <div
          role="alert"
          className="rounded-xl border border-rose-300 bg-rose-50 p-4 text-sm text-rose-800 dark:border-rose-800 dark:bg-rose-950/60 dark:text-rose-200"
        >
          {error}
        </div>
      )}

      {/* Enquiries Table */}
      <div className="overflow-hidden rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-[#0D1E35]">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-slate-200 bg-slate-50 text-xs uppercase tracking-wider text-slate-500 dark:border-slate-800 dark:bg-[#071426] dark:text-slate-400">
              <tr>
                <th className="px-4 py-3 font-semibold">Reference</th>
                <th className="px-4 py-3 font-semibold">Client</th>
                <th className="px-4 py-3 font-semibold">Services</th>
                <th className="px-4 py-3 font-semibold">Budget / Timeline</th>
                <th className="px-4 py-3 font-semibold">Status</th>
                <th className="px-4 py-3 font-semibold">Received</th>
                <th className="px-4 py-3 font-semibold text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
              {loading ? (
                <tr>
                  <td colSpan={7} className="px-4 py-8 text-center text-xs text-slate-500">
                    Loading enquiries...
                  </td>
                </tr>
              ) : items.length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-4 py-10 text-center text-sm text-slate-500 dark:text-slate-400">
                    No enquiries matched the selected filters.
                  </td>
                </tr>
              ) : (
                items.map((item) => (
                  <tr
                    key={item.id}
                    className="hover:bg-slate-50/70 dark:hover:bg-[#112642]/60"
                  >
                    <td className="px-4 py-3 align-top">
                      <span className="font-mono text-xs font-semibold text-blue-600 dark:text-blue-400">
                        {item.referenceCode}
                      </span>
                      <div className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
                        {item.sourceChannel.replace(/_/g, ' ')}
                      </div>
                    </td>
                    <td className="px-4 py-3 align-top">
                      <p className="font-medium text-slate-900 dark:text-slate-100">
                        {item.fullName}
                      </p>
                      <p className="text-xs text-slate-500 dark:text-slate-400">{item.email}</p>
                      {item.companyName && (
                        <p className="text-xs text-slate-500 dark:text-slate-400">
                          {item.companyName}
                        </p>
                      )}
                    </td>
                    <td className="px-4 py-3 align-top text-xs">
                      <div className="max-w-[220px] space-y-0.5 text-slate-700 dark:text-slate-300">
                        {item.services.map((s) => (
                          <div key={s} className="truncate">
                            • {s}
                          </div>
                        ))}
                      </div>
                    </td>
                    <td className="px-4 py-3 align-top text-xs">
                      <p className="font-medium text-slate-800 dark:text-slate-200">
                        {item.budgetRange}
                      </p>
                      <p className="text-slate-500 dark:text-slate-400">{item.timeline}</p>
                    </td>
                    <td className="px-4 py-3 align-top">
                      <StatusBadge value={item.status} />
                      <div className="mt-1 text-[11px] text-slate-500 tabular-nums">
                        v{item.version}
                      </div>
                    </td>
                    <td className="px-4 py-3 align-top text-xs text-slate-500 dark:text-slate-400">
                      {formatShortDate(item.createdAt)}
                    </td>
                    <td className="px-4 py-3 align-top text-right">
                      <button
                        type="button"
                        onClick={() => void openDetail(item.id)}
                        className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-[#071426] dark:text-slate-200 dark:hover:bg-slate-800"
                      >
                        Inspect
                      </button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>

        {/* Pagination */}
        <div className="flex items-center justify-between border-t border-slate-200 px-4 py-3 text-xs text-slate-500 dark:border-slate-800 dark:text-slate-400">
          <span className="tabular-nums">
            Showing offset {offset} · {items.length} records on page
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={offset === 0 || loading}
              onClick={() => setOffset((prev) => Math.max(0, prev - PAGE_SIZE))}
              className="rounded border border-slate-300 px-2.5 py-1 disabled:opacity-40 dark:border-slate-700"
            >
              Previous
            </button>
            <button
              type="button"
              disabled={!hasMore || loading}
              onClick={() => setOffset((prev) => prev + PAGE_SIZE)}
              className="rounded border border-slate-300 px-2.5 py-1 disabled:opacity-40 dark:border-slate-700"
            >
              Next
            </button>
          </div>
        </div>
      </div>

      {/* Enquiry Detail Modal / Drawer */}
      {(selected || loadingDetail) && (
        <div
          className="fixed inset-0 z-40 flex justify-end bg-slate-950/50 backdrop-blur-xs"
          role="dialog"
          aria-modal="true"
          aria-label="Enquiry detail drawer"
        >
          <div className="flex h-full w-full max-w-2xl flex-col overflow-y-auto border-l border-slate-200 bg-white p-6 shadow-2xl dark:border-slate-800 dark:bg-[#0D1E35]">
            <div className="flex items-start justify-between border-b border-slate-200 pb-4 dark:border-slate-800">
              <div>
                <p className="font-mono text-xs font-semibold text-blue-600 dark:text-blue-400">
                  {selected?.referenceCode ?? 'Loading...'}
                </p>
                <h2 className="mt-1 text-lg font-bold">
                  {selected?.fullName ?? 'Loading enquiry record'}
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setSelected(null)}
                aria-label="Close detail drawer"
                className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 dark:text-slate-400 dark:hover:bg-slate-800"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            {loadingDetail || !selected ? (
              <p className="py-12 text-center text-sm text-slate-500">Loading record details...</p>
            ) : (
              <div className="mt-5 space-y-5">
                {conflictMessage && (
                  <ConflictBanner
                    message={conflictMessage}
                    onReload={() => void openDetail(selected.id)}
                    reloading={loadingDetail}
                  />
                )}

                {saveMessage && (
                  <div className="rounded-lg border border-emerald-300 bg-emerald-50 px-4 py-2.5 text-xs font-medium text-emerald-800 dark:border-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-200">
                    {saveMessage}
                  </div>
                )}

                {/* Contact & Manual Outreach Links */}
                <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 dark:border-slate-800 dark:bg-[#071426]">
                  <div className="grid grid-cols-1 gap-3 text-xs sm:grid-cols-2">
                    <div>
                      <span className="text-slate-500 dark:text-slate-400">Email</span>
                      <p className="mt-0.5 font-medium">{selected.email}</p>
                    </div>
                    <div>
                      <span className="text-slate-500 dark:text-slate-400">Phone</span>
                      <p className="mt-0.5 font-medium">{selected.phone ?? '—'}</p>
                    </div>
                    <div>
                      <span className="text-slate-500 dark:text-slate-400">Company</span>
                      <p className="mt-0.5 font-medium">{selected.companyName ?? '—'}</p>
                    </div>
                    <div>
                      <span className="text-slate-500 dark:text-slate-400">Budget / Timeline</span>
                      <p className="mt-0.5 font-medium">
                        {selected.budgetRange} · {selected.timeline}
                      </p>
                    </div>
                  </div>

                  <div className="mt-4 flex flex-wrap gap-2 border-t border-slate-200 pt-3 dark:border-slate-800">
                    <a
                      href={buildSafeMailto(selected.email, selected.referenceCode)}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-[#0D1E35] dark:text-slate-200"
                    >
                      <Mail className="h-3.5 w-3.5 text-blue-600" />
                      Compose Manual Email
                    </a>
                    {whatsappHref && (
                      <a
                        href={whatsappHref}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-[#0D1E35] dark:text-slate-200"
                      >
                        <MessageSquare className="h-3.5 w-3.5 text-emerald-600" />
                        Open WhatsApp Handoff
                        <ExternalLink className="h-3 w-3 opacity-60" />
                      </a>
                    )}
                  </div>
                </div>

                {/* Project Scope & DPDP Consent Metadata */}
                <div className="space-y-3 rounded-xl border border-slate-200 p-4 text-xs dark:border-slate-800">
                  <div>
                    <span className="font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                      Requested Services
                    </span>
                    <div className="mt-1.5 flex flex-wrap gap-1.5">
                      {selected.services.map((srv) => (
                        <span
                          key={srv}
                          className="rounded border border-slate-200 bg-slate-100 px-2 py-0.5 text-xs dark:border-slate-700 dark:bg-slate-800"
                        >
                          {srv}
                        </span>
                      ))}
                    </div>
                  </div>

                  <div>
                    <span className="font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                      Project Brief
                    </span>
                    <p className="mt-1 whitespace-pre-wrap text-sm leading-relaxed text-slate-700 dark:text-slate-200">
                      {selected.projectDescription || 'No detailed description supplied.'}
                    </p>
                  </div>

                  <div className="grid grid-cols-1 gap-2 border-t border-slate-200 pt-3 text-[11px] text-slate-500 sm:grid-cols-2 dark:border-slate-800 dark:text-slate-400">
                    <div>Lawful Basis: {selected.lawfulBasis}</div>
                    <div>Privacy Notice: {selected.privacyNoticeVersion}</div>
                    <div>Processing Consent: {selected.processingConsent ? 'Yes' : 'No'}</div>
                    <div>Legal Hold: {selected.legalHold ? 'Active' : 'None'}</div>
                    <div className="sm:col-span-2">
                      Consent Recorded: {formatUtcAndIst(selected.consentRecordedAt)}
                    </div>
                    <div className="sm:col-span-2">
                      Created: {formatUtcAndIst(selected.createdAt)}
                    </div>
                  </div>
                </div>

                {/* Status Triage Form */}
                {can('enquiries:triage') && (
                  <div className="space-y-3 rounded-xl border border-slate-200 p-4 dark:border-slate-800">
                    <div className="flex items-center justify-between">
                      <h3 className="text-sm font-semibold">Triage & Internal Notes</h3>
                      <span className="font-mono text-xs text-slate-500 tabular-nums">
                        Version {selected.version}
                      </span>
                    </div>

                    <div>
                      <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                        Workflow Status
                      </label>
                      <select
                        aria-label="Enquiry workflow status"
                        value={editStatus}
                        onChange={(e) => setEditStatus(e.target.value)}
                        className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 dark:border-slate-700 dark:bg-[#071426] dark:text-slate-100"
                      >
                        {allowedNextStatuses.map((st) => (
                          <option key={st} value={st}>
                            {st}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div>
                      <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                        Internal Notes (Admin-only, max 4000 chars)
                      </label>
                      <textarea
                        rows={4}
                        value={editNotes}
                        onChange={(e) => setEditNotes(e.target.value)}
                        placeholder="Record qualification outcome, manual follow-up timestamp, or next steps..."
                        className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 dark:border-slate-700 dark:bg-[#071426] dark:text-slate-100"
                      />
                    </div>

                    <div className="flex justify-end">
                      <button
                        type="button"
                        disabled={saving}
                        onClick={() => void handleSaveTriage()}
                        className="rounded-lg bg-blue-600 px-4 py-2 text-xs font-medium text-white hover:bg-blue-700 disabled:opacity-50"
                      >
                        {saving ? 'Saving...' : 'Save Triage Update'}
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      )}

      <ConfirmDialog
        open={exportOpen}
        title="Export Confidential Enquiry Records (CSV)"
        description="This Owner-only export contains client personal data (names, emails, phones, companies) bounded to max 250 matching rows. Spreadsheet formula prefixes (=, +, -, @) are neutralized with a leading apostrophe, and an ENQUIRY_EXPORTED audit event will be logged."
        confirmLabel="Download CSV Export"
        variant="warning"
        busy={exporting}
        onCancel={() => setExportOpen(false)}
        onConfirm={() => void handleExportCsv()}
      />
    </div>
  );
}
