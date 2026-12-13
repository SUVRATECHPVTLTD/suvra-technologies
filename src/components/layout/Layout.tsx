import { useEffect } from 'react';
import { motion, useReducedMotion } from 'motion/react';
import { Outlet, useLocation } from 'react-router-dom';
import { TRANSITION_STANDARD } from '../../config/motion';
import { usePageVisible } from '../../hooks/usePageVisible';
import { AssistantLauncher } from '../chatbot/AssistantLauncher';
import { AssistantPanel } from '../chatbot/AssistantPanel';
import { AssistantProvider, useAssistant } from '../chatbot/AssistantProvider';
import { BackToTop } from '../ui/BackToTop';
import { FloatingWhatsApp } from '../ui/FloatingWhatsApp';
import { Footer } from './Footer';
import { Header } from './Header';

function FloatingControlStack() {
  const { isOpen } = useAssistant();

  return (
    <>
      <aside
        aria-label="Quick communication and navigation tools"
        className={`fixed bottom-3 right-3 sm:bottom-5 sm:right-5 z-30 flex flex-col items-end gap-2 sm:gap-3 pointer-events-none transition-opacity duration-150 ${
          isOpen ? 'opacity-0 pointer-events-none' : 'opacity-100'
        }`}
        style={{ paddingBottom: 'env(safe-area-inset-bottom, 0px)' }}
      >
        <div className="pointer-events-auto">
          <BackToTop />
        </div>
        <div className="pointer-events-auto">
          <FloatingWhatsApp />
        </div>
        <div className="pointer-events-auto">
          <AssistantLauncher />
        </div>
      </aside>

      <AssistantPanel />
    </>
  );
}

export function Layout() {
  const { pathname, hash } = useLocation();
  const prefersReducedMotion = useReducedMotion();
  const isPageVisible = usePageVisible();

  useEffect(() => {
    document.documentElement.dataset.pageHidden = isPageVisible ? 'false' : 'true';
  }, [isPageVisible]);

  useEffect(() => {
    if (!hash) {
      window.scrollTo({ top: 0, behavior: 'auto' });
      return;
    }

    const targetId = decodeURIComponent(hash.slice(1));
    let attempts = 0;
    let cancelled = false;
    let timerId: number | null = null;

    const tryScroll = () => {
      if (cancelled) return;
      const el = document.getElementById(targetId);
      if (el) {
        el.scrollIntoView({
          behavior: prefersReducedMotion ? 'auto' : 'smooth',
          block: 'start',
        });
        return;
      }
      if (attempts < 20) {
        attempts += 1;
        timerId = window.setTimeout(tryScroll, 50);
      }
    };

    timerId = window.setTimeout(tryScroll, 50);
    return () => {
      cancelled = true;
      if (timerId !== null) window.clearTimeout(timerId);
    };
  }, [pathname, hash, prefersReducedMotion]);

  return (
    <AssistantProvider>
      <div className="min-h-screen overflow-x-clip flex flex-col bg-[var(--bg-canvas)] text-[var(--text-primary)]">
        <a
          href="#main-content"
          className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-50 focus:px-4 focus:py-2 focus:bg-[#2563EB] focus:text-white focus:rounded-lg focus:text-sm focus:font-medium"
        >
          Skip to main content
        </a>

        <Header />

        <motion.main
          id="main-content"
          key={pathname}
          initial={prefersReducedMotion ? false : { opacity: 0, y: 6 }}
          animate={{ opacity: 1, y: 0 }}
          transition={TRANSITION_STANDARD}
          className="flex-1"
        >
          <Outlet />
        </motion.main>

        <Footer />
        <FloatingControlStack />
      </div>
    </AssistantProvider>
  );
}
