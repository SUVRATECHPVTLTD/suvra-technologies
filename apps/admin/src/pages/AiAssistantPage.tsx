import { useCallback, useEffect, useState } from 'react';
import { Activity, Bot, Power, RefreshCw, ShieldAlert } from 'lucide-react';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { ConflictBanner } from '../components/ConflictBanner';
import { StatusBadge } from '../components/StatusBadge';
import { adminApi } from '../lib/apiClient';
import { useAuth } from '../lib/authContext';
import { formatNumber } from '../lib/format';
import type { AdminAssistantResponse, AssistantUsageLogRow } from '../types/admin';

export function AiAssistantPage() {
  const { isOwner, can } = useAuth();
  const [data, setData] = useState<AdminAssistantResponse | null>(null);
  const [history, setHistory] = useState<AssistantUsageLogRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [conflictMsg, setConflictMsg] = useState<string | null>(null);

  // Config Editor State
  const [enabled, setEnabled] = useState(true);
  const [aiBackendEnabled, setAiBackendEnabled] = useState(false);
  const [activeModelId, setActiveModelId] = useState('');
  const [maxInputChars, setMaxInputChars] = useState(600);
  const [maxOutputTokens, setMaxOutputTokens] = useState(256);
  const [maxContextTurns, setMaxContextTurns] = useState(4);
  const [maxSessionAiRequests, setMaxSessionAiRequests] = useState(10);
  const [sessionWindowSeconds, setSessionWindowSeconds] = useState(900);
  const [dailyAiBudgetRequests, setDailyAiBudgetRequests] = useState(200);
  const [dailyNeuronBudget, setDailyNeuronBudget] = useState(4000);
  const [maxConcurrentAi, setMaxConcurrentAi] = useState(3);
  const [requestTimeoutMs, setRequestTimeoutMs] = useState(8000);
  const [welcomeMessage, setWelcomeMessage] = useState('');
  const [fallbackMessage, setFallbackMessage] = useState('');
  const [saving, setSaving] = useState(false);

  const [killModalOpen, setKillModalOpen] = useState(false);
  const [killBusy, setKillBusy] = useState(false);

  const populateForm = (d: AdminAssistantResponse) => {
    const c = d.config;
    setEnabled(c.enabled === 1);
    setAiBackendEnabled(c.aiBackendEnabled === 1);
    setActiveModelId(c.activeModelId);
    setMaxInputChars(c.maxInputChars);
    setMaxOutputTokens(c.maxOutputTokens);
    setMaxContextTurns(c.maxContextTurns);
    setMaxSessionAiRequests(c.maxSessionAiRequests);
    setSessionWindowSeconds(c.sessionWindowSeconds);
    setDailyAiBudgetRequests(c.dailyAiBudgetRequests);
    setDailyNeuronBudget(c.dailyNeuronBudget);
    setMaxConcurrentAi(c.maxConcurrentAi);
    setRequestTimeoutMs(c.requestTimeoutMs);
    setWelcomeMessage(c.welcomeMessage);
    setFallbackMessage(c.fallbackMessage);
  };

  const loadAll = useCallback(async () => {
    setLoading(true);
    setError(null);
    setConflictMsg(null);
    const [cfgRes, usageRes] = await Promise.all([
      adminApi.getAssistantConfig(),
      adminApi.getAssistantUsage(30),
    ]);
    setLoading(false);
    if (!cfgRes.ok || !cfgRes.data) {
      setError(cfgRes.error?.message ?? 'Failed to load AI Assistant state.');
      return;
    }
    setData(cfgRes.data);
    populateForm(cfgRes.data);
    if (usageRes.ok && usageRes.data) {
      setHistory(usageRes.data.dailyLogs);
    }
  }, []);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const handleKillSwitch = async (reason?: string) => {
    if (!data) return;
    const nextState = data.config.aiBackendEnabled !== 1;
    setKillBusy(true);
    setError(null);
    setNotice(null);
    const res = await adminApi.toggleAssistantKillSwitch({
      expectedVersion: data.config.version,
      aiBackendEnabled: nextState,
      reason: reason ?? (nextState ? 'Enabled by Owner' : 'Emergency kill switch activated'),
    });
    setKillBusy(false);
    setKillModalOpen(false);
    if (res.status === 409) {
      setConflictMsg(res.error?.message ?? 'Version conflict.');
      return;
    }
    if (!res.ok) {
      setError(res.error?.message ?? 'Failed to toggle AI kill switch.');
      return;
    }
    setNotice(
      nextState
        ? 'AI Backend enabled in D1 config (subject to Worker runtime gate).'
        : 'Emergency Kill Switch Activated — AI Backend disabled immediately.'
    );
    await loadAll();
  };

  const handleSaveConfig = async () => {
    if (!data) return;
    setSaving(true);
    setError(null);
    setNotice(null);
    setConflictMsg(null);
    const res = await adminApi.updateAssistantConfig({
      expectedVersion: data.config.version,
      enabled,
      aiBackendEnabled,
      activeModelId,
      maxInputChars,
      maxOutputTokens,
      maxContextTurns,
      maxSessionAiRequests,
      sessionWindowSeconds,
      dailyAiBudgetRequests,
      dailyNeuronBudget,
      maxConcurrentAi,
      requestTimeoutMs,
      welcomeMessage: welcomeMessage.trim(),
      fallbackMessage: fallbackMessage.trim(),
    });
    setSaving(false);
    if (res.status === 409) {
      setConflictMsg(res.error?.message ?? 'Version conflict updating assistant settings.');
      return;
    }
    if (!res.ok || !res.data) {
      setError(res.error?.message ?? 'Failed to save AI Assistant configuration.');
      return;
    }
    setNotice(`Saved assistant configuration (v${res.data.version}).`);
    await loadAll();
  };

  return (
    <div className="space-y-5">
      {data && (
        <div className="flex flex-col gap-3 rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-[#0D1E35] lg:flex-row lg:items-center lg:justify-between">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <Bot className="h-4 w-4 text-cyan-600" />
              <h2 className="text-base font-bold">Suvra AI Assistant & Cost Control</h2>
              <StatusBadge
                value={data.config.aiBackendEnabled === 1 ? 'AI Backend ON' : 'Kill Switch Active'}
                tone={data.config.aiBackendEnabled === 1 ? 'success' : 'danger'}
              />
              <StatusBadge value={data.circuitBreaker.state} />
            </div>
            <p className="text-xs text-slate-600 dark:text-slate-300">
              Runtime Provider Mode:{' '}
              <strong className="font-mono">{data.runtimeGate.assistantProviderMode}</strong> ·
              Env Gate ENABLE_ASSISTANT_AI:{' '}
              <strong>{data.runtimeGate.enableAssistantAi ? 'true' : 'false'}</strong> · Workers AI
              Binding: <strong>{data.runtimeGate.hasAiBinding ? 'Attached' : 'Synthetic/None'}</strong>{' '}
              · Daily Budget Reset: <strong>00:00 UTC / 05:30 IST</strong>
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => void loadAll()}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium dark:border-slate-700 dark:bg-[#071426]"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
              Refresh
            </button>

            {isOwner && can('assistant:manage') && (
              <button
                type="button"
                onClick={() => setKillModalOpen(true)}
                className={`inline-flex items-center gap-1.5 rounded-lg px-4 py-2 text-xs font-semibold text-white ${
                  data.config.aiBackendEnabled === 1
                    ? 'bg-rose-600 hover:bg-rose-700'
                    : 'bg-emerald-600 hover:bg-emerald-700'
                }`}
              >
                <Power className="h-3.5 w-3.5" />
                {data.config.aiBackendEnabled === 1
                  ? 'Emergency Kill Switch (Disable AI)'
                  : 'Re-enable AI Backend'}
              </button>
            )}
          </div>
        </div>
      )}

      {data && !data.runtimeGate.enableAssistantAi && (
        <div className="flex items-start gap-2.5 rounded-xl border border-amber-300 bg-amber-50 p-4 text-xs text-amber-950 dark:border-amber-800 dark:bg-amber-950/50 dark:text-amber-200">
          <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-amber-700 dark:text-amber-400" />
          <p>
            Runtime environment gate <strong>ENABLE_ASSISTANT_AI</strong> is false. Public AI calls
            remain disabled or served via deterministic FAQ routing regardless of D1 toggle state.
          </p>
        </div>
      )}

      {conflictMsg && (
        <ConflictBanner message={conflictMsg} onReload={() => void loadAll()} reloading={loading} />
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

      {data && (
        <>
          {/* Today's Counters */}
          <div className="grid grid-cols-2 gap-4 lg:grid-cols-5">
            <div className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-[#0D1E35]">
              <p className="text-[11px] font-semibold uppercase text-slate-500">AI Requests</p>
              <p className="mt-1.5 text-2xl font-bold tabular-nums">
                {formatNumber(data.todayUsage.aiRequestCount)}{' '}
                <span className="text-xs font-normal text-slate-500">
                  / {formatNumber(data.config.dailyAiBudgetRequests)}
                </span>
              </p>
            </div>
            <div className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-[#0D1E35]">
              <p className="text-[11px] font-semibold uppercase text-slate-500">FAQ Intercepts</p>
              <p className="mt-1.5 text-2xl font-bold tabular-nums">
                {formatNumber(data.todayUsage.faqInterceptCount)}
              </p>
            </div>
            <div className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-[#0D1E35]">
              <p className="text-[11px] font-semibold uppercase text-slate-500">
                Neurons (Est + Res)
              </p>
              <p className="mt-1.5 text-2xl font-bold tabular-nums">
                {formatNumber(
                  data.todayUsage.neuronsReserved + data.todayUsage.neuronsEstimated
                )}{' '}
                <span className="text-xs font-normal text-slate-500">
                  / {formatNumber(data.config.dailyNeuronBudget)}
                </span>
              </p>
            </div>
            <div className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-[#0D1E35]">
              <p className="text-[11px] font-semibold uppercase text-slate-500">
                Safety Blocks
              </p>
              <p className="mt-1.5 text-2xl font-bold tabular-nums">
                {formatNumber(
                  data.todayUsage.promptInjectionBlockedCount +
                    data.todayUsage.sensitiveDataBlockedCount
                )}
              </p>
            </div>
            <div className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-[#0D1E35]">
              <p className="text-[11px] font-semibold uppercase text-slate-500">
                Quota Rejected
              </p>
              <p className="mt-1.5 text-2xl font-bold tabular-nums">
                {formatNumber(data.todayUsage.quotaRejectedCount)}
              </p>
            </div>
          </div>

          {/* Configuration Editor (Owner editable, Editor read-only) */}
          <div className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-[#0D1E35]">
            <div className="flex items-center justify-between border-b border-slate-200 pb-3 dark:border-slate-800">
              <h3 className="text-sm font-semibold">
                Assistant Runtime Bounds & Model Catalog (v{data.config.version})
              </h3>
              {!isOwner && <span className="text-xs text-slate-500">Read-only for Editor</span>}
            </div>

            <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
              <div>
                <label className="block text-xs font-medium">Workers AI Model</label>
                <select
                  aria-label="Workers AI Model"
                  disabled={!isOwner}
                  value={activeModelId}
                  onChange={(e) => setActiveModelId(e.target.value)}
                  className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-xs disabled:opacity-60 dark:border-slate-700 dark:bg-[#071426]"
                >
                  {data.models.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.displayName}
                      {m.recommendedDefault ? ' (Default)' : ''}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs font-medium">
                  Daily AI Request Budget (max {data.runtimeGate.hardCaps.maxDailyRequests})
                </label>
                <input
                  type="number"
                  disabled={!isOwner}
                  min={0}
                  max={data.runtimeGate.hardCaps.maxDailyRequests}
                  value={dailyAiBudgetRequests}
                  onChange={(e) => setDailyAiBudgetRequests(Number(e.target.value))}
                  className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs tabular-nums dark:border-slate-700 dark:bg-[#071426]"
                />
              </div>

              <div>
                <label className="block text-xs font-medium">
                  Daily Neuron Budget (max {data.runtimeGate.hardCaps.maxDailyNeurons})
                </label>
                <input
                  type="number"
                  disabled={!isOwner}
                  min={0}
                  max={data.runtimeGate.hardCaps.maxDailyNeurons}
                  value={dailyNeuronBudget}
                  onChange={(e) => setDailyNeuronBudget(Number(e.target.value))}
                  className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs tabular-nums dark:border-slate-700 dark:bg-[#071426]"
                />
              </div>

              <div>
                <label className="block text-xs font-medium">Max Input Chars (100–2000)</label>
                <input
                  type="number"
                  disabled={!isOwner}
                  min={100}
                  max={2000}
                  value={maxInputChars}
                  onChange={(e) => setMaxInputChars(Number(e.target.value))}
                  className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs tabular-nums dark:border-slate-700 dark:bg-[#071426]"
                />
              </div>

              <div>
                <label className="block text-xs font-medium">Max Output Tokens (64–1000)</label>
                <input
                  type="number"
                  disabled={!isOwner}
                  min={64}
                  max={1000}
                  value={maxOutputTokens}
                  onChange={(e) => setMaxOutputTokens(Number(e.target.value))}
                  className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs tabular-nums dark:border-slate-700 dark:bg-[#071426]"
                />
              </div>

              <div>
                <label className="block text-xs font-medium">Request Timeout ms (1000–15000)</label>
                <input
                  type="number"
                  disabled={!isOwner}
                  min={1000}
                  max={15000}
                  value={requestTimeoutMs}
                  onChange={(e) => setRequestTimeoutMs(Number(e.target.value))}
                  className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs tabular-nums dark:border-slate-700 dark:bg-[#071426]"
                />
              </div>

              <div>
                <label className="block text-xs font-medium">Max Context Turns (0–8)</label>
                <input
                  type="number"
                  disabled={!isOwner}
                  min={0}
                  max={8}
                  value={maxContextTurns}
                  onChange={(e) => setMaxContextTurns(Number(e.target.value))}
                  className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs tabular-nums dark:border-slate-700 dark:bg-[#071426]"
                />
              </div>

              <div>
                <label className="block text-xs font-medium">Session AI Requests (1–50)</label>
                <input
                  type="number"
                  disabled={!isOwner}
                  min={1}
                  max={50}
                  value={maxSessionAiRequests}
                  onChange={(e) => setMaxSessionAiRequests(Number(e.target.value))}
                  className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs tabular-nums dark:border-slate-700 dark:bg-[#071426]"
                />
              </div>

              <div>
                <label className="block text-xs font-medium">
                  Max Concurrent AI (1–{data.runtimeGate.hardCaps.maxConcurrentAi})
                </label>
                <input
                  type="number"
                  disabled={!isOwner}
                  min={1}
                  max={data.runtimeGate.hardCaps.maxConcurrentAi}
                  value={maxConcurrentAi}
                  onChange={(e) => setMaxConcurrentAi(Number(e.target.value))}
                  className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs tabular-nums dark:border-slate-700 dark:bg-[#071426]"
                />
              </div>

              <div className="sm:col-span-2 lg:col-span-3 grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <label className="block text-xs font-medium">Welcome Message</label>
                  <textarea
                    rows={3}
                    disabled={!isOwner}
                    value={welcomeMessage}
                    onChange={(e) => setWelcomeMessage(e.target.value)}
                    className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-[#071426]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium">Fallback Message</label>
                  <textarea
                    rows={3}
                    disabled={!isOwner}
                    value={fallbackMessage}
                    onChange={(e) => setFallbackMessage(e.target.value)}
                    className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-[#071426]"
                  />
                </div>
              </div>
            </div>

            {isOwner && can('assistant:manage') && (
              <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 pt-4 dark:border-slate-800">
                <div className="flex flex-wrap gap-4 text-xs">
                  <label className="flex items-center gap-2">
                    <input
                      type="checkbox"
                      checked={enabled}
                      onChange={(e) => setEnabled(e.target.checked)}
                    />
                    Widget Enabled
                  </label>
                  <label className="flex items-center gap-2">
                    <input
                      type="checkbox"
                      checked={aiBackendEnabled}
                      onChange={(e) => setAiBackendEnabled(e.target.checked)}
                    />
                    AI Backend Enabled
                  </label>
                </div>
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => void handleSaveConfig()}
                  className="rounded-lg bg-blue-600 px-4 py-2 text-xs font-medium text-white hover:bg-blue-700 disabled:opacity-50"
                >
                  {saving ? 'Saving...' : 'Save Assistant Settings'}
                </button>
              </div>
            )}
          </div>

          {/* 30-Day Usage History Table */}
          <div className="overflow-hidden rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-[#0D1E35]">
            <div className="flex items-center gap-2 border-b border-slate-200 px-5 py-3 dark:border-slate-800">
              <Activity className="h-4 w-4 text-slate-500" />
              <h3 className="text-sm font-semibold">30-Day Assistant Usage Logs</h3>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-slate-200 bg-slate-50 uppercase text-slate-500 dark:border-slate-800 dark:bg-[#071426] dark:text-slate-400">
                  <tr>
                    <th className="px-4 py-2.5">UTC Day</th>
                    <th className="px-4 py-2.5">AI Reqs</th>
                    <th className="px-4 py-2.5">FAQ</th>
                    <th className="px-4 py-2.5">Neurons Est</th>
                    <th className="px-4 py-2.5">Confirmed</th>
                    <th className="px-4 py-2.5">Blocks</th>
                    <th className="px-4 py-2.5">Failures</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 tabular-nums dark:divide-slate-800">
                  {history.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="px-4 py-6 text-center text-slate-500">
                        No assistant usage buckets recorded in the last 30 days.
                      </td>
                    </tr>
                  ) : (
                    history.map((row) => (
                      <tr key={row.dayBucket}>
                        <td className="px-4 py-2 font-mono">{row.dayBucket}</td>
                        <td className="px-4 py-2">{formatNumber(row.aiRequestCount)}</td>
                        <td className="px-4 py-2">{formatNumber(row.faqInterceptCount)}</td>
                        <td className="px-4 py-2">{formatNumber(row.neuronsEstimated)}</td>
                        <td className="px-4 py-2">{formatNumber(row.neuronsProviderConfirmed)}</td>
                        <td className="px-4 py-2">
                          {formatNumber(
                            row.promptInjectionBlockedCount + row.sensitiveDataBlockedCount
                          )}
                        </td>
                        <td className="px-4 py-2">{formatNumber(row.aiFailureCount)}</td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}

      <ConfirmDialog
        open={killModalOpen}
        title={
          data?.config.aiBackendEnabled === 1
            ? 'Activate Emergency AI Kill Switch'
            : 'Re-enable AI Assistant Backend'
        }
        description={
          data?.config.aiBackendEnabled === 1
            ? 'Immediately disables all LLM inference calls in D1 config while keeping deterministic FAQ routing operational.'
            : 'Re-enables AI backend inference in D1 config (still gated by ENABLE_ASSISTANT_AI).'
        }
        confirmLabel={
          data?.config.aiBackendEnabled === 1 ? 'Disable AI Immediately' : 'Re-enable AI'
        }
        variant={data?.config.aiBackendEnabled === 1 ? 'danger' : 'warning'}
        requireReason={true}
        reasonLabel="Operational Reason"
        reasonMinLength={3}
        busy={killBusy}
        onCancel={() => setKillModalOpen(false)}
        onConfirm={(r) => void handleKillSwitch(r)}
      />
    </div>
  );
}
