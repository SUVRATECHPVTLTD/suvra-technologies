import {
  BLOG_ARTICLES,
  CONCEPT_PROJECTS,
  FOUNDER_EXECUTIVE_PROFILE,
  GENERAL_FAQS,
  LOCATIONS_DATA,
  PRODUCT_DIRECTIONS,
  getArticleBySlug,
  getLocationBySlug,
  getProjectBySlug,
} from '../data/company.ts';
import { INDUSTRIES_DATA, getIndustryBySlug } from '../data/industries.ts';
import { LEGAL_POLICY_LIST, getLegalPolicyBySlug, isPolicyPublished } from '../data/legalPolicies.ts';
import { SERVICES_DATA, getServiceBySlug } from '../data/services.ts';
import {
  FOUNDER_PAGE_SEO,
  buildFounderPageJsonLd,
} from './founderSchema.ts';
import {
  getAllKnownPublicRoutes,
  isApprovedPublicOrigin,
  isNonIndexablePreviewOrigin,
} from './seoRoutes.ts';
import { BRAND_ASSETS, SITE_CONFIG } from './site.ts';
import type { LegalPolicySlug } from '../types/legal.ts';

export interface PrerenderBreadcrumb {
  label: string;
  path?: string;
}

export interface PrerenderRouteMeta {
  route: string;
  fullTitle: string;
  description: string;
  ogType: 'website' | 'article' | 'profile';
  eyebrow: string;
  heading: string;
  lead: string;
  secondaryParagraphs?: string[];
  highlights: string[];
  links: Array<{ label: string; to: string; external?: boolean }>;
  breadcrumbs: PrerenderBreadcrumb[];
  forceNoIndex: boolean;
}

