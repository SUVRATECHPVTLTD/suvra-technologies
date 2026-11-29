import { PhoneCall } from 'lucide-react';
import { useReducedMotion } from 'motion/react';
import { NAV_CALL_CTA } from '../../config/navigation';

interface CallUsButtonProps {
  compact?: boolean;
  responsiveHeader?: boolean;
  fullWidth?: boolean;
  className?: string;
}

export function CallUsButton({
  compact = false,
  responsiveHeader = false,
  fullWidth = false,
  className = '',
}: CallUsButtonProps) {
  const prefersReducedMotion = useReducedMotion();

  const buttonPaddingClass = fullWidth
    ? 'w-full h-11 px-4 gap-2.5'
    : responsiveHeader
      ? 'h-8 min-[375px]:h-9 sm:h-10 pl-1 min-[375px]:pl-1.5 pr-2 min-[375px]:pr-3 sm:pr-4 gap-1 min-[375px]:gap-1.5 sm:gap-2'
      : compact
        ? 'h-9 pl-1.5 pr-3 gap-1.5'
        : 'h-10 pl-1.5 pr-4 gap-2';

  const iconCircleClass = responsiveHeader
    ? 'w-5 h-5 min-[375px]:w-6 min-[375px]:h-6 sm:w-7 sm:h-7'
    : compact
      ? 'w-6 h-6'
      : 'w-7 h-7';

  const iconClass = responsiveHeader
    ? 'w-3 h-3 min-[375px]:w-3.5 min-[375px]:h-3.5'
    : 'w-3.5 h-3.5';

  const labelClass = responsiveHeader
    ? 'text-[10px] min-[375px]:text-[11px] sm:text-xs'
    : compact
      ? 'text-[11px]'
      : 'text-xs';

  return (
    <div
      className={`relative inline-flex items-center shrink-0 ${
        fullWidth ? 'w-full' : ''
      } ${className}`}
    >
      {!prefersReducedMotion && (
        <span
          aria-hidden="true"
          data-call-glow="true"
          className="suvra-call-glow pointer-events-none absolute -inset-1 rounded-full bg-gradient-to-r from-[#2563EB]/45 via-[#06B6D4]/45 to-[#2563EB]/45 blur-md"
        />
      )}

      <a
        href={NAV_CALL_CTA.href}
        aria-label={NAV_CALL_CTA.ariaLabel}
        title={`${NAV_CALL_CTA.label} · ${NAV_CALL_CTA.displayNumber}`}
        className={`group relative inline-flex items-center justify-center rounded-full bg-[#2563EB] hover:bg-[#1D4ED8] text-white shadow-[0_6px_18px_-4px_rgba(37,99,235,0.55)] ring-1 ring-white/20 transition-all duration-150 active:scale-[0.98] whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#2563EB] ${buttonPaddingClass}`}
      >
        <span
          aria-hidden="true"
          className={`inline-flex items-center justify-center rounded-full bg-white/18 border border-white/25 text-white shrink-0 transition-transform duration-150 group-hover:scale-105 ${iconCircleClass}`}
        >
          <PhoneCall className={iconClass} />
        </span>
        <span className={`font-display font-semibold uppercase tracking-[0.05em] ${labelClass}`}>
          {NAV_CALL_CTA.label}
        </span>
      </a>
    </div>
  );
}
