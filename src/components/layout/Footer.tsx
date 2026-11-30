import { ArrowUpRight, ExternalLink, Mail, MapPin, Phone } from 'lucide-react';
import { Link } from 'react-router-dom';
import {
  FOOTER_COMPANY_RESOURCE_LINKS,
  FOOTER_LEGAL_LINKS,
  FOOTER_LOCATION_LINKS,
} from '../../config/navigation';
import { SITE_CONFIG } from '../../config/site';
import { INDUSTRIES_DATA } from '../../data/industries';
import { SERVICES_DATA } from '../../data/services';
import { BrandSymbol } from '../ui/BrandMark';
import { Container } from '../ui/Container';

export function Footer() {
  const year = new Date().getFullYear();

  return (
    <footer
      aria-label="Corporate Footer"
      className="relative bg-[#F4F7FB] dark:bg-[#050F1E] border-t border-[var(--border-subtle)] pt-14 sm:pt-16 pb-28 sm:pb-24 lg:pb-12"
    >
      {/* Subtle architectural gradient hairline */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-[#2563EB]/45 dark:via-[#06B6D4]/55 to-transparent"
      />

      <Container>
        {/* 5-Column Corporate Footer Architecture */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-12 gap-y-10 gap-x-8 pb-12 border-b border-[var(--border-subtle)]">
          {/* Column 1: Corporate Brand */}
          <div className="sm:col-span-2 lg:col-span-4 space-y-4">
            <Link
              to="/"
              className="inline-flex items-center gap-3 py-1 group focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#2563EB] rounded-lg"
              aria-label="Suvra Technologies — Home"
            >
              <BrandSymbol className="h-10 sm:h-11 shrink-0" />
              <div className="min-w-0">
                <p className="font-display text-lg sm:text-xl font-bold tracking-tight text-[var(--text-primary)] leading-none whitespace-nowrap">
                  <span className="text-[#0E7490] dark:text-[#06B6D4]">Suvra</span>{' '}
                  <span>Technologies</span>
                </p>
                <p className="mt-1 font-mono text-[11px] tracking-wide text-[var(--text-muted)]">
                  {SITE_CONFIG.positioning}
                </p>
              </div>
            </Link>

            <p className="font-display text-sm font-semibold text-[#0E7490] dark:text-[#06B6D4] tracking-tight">
              {SITE_CONFIG.tagline}
            </p>

            <p className="text-xs sm:text-sm text-[var(--text-secondary)] leading-relaxed max-w-sm">
              Technology &amp; Innovation Company delivering custom software engineering, practical AI automation, and proprietary product research for India and global markets.
            </p>

            <div className="pt-1 flex flex-wrap items-center gap-x-4 gap-y-2 text-xs text-[var(--text-muted)]">
              <span className="font-mono">Est. {SITE_CONFIG.establishedYear}</span>
              <span aria-hidden="true">·</span>
              <a
                href={SITE_CONFIG.founderLinkedIn}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 text-[var(--text-secondary)] hover:text-[#2563EB] dark:hover:text-[#06B6D4] transition-colors"
              >
                <span>Founder &amp; CEO: {SITE_CONFIG.founderName}</span>
                <ExternalLink className="w-3 h-3 shrink-0" aria-hidden="true" />
              </a>
            </div>
          </div>

          {/* Column 2: Services */}
          <div className="lg:col-span-2">
            <h2 className="font-mono text-xs font-semibold uppercase tracking-wider text-[var(--text-primary)] mb-4">
              Services
            </h2>
            <ul className="space-y-2.5 text-xs sm:text-sm text-[var(--text-secondary)]">
              {SERVICES_DATA.slice(0, 7).map((service) => (
                <li key={service.slug}>
                  <Link
                    to={`/services/${service.slug}`}
                    className="hover:text-[var(--text-primary)] dark:hover:text-[#06B6D4] transition-colors"
                  >
                    {service.name}
                  </Link>
                </li>
              ))}
              <li className="pt-1">
                <Link
                  to="/services"
                  className="inline-flex items-center gap-1 font-medium text-[#2563EB] dark:text-[#06B6D4] hover:underline underline-offset-4"
                >
                  <span>All 14 Services</span>
                  <ArrowUpRight className="w-3.5 h-3.5" aria-hidden="true" />
                </Link>
              </li>
            </ul>
          </div>

          {/* Column 3: Industries */}
          <div className="lg:col-span-2">
            <h2 className="font-mono text-xs font-semibold uppercase tracking-wider text-[var(--text-primary)] mb-4">
              Industries
            </h2>
            <ul className="space-y-2.5 text-xs sm:text-sm text-[var(--text-secondary)]">
              {INDUSTRIES_DATA.slice(0, 7).map((industry) => (
                <li key={industry.slug}>
                  <Link
                    to={`/industries/${industry.slug}`}
                    className="hover:text-[var(--text-primary)] dark:hover:text-[#06B6D4] transition-colors"
                  >
                    {industry.name}
                  </Link>
                </li>
              ))}
              <li className="pt-1">
                <Link
                  to="/industries"
                  className="inline-flex items-center gap-1 font-medium text-[#2563EB] dark:text-[#06B6D4] hover:underline underline-offset-4"
                >
                  <span>All 10 Industries</span>
                  <ArrowUpRight className="w-3.5 h-3.5" aria-hidden="true" />
                </Link>
              </li>
            </ul>
          </div>

          {/* Column 4: Company & Resources */}
          <div className="lg:col-span-2">
            <h2 className="font-mono text-xs font-semibold uppercase tracking-wider text-[var(--text-primary)] mb-4">
              Company &amp; Resources
            </h2>
            <ul className="space-y-2.5 text-xs sm:text-sm text-[var(--text-secondary)]">
              {FOOTER_COMPANY_RESOURCE_LINKS.map((item) => (
                <li key={item.to}>
                  <Link
                    to={item.to}
                    className="hover:text-[var(--text-primary)] dark:hover:text-[#06B6D4] transition-colors"
                  >
                    {item.label}
                  </Link>
                </li>
              ))}
              <li className="pt-1">
                <Link
                  to="/start-a-project"
                  className="inline-flex items-center gap-1 font-medium text-[#2563EB] dark:text-[#06B6D4] hover:underline underline-offset-4"
                >
                  <span>Start a Project</span>
                  <ArrowUpRight className="w-3.5 h-3.5" aria-hidden="true" />
                </Link>
              </li>
            </ul>
          </div>

          {/* Column 5: Locations */}
          <div className="lg:col-span-2">
            <h2 className="font-mono text-xs font-semibold uppercase tracking-wider text-[var(--text-primary)] mb-4">
              Locations
            </h2>
            <ul className="space-y-2.5 text-xs sm:text-sm text-[var(--text-secondary)]">
              {FOOTER_LOCATION_LINKS.map((loc) => (
                <li key={loc.to}>
                  <Link
                    to={loc.to}
                    className="hover:text-[var(--text-primary)] dark:hover:text-[#06B6D4] transition-colors"
                  >
                    {loc.label}
                  </Link>
                </li>
              ))}
              <li className="pt-1">
                <Link
                  to="/locations"
                  className="inline-flex items-center gap-1 font-medium text-[#2563EB] dark:text-[#06B6D4] hover:underline underline-offset-4"
                >
                  <span>All 22 Locations</span>
                  <ArrowUpRight className="w-3.5 h-3.5" aria-hidden="true" />
                </Link>
              </li>
            </ul>
          </div>
        </div>

        {/* Full-Width Compact Contact Strip */}
        <div
          aria-label="Direct Corporate Contact"
          className="py-6 border-b border-[var(--border-subtle)] grid grid-cols-1 md:grid-cols-3 gap-4 sm:gap-6"
        >
          <a
            href={SITE_CONFIG.phoneHref}
            className="group flex items-start gap-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] hover:border-[#2563EB]/50 dark:hover:border-[#06B6D4]/50 px-4 py-3.5 transition-colors"
          >
            <Phone
              className="w-4 h-4 shrink-0 mt-0.5 text-[#0E7490] dark:text-[#06B6D4]"
              aria-hidden="true"
            />
            <div className="min-w-0">
              <p className="font-mono text-[11px] uppercase tracking-wider text-[var(--text-muted)]">
                Sales &amp; Project Enquiries
              </p>
              <p className="mt-0.5 text-sm font-semibold text-[var(--text-primary)] group-hover:text-[#2563EB] dark:group-hover:text-[#06B6D4] transition-colors">
                {SITE_CONFIG.phoneDisplay}
              </p>
            </div>
          </a>

          <a
            href={`mailto:${SITE_CONFIG.email}`}
            className="group flex items-start gap-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] hover:border-[#2563EB]/50 dark:hover:border-[#06B6D4]/50 px-4 py-3.5 transition-colors"
          >
            <Mail
              className="w-4 h-4 shrink-0 mt-0.5 text-[#0E7490] dark:text-[#06B6D4]"
              aria-hidden="true"
            />
            <div className="min-w-0">
              <p className="font-mono text-[11px] uppercase tracking-wider text-[var(--text-muted)]">
                Business Email
              </p>
              <p className="mt-0.5 text-sm font-semibold text-[var(--text-primary)] group-hover:text-[#2563EB] dark:group-hover:text-[#06B6D4] transition-colors break-all">
                {SITE_CONFIG.email}
              </p>
            </div>
          </a>

          <Link
            to="/locations/muzaffarpur"
            className="group flex items-start gap-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] hover:border-[#2563EB]/50 dark:hover:border-[#06B6D4]/50 px-4 py-3.5 transition-colors"
          >
            <MapPin
              className="w-4 h-4 shrink-0 mt-0.5 text-[#0E7490] dark:text-[#06B6D4]"
              aria-hidden="true"
            />
            <div className="min-w-0">
              <p className="font-mono text-[11px] uppercase tracking-wider text-[var(--text-muted)]">
                Headquarters
              </p>
              <p className="mt-0.5 text-xs sm:text-sm font-medium text-[var(--text-primary)] group-hover:text-[#2563EB] dark:group-hover:text-[#06B6D4] transition-colors leading-snug">
                {SITE_CONFIG.headquarters}
              </p>
            </div>
          </Link>
        </div>

        {/* Legal Bottom Bar (generous right & bottom clearance for FloatingControls across viewports) */}
        <div className="pt-6 pr-16 sm:pr-20 lg:pr-24 flex flex-col lg:flex-row items-start lg:items-center justify-between gap-4 text-xs text-[var(--text-muted)]">
          <p>
            &copy; {year} {SITE_CONFIG.companyName}. All rights reserved.
          </p>

          <nav
            aria-label="Legal and Sitemap Navigation"
            className="flex flex-wrap items-center gap-x-5 gap-y-2"
          >
            {FOOTER_LEGAL_LINKS.map((item) => (
              <Link
                key={item.to}
                to={item.to}
                className="text-[var(--text-secondary)] hover:text-[var(--text-primary)] dark:hover:text-[#06B6D4] transition-colors"
              >
                {item.label}
              </Link>
            ))}
          </nav>
        </div>
      </Container>
    </footer>
  );
}