function formatFullTitle(title: string): string {
  return title.includes(SITE_CONFIG.companyName)
    ? title
    : `${title} — ${SITE_CONFIG.companyName}`;
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function serializeJsonLdSafe(value: unknown): string {
  return JSON.stringify(value).replace(/</g, '\\u003c');
}

export function resolvePrerenderRouteMeta(route: string): PrerenderRouteMeta {
  if (route === '/') {
    return {
      route,
      fullTitle: 'Suvra Technologies — Engineering Tomorrow. Empowering Today.',
      description:
        'Suvra Technologies is a Technology & Innovation Company delivering custom software, websites, mobile apps, AI automation, and cloud engineering.',
      ogType: 'website',
      eyebrow: `${SITE_CONFIG.positioning} · Established ${SITE_CONFIG.establishedYear}`,
      heading: SITE_CONFIG.tagline,
      lead: 'Suvra Technologies designs and engineers accessible websites, custom software, mobile applications, applied AI workflows, and Cloudflare-first cloud architectures for Indian and international organizations.',
      highlights: [
        '14 specialized software, AI automation, digital growth, and cloud capabilities',
        'Headquartered at Ramdyalu, Muzaffarpur, Bihar serving India and global markets',
        'INR-only (₹) custom quotation model backed by disciplined engineering contracts',
      ],
      links: [
        { label: 'Explore All 14 Services', to: '/services' },
        { label: 'Explore Industries', to: '/industries' },
        { label: 'Start a Project', to: '/start-a-project' },
      ],
      breadcrumbs: [],
      forceNoIndex: false,
    };
  }

  if (route === '/services') {
    return {
      route,
      fullTitle: formatFullTitle('Services'),
      description:
        'Explore all 14 technology services from Suvra Technologies across Engineering, Intelligence, Digital, and Cloud Infrastructure.',
      ogType: 'website',
      eyebrow: '14 Core Capabilities',
      heading: 'Engineering, intelligence, digital design, and cloud services.',
      lead: 'Every engagement is architected for maintainability, accessibility, and future expansion into web, mobile, SaaS, or API ecosystems.',
      highlights: SERVICES_DATA.map((s) => `${s.name} — ${s.shortDescription}`),
      links: SERVICES_DATA.map((s) => ({ label: s.name, to: `/services/${s.slug}` })),
      breadcrumbs: [{ label: 'Home', path: '/' }, { label: 'Services' }],
      forceNoIndex: false,
    };
  }

  if (route.startsWith('/services/')) {
    const slug = route.replace('/services/', '');
    const service = getServiceBySlug(slug);
    if (service) {
      return {
        route,
        fullTitle: formatFullTitle(service.name),
        description: service.shortDescription,
        ogType: 'website',
        eyebrow: `${service.categoryLabel} · Capability Architecture`,
        heading: service.name,
        lead: service.heroSummary || service.overview,
        highlights: service.capabilities.slice(0, 6),
        links: [
          { label: 'Start a Project', to: '/start-a-project' },
          { label: 'All Services', to: '/services' },
          ...service.relatedSlugs
            .map((rel) => getServiceBySlug(rel))
            .filter((item): item is NonNullable<typeof item> => Boolean(item))
            .map((rel) => ({ label: rel.name, to: `/services/${rel.slug}` })),
        ],
        breadcrumbs: [
          { label: 'Home', path: '/' },
          { label: 'Services', path: '/services' },
          { label: service.name },
        ],
        forceNoIndex: false,
      };
    }
  }

  if (route === '/industries') {
    return {
      route,
      fullTitle: formatFullTitle('Industries'),
      description:
        'Explore how Suvra Technologies designs software, AI automation, and cloud systems across 10 core industries.',
      ogType: 'website',
      eyebrow: 'Sector Expertise',
      heading: 'Digital systems tailored to industry workflows.',
      lead: 'Every sector carries distinct operational bottlenecks, device constraints, and data boundaries. Explore our dedicated industry architectures below.',
      highlights: INDUSTRIES_DATA.map((ind) => `${ind.name} — ${ind.shortDescription}`),
      links: INDUSTRIES_DATA.map((ind) => ({ label: ind.name, to: `/industries/${ind.slug}` })),
      breadcrumbs: [{ label: 'Home', path: '/' }, { label: 'Industries' }],
      forceNoIndex: false,
    };
  }

  if (route.startsWith('/industries/')) {
    const slug = route.replace('/industries/', '');
    const industry = getIndustryBySlug(slug);
    if (industry) {
      return {
        route,
        fullTitle: formatFullTitle(industry.name),
        description: industry.shortDescription,
        ogType: 'website',
        eyebrow: 'Industry Architecture',
        heading: industry.name,
        lead: industry.sectorContext,
        highlights: industry.solutions.slice(0, 5),
        links: [
          { label: `Discuss ${industry.name} Solutions`, to: '/start-a-project' },
          { label: 'All Industries', to: '/industries' },
        ],
        breadcrumbs: [
          { label: 'Home', path: '/' },
          { label: 'Industries', path: '/industries' },
          { label: industry.name },
        ],
        forceNoIndex: false,
      };
    }
  }

  if (route === '/products') {
    return {
      route,
      fullTitle: formatFullTitle('Products & Innovation'),
      description:
        "Explore Suvra Technologies' product development direction across software products, mobile applications, SaaS platforms, and AI solutions.",
      ogType: 'website',
      eyebrow: 'Product Innovation Roadmap',
      heading: 'Proprietary software, mobile, SaaS, and AI initiatives.',
      lead: 'As a Technology & Innovation Company founded in 2026, Suvra Technologies researches and architects proprietary products alongside client engineering without inflating release claims.',
      highlights: PRODUCT_DIRECTIONS.map((p) => `${p.title} (${p.status}) — ${p.summary}`),
      links: [
        { label: 'Explore Services', to: '/services' },
        { label: 'Start a Project', to: '/start-a-project' },
      ],
      breadcrumbs: [{ label: 'Home', path: '/' }, { label: 'Products' }],
      forceNoIndex: false,
    };
  }

  if (route === '/portfolio') {
    return {
      route,
      fullTitle: formatFullTitle('Portfolio & Concept Demonstrations'),
      description:
        'Explore transparent architectural blueprints and concept demonstrations illustrating Suvra Technologies web, AI, mobile, and cloud engineering.',
      ogType: 'website',
      eyebrow: 'Work & Blueprints',
      heading: 'Concept demonstrations & engineering architecture showcases.',
      lead: 'Every architectural item is explicitly labeled as a concept demonstration or engineering blueprint rather than fabricated client history.',
      highlights: CONCEPT_PROJECTS.map((p) => `${p.title} (${p.label}) — ${p.summary}`),
      links: CONCEPT_PROJECTS.map((p) => ({ label: p.title, to: `/case-studies/${p.slug}` })),
      breadcrumbs: [{ label: 'Home', path: '/' }, { label: 'Portfolio' }],
      forceNoIndex: false,
    };
  }

  if (route === '/case-studies') {
    return {
      route,
      fullTitle: formatFullTitle('Case Studies & Architectural Blueprints'),
      description:
        'Inspect structured problem, architectural approach, and implementation blueprints from Suvra Technologies across web, SaaS, and AI systems.',
      ogType: 'website',
      eyebrow: 'Technical Case Blueprints',
      heading: 'Challenge, architecture, and intended outcomes.',
      lead: 'Inspect our reusable case study methodology applied to core Cloudflare edge, AI workflow, mobile commerce, and corporate web blueprints.',
      highlights: CONCEPT_PROJECTS.map((p) => `${p.title} (${p.label})`),
      links: CONCEPT_PROJECTS.map((p) => ({ label: p.title, to: `/case-studies/${p.slug}` })),
      breadcrumbs: [{ label: 'Home', path: '/' }, { label: 'Case Studies' }],
      forceNoIndex: false,
    };
  }

  if (route.startsWith('/case-studies/')) {
    const slug = route.replace('/case-studies/', '');
    const project = getProjectBySlug(slug);
    if (project) {
      return {
        route,
        fullTitle: formatFullTitle(project.title),
        description: project.summary,
        ogType: 'website',
        eyebrow: `${project.label} · ${project.category}`,
        heading: project.title,
        lead: project.summary,
        highlights: project.implementation,
        links: [
          { label: 'All Case Studies', to: '/case-studies' },
          { label: 'Start a Project', to: '/start-a-project' },
        ],
        breadcrumbs: [
          { label: 'Home', path: '/' },
          { label: 'Case Studies', path: '/case-studies' },
          { label: project.title },
        ],
        forceNoIndex: false,
      };
    }
  }

  if (route === '/about') {
    return {
      route,
      fullTitle: formatFullTitle('About Us'),
      description:
        'Learn about Suvra Technologies, a Technology & Innovation Company combining software engineering, product innovation, and Cloudflare-first cloud architecture.',
      ogType: 'website',
      eyebrow: `Established ${SITE_CONFIG.establishedYear} · ${SITE_CONFIG.positioning}`,
      heading: SITE_CONFIG.tagline,
      lead: 'Suvra Technologies was established in 2026 in Muzaffarpur, Bihar to combine dependable client software engineering with purposeful product innovation for Indian and international markets.',
      highlights: [
        'Clarity, WCAG 2.2 AA accessibility, strict TypeScript domain models, and verifiable system design',
        'Cloudflare-first edge architecture with selective Oracle Cloud Infrastructure where justified',
        'Founder & CEO: Ravi Ranjan (photo-free executive leadership presentation)',
      ],
      links: [
        { label: 'Founder & Leadership', to: '/founder' },
        { label: 'Team & Operating Model', to: '/team' },
        { label: 'Contact Us', to: '/contact' },
      ],
      breadcrumbs: [{ label: 'Home', path: '/' }, { label: 'About Us' }],
      forceNoIndex: false,
    };
  }

  if (route === '/founder') {
    return {
      route,
      fullTitle: FOUNDER_PAGE_SEO.fullTitle,
      description: FOUNDER_PAGE_SEO.description,
      ogType: 'profile',
      eyebrow: `${FOUNDER_EXECUTIVE_PROFILE.designation} · Indian Software Engineer, MCA Graduate & Entrepreneur`,
      heading: FOUNDER_EXECUTIVE_PROFILE.name,
      lead: FOUNDER_EXECUTIVE_PROFILE.founderIntroduction,
      secondaryParagraphs: [
        FOUNDER_EXECUTIVE_PROFILE.supportingBiography,
        FOUNDER_EXECUTIVE_PROFILE.suvrixaDisclosure,
      ],
      highlights: [
        `Founder Location: ${FOUNDER_EXECUTIVE_PROFILE.founderLocation}`,
        `Roles: Founder & CEO of ${FOUNDER_EXECUTIVE_PROFILE.company}; Founder of SUVRIXA`,
        `Suvra Technologies Headquarters: ${FOUNDER_EXECUTIVE_PROFILE.headquarters}`,
      ],
      links: [
        {
          label: 'SUVRIXA Official Platform',
          to: FOUNDER_EXECUTIVE_PROFILE.suvrixaUrl,
          external: true,
        },
        {
          label: 'About Ravi Ranjan on SUVRIXA',
          to: FOUNDER_EXECUTIVE_PROFILE.suvrixaAboutUrl,
          external: true,
        },
        {
          label: 'LinkedIn Profile',
          to: FOUNDER_EXECUTIVE_PROFILE.linkedInUrl,
          external: true,
        },
        { label: 'About Suvra Technologies', to: '/about' },
        { label: 'Contact Suvra Technologies', to: '/contact' },
      ],
      breadcrumbs: [
        { label: 'Home', path: '/' },
        { label: 'About Us', path: '/about' },
        { label: FOUNDER_EXECUTIVE_PROFILE.name },
      ],
      forceNoIndex: false,
    };
  }

  if (route === '/team') {
    return {
      route,
      fullTitle: formatFullTitle('Team & Leadership'),
      description:
        'Leadership-first, photo-free corporate structure of Suvra Technologies led by Founder & CEO Ravi Ranjan without fabricated team rosters.',
      ogType: 'website',
      eyebrow: 'Organizational Governance',
      heading: 'Leadership accountability without fabricated team rosters.',
      lead: 'Suvra Technologies operates under the direct engineering and commercial leadership of Founder & CEO Ravi Ranjan, publishing only verified executive accountability.',
      highlights: [
        `${FOUNDER_EXECUTIVE_PROFILE.name} — ${FOUNDER_EXECUTIVE_PROFILE.designation}`,
        `Headquarters: ${SITE_CONFIG.headquarters}`,
        'Verified technical collaboration and internship introductions welcome via Careers',
      ],
      links: [
        { label: 'Founder Executive Profile', to: '/founder' },
        { label: 'Careers & Internships', to: '/careers' },
      ],
      breadcrumbs: [{ label: 'Home', path: '/' }, { label: 'Team & Leadership' }],
      forceNoIndex: false,
    };
  }

  if (route === '/careers') {
    return {
      route,
      fullTitle: formatFullTitle('Careers'),
      description:
        'Explore honest engineering collaboration, internship introductions, and talent pipeline opportunities with Suvra Technologies.',
      ogType: 'website',
      eyebrow: 'Careers & Internships',
      heading: 'Honest talent pipeline without artificial job postings.',
      lead: 'We currently do not list unverified full-time vacancies, but we welcome direct introductions from dedicated software engineers, designers, and learners.',
      highlights: [
        `Direct talent contact: ${SITE_CONFIG.email}`,
        'Location-flexible collaboration anchored from Muzaffarpur, Bihar',
      ],
      links: [
        { label: 'About Us', to: '/about' },
        { label: 'Contact Us', to: '/contact' },
      ],
      breadcrumbs: [{ label: 'Home', path: '/' }, { label: 'Careers' }],
      forceNoIndex: false,
    };
  }

  if (route === '/locations') {
    return {
      route,
      fullTitle: formatFullTitle('Service Locations'),
      description:
        'Verified headquarters in Muzaffarpur, Bihar and transparent digital service coverage across 22 Indian cities, regional hubs, and international markets.',
      ogType: 'website',
      eyebrow: 'Geographic Coverage Directory',
      heading: 'Headquartered in Muzaffarpur. Delivering across India and globally.',
      lead: 'Our sole physical headquarters is in Ramdyalu, Muzaffarpur, Bihar (842002). All other cities and regions represent transparent remote digital service coverage.',
      highlights: LOCATIONS_DATA.map((loc) => `${loc.name} — ${loc.regionType}`),
      links: LOCATIONS_DATA.map((loc) => ({ label: loc.name, to: `/locations/${loc.slug}` })),
      breadcrumbs: [{ label: 'Home', path: '/' }, { label: 'Locations' }],
      forceNoIndex: false,
    };
  }

  if (route.startsWith('/locations/')) {
    const slug = route.replace('/locations/', '');
    const location = getLocationBySlug(slug);
    if (location) {
      return {
        route,
        fullTitle: formatFullTitle(`${location.name} Technology Services`),
        description: location.seoDescription || location.summary,
        ogType: 'website',
        eyebrow: `${location.regionType} · ${location.serviceDeliveryMode}`,
        heading: location.headline,
        lead: location.summary,
        highlights: location.priorities,
        links: [
          { label: 'All 22 Coverage Markets', to: '/locations' },
          { label: 'Start a Project', to: '/start-a-project' },
        ],
        breadcrumbs: [
          { label: 'Home', path: '/' },
          { label: 'Locations', path: '/locations' },
          { label: location.name },
        ],
        forceNoIndex: false,
      };
    }
  }

  if (route === '/blog') {
    return {
      route,
      fullTitle: formatFullTitle('Technology Insights'),
      description:
        'Original engineering articles, Cloudflare architecture notes, and practical AI systems essays authored by Suvra Technologies.',
      ogType: 'website',
      eyebrow: 'Technology Insights',
      heading: 'Engineering notes and systems thinking.',
      lead: 'Original technical perspectives on Cloudflare-first architecture, backend-ready frontends, practical AI guardrails, and accessible dual-theme systems.',
      highlights: BLOG_ARTICLES.map((a) => `${a.title} (${a.category} · ${a.readTime})`),
      links: BLOG_ARTICLES.map((a) => ({ label: a.title, to: `/blog/${a.slug}` })),
      breadcrumbs: [{ label: 'Home', path: '/' }, { label: 'Insights' }],
      forceNoIndex: false,
    };
  }

  if (route.startsWith('/blog/')) {
    const slug = route.replace('/blog/', '');
    const article = getArticleBySlug(slug);
    if (article) {
      return {
        route,
        fullTitle: formatFullTitle(article.title),
        description: article.summary,
        ogType: 'article',
        eyebrow: `${article.category} · ${article.readTime}`,
        heading: article.title,
        lead: article.summary,
        highlights: article.sections.map((s) => s.heading),
        links: [
          { label: 'All Insights', to: '/blog' },
          { label: 'Start a Project', to: '/start-a-project' },
        ],
        breadcrumbs: [
          { label: 'Home', path: '/' },
          { label: 'Insights', path: '/blog' },
          { label: article.title },
        ],
        forceNoIndex: false,
      };
    }
  }

  if (route === '/faq') {
    return {
      route,
      fullTitle: formatFullTitle('Frequently Asked Questions'),
      description:
        'Clear answers to common questions about Suvra Technologies software services, INR custom quotations, mobile apps, and ongoing support.',
      ogType: 'website',
      eyebrow: 'Clarity & Quotations',
      heading: 'Frequently asked questions.',
      lead: 'Transparent answers covering engagement scope, custom INR (₹) quotations, software delivery governance, and ongoing maintenance.',
      highlights: GENERAL_FAQS.map((f) => `${f.question} ${f.answer}`),
      links: [
        { label: 'Start a Project', to: '/start-a-project' },
        { label: 'Contact Us', to: '/contact' },
      ],
      breadcrumbs: [{ label: 'Home', path: '/' }, { label: 'FAQ' }],
      forceNoIndex: false,
    };
  }

  if (route === '/contact') {
    return {
      route,
      fullTitle: formatFullTitle('Contact Us'),
      description:
        'Connect with Suvra Technologies via verified email, phone, Business WhatsApp, or guided project intake from our Muzaffarpur headquarters.',
      ogType: 'website',
      eyebrow: 'Direct Corporate Desk',
      heading: 'Start a direct conversation with Suvra Technologies.',
      lead: `Verified headquarters at ${SITE_CONFIG.headquarters}. Reach us by email (${SITE_CONFIG.email}), telephone (${SITE_CONFIG.phoneDisplay}), Business WhatsApp, or our guided project intake.`,
      highlights: [
        `Email: ${SITE_CONFIG.email}`,
        `Phone & WhatsApp: ${SITE_CONFIG.phoneDisplay}`,
        `Headquarters: ${SITE_CONFIG.headquarters}`,
      ],
      links: [
        { label: 'Start a Project Intake', to: '/start-a-project' },
        { label: 'Service Locations', to: '/locations' },
      ],
      breadcrumbs: [{ label: 'Home', path: '/' }, { label: 'Contact' }],
      forceNoIndex: false,
    };
  }

  if (route === '/start-a-project') {
    return {
      route,
      fullTitle: formatFullTitle('Start a Project'),
      description:
        'Scope your website, mobile app, custom software, AI automation, or cloud engineering project with Suvra Technologies.',
      ogType: 'website',
      eyebrow: 'Guided Project Intake',
      heading: 'Scope your project with clarity.',
      lead: 'Select your target technology services, project timeline, and indicative Indian Rupee (INR / ₹) budget bracket to prepare a structured engagement brief.',
      highlights: [
        'All public quotations use Indian Rupees (INR / ₹) with milestone transparency',
        'Review your enquiry brief safely before sending via email, WhatsApp, or authorized intake',
      ],
      links: [
        { label: 'All 14 Services', to: '/services' },
        { label: 'Privacy Policy', to: '/privacy-policy' },
      ],
      breadcrumbs: [{ label: 'Home', path: '/' }, { label: 'Start a Project' }],
      forceNoIndex: false,
    };
  }

  if (route === '/sitemap') {
    return {
      route,
      fullTitle: 'Sitemap — Suvra Technologies',
      description:
        'Complete human-readable directory of all public pages, 14 technology services, 10 industries, 22 service locations, architecture blueprints, insights, and legal policies at Suvra Technologies.',
      ogType: 'website',
      eyebrow: 'Complete Website Directory',
      heading: 'HTML Sitemap',
      lead: 'Browse every public page, technology capability, sector architecture, service location, blueprint, insight article, and governance document across Suvra Technologies.',
      highlights: [
        '16 core corporate & conversion pages',
        '14 services, 10 industries, 22 service locations, 4 blueprints, 4 insights, and 4 trust policies',
      ],
      links: [
        { label: 'Services Directory', to: '/services' },
        { label: 'Locations Directory', to: '/locations' },
        { label: 'Privacy Policy', to: '/privacy-policy' },
      ],
      breadcrumbs: [{ label: 'Home', path: '/' }, { label: 'Sitemap' }],
      forceNoIndex: false,
    };
  }

  const matchedPolicy = LEGAL_POLICY_LIST.find((policy) => policy.route === route);
  if (matchedPolicy) {
    const policy = getLegalPolicyBySlug(matchedPolicy.slug as LegalPolicySlug);
    const published = isPolicyPublished(policy);
    return {
      route,
      fullTitle: formatFullTitle(policy.seoTitle),
      description: policy.seoDescription,
      ogType: 'website',
      eyebrow: policy.eyebrow,
      heading: policy.title,
      lead: `${policy.summary} (${policy.reviewStatusLabel} — ${policy.reviewNoticeBody})`,
      highlights: policy.sections.slice(0, 6).map((sec) => `${sec.number}. ${sec.heading}`),
      links: [
        { label: 'Trust Center Sitemap', to: '/sitemap' },
        { label: 'Contact Legal / Privacy Desk', to: '/contact' },
      ],
      breadcrumbs: [{ label: 'Home', path: '/' }, { label: policy.shortLabel }],
      forceNoIndex: !published,
    };
  }

  return {
    route,
    fullTitle: formatFullTitle('Page Not Found (404)'),
    description: 'The requested route could not be found on Suvra Technologies.',
    ogType: 'website',
    eyebrow: 'HTTP 404 · Route Not Found',
    heading: 'Requested page could not be found.',
    lead: 'The page path you requested does not match an active public route on Suvra Technologies.',
    highlights: [],
    links: [
      { label: 'Return to Home', to: '/' },
      { label: 'Open HTML Sitemap', to: '/sitemap' },
    ],
    breadcrumbs: [{ label: 'Home', path: '/' }, { label: 'Not Found' }],
    forceNoIndex: true,
  };
}

export function buildPrerenderJsonLd(
  meta: PrerenderRouteMeta,
  siteOrigin: string,
  canonicalUrl?: string
): Record<string, unknown>[] {
  const cleanOrigin = siteOrigin ? siteOrigin.replace(/\/$/, '') : '';
  if (meta.route === '/founder') {
    return [
      buildFounderPageJsonLd({
        siteOrigin: cleanOrigin,
        canonicalUrl,
      }),
    ];
  }

  const items: Record<string, unknown>[] = [
    {
      '@context': 'https://schema.org',
      '@type': 'Organization',
      name: SITE_CONFIG.companyName,
      description: `${SITE_CONFIG.positioning} — ${SITE_CONFIG.tagline}`,
      email: SITE_CONFIG.email,
      telephone: SITE_CONFIG.phoneDisplay,
      logo: cleanOrigin ? `${cleanOrigin}${BRAND_ASSETS.siteIcon512}` : BRAND_ASSETS.siteIcon512,
      address: {
        '@type': 'PostalAddress',
        streetAddress: 'Ramdyalu',
        addressLocality: 'Muzaffarpur',
        addressRegion: 'Bihar',
        postalCode: '842002',
        addressCountry: 'IN',
      },
      founder: {
        '@type': 'Person',
        name: SITE_CONFIG.founderName,
        sameAs: SITE_CONFIG.founderLinkedIn,
      },
      ...(cleanOrigin ? { url: cleanOrigin } : {}),
    },
  ];

  if (meta.route === '/' && cleanOrigin) {
    items.push({
      '@context': 'https://schema.org',
      '@type': 'WebSite',
      name: SITE_CONFIG.companyName,
      url: cleanOrigin,
      description: meta.description,
    });
  }

  if (meta.breadcrumbs.length >= 2) {
    items.push({
      '@context': 'https://schema.org',
      '@type': 'BreadcrumbList',
      itemListElement: meta.breadcrumbs.map((crumb, idx) => ({
        '@type': 'ListItem',
        position: idx + 1,
        name: crumb.label,
        ...(crumb.path && cleanOrigin
          ? { item: crumb.path === '/' ? `${cleanOrigin}/` : `${cleanOrigin}${crumb.path}` }
          : {}),
      })),
    });
  }

  return items;
}

export function renderSemanticInitialBodyHtml(meta: PrerenderRouteMeta): string {
  const breadcrumbsHtml =
    meta.breadcrumbs.length > 0
      ? `<nav aria-label="Breadcrumb" class="text-xs font-mono text-[var(--text-muted)] mb-4">${meta.breadcrumbs
          .map((c) =>
            c.path
              ? `<a href="${escapeHtml(c.path)}" class="hover:underline">${escapeHtml(c.label)}</a>`
              : `<span>${escapeHtml(c.label)}</span>`
          )
          .join(' / ')}</nav>`
      : '';

  const secondaryHtml =
    meta.secondaryParagraphs && meta.secondaryParagraphs.length > 0
      ? meta.secondaryParagraphs
          .map(
            (p) =>
              `<p class="mt-4 text-sm sm:text-base text-[var(--text-secondary)] leading-relaxed max-w-3xl">${escapeHtml(p)}</p>`
          )
          .join('')
      : '';

  const highlightsHtml =
    meta.highlights.length > 0
      ? `<ul class="mt-6 space-y-2 text-sm text-[var(--text-secondary)] list-disc pl-5">${meta.highlights
          .slice(0, 8)
          .map((item) => `<li>${escapeHtml(item)}</li>`)
          .join('')}</ul>`
      : '';

  const linksHtml =
    meta.links.length > 0
      ? `<div class="mt-8 flex flex-wrap gap-3">${meta.links
          .slice(0, 8)
          .map((link) => {
            const relAttrs = link.external ? ' target="_blank" rel="noopener noreferrer"' : '';
            return `<a href="${escapeHtml(link.to)}"${relAttrs} class="inline-flex items-center px-4 py-2 text-sm font-medium rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-primary)]">${escapeHtml(link.label)}</a>`;
          })
          .join('')}</div>`
      : '';

  return [
    `<div class="min-h-screen flex flex-col bg-[var(--bg-canvas)] text-[var(--text-primary)]">`,
    `<header class="border-b border-[var(--border-subtle)] bg-[var(--bg-canvas)]">`,
    `<div class="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 h-16 flex items-center justify-between gap-4">`,
    `<a href="/" class="font-display font-bold text-base tracking-tight">${escapeHtml(SITE_CONFIG.companyName)}</a>`,
    `<nav aria-label="Primary navigation" class="hidden md:flex items-center gap-5 text-sm">`,
    `<a href="/services">Services</a>`,
    `<a href="/industries">Industries</a>`,
    `<a href="/locations">Locations</a>`,
    `<a href="/about">About</a>`,
    `<a href="/portfolio">Portfolio</a>`,
    `<a href="/blog">Blog</a>`,
    `<a href="/careers">Careers</a>`,
    `<a href="/contact">Contact</a>`,
    `</nav>`,
    `</div>`,
    `</header>`,
    `<main id="main-content" class="flex-1 max-w-5xl w-full mx-auto px-4 sm:px-6 lg:px-8 py-14 sm:py-20">`,
    breadcrumbsHtml,
    `<p class="font-mono text-xs uppercase tracking-[0.14em] text-[#2563EB] dark:text-[#06B6D4] mb-3">${escapeHtml(meta.eyebrow)}</p>`,
    `<h1 class="font-display text-3xl sm:text-4xl lg:text-5xl font-bold tracking-tight text-[var(--text-primary)]">${escapeHtml(meta.heading)}</h1>`,
    `<p class="mt-5 text-base sm:text-lg text-[var(--text-secondary)] leading-relaxed max-w-3xl">${escapeHtml(meta.lead)}</p>`,
    secondaryHtml,
    highlightsHtml,
    linksHtml,
    `</main>`,
    `<footer class="border-t border-[var(--border-subtle)] bg-[var(--bg-surface)] py-8 text-xs text-[var(--text-secondary)]">`,
    `<div class="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 flex flex-col sm:flex-row sm:items-center justify-between gap-4">`,
    `<p>${escapeHtml(SITE_CONFIG.companyName)} · ${escapeHtml(SITE_CONFIG.headquarters)} · ${escapeHtml(SITE_CONFIG.email)} · ${escapeHtml(SITE_CONFIG.phoneDisplay)}</p>`,
    `<nav aria-label="Legal and Sitemap Navigation" class="flex flex-wrap gap-4">`,
    `<a href="/privacy-policy">Privacy Policy</a>`,
    `<a href="/terms-and-conditions">Terms &amp; Conditions</a>`,
    `<a href="/refund-policy">Refund Policy</a>`,
    `<a href="/cookie-policy">Cookie Policy</a>`,
    `<a href="/sitemap">HTML Sitemap</a>`,
    `</nav>`,
    `</div>`,
    `</footer>`,
    `</div>`,
  ].join('');
}

export function injectPrerenderedRouteHtml(
  baseHtml: string,
  route: string,
  options: {
    siteUrl: string;
    allowIndexing: boolean;
    gscVerification?: string;
    customDomainMigrationApproved?: boolean;
    approvedCustomOrigin?: string;
  }
): { html: string; meta: PrerenderRouteMeta; effectiveNoIndex: boolean } {
  const meta = resolvePrerenderRouteMeta(route);
  const cleanSiteUrl = options.siteUrl.trim().replace(/\/$/, '');
  const isProdIndexableOrigin =
    Boolean(cleanSiteUrl) &&
    options.allowIndexing &&
    isApprovedPublicOrigin(cleanSiteUrl, {
      customDomainMigrationApproved: options.customDomainMigrationApproved,
      approvedCustomOrigin: options.approvedCustomOrigin,
    });

  const effectiveNoIndex = meta.forceNoIndex || !isProdIndexableOrigin;
  const robotsValue = effectiveNoIndex ? 'noindex, nofollow' : 'index, follow';
  const canonicalUrl =
    isProdIndexableOrigin && !meta.forceNoIndex
      ? meta.route === '/'
        ? `${cleanSiteUrl}/`
        : `${cleanSiteUrl}${meta.route}`
      : '';
  const ogImageUrl = cleanSiteUrl
    ? `${cleanSiteUrl}${BRAND_ASSETS.ogImage}`
    : BRAND_ASSETS.ogImage;

  const jsonLdItems = buildPrerenderJsonLd(meta, cleanSiteUrl, canonicalUrl || undefined);
  const jsonLdScript = `    <script id="suvra-route-jsonld" type="application/ld+json">${serializeJsonLdSafe(
    jsonLdItems.length === 1 ? jsonLdItems[0] : jsonLdItems
  )}</script>`;

  let nextHtml = baseHtml;

  nextHtml = nextHtml.replace(/<title>[^<]*<\/title>/, `<title>${escapeHtml(meta.fullTitle)}</title>`);
  nextHtml = nextHtml.replace(
    /<meta\s+name="description"[\s\S]*?\/>/,
    `<meta name="description" content="${escapeHtml(meta.description)}" />`
  );
  nextHtml = nextHtml.replace(
    /<meta\s+name="robots"\s+content="[^"]*"\s*\/?>/,
    `<meta name="robots" content="${robotsValue}" />`
  );
  nextHtml = nextHtml.replace(
    /<meta\s+property="og:type"\s+content="[^"]*"\s*\/?>/,
    `<meta property="og:type" content="${meta.ogType}" />`
  );
  nextHtml = nextHtml.replace(
    /<meta\s+property="og:title"\s+content="[^"]*"\s*\/?>/,
    `<meta property="og:title" content="${escapeHtml(meta.fullTitle)}" />`
  );
  nextHtml = nextHtml.replace(
    /<meta\s+property="og:description"[\s\S]*?\/>/,
    `<meta property="og:description" content="${escapeHtml(meta.description)}" />`
  );
  nextHtml = nextHtml.replace(
    /<meta\s+property="og:image"\s+content="[^"]*"\s*\/?>/,
    `<meta property="og:image" content="${escapeHtml(ogImageUrl)}" />`
  );
  nextHtml = nextHtml.replace(
    /<meta\s+name="twitter:image"\s+content="[^"]*"\s*\/?>/,
    `<meta name="twitter:image" content="${escapeHtml(ogImageUrl)}" />`
  );

  // Cleanly remove any duplicate canonical/og:url/twitter:title tags before injecting route-exact tags
  nextHtml = nextHtml.replace(/\s*<link\s+rel="canonical"[^>]*\/?>/g, '');
  nextHtml = nextHtml.replace(/\s*<meta\s+property="og:url"[^>]*\/?>/g, '');
  nextHtml = nextHtml.replace(/\s*<meta\s+name="twitter:title"[^>]*\/?>/g, '');
  nextHtml = nextHtml.replace(/\s*<meta\s+name="twitter:description"[^>]*\/?>/g, '');
  nextHtml = nextHtml.replace(/\s*<script\s+id="suvra-route-jsonld"[^>]*>[\s\S]*?<\/script>/g, '');

  if (options.gscVerification) {
    const cleanGsc = escapeHtml(options.gscVerification.trim());
    if (cleanGsc) {
      nextHtml = nextHtml.replace(/\s*<meta\s+name="google-site-verification"[^>]*\/?>/gi, '');
    }
  }

  const extraHeadTags = [
    `    <meta name="twitter:title" content="${escapeHtml(meta.fullTitle)}" />`,
    `    <meta name="twitter:description" content="${escapeHtml(meta.description)}" />`,
    ...(canonicalUrl
      ? [
          `    <link rel="canonical" href="${escapeHtml(canonicalUrl)}" />`,
          `    <meta property="og:url" content="${escapeHtml(canonicalUrl)}" />`,
        ]
      : []),
    ...(options.gscVerification?.trim()
      ? [
          `    <meta name="google-site-verification" content="${escapeHtml(
            options.gscVerification.trim()
          )}" />`,
        ]
      : []),
    jsonLdScript,
  ].join('\n');

  nextHtml = nextHtml.replace('</head>', `${extraHeadTags}\n  </head>`);
  nextHtml = nextHtml.replace(
    '<div id="root"></div>',
    `<div id="root">${renderSemanticInitialBodyHtml(meta)}</div>`
  );

  return { html: nextHtml, meta, effectiveNoIndex };
}

export function getAllPrerenderRoutes(): string[] {
  return getAllKnownPublicRoutes();
}
