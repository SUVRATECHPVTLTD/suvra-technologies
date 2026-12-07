import { useEffect, useState } from 'react';
import { AlertTriangle, X } from 'lucide-react';

interface ConfirmDialogProps {
  open: boolean;
  title: string;
  description: string;
  confirmLabel?: string;
  cancelLabel?: string;
  variant?: 'default' | 'danger' | 'warning';
  requireReason?: boolean;
  reasonLabel?: string;
  reasonMinLength?: number;
  reasonPlaceholder?: string;
  busy?: boolean;
  onCancel: () => void;
  onConfirm: (reason?: string) => void | Promise<void>;
}

export function ConfirmDialog({
  open,
  title,
  description,
  confirmLabel = 'Confirm',
  cancelLabel = 'Cancel',
  variant = 'default',
  requireReason = false,
  reasonLabel = 'Reason',
  reasonMinLength = 4,
  reasonPlaceholder = 'Enter operational reason for the audit trail...',
  busy = false,
  onCancel,
  onConfirm,
}: ConfirmDialogProps) {
  const [reason, setReason] = useState('');
  const [localError, setLocalError] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setReason('');
      setLocalError(null);
    }
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !busy) {
        onCancel();
      }
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [open, busy, onCancel]);

  if (!open) return null;

  const confirmStyle =
    variant === 'danger'
      ? 'bg-rose-600 hover:bg-rose-700 text-white border-rose-700'
      : variant === 'warning'
        ? 'bg-amber-600 hover:bg-amber-700 text-white border-amber-700'
        : 'bg-blue-600 hover:bg-blue-700 text-white border-blue-700';

  const handleConfirm = () => {
    const trimmed = reason.trim();
    if (requireReason && trimmed.length < reasonMinLength) {
      setLocalError(`${reasonLabel} must be at least ${reasonMinLength} characters.`);
      return;
    }
    setLocalError(null);
    void onConfirm(requireReason || trimmed.length > 0 ? trimmed : undefined);
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-labelledby="confirm-dialog-title"
    >
      <div className="w-full max-w-md rounded-xl border border-slate-200 bg-white p-6 shadow-2xl dark:border-slate-800 dark:bg-[#0D1E35]">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-2.5">
            {variant !== 'default' && (
              <span
                className={`inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border ${
                  variant === 'danger'
                    ? 'border-rose-300 bg-rose-50 text-rose-700 dark:border-rose-800 dark:bg-rose-950/60 dark:text-rose-300'
                    : 'border-amber-300 bg-amber-50 text-amber-700 dark:border-amber-800 dark:bg-amber-950/60 dark:text-amber-300'
                }`}
              >
                <AlertTriangle className="h-4 w-4" />
              </span>
            )}
            <h2
              id="confirm-dialog-title"
              className="text-base font-semibold text-slate-900 dark:text-slate-100"
            >
              {title}
            </h2>
          </div>
          <button
            type="button"
            onClick={onCancel}
            disabled={busy}
            aria-label="Close dialog"
            className="rounded-md p-1 text-slate-500 hover:bg-slate-100 hover:text-slate-800 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-100"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <p className="mt-3 text-sm leading-relaxed text-slate-600 dark:text-slate-300">
          {description}
        </p>

        {requireReason && (
          <div className="mt-4">
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
              {reasonLabel} <span className="text-rose-500">*</span>
            </label>
            <textarea
              rows={3}
              value={reason}
              onChange={(e) => {
                setReason(e.target.value);
                if (localError) setLocalError(null);
              }}
              placeholder={reasonPlaceholder}
              className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 dark:border-slate-700 dark:bg-[#071426] dark:text-slate-100"
            />
            {localError && (
              <p className="mt-1 text-xs font-medium text-rose-600 dark:text-rose-400">
                {localError}
              </p>
            )}
          </div>
        )}

        <div className="mt-6 flex items-center justify-end gap-2.5">
          <button
            type="button"
            onClick={onCancel}
            disabled={busy}
            className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
          >
            {cancelLabel}
          </button>
          <button
            type="button"
            onClick={handleConfirm}
            disabled={busy}
            className={`rounded-lg border px-4 py-2 text-sm font-medium disabled:opacity-50 ${confirmStyle}`}
          >
            {busy ? 'Processing...' : confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
