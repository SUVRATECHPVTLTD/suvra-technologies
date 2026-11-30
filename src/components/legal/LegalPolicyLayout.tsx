import {
  ArrowRight,
  CheckCircle2,
  ChevronDown,
  FileText,
  Mail,
  MapPin,
  Moon,
  Phone,
  ShieldAlert,
  Sun,
} from 'lucide-react';
import { Link } from 'react-router-dom';
import { SITE_CONFIG } from '../../config/site';
import { useTheme } from '../../context/ThemeContext';
import {
  LEGAL_POLICY_LIST,
  buildPolicyMailtoHref,
  isPolicyPublished,
} from '../../data/legalPolicies';
import type { LegalPolicyDocument } from '../../types/legal';
import { Breadcrumbs } from '../ui/Breadcrumbs';
import { Container } from '../ui/Container';
import { SeoHead } from '../ui/SeoHead';

interface LegalPolicyLayoutProps {
  policy: LegalPolicyDocument;
}

export function LegalPolicyLayout({ policy }: LegalPolicyLayoutProps) {
  const { theme, setTheme } = useTheme();
  const isPublished = isPolicyPublished(policy);
  const relatedPolicies = LEGAL_POLICY_LIST.filter((item) => item.slug !== policy.slug);

  return (
    <>
      <SeoHead
        title={policy.seoTitle}
        description={policy.seoDescription}
        noIndex={!isPublished}
      />

      <article className="bg-[var(--bg-canvas)] py-12 sm:py-16 lg:py-20">
        <Container className="max-w-6xl">
          <Breadcrumbs items={[{ label: policy.shortLabel }]} />

          {/* Header Trust Block (Customer-facing only: no internal engineering or indexing metadata) */}
          <header className="pb-8 sm:pb-10 border-b border-[var(--border-subtle)]">
            <div className="flex flex-wrap items-center gap-3 mb-4">
              <span className="font-mono text-xs tracking-wide uppercase text-[#0E7490] dark:text-[#06B6D4]">
                {policy.eyebrow}
              </span>
              <span
                className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-medium border ${
                  isPublished
                    ? 'bg-emerald-50/90 dark:bg-emerald-950/40 text-emerald-900 dark:text-emerald-200 border-emerald-500/40'
                    : 'bg-[#F1F5F9] dark:bg-[#162238] text-[var(--text-primary)] border-[var(--border-strong)]'
                }`}
              >
                {isPublished ? (
                  <CheckCircle2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                ) : (
                  <FileText className="w-3.5 h-3.5 shrink-0 text-[#2563EB] dark:text-[#06B6D4]" aria-hidden="true" />
                )}
                <span>{policy.reviewStatusLabel}</span>
              </span>
            </div>

            <h1 className="font-display text-3xl sm:text-4xl lg:text-[2.75rem] font-bold tracking-tight text-[var(--text-primary)] leading-tight">
              {policy.title}
            </h1>

            <p className="mt-4 text-base sm:text-lg text-[var(--text-secondary)] leading-relaxed max-w-3xl">
              {policy.summary}
            </p>

            {/* Clean Customer-Facing Metadata Strip */}
            <dl className="mt-6 grid grid-cols-1 sm:grid-cols-3 gap-4 pt-6 border-t border-[var(--border-subtle)] text-xs sm:text-sm">
              <div>
                <dt className="font-mono text-[11px] uppercase tracking-wider text-[var(--text-muted)]">
                  Organization
                </dt>
                <dd className="mt-1 font-medium text-[var(--text-primary)]">
                  {SITE_CONFIG.companyName} (Est. {SITE_CONFIG.establishedYear})
                </dd>
              </div>
              <div>
                <dt className="font-mono text-[11px] uppercase tracking-wider text-[var(--text-muted)]">
                  Effective Date
                </dt>
                <dd className="mt-1 font-medium text-[var(--text-primary)]">
                  {policy.effectiveDate ?? 'Pending Formal Review'}
                </dd>
              </div>
              <div>
                <dt className="font-mono text-[11px] uppercase tracking-wider text-[var(--text-muted)]">
                  Market Scope
                </dt>
                <dd className="mt-1 font-medium text-[var(--text-primary)]">
                  {SITE_CONFIG.targetMarkets}
                </dd>
              </div>
            </dl>
          </header>

          {/* Discreet, Truthful Policy Review Notice */}
          {!isPublished && (
            <aside
              aria-label="Policy Review Notice"
              className="mt-8 rounded-xl border border-[#2563EB]/25 dark:border-[#06B6D4]/30 bg-[#F1F5F9]/85 dark:bg-[#0F1E34] p-4 sm:p-5 text-xs sm:text-sm text-[var(--text-secondary)] flex items-start gap-3"
            >
              <FileText
                className="w-5 h-5 shrink-0 mt-0.5 text-[#2563EB] dark:text-[#06B6D4]"
                aria-hidden="true"
              />
              <div className="space-y-1 leading-relaxed">
                <p className="font-semibold text-[var(--text-primary)]">
                  {policy.reviewNoticeTitle}
                </p>
                <p>{policy.reviewNoticeBody}</p>
              </div>
            </aside>
          )}

          {/* Mobile / Tablet Collapsible TOC */}
          <details className="lg:hidden mt-8 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-4 group">
            <summary className="flex items-center justify-between cursor-pointer font-display font-semibold text-sm text-[var(--text-primary)] list-none select-none">
              <span>Jump to Section ({policy.sections.length} Sections)</span>
              <ChevronDown
                className="w-4 h-4 text-[var(--text-muted)] transition-transform duration-200 group-open:rotate-180"
                aria-hidden="true"
              />
            </summary>
            <nav aria-label="Policy sections" className="mt-4 pt-3 border-t border-[var(--border-subtle)]">
              <ol className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
                {policy.sections.map((section) => (
                  <li key={section.id}>
                    <a
                      href={`#${section.id}`}
                      className="flex items-baseline gap-2 py-1 text-[var(--text-secondary)] hover:text-[#2563EB] dark:hover:text-[#06B6D4] transition-colors"
                    >
                      <span className="font-mono text-[11px] text-[#0E7490] dark:text-[#06B6D4]">
                        {section.number}
                      </span>
                      <span>{section.heading}</span>
                    </a>
                  </li>
                ))}
              </ol>
            </nav>
          </details>

          {/* 2-Column Editorial Layout: Sticky Desktop TOC + Readable Numbered Sections */}
          <div className="mt-10 grid grid-cols-1 lg:grid-cols-12 gap-10 lg:gap-12 items-start">
            <aside className="hidden lg:block lg:col-span-4 lg:sticky lg:top-28">
              <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-5">
                <p className="font-mono text-xs uppercase tracking-wider text-[var(--text-muted)] mb-3">
                  Table of Contents
                </p>
                <nav aria-label="Document outline" className="max-h-[65vh] overflow-y-auto pr-1">
                  <ol className="space-y-1.5 text-xs">
                    {policy.sections.map((section) => (
                      <li key={section.id}>
                        <a
                          href={`#${section.id}`}
                          className="group flex items-baseline gap-2.5 py-1 text-[var(--text-secondary)] hover:text-[var(--text-primary)] transition-colors rounded focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#2563EB]"
                        >
                          <span className="font-mono text-[11px] text-[#0E7490] dark:text-[#06B6D4] shrink-0">
                            {section.number}
                          </span>
                          <span className="group-hover:underline underline-offset-4">
                            {section.heading}
                          </span>
                        </a>
                      </li>
                    ))}
                  </ol>
                </nav>
              </div>
            </aside>

            <div className="lg:col-span-8 space-y-8">
              {policy.sections.map((section) => (
                <section
                  key={section.id}
                  id={section.id}
                  aria-labelledby={`${section.id}-heading`}
                  className="scroll-mt-28 pb-8 border-b border-[var(--border-subtle)] last:border-b-0 last:pb-0"
                >
                  <div className="flex items-baseline gap-3">
                    <span className="font-mono text-xs sm:text-sm font-medium text-[#0E7490] dark:text-[#06B6D4] shrink-0">
                      {section.number}
                    </span>
                    <h2
                      id={`${section.id}-heading`}
                      className="font-display text-xl sm:text-2xl font-bold text-[var(--text-primary)] tracking-tight"
                    >
                      {section.heading}
                    </h2>
                  </div>

                  <div className="mt-3.5 space-y-3 text-sm sm:text-[15px] text-[var(--text-secondary)] leading-relaxed max-w-[68ch]">
                    {section.paragraphs.map((paragraph, pIdx) => (
                      <p key={pIdx}>{paragraph}</p>
                    ))}
                  </div>

                  {section.bullets && section.bullets.length > 0 && (
                    <ul className="mt-4 space-y-2 text-sm sm:text-[15px] text-[var(--text-secondary)] max-w-[68ch]">
                      {section.bullets.map((bullet, bIdx) => (
                        <li key={bIdx} className="flex items-start gap-2.5 leading-relaxed">
                          <span
                            className="w-1.5 h-1.5 rounded-full bg-[#2563EB] dark:bg-[#06B6D4] mt-2 shrink-0"
                            aria-hidden="true"
                          />
                          <span>{bullet}</span>
                        </li>
                      ))}
                    </ul>
                  )}
                </section>
              ))}

              {/* Cookie Policy Interactive Theme Preference Control */}
              {policy.slug === 'cookie-policy' && (
                <section
                  aria-labelledby="cookie-theme-control-heading"
                  className="rounded-2xl border border-[var(--border-strong)] bg-[var(--bg-surface)] p-6 space-y-4"
                >
                  <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
                    <div>
                      <p className="font-mono text-xs text-[#0E7490] dark:text-[#06B6D4]">
                        APPEARANCE PREFERENCE
                      </p>
                      <h2
                        id="cookie-theme-control-heading"
                        className="mt-1 font-display text-lg sm:text-xl font-bold text-[var(--text-primary)]"
                      >
                        Manage Theme Preference
                      </h2>
                      <p className="mt-1.5 text-sm text-[var(--text-secondary)] leading-relaxed">
                        Active saved theme in browser storage:{' '}
                        <code className="font-mono px-1.5 py-0.5 rounded bg-[var(--bg-elevated)] text-[var(--text-primary)]">
                          {theme}
                        </code>
                        . No tracking cookies are stored.
                      </p>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => setTheme('light')}
                        aria-pressed={theme === 'light'}
                        className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-medium border transition-colors ${
                          theme === 'light'
                            ? 'bg-[#2563EB] text-white border-[#2563EB]'
                            : 'bg-[var(--bg-elevated)] text-[var(--text-primary)] border-[var(--border-subtle)] hover:border-[var(--border-strong)]'
                        }`}
                      >
                        <Sun className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>Light</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => setTheme('dark')}
                        aria-pressed={theme === 'dark'}
                        className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-medium border transition-colors ${
                          theme === 'dark'
                            ? 'bg-[#06B6D4] text-[#071426] border-[#06B6D4]'
                            : 'bg-[var(--bg-elevated)] text-[var(--text-primary)] border-[var(--border-subtle)] hover:border-[var(--border-strong)]'
                        }`}
                      >
                        <Moon className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>Dark</span>
                      </button>
                    </div>
                  </div>
                </section>
              )}

              {/* Selective Mailto Assistance & Request Actions */}
              {policy.actions && policy.actions.length > 0 && policy.actionPanelTitle && (
                <section
                  aria-labelledby="policy-action-panel-heading"
                  className="rounded-2xl border border-[var(--border-strong)] bg-[var(--bg-surface)] p-6 sm:p-7 space-y-5"
                >
                  <div>
                    <p className="font-mono text-xs uppercase tracking-wider text-[#0E7490] dark:text-[#06B6D4]">
                      Direct Customer Assistance
                    </p>
                    <h2
                      id="policy-action-panel-heading"
                      className="mt-1 font-display text-xl sm:text-2xl font-bold text-[var(--text-primary)]"
                    >
                      {policy.actionPanelTitle}
                    </h2>
                    {policy.actionPanelIntro && (
                      <p className="mt-2 text-sm text-[var(--text-secondary)] leading-relaxed">
                        {policy.actionPanelIntro}
                      </p>
                    )}
                  </div>

                  {policy.actionSecurityWarning && (
                    <div className="rounded-xl border border-rose-500/35 bg-rose-50/80 dark:bg-rose-950/30 p-3.5 text-xs sm:text-sm text-rose-950 dark:text-rose-100 flex items-start gap-2.5">
                      <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5 text-rose-700 dark:text-rose-300" aria-hidden="true" />
                      <span>{policy.actionSecurityWarning}</span>
                    </div>
                  )}

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                    {policy.actions.map((action) => (
                      <a
                        key={action.id}
                        href={buildPolicyMailtoHref(action.subject, action.bodyTemplate)}
                        className="group flex flex-col justify-between gap-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] hover:border-[#2563EB]/60 dark:hover:border-[#06B6D4]/60 p-4 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#2563EB]"
                      >
                        <div>
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-display font-semibold text-sm text-[var(--text-primary)] group-hover:text-[#2563EB] dark:group-hover:text-[#06B6D4] transition-colors">
                              {action.label}
                            </span>
                            <Mail className="w-4 h-4 shrink-0 text-[var(--text-muted)] group-hover:text-[#2563EB] dark:group-hover:text-[#06B6D4]" aria-hidden="true" />
                          </div>
                          <p className="mt-1.5 text-xs text-[var(--text-secondary)] leading-relaxed">
                            {action.description}
                          </p>
                        </div>
                        <span className="inline-flex items-center gap-1 text-xs font-medium text-[#2563EB] dark:text-[#06B6D4]">
                          <span>Open email draft</span>
                          <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
                        </span>
                      </a>
                    ))}
                  </div>
                </section>
              )}

              {/* Verified Corporate Contact & Related Legal Policies */}
              <aside className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-6 space-y-6">
                <div className="grid grid-cols-1 md:grid-cols-2 gap-6 pb-6 border-b border-[var(--border-subtle)]">
                  <div>
                    <h2 className="font-display text-base font-bold text-[var(--text-primary)]">
                      Verified Corporate Contact
                    </h2>
                    <p className="mt-1 text-xs text-[var(--text-secondary)]">
                      {SITE_CONFIG.companyName} · Founder &amp; CEO: {SITE_CONFIG.founderName}
                    </p>
                  </div>
                  <div className="space-y-2 text-xs sm:text-sm text-[var(--text-secondary)]">
                    <a
                      href={`mailto:${SITE_CONFIG.email}`}
                      className="flex items-center gap-2 hover:text-[var(--text-primary)] break-all"
                    >
                      <Mail className="w-4 h-4 shrink-0 text-[#0E7490] dark:text-[#06B6D4]" aria-hidden="true" />
                      <span>{SITE_CONFIG.email}</span>
                    </a>
                    <a
                      href={SITE_CONFIG.phoneHref}
                      className="flex items-center gap-2 hover:text-[var(--text-primary)]"
                    >
                      <Phone className="w-4 h-4 shrink-0 text-[#0E7490] dark:text-[#06B6D4]" aria-hidden="true" />
                      <span>{SITE_CONFIG.phoneDisplay}</span>
                    </a>
                    <p className="flex items-start gap-2">
                      <MapPin className="w-4 h-4 shrink-0 mt-0.5 text-[#0E7490] dark:text-[#06B6D4]" aria-hidden="true" />
                      <span>{SITE_CONFIG.headquarters}</span>
                    </p>
                  </div>
                </div>

                <div>
                  <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
                    <h2 className="font-mono text-xs uppercase tracking-wider text-[var(--text-muted)]">
                      Related Legal &amp; Discovery Pages
                    </h2>
                    <Link
                      to="/sitemap"
                      className="text-xs font-medium text-[#2563EB] dark:text-[#06B6D4] hover:underline"
                    >
                      View full HTML Sitemap
                    </Link>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    {relatedPolicies.map((rel) => (
                      <Link
                        key={rel.slug}
                        to={rel.route}
                        className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] hover:border-[var(--border-strong)] p-3.5 transition-colors"
                      >
                        <p className="font-display font-semibold text-xs sm:text-sm text-[var(--text-primary)]">
                          {rel.shortLabel}
                        </p>
                        <p className="mt-1 text-[11px] text-[var(--text-muted)]">
                          {rel.reviewStatusLabel}
                        </p>
                      </Link>
                    ))}
                  </div>
                </div>
              </aside>
            </div>
          </div>
        </Container>
      </article>
    </>
  );
}
