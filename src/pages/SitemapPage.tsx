import { useMemo, useState } from 'react';
import { ArrowUpRight, FileCode2, Map, Search } from 'lucide-react';
import { Link } from 'react-router-dom';
import { Breadcrumbs } from '../components/ui/Breadcrumbs';
import { Container } from '../components/ui/Container';
import { SeoHead } from '../components/ui/SeoHead';
import { usePublicArticles, usePublicCaseStudies } from '../context/PublicContentContext';
import {
  LOCATION_DIRECTORY_ENTRIES,
  LOCATIONS_DATA,
} from '../data/company';
import { INDUSTRIES_DATA } from '../data/industries';
import { LEGAL_POLICY_LIST, isPolicyPublished } from '../data/legalPolicies';
import { SERVICES_DATA } from '../data/services';

interface SitemapDirectoryLink {
  label: string;
  to: string;
  note?: string;
}

interface SitemapCategoryGroup {
  id: string;
  title: string;
  description: string;
  links: SitemapDirectoryLink[];
}

export function SitemapPage() {
  const [query, setQuery] = useState('');
  const { items: publishedArticles } = usePublicArticles();
  const { items: publishedCaseStudies } = usePublicCaseStudies();

  const groups: SitemapCategoryGroup[] = useMemo(
    () => [
      {
        id: 'main-pages',
        title: 'Main & Company Pages',
        description:
          'Primary corporate entry points, leadership governance, products R&D direction, and project scoping.',
        links: [
          { label: 'Home', to: '/', note: 'Flagship overview' },
          { label: 'About Suvra Technologies', to: '/about', note: 'Vision & engineering core' },
          { label: 'Founder & Leadership', to: '/founder', note: 'Ravi Ranjan executive profile' },
          { label: 'Team & Operating Model', to: '/team' },
          { label: 'Products & Innovation', to: '/products', note: 'Proprietary software R&D' },
          { label: 'Portfolio', to: '/portfolio', note: 'Concept blueprints' },
          { label: 'Case Studies', to: '/case-studies' },
          { label: 'Technology Insights (Blog)', to: '/blog' },
          { label: 'Frequently Asked Questions', to: '/faq' },
          { label: 'Careers & Talent Network', to: '/careers' },
          { label: 'Contact Us', to: '/contact' },
          { label: 'Start a Project', to: '/start-a-project', note: 'Guided enquiry wizard' },
          { label: 'HTML Sitemap', to: '/sitemap', note: 'This directory' },
        ],
      },
      {
        id: 'services',
        title: `Technology Services (${SERVICES_DATA.length})`,
        description:
          'Specialized engineering, artificial intelligence, digital growth, and cloud infrastructure practices.',
        links: [
          { label: 'All Services Overview', to: '/services', note: 'Filterable directory' },
          ...SERVICES_DATA.map((service) => ({
            label: service.name,
            to: `/services/${service.slug}`,
            note: service.categoryLabel,
          })),
        ],
      },
      {
        id: 'industries',
        title: `Industries Served (${INDUSTRIES_DATA.length})`,
        description:
          'Sector-specific engineering platforms, workflows, and compliance-conscious architectures.',
        links: [
          { label: 'All Industries Overview', to: '/industries' },
          ...INDUSTRIES_DATA.map((industry) => ({
            label: industry.name,
            to: `/industries/${industry.slug}`,
          })),
        ],
      },
      {
        id: 'locations',
        title: `Locations & Coverage (${LOCATIONS_DATA.length} Dedicated Pages + ${LOCATION_DIRECTORY_ENTRIES.length - LOCATIONS_DATA.length} City Anchors)`,
        description:
          'Anchored from Ramdyalu, Muzaffarpur (HQ) with regional, pan-India, and international remote delivery.',
        links: [
          { label: 'All 22 Service Locations Directory', to: '/locations', note: 'Regional & remote coverage' },
          ...LOCATIONS_DATA.map((loc) => ({
            label: loc.name,
            to: loc.directoryPath,
            note: loc.isHeadquarters ? 'Headquarters (Bihar)' : loc.regionType,
          })),
          ...LOCATION_DIRECTORY_ENTRIES.filter((entry) => entry.indexabilityStatus === 'directory_anchor').map(
            (city) => ({
              label: `${city.name}, ${city.state}`,
              to: city.directoryPath,
              note: 'Remote service coverage',
            })
          ),
        ],
      },
      {
        id: 'case-studies',
        title: `Architecture Blueprints & Case Studies (${publishedCaseStudies.length})`,
        description:
          'Technical demonstration architectures and authorized case studies illustrating system design and reliability trade-offs.',
        links: publishedCaseStudies.map((project) => ({
          label: project.title,
          to: `/case-studies/${project.slug}`,
          note: project.label,
        })),
      },
      {
        id: 'blog',
        title: `Technology Insights Articles (${publishedArticles.length})`,
        description: 'Engineering notes on Cloudflare-first architecture, AI guardrails, and dual-theme UX.',
        links: publishedArticles.map((article) => ({
          label: article.title,
          to: `/blog/${article.slug}`,
          note: `${article.category} · ${article.readTime}`,
        })),
      },
      {
        id: 'legal',
        title: `Trust & Legal Policies (${LEGAL_POLICY_LIST.length})`,
        description:
          'Corporate governance, privacy, terms of service, milestone refund standards, and browser storage policies.',
        links: LEGAL_POLICY_LIST.map((policy) => ({
          label: policy.title,
          to: policy.route,
          note: isPolicyPublished(policy) ? 'Published Policy' : policy.reviewStatusLabel,
        })),
      },
    ],
    [publishedArticles, publishedCaseStudies]
  );

  const normalizedQuery = query.trim().toLowerCase();
  const filteredGroups = useMemo(() => {
    if (!normalizedQuery) return groups;
    return groups
      .map((group) => ({
        ...group,
        links: group.links.filter(
          (item) =>
            item.label.toLowerCase().includes(normalizedQuery) ||
            item.to.toLowerCase().includes(normalizedQuery) ||
            (item.note && item.note.toLowerCase().includes(normalizedQuery))
        ),
      }))
      .filter((group) => group.links.length > 0);
  }, [groups, normalizedQuery]);

  const totalVisibleLinks = useMemo(
    () => filteredGroups.reduce((sum, group) => sum + group.links.length, 0),
    [filteredGroups]
  );

  return (
    <>
      <SeoHead
        title="Sitemap — Suvra Technologies"
        description="Complete human-readable directory of all public pages, 14 technology services, 10 industries, 22 service locations, architecture blueprints, insights, and legal policies at Suvra Technologies."
      />

      <section className="py-12 sm:py-16 lg:py-20 bg-[var(--bg-canvas)]">
        <Container className="max-w-6xl">
          <Breadcrumbs items={[{ label: 'Sitemap' }]} />

          <header className="pb-8 border-b border-[var(--border-subtle)] flex flex-col lg:flex-row lg:items-end justify-between gap-6">
            <div>
              <div className="inline-flex items-center gap-2 font-mono text-xs uppercase tracking-wider text-[#0E7490] dark:text-[#06B6D4]">
                <Map className="w-4 h-4" aria-hidden="true" />
                <span>Complete Website Directory</span>
              </div>
              <h1 className="mt-2 font-display text-3xl sm:text-4xl lg:text-[2.75rem] font-bold tracking-tight text-[var(--text-primary)]">
                HTML Sitemap
              </h1>
              <p className="mt-3 text-base text-[var(--text-secondary)] max-w-2xl leading-relaxed">
                Explore every public service, industry page, regional coverage target, technical article, and corporate trust policy across Suvra Technologies.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-3 shrink-0">
              <a
                href="/sitemap.xml"
                className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] hover:bg-[var(--bg-elevated)] text-xs sm:text-sm font-medium text-[var(--text-primary)] transition-colors"
              >
                <FileCode2 className="w-4 h-4 text-[#0E7490] dark:text-[#06B6D4]" aria-hidden="true" />
                <span>Machine-Readable XML Sitemap</span>
                <ArrowUpRight className="w-3.5 h-3.5 text-[var(--text-muted)]" aria-hidden="true" />
              </a>
            </div>
          </header>

          {/* Optional Keyword Filter (all links displayed by default without search) */}
          <div className="mt-8 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="relative flex-1 max-w-md">
              <Search
                className="w-4 h-4 text-[var(--text-muted)] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
                aria-hidden="true"
              />
              <label htmlFor="sitemap-filter" className="sr-only">
                Filter sitemap links
              </label>
              <input
                id="sitemap-filter"
                type="search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Filter routes by title, service, city, or path..."
                className="w-full pl-10 pr-4 py-2.5 rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface)] text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none focus:ring-2 focus:ring-[#2563EB] dark:focus:ring-[#06B6D4]"
              />
            </div>

            <p className="font-mono text-xs text-[var(--text-muted)]">
              Showing {totalVisibleLinks} directory links across {filteredGroups.length} categories
            </p>
          </div>

          {filteredGroups.length === 0 ? (
            <div className="mt-10 rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-8 text-center">
              <p className="font-display font-semibold text-base text-[var(--text-primary)]">
                No sitemap links match &ldquo;{query}&rdquo;
              </p>
              <button
                type="button"
                onClick={() => setQuery('')}
                className="mt-3 text-sm font-medium text-[#2563EB] dark:text-[#06B6D4] hover:underline"
              >
                Reset filter to view all links
              </button>
            </div>
          ) : (
            <div className="mt-10 grid grid-cols-1 md:grid-cols-2 gap-6">
              {filteredGroups.map((group) => (
                <section
                  key={group.id}
                  aria-labelledby={`sitemap-group-${group.id}`}
                  className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-6 flex flex-col"
                >
                  <div className="pb-4 border-b border-[var(--border-subtle)]">
                    <h2
                      id={`sitemap-group-${group.id}`}
                      className="font-display text-lg font-bold text-[var(--text-primary)]"
                    >
                      {group.title}
                    </h2>
                    <p className="mt-1 text-xs sm:text-sm text-[var(--text-secondary)] leading-relaxed">
                      {group.description}
                    </p>
                  </div>

                  <ul className="mt-4 space-y-2.5 flex-1">
                    {group.links.map((item) => (
                      <li
                        key={`${group.id}-${item.to}`}
                        className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5 text-sm"
                      >
                        <Link
                          to={item.to}
                          className="font-medium text-[var(--text-primary)] hover:text-[#2563EB] dark:hover:text-[#06B6D4] transition-colors underline-offset-4 hover:underline"
                        >
                          {item.label}
                        </Link>
                        {item.note && (
                          <span className="font-mono text-[11px] text-[var(--text-muted)]">
                            {item.note}
                          </span>
                        )}
                      </li>
                    ))}
                  </ul>
                </section>
              ))}
            </div>
          )}
        </Container>
      </section>
    </>
  );
}
