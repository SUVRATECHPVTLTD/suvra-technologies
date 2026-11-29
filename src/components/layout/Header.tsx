import { useCallback, useEffect, useRef, useState } from 'react';
import { ChevronDown, Menu } from 'lucide-react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { Link, NavLink, useLocation } from 'react-router-dom';
import { MOTION_EASING, TRANSITION_MICRO } from '../../config/motion';
import { BrandMark } from '../ui/BrandMark';
import { ThemeToggle } from '../ui/ThemeToggle';
import { CallUsButton } from './CallUsButton';
import { CompanyMenu } from './CompanyMenu';
import { IndustriesMenu } from './IndustriesMenu';
import { LocationsMegaMenu } from './LocationsMegaMenu';
import { MobileNavigation } from './MobileNavigation';
import { ServicesMegaMenu } from './ServicesMegaMenu';

type OpenMenu = 'services' | 'industries' | 'locations' | 'company' | 'more' | null;

const HOVER_OPEN_DELAY_MS = 90;
const HOVER_CLOSE_DELAY_MS = 180;

export function Header() {
  const [openMenu, setOpenMenu] = useState<OpenMenu>(null);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [scrolled, setScrolled] = useState(false);

  const headerRef = useRef<HTMLElement>(null);
  const openTimerRef = useRef<number | null>(null);
  const closeTimerRef = useRef<number | null>(null);
  const triggerRefs = useRef<Record<Exclude<OpenMenu, null>, HTMLButtonElement | null>>({
    services: null,
    industries: null,
    locations: null,
    company: null,
    more: null,
  });

  const { pathname, hash } = useLocation();
  const prefersReducedMotion = useReducedMotion();

  const clearHoverTimers = useCallback(() => {
    if (openTimerRef.current !== null) {
      window.clearTimeout(openTimerRef.current);
      openTimerRef.current = null;
    }
    if (closeTimerRef.current !== null) {
      window.clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }
  }, []);

  const isFinePointerHover = useCallback(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return false;
    return window.matchMedia('(hover: hover) and (pointer: fine)').matches;
  }, []);

  const closeAllMenus = useCallback(
    (restoreFocusTo?: Exclude<OpenMenu, null>) => {
      clearHoverTimers();
      setOpenMenu(null);
      if (restoreFocusTo) {
        window.requestAnimationFrame(() => {
          triggerRefs.current[restoreFocusTo]?.focus();
        });
      }
    },
    [clearHoverTimers]
  );

  // Close menus cleanly on navigation or hash jump
  useEffect(() => {
    clearHoverTimers();
    setOpenMenu(null);
    setMobileOpen(false);
  }, [pathname, hash, clearHoverTimers]);

  // Compact capsule styling after scroll
  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 24);
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  // Outside click, Escape, and resize invalidation
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && openMenu) {
        const insideHeader = headerRef.current?.contains(document.activeElement);
        closeAllMenus(insideHeader ? openMenu : undefined);
      }
    };

    const onPointerDown = (e: PointerEvent) => {
      if (headerRef.current && !headerRef.current.contains(e.target as Node)) {
        clearHoverTimers();
        setOpenMenu(null);
      }
    };

    const onResize = () => {
      clearHoverTimers();
      setOpenMenu(null);
    };

    window.addEventListener('keydown', onKeyDown);
    document.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('resize', onResize, { passive: true });

    return () => {
      window.removeEventListener('keydown', onKeyDown);
      document.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('resize', onResize);
    };
  }, [openMenu, closeAllMenus, clearHoverTimers]);

  useEffect(() => clearHoverTimers, [clearHoverTimers]);

  const handleMenuHoverEnter = (menu: Exclude<OpenMenu, null>) => {
    if (!isFinePointerHover()) return;
    if (closeTimerRef.current !== null) {
      window.clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }
    if (openMenu === menu) return;

    // Immediate switch if another menu is already active; gentle 90ms intent delay from idle
    if (openMenu !== null) {
      if (openTimerRef.current !== null) {
        window.clearTimeout(openTimerRef.current);
        openTimerRef.current = null;
      }
      setOpenMenu(menu);
      return;
    }

    if (openTimerRef.current !== null) {
      window.clearTimeout(openTimerRef.current);
    }
    openTimerRef.current = window.setTimeout(() => {
      openTimerRef.current = null;
      setOpenMenu(menu);
    }, HOVER_OPEN_DELAY_MS);
  };

  const handleMenuHoverLeave = () => {
    if (!isFinePointerHover()) return;
    if (openTimerRef.current !== null) {
      window.clearTimeout(openTimerRef.current);
      openTimerRef.current = null;
    }
    if (closeTimerRef.current !== null) {
      window.clearTimeout(closeTimerRef.current);
    }
    closeTimerRef.current = window.setTimeout(() => {
      closeTimerRef.current = null;
      setOpenMenu(null);
    }, HOVER_CLOSE_DELAY_MS);
  };

  const handleTriggerClick = (menu: Exclude<OpenMenu, null>) => {
    clearHoverTimers();
    setOpenMenu((prev) => (prev === menu ? null : menu));
  };

  const isServicesActive = pathname.startsWith('/services');
  const isIndustriesActive = pathname.startsWith('/industries');
  const isLocationsActive = pathname.startsWith('/locations');
  const isCompanyActive = ['/about', '/founder', '/team', '/products', '/faq'].some((p) =>
    pathname.startsWith(p)
  );
  const isMoreActive = ['/blog', '/careers'].some((p) => pathname.startsWith(p));

  const renderUnderline = (active: boolean) =>
    active ? (
      <motion.span
        layoutId="nav-active-underline"
        transition={TRANSITION_MICRO}
        className="absolute left-0 right-0 -bottom-0.5 h-0.5 rounded-full bg-[#2563EB] dark:bg-[#06B6D4]"
      />
    ) : null;

  const triggerClass = (active: boolean, open: boolean) =>
    `relative inline-flex items-center gap-1 py-2 text-[13px] xl:text-sm font-medium whitespace-nowrap shrink-0 transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#2563EB] rounded-sm ${
      active || open
        ? 'text-[#2563EB] dark:text-[#06B6D4]'
        : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
    }`;

  const directNavLinkClass = ({ isActive }: { isActive: boolean }) =>
    `relative py-2 text-[13px] xl:text-sm font-medium whitespace-nowrap shrink-0 transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#2563EB] rounded-sm ${
      isActive
        ? 'text-[#2563EB] dark:text-[#06B6D4]'
        : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
    }`;

  return (
    <>
      <header
        ref={headerRef}
        className="sticky top-0 z-40 px-2 sm:px-5 lg:px-6 pt-2 sm:pt-3 pointer-events-none"
      >
        <div
          className={`pointer-events-auto relative max-w-[1360px] mx-auto rounded-2xl border bg-[var(--bg-canvas)]/92 backdrop-blur-xl transition-all duration-200 ${
            scrolled
              ? 'border-[var(--border-strong)]/85 shadow-[var(--shadow-card)]'
              : 'border-[var(--border-subtle)] shadow-xs'
          }`}
        >
          <div
            className={`px-2.5 sm:px-4 lg:px-5 xl:px-6 flex items-center justify-between gap-2 sm:gap-4 transition-[height] duration-200 ${
              scrolled ? 'h-14 sm:h-[60px]' : 'h-14 sm:h-[68px]'
            }`}
          >
            {/* LEFT: Brand Mark -> Home */}
            <Link
              to="/"
              onClick={() => closeAllMenus()}
              className="shrink-0 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#2563EB] rounded-lg"
              aria-label="Suvra Technologies — Home"
            >
              <BrandMark compact={scrolled} />
            </Link>

            {/* CENTER: Single Horizontal Row Desktop Navigation */}
            <nav
              aria-label="Primary navigation"
              className="hidden lg:flex items-center justify-center gap-3.5 xl:gap-5 2xl:gap-6 min-w-0"
            >
              {/* 1. Services Mega Menu */}
              <div
                onMouseEnter={() => handleMenuHoverEnter('services')}
                onMouseLeave={handleMenuHoverLeave}
              >
                <button
                  ref={(el) => {
                    triggerRefs.current.services = el;
                  }}
                  type="button"
                  onClick={() => handleTriggerClick('services')}
                  aria-expanded={openMenu === 'services'}
                  aria-controls="header-services-megamenu"
                  className={triggerClass(isServicesActive, openMenu === 'services')}
                >
                  <span>Services</span>
                  <ChevronDown
                    className={`w-3.5 h-3.5 transition-transform duration-150 ${
                      openMenu === 'services' ? 'rotate-180' : ''
                    }`}
                    aria-hidden="true"
                  />
                  {renderUnderline(isServicesActive)}
                </button>
              </div>

              {/* 2. Industries Mega Dropdown */}
              <div
                onMouseEnter={() => handleMenuHoverEnter('industries')}
                onMouseLeave={handleMenuHoverLeave}
              >
                <button
                  ref={(el) => {
                    triggerRefs.current.industries = el;
                  }}
                  type="button"
                  onClick={() => handleTriggerClick('industries')}
                  aria-expanded={openMenu === 'industries'}
                  aria-controls="header-industries-menu"
                  className={triggerClass(isIndustriesActive, openMenu === 'industries')}
                >
                  <span>Industries</span>
                  <ChevronDown
                    className={`w-3.5 h-3.5 transition-transform duration-150 ${
                      openMenu === 'industries' ? 'rotate-180' : ''
                    }`}
                    aria-hidden="true"
                  />
                  {renderUnderline(isIndustriesActive)}
                </button>
              </div>

              {/* 3. Locations Mega Menu */}
              <div
                onMouseEnter={() => handleMenuHoverEnter('locations')}
                onMouseLeave={handleMenuHoverLeave}
              >
                <button
                  ref={(el) => {
                    triggerRefs.current.locations = el;
                  }}
                  type="button"
                  onClick={() => handleTriggerClick('locations')}
                  aria-expanded={openMenu === 'locations'}
                  aria-controls="header-locations-menu"
                  className={triggerClass(isLocationsActive, openMenu === 'locations')}
                >
                  <span>Locations</span>
                  <ChevronDown
                    className={`w-3.5 h-3.5 transition-transform duration-150 ${
                      openMenu === 'locations' ? 'rotate-180' : ''
                    }`}
                    aria-hidden="true"
                  />
                  {renderUnderline(isLocationsActive)}
                </button>
              </div>

              {/* 4. Company Dropdown */}
              <div
                className="relative"
                onMouseEnter={() => handleMenuHoverEnter('company')}
                onMouseLeave={handleMenuHoverLeave}
              >
                <button
                  ref={(el) => {
                    triggerRefs.current.company = el;
                  }}
                  type="button"
                  onClick={() => handleTriggerClick('company')}
                  aria-expanded={openMenu === 'company'}
                  aria-controls="header-company-menu"
                  className={triggerClass(isCompanyActive, openMenu === 'company')}
                >
                  <span>Company</span>
                  <ChevronDown
                    className={`w-3.5 h-3.5 transition-transform duration-150 ${
                      openMenu === 'company' ? 'rotate-180' : ''
                    }`}
                    aria-hidden="true"
                  />
                  {renderUnderline(isCompanyActive)}
                </button>

                <AnimatePresence>
                  {openMenu === 'company' && (
                    <div className="absolute left-1/2 -translate-x-1/2 top-full pt-3 z-50">
                      <CompanyMenu onNavigate={() => closeAllMenus()} />
                    </div>
                  )}
                </AnimatePresence>
              </div>

              {/* 5. Portfolio */}
              <NavLink
                to="/portfolio"
                onMouseEnter={() => {
                  if (isFinePointerHover()) handleMenuHoverLeave();
                }}
                className={directNavLinkClass}
              >
                {({ isActive }) => (
                  <>
                    <span>Portfolio</span>
                    {renderUnderline(isActive)}
                  </>
                )}
              </NavLink>

              {/* 6 & 7. Blog & Careers — Full direct display at xl+ (1280px+) */}
              <NavLink
                to="/blog"
                onMouseEnter={() => {
                  if (isFinePointerHover()) handleMenuHoverLeave();
                }}
                className={(props) => `hidden xl:inline-flex ${directNavLinkClass(props)}`}
              >
                {({ isActive }) => (
                  <>
                    <span>Blog</span>
                    {renderUnderline(isActive)}
                  </>
                )}
              </NavLink>

              <NavLink
                to="/careers"
                onMouseEnter={() => {
                  if (isFinePointerHover()) handleMenuHoverLeave();
                }}
                className={(props) => `hidden xl:inline-flex ${directNavLinkClass(props)}`}
              >
                {({ isActive }) => (
                  <>
                    <span>Careers</span>
                    {renderUnderline(isActive)}
                  </>
                )}
              </NavLink>

              {/* 8. Contact */}
              <NavLink
                to="/contact"
                onMouseEnter={() => {
                  if (isFinePointerHover()) handleMenuHoverLeave();
                }}
                className={directNavLinkClass}
              >
                {({ isActive }) => (
                  <>
                    <span>Contact</span>
                    {renderUnderline(isActive)}
                  </>
                )}
              </NavLink>

              {/* Priority Nav overflow at intermediate lg desktop (1024px–1279px) */}
              <div
                className="relative lg:block xl:hidden"
                onMouseEnter={() => handleMenuHoverEnter('more')}
                onMouseLeave={handleMenuHoverLeave}
              >
                <button
                  ref={(el) => {
                    triggerRefs.current.more = el;
                  }}
                  type="button"
                  onClick={() => handleTriggerClick('more')}
                  aria-expanded={openMenu === 'more'}
                  aria-controls="header-more-menu"
                  className={triggerClass(isMoreActive, openMenu === 'more')}
                >
                  <span>More</span>
                  <ChevronDown
                    className={`w-3.5 h-3.5 transition-transform duration-150 ${
                      openMenu === 'more' ? 'rotate-180' : ''
                    }`}
                    aria-hidden="true"
                  />
                  {renderUnderline(isMoreActive)}
                </button>

                <AnimatePresence>
                  {openMenu === 'more' && (
                    <div className="absolute right-0 top-full pt-3 z-50">
                      <motion.div
                        id="header-more-menu"
                        role="region"
                        aria-label="Additional Navigation"
                        initial={prefersReducedMotion ? false : { opacity: 0, y: 6, scale: 0.99 }}
                        animate={{ opacity: 1, y: 0, scale: 1 }}
                        exit={{ opacity: 0, y: 4, scale: 0.99 }}
                        transition={{ duration: 0.16, ease: MOTION_EASING }}
                        className="w-48 rounded-2xl border border-[var(--border-strong)] bg-[var(--bg-surface)] shadow-2xl p-2"
                      >
                        <Link
                          to="/blog"
                          onClick={() => closeAllMenus()}
                          className="block rounded-xl px-3 py-2 text-xs font-semibold text-[var(--text-primary)] hover:bg-[var(--bg-elevated)] hover:text-[#2563EB] dark:hover:text-[#06B6D4] transition-colors"
                        >
                          Blog &amp; Insights
                        </Link>
                        <Link
                          to="/careers"
                          onClick={() => closeAllMenus()}
                          className="block rounded-xl px-3 py-2 text-xs font-semibold text-[var(--text-primary)] hover:bg-[var(--bg-elevated)] hover:text-[#2563EB] dark:hover:text-[#06B6D4] transition-colors"
                        >
                          Careers
                        </Link>
                        <Link
                          to="/case-studies"
                          onClick={() => closeAllMenus()}
                          className="block rounded-xl px-3 py-2 text-xs font-semibold text-[var(--text-primary)] hover:bg-[var(--bg-elevated)] hover:text-[#2563EB] dark:hover:text-[#06B6D4] transition-colors"
                        >
                          Case Studies
                        </Link>
                      </motion.div>
                    </div>
                  )}
                </AnimatePresence>
              </div>
            </nav>

            {/* RIGHT: Compact Circular ThemeToggle + Animated Call Us + Mobile Hamburger */}
            <div className="flex items-center gap-1 min-[375px]:gap-1.5 sm:gap-2.5 shrink-0">
              <ThemeToggle responsiveHeader />
              <CallUsButton responsiveHeader />

              <button
                type="button"
                onClick={() => setMobileOpen(true)}
                aria-label="Open navigation menu"
                aria-expanded={mobileOpen}
                className="lg:hidden inline-flex items-center justify-center w-8 h-8 min-[375px]:w-9 min-[375px]:h-9 sm:w-10 sm:h-10 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-primary)] hover:border-[var(--border-strong)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#2563EB]"
              >
                <Menu className="w-4 h-4 sm:w-5 sm:h-5" aria-hidden="true" />
              </button>
            </div>
          </div>

          {/* Full-Capsule Mega Menu Bridge (Services / Industries / Locations) */}
          <AnimatePresence mode="wait">
            {(openMenu === 'services' || openMenu === 'industries' || openMenu === 'locations') && (
              <div
                key={openMenu}
                onMouseEnter={() => {
                  if (openMenu === 'services' || openMenu === 'industries' || openMenu === 'locations') {
                    handleMenuHoverEnter(openMenu);
                  }
                }}
                onMouseLeave={handleMenuHoverLeave}
                className="hidden lg:block absolute left-0 right-0 top-full pt-2.5 z-40"
              >
                {openMenu === 'services' && (
                  <ServicesMegaMenu onNavigate={() => closeAllMenus()} />
                )}
                {openMenu === 'industries' && (
                  <IndustriesMenu onNavigate={() => closeAllMenus()} />
                )}
                {openMenu === 'locations' && (
                  <LocationsMegaMenu onNavigate={() => closeAllMenus()} />
                )}
              </div>
            )}
          </AnimatePresence>
        </div>
      </header>

      <MobileNavigation open={mobileOpen} onClose={() => setMobileOpen(false)} />
    </>
  );
}
