import { useEffect, useRef, useState } from 'react';
import { ChevronDown, Globe2, Mail, MapPin, Phone, X } from 'lucide-react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { Link } from 'react-router-dom';
import { MOTION_EASING, TRANSITION_MICRO } from '../../config/motion';
import {
  COMPANY_NAV_ITEMS,
  DIRECT_NAV_ITEMS,
  TOTAL_LOCATION_DIRECTORY_COUNT,
  getNavigationIndustries,
  getNavigationLocationGroups,
  getNavigationServiceGroups,
} from '../../config/navigation';
import { SITE_CONFIG } from '../../config/site';
import { BrandMark } from '../ui/BrandMark';
import { ThemeToggle } from '../ui/ThemeToggle';
import { CallUsButton } from './CallUsButton';

interface MobileNavigationProps {
  open: boolean;
  onClose: () => void;
}

type AccordionKey = 'services' | 'industries' | 'locations' | 'company' | null;

export function MobileNavigation({ open, onClose }: MobileNavigationProps) {
  const [expandedSection, setExpandedSection] = useState<AccordionKey>(null);
  const closeButtonRef = useRef<HTMLButtonElement>(null);
  const drawerPanelRef = useRef<HTMLDivElement>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);
  const navScrollRef = useRef<HTMLElement>(null);
  const prefersReducedMotion = useReducedMotion();

  const serviceGroups = getNavigationServiceGroups();
  const industries = getNavigationIndustries();
  const locationGroups = getNavigationLocationGroups();

  useEffect(() => {
    if (!open) {
      setExpandedSection(null);
      return;
    }
    previousFocusRef.current = document.activeElement as HTMLElement | null;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    const focusTimer = window.setTimeout(() => {
      closeButtonRef.current?.focus();
    }, 20);

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
        return;
      }
      if (e.key === 'Tab' && drawerPanelRef.current) {
        const focusables = drawerPanelRef.current.querySelectorAll<HTMLElement>(
          'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])'
        );
        if (focusables.length === 0) return;
        const first = focusables[0];
        const last = focusables[focusables.length - 1];
        if (e.shiftKey && document.activeElement === first) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault();
          first.focus();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);

    return () => {
      window.clearTimeout(focusTimer);
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', onKeyDown);
      previousFocusRef.current?.focus?.();
    };
  }, [open, onClose]);

  const toggleSection = (key: Exclude<AccordionKey, null>) => {
    setExpandedSection((prev) => {
      const next = prev === key ? null : key;
      if (next !== null && navScrollRef.current) {
        navScrollRef.current.scrollTop = 0;
      }
      return next;
    });
  };

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          initial={prefersReducedMotion ? { opacity: 1 } : { opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={prefersReducedMotion ? { opacity: 0 } : { opacity: 0 }}
          transition={prefersReducedMotion ? { duration: 0 } : TRANSITION_MICRO}
          className="fixed inset-0 z-50 lg:hidden flex justify-end bg-[#071426]/65 backdrop-blur-xs"
          role="dialog"
          aria-modal="true"
          aria-label="Mobile Navigation"
        >
          <div className="fixed inset-0" onClick={onClose} aria-hidden="true" />
          <motion.div
            ref={drawerPanelRef}
            initial={prefersReducedMotion ? { x: 0 } : { x: '100%' }}
            animate={{ x: 0 }}
            exit={prefersReducedMotion ? { x: 0 } : { x: '100%' }}
            transition={prefersReducedMotion ? { duration: 0 } : { duration: 0.24, ease: MOTION_EASING }}
            className="relative z-10 w-full max-w-sm h-full bg-[var(--bg-surface)] border-l border-[var(--border-subtle)] flex flex-col"
          >
            {/* Top Bar: Clickable BrandMark -> Home + Close */}
            <div className="flex items-center justify-between px-5 h-16 border-b border-[var(--border-subtle)] shrink-0">
              <Link
                to="/"
                onClick={onClose}
                aria-label="Suvra Technologies — Home"
                className="focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#2563EB] rounded-lg"
              >
                <BrandMark compact />
              </Link>
              <button
                ref={closeButtonRef}
                type="button"
                onClick={onClose}
                aria-label="Close mobile menu"
                className="w-10 h-10 inline-flex items-center justify-center rounded-full border border-[var(--border-subtle)] text-[var(--text-primary)] hover:bg-[var(--bg-elevated)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#2563EB]"
              >
                <X className="w-5 h-5" aria-hidden="true" />
              </button>
            </div>

            {/* Independent Scrollable Accordion & Link Stack (No redundant Home link) */}
            <nav ref={navScrollRef} className="flex-1 overflow-y-auto px-5 py-4 space-y-1.5" aria-label="Mobile links">
              {/* 1. Services Accordion */}
              <div>
                <button
                  type="button"
                  onClick={() => toggleSection('services')}
                  aria-expanded={expandedSection === 'services'}
                  className="w-full min-h-[44px] px-2 flex items-center justify-between text-sm font-medium text-[var(--text-primary)] rounded-lg hover:bg-[var(--bg-elevated)]"
                >
                  <span>Services</span>
                  <ChevronDown
                    className={`w-4 h-4 transition-transform ${
                      expandedSection === 'services' ? 'rotate-180 text-[#2563EB] dark:text-[#06B6D4]' : ''
                    }`}
                    aria-hidden="true"
                  />
                </button>
                <AnimatePresence initial={false}>
                  {expandedSection === 'services' && (
                    <motion.div
                      initial={{ opacity: 0, y: -4 }}
                      animate={{ opacity: 1, y: 0 }}
                      exit={{ opacity: 0, y: -4 }}
                      transition={TRANSITION_MICRO}
                      className="pl-3 pr-1 py-2 space-y-3"
                    >
                      <Link
                        to="/services"
                        onClick={onClose}
                        className="inline-block py-1 text-xs font-semibold text-[#2563EB] dark:text-[#06B6D4]"
                      >
                        View All 14 Services
                      </Link>
                      {serviceGroups.map((group) => (
                        <div key={group.id}>
                          <p className="font-mono text-[10px] uppercase tracking-wider text-[var(--text-muted)] mb-1">
                            {group.label}
                          </p>
                          <ul className="space-y-0.5">
                            {group.services.map((svc) => (
                              <li key={svc.slug}>
                                <Link
                                  to={`/services/${svc.slug}`}
                                  onClick={onClose}
                                  className="block py-1.5 text-xs text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                                >
                                  {svc.name}
                                </Link>
                              </li>
                            ))}
                          </ul>
                        </div>
                      ))}
                    </motion.div>
                  )}
                </AnimatePresence>
              </div>

              {/* 2. Industries Accordion */}
              <div className="border-t border-[var(--border-subtle)] pt-1.5">
                <button
                  type="button"
                  onClick={() => toggleSection('industries')}
                  aria-expanded={expandedSection === 'industries'}
                  className="w-full min-h-[44px] px-2 flex items-center justify-between text-sm font-medium text-[var(--text-primary)] rounded-lg hover:bg-[var(--bg-elevated)]"
                >
                  <span>Industries</span>
                  <ChevronDown
                    className={`w-4 h-4 transition-transform ${
                      expandedSection === 'industries' ? 'rotate-180 text-[#2563EB] dark:text-[#06B6D4]' : ''
                    }`}
                    aria-hidden="true"
                  />
                </button>
                <AnimatePresence initial={false}>
                  {expandedSection === 'industries' && (
                    <motion.div
                      initial={{ opacity: 0, y: -4 }}
                      animate={{ opacity: 1, y: 0 }}
                      exit={{ opacity: 0, y: -4 }}
                      transition={TRANSITION_MICRO}
                      className="pl-3 pr-1 py-2 space-y-1.5"
                    >
                      <Link
                        to="/industries"
                        onClick={onClose}
                        className="inline-block py-1 text-xs font-semibold text-[#2563EB] dark:text-[#06B6D4]"
                      >
                        View All Industry Solutions
                      </Link>
                      <ul className="space-y-0.5">
                        {industries.map((ind) => (
                          <li key={ind.slug}>
                            <Link
                              to={`/industries/${ind.slug}`}
                              onClick={onClose}
                              className="block py-1.5 text-xs text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                            >
                              {ind.name}
                            </Link>
                          </li>
                        ))}
                      </ul>
                    </motion.div>
                  )}
                </AnimatePresence>
              </div>

              {/* 3. Locations Accordion */}
              <div className="border-t border-[var(--border-subtle)] pt-1.5">
                <button
                  type="button"
                  onClick={() => toggleSection('locations')}
                  aria-expanded={expandedSection === 'locations'}
                  className="w-full min-h-[44px] px-2 flex items-center justify-between text-sm font-medium text-[var(--text-primary)] rounded-lg hover:bg-[var(--bg-elevated)]"
                >
                  <span>Locations</span>
                  <ChevronDown
                    className={`w-4 h-4 transition-transform ${
                      expandedSection === 'locations' ? 'rotate-180 text-[#2563EB] dark:text-[#06B6D4]' : ''
                    }`}
                    aria-hidden="true"
                  />
                </button>
                <AnimatePresence initial={false}>
                  {expandedSection === 'locations' && (
                    <motion.div
                      initial={{ opacity: 0, y: -4 }}
                      animate={{ opacity: 1, y: 0 }}
                      exit={{ opacity: 0, y: -4 }}
                      transition={TRANSITION_MICRO}
                      className="pl-3 pr-1 py-2 space-y-3"
                    >
                      <Link
                        to="/locations"
                        onClick={onClose}
                        className="inline-block py-1 text-xs font-semibold text-[#2563EB] dark:text-[#06B6D4]"
                      >
                        View All {TOTAL_LOCATION_DIRECTORY_COUNT} Service Locations
                      </Link>
                      {locationGroups.map(({ region, entries }) => (
                        <div key={region}>
                          <p className="font-mono text-[10px] uppercase tracking-wider text-[var(--text-muted)] mb-1">
                            {region}
                          </p>
                          <ul className="space-y-0.5">
                            {entries.map((entry) => (
                              <li key={entry.id}>
                                <Link
                                  to={entry.directoryPath}
                                  onClick={onClose}
                                  className="flex items-center justify-between gap-2 py-1.5 text-xs text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                                >
                                  <span className="inline-flex items-center gap-1.5 min-w-0 truncate">
                                    {entry.coverageType === 'global_coverage' ? (
                                      <Globe2 className="w-3 h-3 shrink-0" aria-hidden="true" />
                                    ) : (
                                      <MapPin
                                        className={`w-3 h-3 shrink-0 ${
                                          entry.isHeadquarters ? 'text-[#2563EB] dark:text-[#06B6D4]' : ''
                                        }`}
                                        aria-hidden="true"
                                      />
                                    )}
                                    <span className="truncate">
                                      {entry.name}
                                      {entry.aliases?.length ? ` (${entry.aliases[0]})` : ''}
                                    </span>
                                  </span>
                                  {entry.isHeadquarters && (
                                    <span className="font-mono text-[10px] font-semibold uppercase text-[#2563EB] dark:text-[#06B6D4]">
                                      HQ
                                    </span>
                                  )}
                                </Link>
                              </li>
                            ))}
                          </ul>
                        </div>
                      ))}
                    </motion.div>
                  )}
                </AnimatePresence>
              </div>

              {/* 4. Company Accordion */}
              <div className="border-t border-[var(--border-subtle)] pt-1.5">
                <button
                  type="button"
                  onClick={() => toggleSection('company')}
                  aria-expanded={expandedSection === 'company'}
                  className="w-full min-h-[44px] px-2 flex items-center justify-between text-sm font-medium text-[var(--text-primary)] rounded-lg hover:bg-[var(--bg-elevated)]"
                >
                  <span>Company</span>
                  <ChevronDown
                    className={`w-4 h-4 transition-transform ${
                      expandedSection === 'company' ? 'rotate-180 text-[#2563EB] dark:text-[#06B6D4]' : ''
                    }`}
                    aria-hidden="true"
                  />
                </button>
                <AnimatePresence initial={false}>
                  {expandedSection === 'company' && (
                    <motion.div
                      initial={{ opacity: 0, y: -4 }}
                      animate={{ opacity: 1, y: 0 }}
                      exit={{ opacity: 0, y: -4 }}
                      transition={TRANSITION_MICRO}
                      className="pl-3 pr-1 py-2 space-y-1"
                    >
                      {COMPANY_NAV_ITEMS.map((item) => (
                        <Link
                          key={item.to}
                          to={item.to}
                          onClick={onClose}
                          className="block py-1.5 text-xs text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                        >
                          {item.label}
                        </Link>
                      ))}
                    </motion.div>
                  )}
                </AnimatePresence>
              </div>

              {/* 5–8. Direct Routes */}
              <div className="border-t border-[var(--border-subtle)] pt-1.5 space-y-0.5">
                {DIRECT_NAV_ITEMS.map((item) => (
                  <Link
                    key={item.to}
                    to={item.to}
                    onClick={onClose}
                    className="flex items-center min-h-[44px] px-2 text-sm font-medium text-[var(--text-primary)] rounded-lg hover:bg-[var(--bg-elevated)]"
                  >
                    {item.label}
                  </Link>
                ))}
              </div>
            </nav>

            {/* Bottom Utility & Action Area */}
            <div className="p-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] border-t border-[var(--border-subtle)] bg-[var(--bg-elevated)] space-y-3.5 shrink-0">
              <div className="flex items-center justify-between gap-2.5">
                <ThemeToggle showLabel />
                <CallUsButton compact />
              </div>

              <Link
                to="/start-a-project"
                onClick={onClose}
                className="w-full inline-flex items-center justify-center px-4 py-2.5 text-xs font-semibold text-white bg-[#2563EB] hover:bg-[#1D4ED8] rounded-lg transition-colors whitespace-nowrap"
              >
                Start a Project
              </Link>

              <div className="pt-1 space-y-1.5 text-xs text-[var(--text-secondary)]">
                <a
                  href={`mailto:${SITE_CONFIG.email}`}
                  className="flex items-center gap-2 hover:text-[var(--text-primary)]"
                >
                  <Mail className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                  <span>{SITE_CONFIG.email}</span>
                </a>
                <a
                  href={SITE_CONFIG.phoneHref}
                  className="flex items-center gap-2 hover:text-[var(--text-primary)]"
                >
                  <Phone className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                  <span>{SITE_CONFIG.phoneDisplay}</span>
                </a>
              </div>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
