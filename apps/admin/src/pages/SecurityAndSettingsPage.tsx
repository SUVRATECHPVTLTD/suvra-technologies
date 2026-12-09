import { Lock, RefreshCw, Server, ShieldCheck } from 'lucide-react';
import { StatusBadge } from '../components/StatusBadge';
import { ADMIN_SITE_CONFIG } from '../config/site';
import { useAuth } from '../lib/authContext';
import { formatBytes, formatNumber } from '../lib/format';

export function SecurityAndSettingsPage() {
  const { actor, securityContext, isOwner, can, refreshSession, loading } = useAuth();

  if (!isOwner || !can('security:inspect')) {
    return (
      <div className="rounded-xl border border-amber-300 bg-amber-50 p-6 text-sm text-amber-950 dark:border-amber-800 dark:bg-amber-950/50 dark:text-amber-200">
        <div className="flex items-center gap-2 font-semibold">
          <Lock className="h-4 w-4" />
          <span>Owner Role Required</span>
        </div>
        <p className="mt-1.5 text-xs">
          Security posture and runtime gate inspection (`security:inspect`) are restricted to the
          Owner role.
        </p>
      </div>
    );
  }

  const flags = securityContext?.runtimeFlags;
  const limits = securityContext?.limits;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-[#0D1E35]">
        <div>
          <div className="flex items-center gap-2">
            <ShieldCheck className="h-4 w-4 text-emerald-600" />
            <h2 className="text-base font-bold">Zero Trust Security Posture & Runtime Flags</h2>
          </div>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            Non-secret environment gate status, storage limits, and Worker release readiness.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void refreshSession()}
          disabled={loading}
          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium dark:border-slate-700 dark:bg-[#071426]"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
          Refresh Posture
        </button>
      </div>

      {/* Actor & Corporate Baseline */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <div className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-[#0D1E35]">
          <h3 className="text-sm font-semibold">Authenticated Session</h3>
          <dl className="mt-3 space-y-2 text-xs">
            <div className="flex justify-between gap-4">
              <dt className="text-slate-500">Actor Email</dt>
              <dd className="font-mono font-medium">{actor?.email ?? '—'}</dd>
            </div>
            <div className="flex justify-between gap-4">
              <dt className="text-slate-500">RBAC Role</dt>
              <dd>{actor ? <StatusBadge value={actor.role} /> : '—'}</dd>
            </div>
            <div className="flex justify-between gap-4">
              <dt className="text-slate-500">Auth Method</dt>
              <dd className="font-mono">{actor?.authMethod ?? '—'}</dd>
            </div>
            <div className="flex justify-between gap-4">
              <dt className="text-slate-500">Environment</dt>
              <dd>
                <StatusBadge value={securityContext?.environment ?? 'local'} />
              </dd>
            </div>
            <div className="flex justify-between gap-4">
              <dt className="text-slate-500">Zero Trust JWT</dt>
              <dd>{securityContext?.zeroTrustEnforced ? 'Enforced' : 'Local Dev Mode'}</dd>
            </div>
            <div className="flex justify-between gap-4">
              <dt className="text-slate-500">Admin CORS Isolated</dt>
              <dd>{securityContext?.adminCorsIsolated ? 'Yes' : 'No'}</dd>
            </div>
            <div className="flex justify-between gap-4">
              <dt className="text-slate-500">Turnstile Enforced</dt>
              <dd>{securityContext?.turnstileEnforced ? 'Yes' : 'Dev Bypass'}</dd>
            </div>
          </dl>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-[#0D1E35]">
          <h3 className="text-sm font-semibold">Corporate Governance Baseline</h3>
          <dl className="mt-3 space-y-2 text-xs">
            <div className="flex justify-between gap-4">
              <dt className="text-slate-500">Legal Entity</dt>
              <dd className="font-medium">{ADMIN_SITE_CONFIG.companyName}</dd>
            </div>
            <div className="flex justify-between gap-4">
              <dt className="text-slate-500">Founder & CEO</dt>
              <dd className="font-medium">{ADMIN_SITE_CONFIG.founderName}</dd>
            </div>
            <div className="flex justify-between gap-4">
              <dt className="text-slate-500">Public Website URL</dt>
              <dd className="font-mono">{ADMIN_SITE_CONFIG.publicWebsiteUrl}</dd>
            </div>
            <div className="flex justify-between gap-4">
              <dt className="text-slate-500">Currency Standard</dt>
              <dd className="font-medium">INR (₹ / en-IN exclusive)</dd>
            </div>
            <div className="border-t border-slate-200 pt-2 text-[11px] text-slate-500 dark:border-slate-800">
              {ADMIN_SITE_CONFIG.suvrixaNote}
            </div>
          </dl>
        </div>
      </div>

      {/* Operational Release Readiness Panel */}
      <div className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-[#0D1E35]">
        <div className="flex items-center gap-2 border-b border-slate-200 pb-3 dark:border-slate-800">
          <Server className="h-4 w-4 text-blue-600" />
          <h3 className="text-sm font-semibold">
            Operational Release Readiness (Environment-Managed Gates)
          </h3>
        </div>
        <p className="mt-2 text-xs text-slate-500 dark:text-slate-400">
          These environment flags live in Cloudflare Worker bindings (`wrangler.jsonc` / secrets)
          and cannot be elevated from browser UI controls—preserving strict deployment isolation.
        </p>

        {flags && (
          <div className="mt-4 grid grid-cols-1 gap-3 text-xs sm:grid-cols-2 lg:grid-cols-3">
            <div className="flex items-center justify-between rounded-lg border border-slate-200 p-3 dark:border-slate-800">
              <span className="font-mono">ENABLE_ENQUIRY_INTAKE</span>
              <StatusBadge value={flags.enableEnquiryIntake ? 'enabled' : 'disabled'} tone={flags.enableEnquiryIntake ? 'success' : 'neutral'} />
            </div>
            <div className="flex items-center justify-between rounded-lg border border-slate-200 p-3 dark:border-slate-800">
              <span className="font-mono">ENABLE_PUBLIC_CMS_API</span>
              <StatusBadge value={flags.enablePublicCmsApi ? 'enabled' : 'disabled'} tone={flags.enablePublicCmsApi ? 'success' : 'neutral'} />
            </div>
            <div className="flex items-center justify-between rounded-lg border border-slate-200 p-3 dark:border-slate-800">
              <span className="font-mono">ENABLE_PRICING_PUBLICATION</span>
              <StatusBadge value={flags.enablePricingPublication ? 'enabled' : 'disabled'} tone={flags.enablePricingPublication ? 'success' : 'neutral'} />
            </div>
            <div className="flex items-center justify-between rounded-lg border border-slate-200 p-3 dark:border-slate-800">
              <span className="font-mono">ENABLE_MEDIA_STORAGE</span>
              <StatusBadge value={flags.enableMediaStorage ? 'enabled' : 'disabled'} tone={flags.enableMediaStorage ? 'success' : 'neutral'} />
            </div>
            <div className="flex items-center justify-between rounded-lg border border-slate-200 p-3 dark:border-slate-800">
              <span className="font-mono">ENABLE_PRIVATE_ATTACHMENTS</span>
              <StatusBadge value={flags.enablePrivateAttachments ? 'enabled' : 'disabled'} tone={flags.enablePrivateAttachments ? 'success' : 'neutral'} />
            </div>
            <div className="flex items-center justify-between rounded-lg border border-slate-200 p-3 dark:border-slate-800">
              <span className="font-mono">ENABLE_ASSISTANT_AI</span>
              <StatusBadge value={flags.enableAssistantAi ? 'enabled' : 'disabled'} tone={flags.enableAssistantAi ? 'success' : 'neutral'} />
            </div>
          </div>
        )}
      </div>

      {/* Runtime Guardrail Limits */}
      {limits && (
        <div className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-[#0D1E35]">
          <h3 className="text-sm font-semibold">Hard Security & Free-Tier Guardrail Limits</h3>
          <div className="mt-3 grid grid-cols-2 gap-3 text-xs sm:grid-cols-3 lg:grid-cols-5 tabular-nums">
            <div className="rounded-lg border border-slate-200 p-3 dark:border-slate-800">
              <p className="text-slate-500">Max Image Upload</p>
              <p className="mt-1 font-semibold">{formatBytes(limits.maxImageUploadBytes)}</p>
            </div>
            <div className="rounded-lg border border-slate-200 p-3 dark:border-slate-800">
              <p className="text-slate-500">Max Private Doc</p>
              <p className="mt-1 font-semibold">{formatBytes(limits.maxPrivateDocBytes)}</p>
            </div>
            <div className="rounded-lg border border-slate-200 p-3 dark:border-slate-800">
              <p className="text-slate-500">Public Bucket Cap</p>
              <p className="mt-1 font-semibold">{formatBytes(limits.maxPublicMediaBucketBytes)}</p>
            </div>
            <div className="rounded-lg border border-slate-200 p-3 dark:border-slate-800">
              <p className="text-slate-500">Max Daily Requests</p>
              <p className="mt-1 font-semibold">{formatNumber(limits.assistantMaxDailyRequests)}</p>
            </div>
            <div className="rounded-lg border border-slate-200 p-3 dark:border-slate-800">
              <p className="text-slate-500">Max Daily Neurons</p>
              <p className="mt-1 font-semibold">{formatNumber(limits.assistantMaxDailyNeurons)}</p>
            </div>
          </div>
        </div>
      )}

      {/* Owner-Only Read-Only Backup & Disaster Recovery Readiness */}
      <div className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-[#0D1E35]">
        <div className="flex items-center justify-between gap-3 border-b border-slate-200 pb-3 dark:border-slate-800">
          <div className="flex items-center gap-2">
            <Lock className="h-4 w-4 text-slate-600 dark:text-slate-300" />
            <h3 className="text-sm font-semibold">
              Backup & Disaster Recovery Readiness (Owner Read-Only)
            </h3>
          </div>
          <StatusBadge
            value={securityContext?.backupReadiness?.configured ? 'configured' : 'unconfigured'}
            tone="neutral"
          />
        </div>
        <p className="mt-2 text-xs text-slate-500 dark:text-slate-400">
          {securityContext?.backupReadiness?.note ??
            'No live authenticated backup status source is connected to the Worker runtime. Encrypted backups and isolated disaster recovery drills operate solely through the isolated operator tooling.'}
        </p>
        <div className="mt-4 grid grid-cols-1 gap-3 text-xs sm:grid-cols-2 lg:grid-cols-4">
          <div className="flex items-center justify-between rounded-lg border border-slate-200 p-3 dark:border-slate-800">
            <span className="font-mono">BACKUP_REMOTE_ENABLED</span>
            <StatusBadge
              value={securityContext?.backupReadiness?.remoteBackupEnabled ? 'enabled' : 'disabled'}
              tone="neutral"
            />
          </div>
          <div className="flex items-center justify-between rounded-lg border border-slate-200 p-3 dark:border-slate-800">
            <span className="font-mono">BACKUP_SCHEDULE_ENABLED</span>
            <StatusBadge
              value={securityContext?.backupReadiness?.scheduleEnabled ? 'enabled' : 'disabled'}
              tone="neutral"
            />
          </div>
          <div className="flex items-center justify-between rounded-lg border border-slate-200 p-3 dark:border-slate-800">
            <span className="font-mono">BACKUP_RETENTION_ENABLED</span>
            <StatusBadge
              value={securityContext?.backupReadiness?.retentionEnabled ? 'enabled' : 'disabled'}
              tone="neutral"
            />
          </div>
          <div className="flex items-center justify-between rounded-lg border border-slate-200 p-3 dark:border-slate-800">
            <span className="font-mono">BROWSER_RESTORE_CONTROLS</span>
            <StatusBadge value="disabled" tone="neutral" />
          </div>
        </div>
      </div>
    </div>
  );
}
