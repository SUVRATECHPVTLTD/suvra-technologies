import { AlertTriangle, RefreshCw } from 'lucide-react';

interface ConflictBannerProps {
  message: string;
  onReload: () => void;
  reloading?: boolean;
}

export function ConflictBanner({ message, onReload, reloading = false }: ConflictBannerProps) {
  return (
    <div
      role="alert"
      className="flex flex-col gap-3 rounded-lg border border-amber-400 bg-amber-50 p-4 text-sm text-amber-950 dark:border-amber-700 dark:bg-amber-950/50 dark:text-amber-200 sm:flex-row sm:items-center sm:justify-between"
    >
      <div className="flex items-start gap-2.5">
        <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-700 dark:text-amber-400" />
        <div>
          <p className="font-semibold">Concurrency Conflict Detected (HTTP 409)</p>
          <p className="mt-0.5 text-xs text-amber-900 dark:text-amber-300">{message}</p>
        </div>
      </div>
      <button
        type="button"
        onClick={onReload}
        disabled={reloading}
        className="inline-flex shrink-0 items-center gap-1.5 rounded-md border border-amber-600 bg-amber-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-amber-700 disabled:opacity-50"
      >
        <RefreshCw className={`h-3.5 w-3.5 ${reloading ? 'animate-spin' : ''}`} />
        Reload Latest Record
      </button>
    </div>
  );
}
