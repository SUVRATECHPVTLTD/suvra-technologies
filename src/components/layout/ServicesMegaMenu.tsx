import { ArrowRight, Code2, Sparkles } from 'lucide-react';
import { motion, useReducedMotion } from 'motion/react';
import { Link } from 'react-router-dom';
import { MOTION_EASING } from '../../config/motion';
import {
  SERVICE_ICON_MAP,
  getFeaturedServices,
  getNavigationServiceGroups,
} from '../../config/navigation';

interface ServicesMegaMenuProps {
  onNavigate: () => void;
}

export function ServicesMegaMenu({ onNavigate }: ServicesMegaMenuProps) {
  const prefersReducedMotion = useReducedMotion();
  const groups = getNavigationServiceGroups();
  const featured = getFeaturedServices();

  return (
    <motion.div
      id="header-services-megamenu"
      role="region"
      aria-label="Services Mega Menu"
      initial={prefersReducedMotion ? false : { opacity: 0, y: 8, scale: 0.99 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      exit={{ opacity: 0, y: 5, scale: 0.99 }}
      transition={{ duration: 0.2, ease: MOTION_EASING }}
      className="w-full max-w-[1220px] mx-auto rounded-2xl border border-[var(--border-strong)] bg-[var(--bg-surface)] shadow-2xl overflow-hidden max-h-[calc(100dvh-6.25rem)] overflow-y-auto"
    >
      <div className="grid grid-cols-1 lg:grid-cols-12">
        {/* Left Featured Solutions Rail */}
        <div className="lg:col-span-4 border-b lg:border-b-0 lg:border-r border-[var(--border-subtle)] bg-[var(--bg-elevated)]/75 p-5 lg:p-6 flex flex-col justify-between gap-5">
          <div>
            <div className="flex items-center gap-2 font-mono text-[11px] uppercase tracking-[0.14em] text-[#2563EB] dark:text-[#06B6D4]">
              <Sparkles className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Featured Solutions</span>
            </div>
            <p className="mt-1.5 text-xs text-[var(--text-secondary)] leading-relaxed">
              Core software, mobile, and AI engineering capabilities tailored for modern businesses.
            </p>

            <div className="mt-4 space-y-2.5">
              {featured.map((service) => {
                const Icon = SERVICE_ICON_MAP[service.slug] ?? Code2;
                return (
                  <Link
                    key={service.slug}
                    to={`/services/${service.slug}`}
                    onClick={onNavigate}
                    className="group flex items-start gap-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3 hover:border-[#2563EB]/60 dark:hover:border-[#06B6D4]/60 transition-all duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#2563EB]"
                  >
                    <span className="mt-0.5 inline-flex items-center justify-center w-8 h-8 rounded-lg bg-[#2563EB]/10 dark:bg-[#06B6D4]/15 text-[#2563EB] dark:text-[#06B6D4] shrink-0 transition-colors group-hover:bg-[#2563EB] group-hover:text-white dark:group-hover:bg-[#06B6D4] dark:group-hover:text-[#071426]">
                      <Icon className="w-4 h-4" aria-hidden="true" />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="flex items-center justify-between gap-2 text-xs font-semibold text-[var(--text-primary)] group-hover:text-[#2563EB] dark:group-hover:text-[#06B6D4]">
                        <span className="truncate">{service.name}</span>
                        <ArrowRight
                          className="w-3.5 h-3.5 opacity-0 -translate-x-1 transition-all group-hover:opacity-100 group-hover:translate-x-0 shrink-0"
                          aria-hidden="true"
                        />
                      </span>
                      <span className="mt-0.5 block text-[11px] text-[var(--text-muted)] line-clamp-2 leading-snug">
                        {service.shortDescription}
                      </span>
                    </span>
                  </Link>
                );
              })}
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2.5 pt-2 border-t border-[var(--border-subtle)]">
            <Link
              to="/services"
              onClick={onNavigate}
              className="inline-flex items-center justify-center px-3 py-2.5 text-xs font-medium text-[var(--text-primary)] border border-[var(--border-strong)] bg-[var(--bg-surface)] hover:bg-[var(--bg-canvas)] rounded-lg transition-colors whitespace-nowrap focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#2563EB]"
            >
              View All 14 Services
            </Link>
            <Link
              to="/start-a-project"
              onClick={onNavigate}
              className="inline-flex items-center justify-center gap-1.5 px-3 py-2.5 text-xs font-semibold text-white bg-[#2563EB] hover:bg-[#1D4ED8] rounded-lg transition-colors whitespace-nowrap focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#2563EB]"
            >
              <span>Get Proposal</span>
              <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
            </Link>
          </div>
        </div>

        {/* Right 4-Column Categorized Directory (All 14 Services) */}
        <div className="lg:col-span-8 p-5 lg:p-6">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-5">
            {groups.map((group) => (
              <div key={group.id} className="min-w-0">
                <p className="font-mono text-[11px] font-semibold uppercase tracking-[0.08em] text-[#2563EB] dark:text-[#06B6D4] pb-2 mb-2.5 border-b border-[var(--border-subtle)]">
                  {group.label}
                </p>
                <ul className="space-y-1">
                  {group.services.map((service) => {
                    const Icon = SERVICE_ICON_MAP[service.slug] ?? Code2;
                    return (
                      <li key={service.slug}>
                        <Link
                          to={`/services/${service.slug}`}
                          onClick={onNavigate}
                          className="group flex items-start gap-2.5 rounded-lg px-2.5 py-2 -mx-2 hover:bg-[var(--bg-elevated)] transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#2563EB]"
                        >
                          <Icon
                            className="w-4 h-4 mt-0.5 shrink-0 text-[var(--text-muted)] group-hover:text-[#2563EB] dark:group-hover:text-[#06B6D4] transition-colors"
                            aria-hidden="true"
                          />
                          <div className="min-w-0">
                            <p className="text-xs font-semibold text-[var(--text-primary)] group-hover:text-[#2563EB] dark:group-hover:text-[#06B6D4] leading-snug">
                              {service.name}
                            </p>
                            <p className="mt-0.5 text-[11px] text-[var(--text-muted)] line-clamp-1 leading-relaxed">
                              {service.shortDescription}
                            </p>
                          </div>
                        </Link>
                      </li>
                    );
                  })}
                </ul>
              </div>
            ))}
          </div>
        </div>
      </div>
    </motion.div>
  );
}
