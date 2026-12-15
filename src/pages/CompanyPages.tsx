import { useState } from 'react';
import { ArrowRight, Building2, CheckCircle2, ExternalLink, Globe2, Mail, MapPin, PhoneCall } from 'lucide-react';
import { Link, useParams } from 'react-router-dom';
import { ServiceCard } from '../components/cards/DomainCards';
import { FounderExecutiveProfile } from '../components/company/FounderExecutiveProfile';
import { ContactCTA } from '../components/home/ProofAndConversion';
import { Breadcrumbs } from '../components/ui/Breadcrumbs';
import { Container, SectionHeader } from '../components/ui/Container';
import { AnimatedHeading, RevealOnScroll } from '../components/ui/MotionPrimitives';
import { SeoHead } from '../components/ui/SeoHead';
import {
  FOUNDER_PAGE_SEO,
  buildFounderPageJsonLd,
} from '../config/founderSchema';
import {
  SITE_CONFIG,
  isProductionIndexingAllowed,
  resolveSiteOrigin,
} from '../config/site';
import {
  CAREERS_ROLES,
  FOUNDER_EXECUTIVE_PROFILE,
  FOUNDER_LEADERSHIP_DATA,
  LOCATION_DIRECTORY_ENTRIES,
  LOCATION_REGIONS,
  getLocationBySlug,
  getLocationsByRegion,
} from '../data/company';
import { getServiceBySlug } from '../data/services';
import type { LocationRegionGroup } from '../types/cms';
import { NotFoundPage } from './ResourcesAndContactPages';

