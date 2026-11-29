import { ArrowRight, Globe2, MapPin } from 'lucide-react';
import { motion, useReducedMotion } from 'motion/react';
import { Link } from 'react-router-dom';
import { MOTION_EASING } from '../../config/motion';
import {
  TOTAL_LOCATION_DIRECTORY_COUNT,
  getNavigationLocationGroups,
} from '../../config/navigation';

interface LocationsMegaMenuProps {
  onNavigate: () => void;
}

export function LocationsMegaMenu({ onNavigate }: LocationsMegaMenuProps) {
  const prefersReducedMotion = useReducedMotion();
  const regionGroups = getNavigationLocationGroups();

  return (
    <motion.div
      id="header-locations-menu"
      role="region"
      aria-label="Locations Mega Menu"
      initial={prefersReducedMotion ? false : { opacity: 0, y: 6, scale: 0.99 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      exit={{ opacity: 0, y: 4, scale: 0.99 }}
      transition={{ duration: 0.16, ease: MOTION_EASING }}
      className="w-full max-w-[1160px] mx-auto rounded-2xl border border-[var(--border-strong)] bg-[var(--bg-surface)] shadow-2xl overflow-hidden max-h-[calc(100dvh-6.25rem)] overflow-y-auto"
    >
      <div className="p-5 lg:p-6 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-[var(--border-subtle)]">
          <div>
            <p className="font-mono text-[11px] uppercase tracking-[0.14em] text-[#2563EB] dark:text-[#06B6D4]">
              Geographic Service Coverage · {TOTAL_LOCATION_DIRECTORY_COUNT} Markets
            </p>
            <p className="mt-1 text-xs text-[var(--text-secondary)]">
              Headquartered in <strong className="font-semibold text-[var(--text-primary)]">Ramdyalu, Muzaffarpur, Bihar</strong>; delivering digitally across India and international markets.
            </p>
          </div>
          <Link
            to="/locations"
            onClick={onNavigate}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-[#2563EB] hover:bg-[#1D4ED8] rounded-lg transition-colors whitespace-nowrap focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#2563EB]"
          >
            <span>View All Service Locations</span>
            <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
          </Link>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-x-6 gap-y-5">
          {regionGroups.map(({ region, entries }) => (
            <div key={region} className="min-w-0">
              <p className="font-mono text-[11px] font-semibold uppercase tracking-[0.08em] text-[#2563EB] dark:text-[#06B6D4] pb-2 mb-2 border-b border-[var(--border-subtle)]">
                {region}
              </p>
              <ul className="space-y-1">
                {entries.map((entry) => {
                  const isGlobal = entry.coverageType === 'global_coverage';
                  return (
                    <li key={entry.id}>
                      <Link
                        to={entry.directoryPath}
                        onClick={onNavigate}
                        className="group flex items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 -mx-2 hover:bg-[var(--bg-elevated)] transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#2563EB]"
                      >
                        <span className="flex items-center gap-2 min-w-0">
                          {isGlobal ? (
                            <Globe2
                              className="w-3.5 h-3.5 shrink-0 text-[var(--text-muted)] group-hover:text-[#2563EB] dark:group-hover:text-[#06B6D4]"
                              aria-hidden="true"
                            />
                          ) : (
                            <MapPin
                              className={`w-3.5 h-3.5 shrink-0 ${
                                entry.isHeadquarters
                                  ? 'text-[#2563EB] dark:text-[#06B6D4]'
                                  : 'text-[var(--text-muted)] group-hover:text-[#2563EB] dark:group-hover:text-[#06B6D4]'
                              }`}
                              aria-hidden="true"
                            />
                          )}
                          <span className="text-xs font-medium text-[var(--text-primary)] group-hover:text-[#2563EB] dark:group-hover:text-[#06B6D4] truncate">
                            {entry.name}
                            {entry.aliases?.length ? (
                              <span className="ml-1 font-normal text-[var(--text-muted)]">
                                ({entry.aliases[0]})
                              </span>
                            ) : null}
                          </span>
                        </span>
                        {entry.isHeadquarters ? (
                          <span className="shrink-0 font-mono text-[10px] font-semibold uppercase px-1.5 py-0.5 rounded bg-[#2563EB]/12 dark:bg-[#06B6D4]/15 text-[#2563EB] dark:text-[#06B6D4]">
                            HQ
                          </span>
                        ) : (
                          <span className="shrink-0 text-[10px] text-[var(--text-muted)]">
                            {entry.indexabilityStatus === 'indexable' ? 'Overview' : 'Remote'}
                          </span>
                        )}
                      </Link>
                    </li>
                  );
                })}
              </ul>
            </div>
          ))}
        </div>
      </div>
    </motion.div>
  );
}
