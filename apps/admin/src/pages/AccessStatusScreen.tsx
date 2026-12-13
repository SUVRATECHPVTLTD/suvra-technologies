import { Lock, RefreshCw, ShieldAlert } from 'lucide-react';
import { ADMIN_SITE_CONFIG } from '../config/site';
import { BrandHorizontalLockup } from '../components/BrandMark';
import { LOCAL_DEV_AUTH_UI_ENABLED, setInMemoryDevAuthEmail } from '../lib/apiClient';
import { useAuth } from '../lib/authContext';

export function AccessStatusScreen() {
  const { authError, theme, refreshSession, localDevModeActive } = useAuth();
  const isForbidden = authError?.status === 403;

  return (
    <main
      id="admin-main-content"
      className="flex min-h-screen flex-col items-center justify-center bg-[#F8FAFC] p-6 text-[#071426] dark:bg-[#071426] dark:text-[#F8FAFC]"
    >
      <div className="w-full max-w-lg rounded-2xl border border-slate-200 bg-white p-8 shadow-xl dark:border-slate-800 dark:bg-[#0D1E35]">
        <div className="mb-6 flex items-center justify-between border-b border-slate-200 pb-5 dark:border-slate-800">
          <BrandHorizontalLockup theme={theme} height={34} />
          <span className="rounded border border-slate-300 bg-slate-100 px-2 py-0.5 text-[11px] font-semibold uppercase tracking-wide text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300">
            Zero Trust Console
          </span>
        </div>

        <div
          role={isForbidden ? 'alert' : 'status'}
          className="flex items-start gap-3.5"
        >
          <div
            aria-hidden="true"
            className={`mt-0.5 flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border ${
              isForbidden
                ? 'border-rose-300 bg-rose-50 text-rose-700 dark:border-rose-800 dark:bg-rose-950/60 dark:text-rose-300'
                : 'border-amber-300 bg-amber-50 text-amber-700 dark:border-amber-800 dark:bg-amber-950/60 dark:text-amber-300'
            }`}
          >
            {isForbidden ? <ShieldAlert className="h-5 w-5" aria-hidden="true" /> : <Lock className="h-5 w-5" aria-hidden="true" />}
          </div>
          <div>
            <h1 className="text-lg font-bold tracking-tight">
              {isForbidden
                ? 'Access Restricted — Allowlisted Identity Required'
                : 'Zero Trust Authentication Required'}
            </h1>
            <p className="mt-1.5 text-sm leading-relaxed text-slate-600 dark:text-slate-300">
              {authError?.message ??
                'Your Cloudflare Access identity could not be verified or your administrative session has expired.'}
            </p>
            {authError?.code && (
              <p className="mt-2 font-mono text-xs text-slate-600 dark:text-slate-400">
                Code: {authError.code} {authError.status > 0 ? `(HTTP ${authError.status})` : ''}
              </p>
            )}
          </div>
        </div>

        <div className="mt-6 flex flex-wrap items-center gap-3">
          <button
            type="button"
            onClick={() => void refreshSession()}
            className="inline-flex items-center gap-2 rounded-lg bg-blue-600 px-4 py-2 text-sm font-medium text-white hover:bg-blue-700"
          >
            <RefreshCw className="h-4 w-4" aria-hidden="true" />
            Retry Session Check
          </button>

          <a
            href="/cdn-cgi/access/login"
            className="inline-flex items-center gap-2 rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
          >
            Re-authenticate via Cloudflare Access
          </a>

          {LOCAL_DEV_AUTH_UI_ENABLED && (localDevModeActive || !isForbidden) && (
            <button
              type="button"
              onClick={() => {
                setInMemoryDevAuthEmail('owner@suvra.example');
                void refreshSession('manual');
              }}
              className="inline-flex items-center gap-2 rounded-lg border border-amber-400 bg-amber-50 px-4 py-2 text-sm font-medium text-amber-900 hover:bg-amber-100 dark:border-amber-700 dark:bg-amber-950/60 dark:text-amber-200"
            >
              Restore Local Owner Session
            </button>
          )}
        </div>

        <p className="mt-6 border-t border-slate-200 pt-4 text-xs text-slate-600 dark:border-slate-800 dark:text-slate-400">
          {ADMIN_SITE_CONFIG.companyName} · {ADMIN_SITE_CONFIG.headquarters}
        </p>
      </div>
    </main>
  );
}
