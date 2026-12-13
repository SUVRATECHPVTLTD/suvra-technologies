import React, { useEffect, useRef, useState } from 'react';
import { NavLink, useLocation } from 'react-router-dom';
import {
  Activity,
  Bot,
  BookOpen,
  Briefcase,
  FileText,
  FolderLock,
  Image,
  IndianRupee,
  LayoutDashboard,
  LogOut,
  Menu,
  Moon,
  RefreshCw,
  ShieldCheck,
  Sun,
  Users,
  X,
} from 'lucide-react';
import { ADMIN_SITE_CONFIG } from '../config/site';
import { LOCAL_DEV_AUTH_UI_ENABLED, setInMemoryDevAuthEmail } from '../lib/apiClient';
import { useAuth } from '../lib/authContext';
import { BrandSymbol } from './BrandMark';
import { StatusBadge } from './StatusBadge';

interface NavItem {
  to: string;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  ownerOnly?: boolean;
  permission?: string;
}

interface NavGroup {
  label: string;
  items: NavItem[];
}

const NAV_GROUPS: NavGroup[] = [
  {
    label: 'Command',
    items: [{ to: '/', label: 'Overview', icon: LayoutDashboard }],
  },
  {
    label: 'Business',
    items: [
      { to: '/enquiries', label: 'Enquiries', icon: Users, permission: 'enquiries:read' },
      { to: '/pricing', label: 'Pricing (INR)', icon: IndianRupee, permission: 'pricing:read' },
    ],
  },
  {
    label: 'Content',
    items: [
      { to: '/articles', label: 'Articles', icon: FileText, permission: 'cms:read' },
      { to: '/case-studies', label: 'Case Studies', icon: Briefcase, permission: 'cms:read' },
      { to: '/media', label: 'Media Library', icon: Image, permission: 'media:read' },
    ],
  },
  {
    label: 'AI Operations',
    items: [
      { to: '/assistant', label: 'Assistant & Costs', icon: Bot, permission: 'assistant:read' },
      {
        to: '/ai-knowledge',
        label: 'AI Knowledge Base',
        icon: BookOpen,
        permission: 'assistant:read',
      },
    ],
  },
  {
    label: 'Governance',
    items: [
      {
        to: '/audit-logs',
        label: 'Audit Logs',
        icon: Activity,
        ownerOnly: true,
        permission: 'audit:read',
      },
      {
        to: '/security',
        label: 'Security & Settings',
        icon: ShieldCheck,
        ownerOnly: true,
        permission: 'security:inspect',
      },
    ],
  },
];

const ROUTE_TITLES: Record<string, string> = {
  '/': 'Operations Overview',
  '/enquiries': 'Business Enquiries',
  '/pricing': 'INR Pricing Governance',
  '/articles': 'Editorial Articles CMS',
  '/case-studies': 'Case Studies & Authorizations',
  '/media': 'Media Library & Private Attachments',
  '/assistant': 'AI Assistant & Cost Monitor',
  '/ai-knowledge': 'AI Knowledge Base',
  '/audit-logs': 'Security Audit Logs',
  '/security': 'Security & Release Readiness',
};