export function AboutPage() {
  return (
    <>
      <SeoHead
        title="About Us"
        description="Learn about Suvra Technologies, a Technology & Innovation Company combining software engineering, product innovation, and Cloudflare-first cloud architecture."
      />
      <section className="py-14 sm:py-20 bg-[var(--bg-canvas)]">
        <Container className="space-y-14">
          <Breadcrumbs items={[{ label: 'About Us' }]} />

          <div className="max-w-3xl">
            <p className="font-mono text-xs text-[#2563EB] dark:text-[#06B6D4] mb-3">
              Established {SITE_CONFIG.establishedYear} · {SITE_CONFIG.positioning}
            </p>
            <AnimatedHeading
              as="h1"
              className="font-display text-3xl sm:text-4xl lg:text-5xl font-bold tracking-tight text-[var(--text-primary)]"
            >
              {SITE_CONFIG.tagline}
            </AnimatedHeading>
            <p className="mt-5 text-base sm:text-lg text-[var(--text-secondary)] leading-relaxed">
              Suvra Technologies was established in 2026 in Muzaffarpur, Bihar to combine dependable client software engineering with purposeful product innovation for Indian and international markets.
            </p>
          </div>

          <div id="vision-mission" className="scroll-mt-28 grid grid-cols-1 md:grid-cols-3 gap-6">
            {[
              {
                title: 'Vision',
                body: 'Build Suvra Technologies into a trusted, internationally competitive technology brand grounded in engineering quality rather than short-term hype.',
              },
              {
                title: 'Mission',
                body: 'Design and deliver accessible websites, custom software, mobile applications, AI workflows, and resilient cloud systems that help businesses operate with clarity.',
              },
              {
                title: 'Services & Product Innovation',
                body: 'Balance client technology services with focused research toward proprietary software products, SaaS platforms, and practical AI solutions.',
              },
            ].map((card) => (
              <div
                key={card.title}
                className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-6 sm:p-7"
              >
                <h2 className="font-display text-xl font-semibold text-[var(--text-primary)]">
                  {card.title}
                </h2>
                <p className="mt-3 text-sm text-[var(--text-secondary)] leading-relaxed">
                  {card.body}
                </p>
              </div>
            ))}
          </div>

          <div
            id="engineering-quality"
            className="scroll-mt-28 rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-7 sm:p-10"
          >
            <h2 className="font-display text-2xl font-bold text-[var(--text-primary)]">
              Engineering &amp; Infrastructure Philosophy
            </h2>
            <div className="mt-6 grid grid-cols-1 md:grid-cols-2 gap-6 text-sm text-[var(--text-secondary)] leading-relaxed">
              <p>
                We prioritize clarity, accessibility (WCAG 2.2 AA), strict TypeScript contracts, and verifiable architecture over bloated dependencies or superficial visual tricks.
              </p>
              <p>
                Our infrastructure strategy defaults to Cloudflare (Pages, Workers, D1, R2, Turnstile, Zero Trust) to keep performance high and baseline costs lean, adding Oracle Cloud Infrastructure where workloads technically justify dedicated compute.
              </p>
            </div>
          </div>

          <div className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-7 sm:p-10 flex flex-col lg:flex-row items-start lg:items-center justify-between gap-6">
            <div className="max-w-2xl">
              <p className="font-mono text-xs uppercase tracking-[0.14em] text-[#2563EB] dark:text-[#06B6D4]">
                FOUNDER &amp; LEADERSHIP
              </p>
              <h2 className="mt-2 font-display text-2xl font-bold text-[var(--text-primary)]">
                {FOUNDER_EXECUTIVE_PROFILE.name} — {FOUNDER_EXECUTIVE_PROFILE.designation}
              </h2>
              <p className="mt-2.5 text-sm text-[var(--text-secondary)] leading-relaxed">
                {FOUNDER_EXECUTIVE_PROFILE.supportingBiography}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-3 shrink-0">
              <Link
                to="/founder"
                className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-medium text-white bg-[#2563EB] hover:bg-[#1D4ED8] rounded-lg transition-colors whitespace-nowrap"
              >
                <span>Executive Profile</span>
                <ArrowRight className="w-4 h-4" aria-hidden="true" />
              </Link>
              <a
                href={FOUNDER_EXECUTIVE_PROFILE.linkedInUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-2 px-4 py-2.5 text-sm font-medium text-[var(--text-primary)] border border-[var(--border-strong)] rounded-lg hover:bg-[var(--bg-elevated)] transition-colors whitespace-nowrap"
              >
                <span>LinkedIn</span>
                <ExternalLink className="w-3.5 h-3.5" aria-hidden="true" />
              </a>
            </div>
          </div>
        </Container>
      </section>
      <ContactCTA />
    </>
  );
}

export function FounderPage() {
  const profile = FOUNDER_EXECUTIVE_PROFILE;
  const origin = resolveSiteOrigin();
  const canIndex = isProductionIndexingAllowed(origin);
  const canonicalUrl =
    SITE_CONFIG.siteUrl && canIndex ? `${SITE_CONFIG.siteUrl}/founder` : undefined;
  const founderStructuredData = buildFounderPageJsonLd({
    siteOrigin: origin,
    canonicalUrl,
  });

  return (
    <>
      <SeoHead
        title={FOUNDER_PAGE_SEO.title}
        description={FOUNDER_PAGE_SEO.description}
        ogType="profile"
        overrideDefaultSchema
        structuredData={founderStructuredData}
      />

      <section className="py-14 sm:py-20 bg-[var(--bg-canvas)]">
        <Container className="space-y-14">
          <Breadcrumbs
            items={[
              { label: 'About Us', to: '/about' },
              { label: profile.name },
            ]}
            emitJsonLd={false}
          />

          {/* 1. Primary Photo-Free Editorial Executive Header */}
          <FounderExecutiveProfile variant="page" />

          {/* 2. Executive Introduction & 3. Company Vision */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 lg:gap-8">
            <RevealOnScroll className="lg:col-span-6 rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-7 sm:p-8">
              <p className="font-mono text-xs text-[#2563EB] dark:text-[#06B6D4] mb-2">
                01 · Executive Introduction
              </p>
              <h2 className="font-display text-2xl font-bold text-[var(--text-primary)]">
                Leadership Grounded in Engineering Discipline
              </h2>
              <p className="mt-4 text-sm sm:text-base text-[var(--text-secondary)] leading-relaxed">
                {FOUNDER_LEADERSHIP_DATA.executiveIntroduction}
              </p>
              <p className="mt-4 text-sm text-[var(--text-secondary)] leading-relaxed">
                {profile.supportingBiography}
              </p>
            </RevealOnScroll>

            <RevealOnScroll
              delay={0.08}
              className="lg:col-span-6 rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-7 sm:p-8"
            >
              <p className="font-mono text-xs text-[#2563EB] dark:text-[#06B6D4] mb-2">
                02 · Company Vision
              </p>
              <h2 className="font-display text-2xl font-bold text-[var(--text-primary)]">
                Building a Trusted Technology Brand
              </h2>
              <p className="mt-4 text-sm sm:text-base text-[var(--text-secondary)] leading-relaxed">
                {FOUNDER_LEADERSHIP_DATA.companyVision}
              </p>
              <p className="mt-4 text-xs sm:text-sm text-[var(--text-muted)] leading-relaxed">
                Established {profile.establishedYear} · {profile.headquarters}
              </p>
            </RevealOnScroll>
          </div>

          {/* 4. Leadership Philosophy */}
          <div>
            <RevealOnScroll>
              <p className="font-mono text-xs text-[#2563EB] dark:text-[#06B6D4] mb-2">
                03 · Leadership Philosophy
              </p>
              <h2 className="font-display text-2xl sm:text-3xl font-bold text-[var(--text-primary)]">
                Principles Guiding Strategy &amp; Client Delivery
              </h2>
            </RevealOnScroll>

            <div className="mt-6 grid grid-cols-1 md:grid-cols-3 gap-6">
              {FOUNDER_LEADERSHIP_DATA.leadershipPhilosophy.map((item, idx) => (
                <RevealOnScroll
                  key={item.title}
                  delay={idx * 0.06}
                  className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-6 sm:p-7 flex flex-col justify-between"
                >
                  <div>
                    <span className="font-mono text-xs text-[#2563EB] dark:text-[#06B6D4]">
                      0{idx + 1}
                    </span>
                    <h3 className="mt-2 font-display text-lg font-semibold text-[var(--text-primary)]">
                      {item.title}
                    </h3>
                    <p className="mt-2.5 text-sm text-[var(--text-secondary)] leading-relaxed">
                      {item.detail}
                    </p>
                  </div>
                </RevealOnScroll>
              ))}
            </div>
          </div>

          {/* 5. Technology & Innovation Focus */}
          <div className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-7 sm:p-10">
            <RevealOnScroll>
              <p className="font-mono text-xs text-[#2563EB] dark:text-[#06B6D4] mb-2">
                04 · Technology &amp; Innovation Focus
              </p>
              <h2 className="font-display text-2xl sm:text-3xl font-bold text-[var(--text-primary)]">
                Core Technical Pillars
              </h2>
            </RevealOnScroll>

            <div className="mt-7 grid grid-cols-1 md:grid-cols-3 gap-6">
              {FOUNDER_LEADERSHIP_DATA.technologyInnovationFocus.map((pillar, idx) => (
                <RevealOnScroll
                  key={pillar.area}
                  delay={idx * 0.06}
                  className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-6"
                >
                  <h3 className="font-display text-lg font-semibold text-[var(--text-primary)]">
                    {pillar.area}
                  </h3>
                  <p className="mt-2.5 text-sm text-[var(--text-secondary)] leading-relaxed">
                    {pillar.summary}
                  </p>
                </RevealOnScroll>
              ))}
            </div>
          </div>

          {/* 6. Commitment to Engineering Quality & 7. Long-Term Strategic Direction */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 lg:gap-8 items-stretch">
            <RevealOnScroll className="lg:col-span-6 rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-7 sm:p-8 flex flex-col justify-between">
              <div>
                <p className="font-mono text-xs text-[#2563EB] dark:text-[#06B6D4] mb-2">
                  05 · Commitment to Engineering Quality
                </p>
                <h2 className="font-display text-2xl font-bold text-[var(--text-primary)]">
                  Accountable Craft Across Every Engagement
                </h2>
                <ul className="mt-5 space-y-3">
                  {FOUNDER_LEADERSHIP_DATA.engineeringQualityCommitments.map((commitment) => (
                    <li
                      key={commitment}
                      className="flex items-start gap-2.5 text-sm text-[var(--text-secondary)] leading-relaxed"
                    >
                      <CheckCircle2
                        className="w-4 h-4 text-[#2563EB] dark:text-[#06B6D4] shrink-0 mt-1"
                        aria-hidden="true"
                      />
                      <span>{commitment}</span>
                    </li>
                  ))}
                </ul>
              </div>
            </RevealOnScroll>

            <RevealOnScroll
              delay={0.08}
              className="lg:col-span-6 rounded-2xl border border-[#2563EB]/35 bg-[#071426] text-white p-7 sm:p-8 flex flex-col justify-between"
            >
              <div>
                <p className="font-mono text-xs text-[#06B6D4] mb-2">
                  06 · Long-Term Strategic Direction
                </p>
                <h2 className="font-display text-2xl font-bold text-white">
                  Dual-Track Client Delivery &amp; Product R&amp;D
                </h2>
                <p className="mt-4 text-sm sm:text-base text-slate-300 leading-relaxed">
                  {FOUNDER_LEADERSHIP_DATA.strategicDirection}
                </p>
              </div>

              <div className="mt-6 pt-5 border-t border-slate-800 space-y-3">
                <p className="font-mono text-[11px] uppercase tracking-wider text-slate-400">
                  Independent Initiative Disclosure
                </p>
                <p className="text-xs sm:text-sm text-slate-300 leading-relaxed">
                  {profile.suvrixaDisclosure}
                </p>
                <div className="flex flex-wrap items-center gap-4 text-xs font-medium">
                  <a
                    href={profile.suvrixaUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 text-[#06B6D4] hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#06B6D4] rounded-sm"
                  >
                    <span>SUVRIXA Official Platform</span>
                    <ExternalLink className="w-3.5 h-3.5" aria-hidden="true" />
                  </a>
                  <a
                    href={profile.suvrixaAboutUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 text-[#06B6D4] hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#06B6D4] rounded-sm"
                  >
                    <span>About SUVRIXA &amp; Founder</span>
                    <ExternalLink className="w-3.5 h-3.5" aria-hidden="true" />
                  </a>
                </div>
              </div>
            </RevealOnScroll>
          </div>

          {/* 8. Professional Contact & LinkedIn */}
          <RevealOnScroll className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-7 sm:p-10 flex flex-col lg:flex-row items-start lg:items-center justify-between gap-6">
            <div className="max-w-2xl">
              <p className="font-mono text-xs text-[#2563EB] dark:text-[#06B6D4] mb-2">
                07 · Professional Contact &amp; LinkedIn
              </p>
              <h2 className="font-display text-2xl font-bold text-[var(--text-primary)]">
                Connect Directly with Leadership &amp; Engineering
              </h2>
              <p className="mt-2.5 text-sm text-[var(--text-secondary)] leading-relaxed">
                For partnership inquiries, custom software architecture discussions, or company outreach, connect via LinkedIn or write directly to {profile.email}.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-3 shrink-0">
              <a
                href={profile.linkedInUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="group inline-flex items-center gap-2 px-5 py-3 text-sm font-medium text-white bg-[#2563EB] hover:bg-[#1D4ED8] rounded-lg transition-all hover:-translate-y-0.5 whitespace-nowrap"
              >
                <span>LinkedIn Profile</span>
                <ExternalLink className="w-4 h-4" aria-hidden="true" />
              </a>
              <a
                href={`mailto:${profile.email}`}
                className="inline-flex items-center gap-2 px-5 py-3 text-sm font-medium text-[var(--text-primary)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] hover:bg-[var(--bg-elevated)] rounded-lg transition-colors whitespace-nowrap"
              >
                <Mail className="w-4 h-4 text-[#2563EB] dark:text-[#06B6D4]" aria-hidden="true" />
                <span>{profile.email}</span>
              </a>
            </div>
          </RevealOnScroll>
        </Container>
      </section>
      <ContactCTA />
    </>
  );
}

export function TeamPage() {
  const profile = FOUNDER_EXECUTIVE_PROFILE;

  return (
    <>
      <SeoHead
        title="Team & Leadership"
        description="Leadership-first, photo-free corporate structure of Suvra Technologies led by Founder & CEO Ravi Ranjan without fabricated team rosters."
      />
      <section className="py-14 sm:py-20 bg-[var(--bg-canvas)]">
        <Container className="space-y-10">
          <Breadcrumbs items={[{ label: 'Team' }]} />
          <SectionHeader
            as="h1"
            align="left"
            eyebrow="FOUNDER & LEADERSHIP"
            title="Transparent leadership-first structure."
            description="Suvra Technologies maintains a leadership-first, photo-free corporate presentation without fabricated team rosters or artificial profile cards."
          />

          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            <div className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-7 flex flex-col justify-between">
              <div>
                <p className="font-mono text-xs uppercase tracking-wider text-[#2563EB] dark:text-[#06B6D4]">
                  Executive Leadership
                </p>
                <h2 className="mt-2 font-display text-2xl font-bold text-[var(--text-primary)]">
                  {profile.name}
                </h2>
                <p className="mt-1 text-sm font-medium text-[var(--text-secondary)]">
                  {profile.designation} · {profile.company}
                </p>
                <p className="mt-3 text-sm font-medium text-[var(--text-primary)]">
                  {profile.supportingHeadline}
                </p>
                <p className="mt-2 text-sm text-[var(--text-secondary)] leading-relaxed">
                  {profile.supportingBiography}
                </p>
              </div>
              <div className="mt-6 pt-4 border-t border-[var(--border-subtle)] flex flex-wrap items-center gap-4">
                <Link to="/founder" className="text-sm font-medium text-[#2563EB] dark:text-[#06B6D4]">
                  View Executive Profile
                </Link>
                <a
                  href={profile.linkedInUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 text-sm text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                >
                  <span>LinkedIn</span>
                  <ExternalLink className="w-3.5 h-3.5" aria-hidden="true" />
                </a>
                <a
                  href={`mailto:${profile.email}`}
                  className="inline-flex items-center gap-1 text-sm text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                >
                  <span>{profile.email}</span>
                </a>
              </div>
            </div>

            <div className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-7 flex flex-col justify-between">
              <div>
                <p className="font-mono text-xs uppercase tracking-wider text-[var(--text-muted)]">
                  Specialist Network
                </p>
                <h2 className="mt-2 font-display text-2xl font-bold text-[var(--text-primary)]">
                  Multidisciplinary Delivery Model
                </h2>
                <p className="mt-3 text-sm text-[var(--text-secondary)] leading-relaxed">
                  Engagements are structured across full-stack engineering, UI/UX systems, cloud infrastructure, and quality assurance disciplines scaled transparently to project requirements.
                </p>
              </div>
              <Link
                to="/careers"
                className="mt-6 pt-4 border-t border-[var(--border-subtle)] inline-flex items-center gap-1.5 text-sm font-medium text-[#2563EB] dark:text-[#06B6D4]"
              >
                <span>Explore Collaboration &amp; Careers</span>
                <ArrowRight className="w-4 h-4" aria-hidden="true" />
              </Link>
            </div>
          </div>
        </Container>
      </section>
      <ContactCTA />
    </>
  );
}

export function CareersPage() {
  return (
    <>
      <SeoHead
        title="Careers"
        description="Explore honest engineering collaboration, internship introductions, and talent pipeline opportunities with Suvra Technologies."
      />
      <section className="py-14 sm:py-20 bg-[var(--bg-canvas)]">
        <Container className="space-y-10">
          <Breadcrumbs items={[{ label: 'Careers' }]} />
          <SectionHeader
            as="h1"
            align="left"
            eyebrow="Careers & Internships"
            title="Honest talent pipeline without artificial job postings."
            description="We currently do not list unverified full-time vacancies, but we welcome introductions from dedicated builders and learners."
          />

          <div className="space-y-4">
            {CAREERS_ROLES.map((role) => (
              <div
                key={role.id}
                className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-7"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-mono text-xs text-[#2563EB] dark:text-[#06B6D4]">
                    {role.status}
                  </span>
                  <span className="font-mono text-xs text-[var(--text-muted)]">{role.type}</span>
                </div>
                <h2 className="mt-2 font-display text-xl font-bold text-[var(--text-primary)]">
                  {role.title}
                </h2>
                <p className="mt-2 text-sm text-[var(--text-secondary)] leading-relaxed max-w-3xl">
                  {role.summary}
                </p>
                <div className="mt-5">
                  <a
                    href={`mailto:${SITE_CONFIG.email}?subject=${encodeURIComponent('Talent & Internship Introduction — Suvra Technologies')}`}
                    className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-medium text-white bg-[#2563EB] hover:bg-[#1D4ED8] rounded-lg transition-colors"
                  >
                    <span>Send Portfolio / Introduction</span>
                    <ArrowRight className="w-4 h-4" aria-hidden="true" />
                  </a>
                </div>
              </div>
            ))}
          </div>
        </Container>
      </section>
      <ContactCTA />
    </>
  );
}

export function LocationsIndexPage() {
  const [selectedRegion, setSelectedRegion] = useState<'all' | LocationRegionGroup>('all');

  const visibleRegions =
    selectedRegion === 'all' ? LOCATION_REGIONS : [selectedRegion];

  return (
    <>
      <SeoHead
        title="Service Locations"
        description="Verified headquarters in Muzaffarpur, Bihar and transparent digital service coverage across 22 Indian cities, regional hubs, and international markets."
      />
      <section className="py-14 sm:py-20 bg-[var(--bg-canvas)]">
        <Container className="space-y-12">
          <div>
            <Breadcrumbs items={[{ label: 'Locations' }]} />
            <SectionHeader
              as="h1"
              align="left"
              eyebrow="Geographic Coverage Directory"
              title="Headquartered in Muzaffarpur. Delivering across India and globally."
              description="Our sole physical headquarters is in Ramdyalu, Muzaffarpur, Bihar (842002). All other cities and regions listed below represent remote digital service coverage areas served transparently from our central engineering base."
            />
          </div>

          {/* Verified Headquarters Anchor Banner */}
          <div className="rounded-2xl border border-[#2563EB]/35 bg-[#071426] text-white p-6 sm:p-8 flex flex-col lg:flex-row lg:items-center justify-between gap-6">
            <div className="space-y-2 max-w-2xl">
              <div className="inline-flex items-center gap-2 font-mono text-xs uppercase tracking-[0.14em] text-[#06B6D4]">
                <Building2 className="w-4 h-4" aria-hidden="true" />
                <span>Verified Physical Headquarters</span>
              </div>
              <h2 className="font-display text-2xl sm:text-3xl font-bold text-white">
                Ramdyalu, Muzaffarpur, Bihar, India – 842002
              </h2>
              <p className="text-sm text-slate-300 leading-relaxed">
                Every regional, national, and international engagement is architected and coordinated from our Muzaffarpur headquarters with clear contracts, transparent pricing in INR (₹), and zero fictitious satellite office claims.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-3 shrink-0">
              <Link
                to="/locations/muzaffarpur"
                className="inline-flex items-center gap-2 px-4 py-2.5 text-xs sm:text-sm font-semibold text-[#071426] bg-[#06B6D4] hover:bg-cyan-300 rounded-lg transition-colors whitespace-nowrap"
              >
                <span>Muzaffarpur HQ Overview</span>
                <ArrowRight className="w-4 h-4" aria-hidden="true" />
              </Link>
              <a
                href={SITE_CONFIG.phoneHref}
                className="inline-flex items-center gap-2 px-4 py-2.5 text-xs sm:text-sm font-medium text-white border border-slate-600 hover:border-slate-400 rounded-lg transition-colors whitespace-nowrap"
              >
                <PhoneCall className="w-4 h-4 text-[#06B6D4]" aria-hidden="true" />
                <span>{SITE_CONFIG.phoneDisplay}</span>
              </a>
            </div>
          </div>

          {/* Interactive Region Filter Tabs */}
          <div
            role="tablist"
            aria-label="Filter service locations by region"
            className="flex flex-wrap items-center gap-2"
          >
            <button
              type="button"
              role="tab"
              aria-selected={selectedRegion === 'all'}
              onClick={() => setSelectedRegion('all')}
              className={`px-3.5 py-2 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap ${
                selectedRegion === 'all'
                  ? 'border-[#2563EB] bg-[#2563EB] text-white'
                  : 'border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:border-[var(--border-strong)]'
              }`}
            >
              All Coverage ({LOCATION_DIRECTORY_ENTRIES.length})
            </button>
            {LOCATION_REGIONS.map((region) => {
              const count = getLocationsByRegion(region).length;
              const active = selectedRegion === region;
              return (
                <button
                  key={region}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => setSelectedRegion(region)}
                  className={`px-3.5 py-2 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap ${
                    active
                      ? 'border-[#2563EB] bg-[#2563EB] text-white'
                      : 'border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:border-[var(--border-strong)]'
                  }`}
                >
                  {region} ({count})
                </button>
              );
            })}
          </div>

          {/* Regional Coverage Directory Groups */}
          <div className="space-y-12">
            {visibleRegions.map((region) => {
              const entries = getLocationsByRegion(region);
              return (
                <div key={region} className="space-y-5">
                  <div className="flex flex-wrap items-baseline justify-between gap-2 pb-3 border-b border-[var(--border-subtle)]">
                    <h2 className="font-display text-2xl font-bold text-[var(--text-primary)]">
                      {region}
                    </h2>
                    <span className="font-mono text-xs text-[var(--text-muted)]">
                      {entries.length} {entries.length === 1 ? 'market' : 'markets'}
                    </span>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
                    {entries.map((loc) => {
                      const hasDetailRoute = loc.indexabilityStatus === 'indexable';
                      const recommended = loc.recommendedServices
                        .slice(0, 2)
                        .map((slug) => getServiceBySlug(slug)?.name)
                        .filter((name): name is string => Boolean(name));

                      return (
                        <article
                          key={loc.id}
                          id={loc.slug}
                          className={`scroll-mt-28 rounded-2xl border p-6 flex flex-col justify-between transition-colors ${
                            loc.isHeadquarters
                              ? 'border-[#2563EB]/55 bg-[var(--bg-surface)] shadow-[var(--shadow-card)]'
                              : 'border-[var(--border-subtle)] bg-[var(--bg-surface)] hover:border-[#2563EB]/45'
                          }`}
                        >
                          <div>
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <span
                                className={`inline-flex items-center gap-1.5 font-mono text-[11px] font-semibold uppercase tracking-wider px-2.5 py-1 rounded-md ${
                                  loc.isHeadquarters
                                    ? 'bg-[#2563EB]/12 dark:bg-[#06B6D4]/15 text-[#2563EB] dark:text-[#06B6D4]'
                                    : 'bg-[var(--bg-elevated)] text-[var(--text-muted)]'
                                }`}
                              >
                                {loc.coverageType === 'global_coverage' ? (
                                  <Globe2 className="w-3.5 h-3.5" aria-hidden="true" />
                                ) : (
                                  <MapPin className="w-3.5 h-3.5" aria-hidden="true" />
                                )}
                                <span>{loc.isHeadquarters ? 'Headquarters' : 'Remote Service Coverage'}</span>
                              </span>
                              <span className="font-mono text-[11px] text-[var(--text-muted)]">
                                {loc.state === loc.country ? loc.country : `${loc.state}, ${loc.country}`}
                              </span>
                            </div>

                            <h3 className="mt-3.5 font-display text-xl font-bold text-[var(--text-primary)]">
                              {loc.name}
                              {loc.aliases?.length ? (
                                <span className="ml-1.5 text-sm font-normal text-[var(--text-muted)]">
                                  ({loc.aliases[0]})
                                </span>
                              ) : null}
                            </h3>

                            <p className="mt-2 text-sm text-[var(--text-secondary)] leading-relaxed">
                              {loc.summary}
                            </p>

                            {recommended.length > 0 && (
                              <div className="mt-4 pt-3 border-t border-[var(--border-subtle)]">
                                <p className="font-mono text-[10px] uppercase tracking-wider text-[var(--text-muted)]">
                                  Common Focus Areas
                                </p>
                                <p className="mt-1 text-xs text-[var(--text-secondary)]">
                                  {recommended.join(' · ')}
                                </p>
                              </div>
                            )}
                          </div>

                          <div className="mt-5 pt-3 border-t border-[var(--border-subtle)] flex items-center justify-between gap-3">
                            {hasDetailRoute ? (
                              <Link
                                to={loc.directoryPath}
                                className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#2563EB] dark:text-[#06B6D4] hover:underline"
                              >
                                <span>View Regional Overview</span>
                                <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
                              </Link>
                            ) : (
                              <Link
                                to="/start-a-project"
                                className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#2563EB] dark:text-[#06B6D4] hover:underline"
                              >
                                <span>Discuss a Project</span>
                                <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
                              </Link>
                            )}
                            <span className="text-[11px] text-[var(--text-muted)]">
                              {loc.isHeadquarters ? 'PIN 842002' : 'Digital Delivery'}
                            </span>
                          </div>
                        </article>
                      );
                    })}
                  </div>
                </div>
              );
            })}
          </div>

          {/* Remote Consultation & Delivery Process */}
          <div className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-7 sm:p-10">
            <p className="font-mono text-xs uppercase tracking-[0.14em] text-[#2563EB] dark:text-[#06B6D4]">
              Delivery Transparency
            </p>
            <h2 className="mt-2 font-display text-2xl font-bold text-[var(--text-primary)]">
              How Our Remote &amp; Regional Collaboration Works
            </h2>
            <div className="mt-6 grid grid-cols-1 md:grid-cols-3 gap-6">
              {[
                {
                  step: '01 · Discovery & Architecture Brief',
                  detail:
                    'Video or phone consultation from our Muzaffarpur headquarters to clarify requirements, technical stack, and INR quotation range.',
                },
                {
                  step: '02 · Iterative Staging Builds',
                  detail:
                    'Transparent Cloudflare preview URLs and milestone demos so distributed stakeholders across any Indian city or time zone inspect real progress.',
                },
                {
                  step: '03 · Clean Handover & Stewardship',
                  detail:
                    'Full source repository handover, deployment runbooks, and optional ongoing maintenance across regional, national, and international deployments.',
                },
              ].map((item) => (
                <div key={item.step} className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-5">
                  <p className="font-mono text-xs font-semibold text-[#2563EB] dark:text-[#06B6D4]">
                    {item.step}
                  </p>
                  <p className="mt-2 text-sm text-[var(--text-secondary)] leading-relaxed">
                    {item.detail}
                  </p>
                </div>
              ))}
            </div>
          </div>
        </Container>
      </section>
      <ContactCTA />
    </>
  );
}

export function LocationDetailPage() {
  const { slug } = useParams<{ slug: string }>();
  const location = slug ? getLocationBySlug(slug) : undefined;

  if (!location) {
    return <NotFoundPage />;
  }

  const services = location.recommendedServices
    .map((s) => getServiceBySlug(s))
    .filter((item): item is NonNullable<typeof item> => Boolean(item));

  return (
    <>
      <SeoHead title={`${location.name} Technology Services`} description={location.summary} />

      <section className="py-14 sm:py-20 bg-[var(--bg-canvas)]">
        <Container className="space-y-12">
          <Breadcrumbs
            items={[
              { label: 'Locations', to: '/locations' },
              { label: location.name },
            ]}
          />

          <div className="max-w-3xl">
            <p className="font-mono text-xs text-[#2563EB] dark:text-[#06B6D4] mb-3">
              {location.regionType}
            </p>
            <AnimatedHeading
              as="h1"
              className="font-display text-3xl sm:text-4xl font-bold tracking-tight text-[var(--text-primary)]"
            >
              {location.headline}
            </AnimatedHeading>
            <p className="mt-4 text-base text-[var(--text-secondary)] leading-relaxed">
              {location.summary}
            </p>
            <p className="mt-4 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-4 py-3 text-xs sm:text-sm text-[var(--text-primary)]">
              {location.officeNotice}
            </p>
          </div>

          <div className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-6 sm:p-8">
            <h2 className="font-display text-xl font-semibold text-[var(--text-primary)]">
              Regional Engineering Priorities
            </h2>
            <ul className="mt-4 space-y-2.5 text-sm text-[var(--text-secondary)]">
              {location.priorities.map((item) => (
                <li key={item} className="flex items-baseline gap-2.5">
                  <span className="font-mono text-xs text-[#2563EB] dark:text-[#06B6D4]" aria-hidden="true">—</span>
                  <span>{item}</span>
                </li>
              ))}
            </ul>
          </div>

          <div>
            <h2 className="font-display text-2xl font-bold text-[var(--text-primary)] mb-6">
              Frequently Requested Services in {location.name}
            </h2>
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-5">
              {services.map((service) => (
                <ServiceCard key={service.slug} service={service} />
              ))}
            </div>
          </div>
        </Container>
      </section>

      <ContactCTA />
    </>
  );
}
