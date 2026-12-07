interface StatusBadgeProps {
  value: string;
  tone?: 'neutral' | 'info' | 'success' | 'warning' | 'danger';
  className?: string;
}

const VALUE_TONE_MAP: Record<string, 'neutral' | 'info' | 'success' | 'warning' | 'danger'> = {
  // General / CMS lifecycle
  published: 'success',
  approved: 'success',
  verified: 'success',
  completed: 'success',
  allow: 'success',
  closed: 'success',
  owner: 'info',
  // Active / In Progress / Draft
  new: 'info',
  in_review: 'warning',
  submitted_for_review: 'warning',
  reviewing: 'warning',
  validated: 'info',
  half_open: 'warning',
  internal_draft: 'info',
  contacted: 'success',
  pending: 'warning',
  quarantined: 'warning',
  editor: 'neutral',
  draft: 'neutral',
  unpublished: 'neutral',
  archived: 'neutral',
  withdrawn: 'neutral',
  // Negative / Blocked / Revoked / Error
  rejected: 'danger',
  revoked: 'danger',
  spam: 'danger',
  deny: 'danger',
  error: 'danger',
  open: 'danger',
  deleted: 'danger',
  delete_pending: 'danger',
  quarantined_flagged: 'danger',
  failed: 'danger',
  expired: 'danger',
};

const TONE_CLASSES: Record<'neutral' | 'info' | 'success' | 'warning' | 'danger', string> = {
  neutral:
    'border-slate-300 bg-slate-100 text-slate-700 dark:border-slate-700 dark:bg-slate-800/70 dark:text-slate-300',
  info:
    'border-blue-300 bg-blue-50 text-blue-700 dark:border-blue-700/70 dark:bg-blue-950/60 dark:text-blue-300',
  success:
    'border-emerald-300 bg-emerald-50 text-emerald-700 dark:border-emerald-700/70 dark:bg-emerald-950/60 dark:text-emerald-300',
  warning:
    'border-amber-300 bg-amber-50 text-amber-800 dark:border-amber-700/70 dark:bg-amber-950/60 dark:text-amber-300',
  danger:
    'border-rose-300 bg-rose-50 text-rose-700 dark:border-rose-700/70 dark:bg-rose-950/60 dark:text-rose-300',
};

function formatLabel(value: string): string {
  return value.replace(/_/g, ' ');
}

export function StatusBadge({ value, tone, className = '' }: StatusBadgeProps) {
  const resolvedTone = tone ?? VALUE_TONE_MAP[value.toLowerCase()] ?? 'neutral';
  return (
    <span
      className={`inline-flex items-center rounded border px-2 py-0.5 text-xs font-medium capitalize tracking-tight ${TONE_CLASSES[resolvedTone]} ${className}`.trim()}
    >
      {formatLabel(value)}
    </span>
  );
}
