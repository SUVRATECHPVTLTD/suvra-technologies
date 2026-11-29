import { ArrowRight } from 'lucide-react';
import { motion, useReducedMotion } from 'motion/react';
import { Link } from 'react-router-dom';
import { MOTION_EASING } from '../../config/motion';
import { getNavigationIndustries } from '../../config/navigation';

interface IndustriesMenuProps {
  onNavigate: () => void;
}

export function IndustriesMenu({ onNavigate }: IndustriesMenuProps) {
  const prefersReducedMotion = useReducedMotion();
  const industries = getNavigationIndustries();

  return (
    <motion.div
      id="header-industries-menu"
      role="region"
      aria-label="Industries Mega Menu"
      initial={prefersReducedMotion ? false : { opacity: 0, y: 6, scale: 0.99 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      exit={{ opacity: 0, y: 4, scale: 0.99 }}
      transition={{ duration: 0.16, ease: MOTION_EASING }}
      className="w-full max-w-[1040px] mx-auto rounded-2xl border border-[var(--border-strong)] bg-[var(--bg-surface)] shadow-2xl overflow-hidden max-h-[calc(100dvh-6.25rem)] overflow-y-auto"
    >
      <div className="p-5 lg:p-6">
        <div className="flex flex-wrap items-center justify-between gap-3 pb-4 mb-4 border-b border-[var(--border-subtle)]">
          <div>
            <p className="font-mono text-[11px] uppercase tracking-[0.14em] text-[#2563EB] dark:text-[#06B6D4]">
              Industry Domains
            </p>
            <p className="mt-1 text-xs text-[var(--text-secondary)]">
              Domain-aligned digital systems across 10 core sectors in India and international markets.
            </p>
          </div>
          <Link
            to="/industries"
            onClick={onNavigate}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-[#2563EB] hover:bg-[#1D4ED8] rounded-lg transition-colors whitespace-nowrap focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#2563EB]"
          >
            <span>View All Industry Solutions</span>
            <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
          </Link>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
          {industries.map((industry) => {
            const Icon = industry.icon;
            return (
              <Link
                key={industry.slug}
                to={`/industries/${industry.slug}`}
                onClick={onNavigate}
                className="group flex items-start gap-3 rounded-xl border border-transparent hover:border-[var(--border-subtle)] hover:bg-[var(--bg-elevated)] p-3 transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#2563EB]"
              >
                <span className="mt-0.5 inline-flex items-center justify-center w-8 h-8 rounded-lg bg-[#2563EB]/10 dark:bg-[#06B6D4]/15 text-[#2563EB] dark:text-[#06B6D4] shrink-0 transition-colors group-hover:bg-[#2563EB] group-hover:text-white dark:group-hover:bg-[#06B6D4] dark:group-hover:text-[#071426]">
                  <Icon className="w-4 h-4" aria-hidden="true" />
                </span>
                <div className="min-w-0">
                  <p className="text-xs font-semibold text-[var(--text-primary)] group-hover:text-[#2563EB] dark:group-hover:text-[#06B6D4] leading-snug">
                    {industry.name}
                  </p>
                  <p className="mt-0.5 text-[11px] text-[var(--text-muted)] line-clamp-2 leading-snug">
                    {industry.shortDescription}
                  </p>
                </div>
              </Link>
            );
          })}
        </div>
      </div>
    </motion.div>
  );
}