export function AdminLayout({ children }: { children: React.ReactNode }) {
  const {
    actor,
    securityContext,
    theme,
    toggleTheme,
    can,
    isOwner,
    localDevModeActive,
    refreshSession,
    logout,
  } = useAuth();
  const [mobileOpen, setMobileOpen] = useState(false);
  const [switchingRole, setSwitchingRole] = useState(false);
  const location = useLocation();
  const mobileDrawerRef = useRef<HTMLElement>(null);
  const mobileCloseBtnRef = useRef<HTMLButtonElement>(null);
  const mobileMenuTriggerRef = useRef<HTMLButtonElement>(null);

  const currentTitle = ROUTE_TITLES[location.pathname] ?? 'Admin Console';

  useEffect(() => {
    if (!mobileOpen) return;
    const focusTimer = window.setTimeout(() => {
      mobileCloseBtnRef.current?.focus();
    }, 10);
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        setMobileOpen(false);
        return;
      }
      if (e.key === 'Tab' && mobileDrawerRef.current) {
        const focusables = mobileDrawerRef.current.querySelectorAll<HTMLElement>(
          'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])'
        );
        if (focusables.length === 0) return;
        const first = focusables[0];
        const last = focusables[focusables.length - 1];
        if (!first || !last) return;
        if (e.shiftKey && document.activeElement === first) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault();
          first.focus();
        }
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.clearTimeout(focusTimer);
      window.removeEventListener('keydown', handleKeyDown);
      mobileMenuTriggerRef.current?.focus?.();
    };
  }, [mobileOpen]);

  const handleRoleSwitch = async (email: string) => {
    if (!LOCAL_DEV_AUTH_UI_ENABLED) return;
    setSwitchingRole(true);
    try {
      setInMemoryDevAuthEmail(email);
      await refreshSession('role_switch');
    } finally {
      setSwitchingRole(false);
    }
  };

  const renderNavLinks = (navLabel: string, onNavigate?: () => void) => (
    <nav aria-label={navLabel} className="flex-1 space-y-5 overflow-y-auto px-3 py-4">
      {NAV_GROUPS.map((group) => {
        const visibleItems = group.items.filter((item) => {
          if (item.ownerOnly && !isOwner) return false;
          if (item.permission && !can(item.permission)) return false;
          return true;
        });
        if (visibleItems.length === 0) return null;

        return (
          <div key={group.label}>
            <div className="px-3 pb-1.5 text-[11px] font-semibold uppercase tracking-wider text-slate-600 dark:text-slate-400">
              {group.label}
            </div>
            <ul className="space-y-1">
              {visibleItems.map((item) => {
                const Icon = item.icon;
                return (
                  <li key={item.to}>
                    <NavLink
                      to={item.to}
                      end={item.to === '/'}
                      onClick={onNavigate}
                      className={({ isActive }) =>
                        `flex items-center gap-2.5 rounded-lg px-3 py-2 text-sm font-medium transition-colors ${
                          isActive
                            ? 'bg-blue-600 text-white shadow-xs'
                            : 'text-slate-700 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-[#112642]'
                        }`
                      }
                    >
                      <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
                      <span className="truncate">{item.label}</span>
                    </NavLink>
                  </li>
                );
              })}
            </ul>
          </div>
        );
      })}
    </nav>
  );

  const envName = securityContext?.environment ?? (localDevModeActive ? 'local' : 'production');
  const ztLabel = securityContext?.zeroTrustEnforced
    ? 'Zero Trust Enforced'
    : actor?.authMethod === 'local_dev_bypass'
      ? 'Local Dev Auth'
      : 'Zero Trust Session';

  return (
    <div className="min-h-screen bg-[#F8FAFC] text-[#071426] dark:bg-[#071426] dark:text-[#F8FAFC]">
      <a
        href="#admin-main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-50 focus:rounded-lg focus:bg-blue-600 focus:px-4 focus:py-2 focus:text-sm focus:font-medium focus:text-white"
      >
        Skip to main content
      </a>

      {/* Desktop Sidebar */}
      <aside className="fixed inset-y-0 left-0 z-30 hidden w-[260px] flex-col border-r border-slate-200 bg-white dark:border-slate-800 dark:bg-[#0D1E35] lg:flex">
        <div className="flex h-16 items-center gap-3 border-b border-slate-200 px-4 dark:border-slate-800">
          <BrandSymbol theme={theme} size={32} />
          <div className="min-w-0">
            <p className="truncate text-sm font-bold tracking-tight text-slate-900 dark:text-white">
              {ADMIN_SITE_CONFIG.companyName}
            </p>
            <p className="truncate text-[11px] font-medium text-slate-600 dark:text-slate-400">
              Enterprise Admin Console
            </p>
          </div>
        </div>

        {renderNavLinks('Primary administration navigation')}

        <div className="border-t border-slate-200 p-3 dark:border-slate-800">
          <div className="rounded-lg border border-slate-200 bg-slate-50 p-2.5 text-xs dark:border-slate-800 dark:bg-[#071426]">
            <div className="flex items-center gap-1.5 font-medium text-slate-700 dark:text-slate-200">
              <FolderLock className="h-3.5 w-3.5 text-blue-600 dark:text-blue-400" aria-hidden="true" />
              <span>Isolated Origin</span>
            </div>
            <p className="mt-1 text-[11px] text-slate-600 dark:text-slate-400">
              noindex · strict CSP · no-store
            </p>
          </div>
        </div>
      </aside>

      {/* Mobile Drawer */}
      {mobileOpen && (
        <div className="fixed inset-0 z-40 flex lg:hidden" role="dialog" aria-modal="true" aria-label="Mobile administration navigation">
          <div
            aria-hidden="true"
            className="fixed inset-0 bg-slate-950/60"
            onClick={() => setMobileOpen(false)}
          />
          <aside
            ref={mobileDrawerRef}
            className="relative z-10 flex w-72 max-w-[85vw] flex-col border-r border-slate-200 bg-white dark:border-slate-800 dark:bg-[#0D1E35]"
          >
            <div className="flex h-16 items-center justify-between border-b border-slate-200 px-4 dark:border-slate-800">
              <div className="flex items-center gap-2.5">
                <BrandSymbol theme={theme} size={28} />
                <span className="text-sm font-bold">{ADMIN_SITE_CONFIG.companyName}</span>
              </div>
              <button
                ref={mobileCloseBtnRef}
                type="button"
                onClick={() => setMobileOpen(false)}
                aria-label="Close navigation menu"
                className="rounded-md p-1.5 text-slate-500 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800"
              >
                <X className="h-5 w-5" aria-hidden="true" />
              </button>
            </div>
            {renderNavLinks('Mobile administration navigation', () => setMobileOpen(false))}
          </aside>
        </div>
      )}

      {/* Main Column */}
      <div className="flex min-h-screen flex-col lg:pl-[260px]">
        <header className="sticky top-0 z-20 flex min-h-16 flex-wrap items-center justify-between gap-3 border-b border-slate-200 bg-white/95 px-4 py-2.5 backdrop-blur-sm dark:border-slate-800 dark:bg-[#0D1E35]/95 sm:px-6">
          {/* Zone 1: Menu toggle + Breadcrumb */}
          <div className="flex items-center gap-3">
            <button
              ref={mobileMenuTriggerRef}
              type="button"
              onClick={() => setMobileOpen(true)}
              aria-label="Open navigation menu"
              aria-expanded={mobileOpen}
              className="rounded-lg border border-slate-200 p-2 text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800 lg:hidden"
            >
              <Menu className="h-4 w-4" aria-hidden="true" />
            </button>
            <div>
              <p className="text-[11px] font-medium uppercase tracking-wider text-slate-600 dark:text-slate-400">
                Suvra Operations
              </p>
              <h1 className="text-base font-semibold tracking-tight text-slate-900 dark:text-white sm:text-lg">
                {currentTitle}
              </h1>
            </div>
          </div>

          {/* Zone 2: Runtime Environment & Security Posture */}
          <div className="hidden flex-wrap items-center gap-2 xl:flex">
            <StatusBadge value={envName} tone={envName === 'production' ? 'danger' : 'info'} />
            <span className="inline-flex items-center gap-1 rounded border border-slate-200 bg-slate-50 px-2 py-0.5 text-xs font-medium text-slate-700 dark:border-slate-700 dark:bg-slate-800/70 dark:text-slate-300">
              <ShieldCheck className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
              {ztLabel}
            </span>
            {securityContext && (
              <span className="inline-flex items-center rounded border border-slate-200 bg-slate-50 px-2 py-0.5 text-xs font-medium text-slate-600 dark:border-slate-700 dark:bg-slate-800/70 dark:text-slate-300">
                AI: {securityContext.assistantAiEnabled ? 'Active' : 'Disabled'}
              </span>
            )}
          </div>

          {/* Zone 3: Local Dev Role Switcher (strictly local only) + Theme + Identity + Logout */}
          <div className="flex flex-wrap items-center gap-2">
            {LOCAL_DEV_AUTH_UI_ENABLED && localDevModeActive && (
              <div className="flex items-center gap-1.5 rounded-lg border border-amber-300 bg-amber-50 px-2 py-1 dark:border-amber-800 dark:bg-amber-950/50">
                <label
                  htmlFor="local-dev-identity-select"
                  className="text-[11px] font-semibold uppercase tracking-wide text-amber-800 dark:text-amber-300"
                >
                  Local Dev Role
                </label>
                <select
                  id="local-dev-identity-select"
                  aria-label="Switch local development admin role"
                  disabled={switchingRole}
                  value={actor?.email ?? 'owner@suvra.example'}
                  onChange={(e) => void handleRoleSwitch(e.target.value)}
                  className="rounded border border-amber-300 bg-white px-2 py-0.5 text-xs font-medium text-slate-900 dark:border-amber-700 dark:bg-[#071426] dark:text-slate-100"
                >
                  <option value="owner@suvra.example">Owner (owner@suvra.example)</option>
                  <option value="editor@suvra.example">Editor (editor@suvra.example)</option>
                </select>
              </div>
            )}

            <button
              type="button"
              onClick={toggleTheme}
              aria-label={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
              title={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
              className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-[#071426] dark:text-slate-200 dark:hover:bg-slate-800"
            >
              {theme === 'dark' ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
            </button>

            {actor && (
              <div className="hidden items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 sm:flex dark:border-slate-700 dark:bg-[#071426]">
                <span className="max-w-[170px] truncate text-xs font-medium text-slate-700 dark:text-slate-200">
                  {actor.email}
                </span>
                <StatusBadge value={actor.role} />
              </div>
            )}

            {actor?.authMethod === 'cloudflare_zero_trust' ? (
              <a
                href="/cdn-cgi/access/logout"
                onClick={(e) => {
                  e.preventDefault();
                  logout('/cdn-cgi/access/logout');
                }}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-[#071426] dark:text-slate-200 dark:hover:bg-slate-800"
              >
                <LogOut className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">Logout</span>
              </a>
            ) : (
              <button
                type="button"
                onClick={() => void refreshSession('manual')}
                title="Refresh local session"
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-[#071426] dark:text-slate-200 dark:hover:bg-slate-800"
              >
                <RefreshCw className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">Refresh</span>
              </button>
            )}
          </div>
        </header>

        <main id="admin-main-content" className="mx-auto w-full max-w-[1440px] flex-1 p-4 sm:p-6">
          {children}
        </main>
      </div>
    </div>
  );
}
