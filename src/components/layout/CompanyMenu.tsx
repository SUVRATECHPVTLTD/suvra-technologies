import { motion, useReducedMotion } from 'motion/react';
import { Link } from 'react-router-dom';
import { MOTION_EASING } from '../../config/motion';
import { COMPANY_NAV_ITEMS } from '../../config/navigation';

interface CompanyMenuProps {
  onNavigate: () => void;
}

export function CompanyMenu({ onNavigate }: CompanyMenuProps) {
  const prefersReducedMotion = useReducedMotion();

  return (
    <motion.div
      id="header-company-menu"
      role="region"
      aria-label="Company Navigation"
      initial={prefersReducedMotion ? false : { opacity: 0, y: 8, scale: 0.99 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      exit={{ opacity: 0, y: 5, scale: 0.99 }}
      transition={{ duration: 0.18, ease: MOTION_EASING }}
      className="w-80 rounded-2xl border border-[var(--border-strong)] bg-[var(--bg-surface)] shadow-2xl p-2.5 overflow-hidden"
    >
      <p className="px-3 py-1.5 font-mono text-[10px] uppercase tracking-[0.14em] text-[#2563EB] dark:text-[#06B6D4]">
        Company &amp; Governance
      </p>
      <div className="mt-1 space-y-0.5">
        {COMPANY_NAV_ITEMS.map((item) => {
          const Icon = item.icon;
          return (
            <Link
              key={item.to}
              to={item.to}
              onClick={onNavigate}
              className="group flex items-start gap-2.5 rounded-xl px-3 py-2 hover:bg-[var(--bg-elevated)] transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#2563EB]"
            >
              <Icon
                className="w-4 h-4 mt-0.5 shrink-0 text-[var(--text-muted)] group-hover:text-[#2563EB] dark:group-hover:text-[#06B6D4] transition-colors"
                aria-hidden="true"
              />
              <div className="min-w-0">
                <p className="text-xs font-semibold text-[var(--text-primary)] group-hover:text-[#2563EB] dark:group-hover:text-[#06B6D4]">
                  {item.label}
                </p>
                <p className="text-[11px] text-[var(--text-muted)] leading-snug">
                  {item.description}
                </p>
              </div>
            </Link>
          );
        })}
      </div>
    </motion.div>
  );
}
