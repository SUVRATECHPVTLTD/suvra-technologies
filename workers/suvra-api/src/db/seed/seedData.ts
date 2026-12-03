import type { SuvraDatabase } from '../client';
import {
  ASSISTANT_DEFAULT_FALLBACK_MESSAGE,
  ASSISTANT_DEFAULT_WELCOME_MESSAGE,
  ASSISTANT_SINGLETON_ID,
  PRICING_CURRENCY,
  PRICING_LOCALE,
  VERIFIED_SERVICE_SLUGS,
} from '../constants';
import {
  assistantConfig,
  cmsArticleRevisions,
  cmsArticles,
  cmsCaseStudies,
  cmsCaseStudyRevisions,
  pricingConfigs,
} from '../schema';
import type {
  NewAssistantConfigRow,
  NewCmsArticleRevisionRow,
  NewCmsArticleRow,
  NewCmsCaseStudyRevisionRow,
  NewCmsCaseStudyRow,
  NewPricingConfigRow,
} from '../types';
import {
  computeContentHash,
  deriveArticleCanonicalPath,
  deriveCaseStudyCanonicalPath,
} from '../../lib/cms/contentValidation';

interface SeedArticleSource {
  slug: string;
  title: string;
  category: 'Cloud Strategy' | 'Architecture' | 'AI & Automation' | 'Product Engineering';
  readTime: string;
  summary: string;
  sections: Array<{ heading: string; body: string[] }>;
  relatedSlugs: string[];
}

interface SeedCaseStudySource {
  slug: string;
  title: string;
  category: 'Enterprise Systems' | 'AI & Automation' | 'Mobile & SaaS' | 'Web Platforms';
  projectClassification: 'concept_demonstration' | 'architecture_blueprint';
  displayLabel: 'Concept Demonstration' | 'Architecture Blueprint';
  summary: string;
  challenge: string;
  approach: string;
  implementation: string[];
  intendedOutcomes: string[];
  stack: string[];
}

export const BASELINE_VERIFIED_ARTICLES: readonly SeedArticleSource[] = [
  {
    slug: 'why-cloudflare-first-architecture-suits-growing-enterprises',
    title: 'Why a Cloudflare-First Architecture Suits Modern Scaling Businesses',
    category: 'Cloud Strategy',
    readTime: '5 min read',
    summary:
      'Examining how consolidating DNS, edge compute, zero-egress storage, and Zero Trust security reduces architectural sprawl and operational cost.',
    sections: [
      {
        heading: 'The hidden cost of premature multi-cloud complexity',
        body: [
          'Many growing software teams inherit sprawling cloud setups before they have the traffic or operational staff to justify them. Separate CDN vendors, NAT gateways, egress-heavy object buckets, and public origin servers multiply both monthly invoices and security surface area.',
          'Adopting a Cloudflare-first default reverses this sequence: static frontends, edge APIs, bot protection, and object storage run at the network edge first, while dedicated compute instances are provisioned only where workload profiles genuinely require them.',
        ],
      },
      {
        heading: 'Separating edge execution from heavy stateful compute',
        body: [
          'Edge isolates excel at authentication verification, routing, caching, and lightweight relational reads. When an application introduces sustained CPU jobs, complex analytics, or specialized runtimes, pairing Cloudflare Tunnel shielding with Oracle Cloud Infrastructure provides predictable capacity without exposing origin IPs.',
        ],
      },
    ],
    relatedSlugs: [
      'designing-backend-ready-frontends',
      'practical-guardrails-for-business-ai-automation',
    ],
  },
  {
    slug: 'designing-backend-ready-frontends',
    title: 'Designing Backend-Ready Frontends Without Over-Engineering',
    category: 'Architecture',
    readTime: '4 min read',
    summary:
      'How strict TypeScript contracts, clean service adapters, and honest UI states prepare a frontend for seamless API integration.',
    sections: [
      {
        heading: 'Isolate data transport from UI components',
        body: [
          'Components should never care whether data originates from a local typed fixture during early prototyping or a Hono endpoint on Cloudflare Workers in production. Placing typed request and response contracts inside a dedicated API client layer prevents costly UI rewrites when backend endpoints go live.',
        ],
      },
      {
        heading: 'Build loading, validation, and failure states on day one',
        body: [
          'Forms and dashboards often feel finished only on happy paths. Designing explicit validation feedback, loading indicators, and non-deceptive fallback flows from the outset ensures reliable behavior when real network latency arrives.',
        ],
      },
    ],
    relatedSlugs: [
      'why-cloudflare-first-architecture-suits-growing-enterprises',
      'accessible-dual-theme-design-systems',
    ],
  },
  {
    slug: 'practical-guardrails-for-business-ai-automation',
    title: 'Practical Guardrails for AI Automation in Real Business Workflows',
    category: 'AI & Automation',
    readTime: '6 min read',
    summary:
      'Why combining deterministic validation, schema-constrained outputs, and human escalation outperforms unconstrained chatbots.',
    sections: [
      {
        heading: 'Use deterministic code wherever rules are exact',
        body: [
          'AI models should classify unstructured inputs, summarize lengthy threads, or retrieve verified documentation—not calculate invoices or invent policy terms. Blending deterministic validation with scoped model calls keeps automation predictable.',
        ],
      },
      {
        heading: 'Design clean human escalation paths',
        body: [
          'Every customer-facing conversational interface needs an immediate path to human engineering or support channels when confidence is low or requirements fall outside documented knowledge.',
        ],
      },
    ],
    relatedSlugs: [
      'why-cloudflare-first-architecture-suits-growing-enterprises',
      'designing-backend-ready-frontends',
    ],
  },
  {
    slug: 'accessible-dual-theme-design-systems',
    title: 'Engineering Intentional Light and Dark Modes in Modern Web Systems',
    category: 'Product Engineering',
    readTime: '4 min read',
    summary:
      'Avoiding split-brain contrast bugs by pairing semantic CSS tokens, system-preference detection, and explicit surface hierarchies.',
    sections: [
      {
        heading: 'Why naive color inversion fails',
        body: [
          'Automated CSS inversion breaks brand accents, washes out shadows, and produces unreadable button states. Intentional dual-theme engineering defines separate surface elevation steps, border contrast, and optical text weights for both light and dark canvases.',
        ],
      },
      {
        heading: 'Preventing theme flicker on initial load',
        body: [
          'Resolving stored preference and OS color scheme before first paint keeps navigation smooth while respecting user accessibility preferences including reduced motion.',
        ],
      },
    ],
    relatedSlugs: [
      'designing-backend-ready-frontends',
      'practical-guardrails-for-business-ai-automation',
    ],
  },
];

export const BASELINE_CONCEPT_CASE_STUDIES: readonly SeedCaseStudySource[] = [
  {
    slug: 'cloudflare-edge-saas-blueprint',
    title: 'Multi-Tenant SaaS Workspace Architecture',
    category: 'Enterprise Systems',
    projectClassification: 'architecture_blueprint',
    displayLabel: 'Architecture Blueprint',
    summary:
      'A reference architecture demonstrating tenant-isolated operational workspaces backed by Cloudflare Workers, Hono, D1, and Drizzle ORM.',
    challenge:
      'Early-stage SaaS platforms frequently face high fixed cloud bills or tangled tenant permissions when scaling beyond initial users.',
    approach:
      'Design a stateless edge API gateway enforcing scoped tenant context on every query, paired with an accessible dual-theme React workspace.',
    implementation: [
      'Contract-first TypeScript schemas shared across frontend and Hono API handlers',
      'Tenant-scoped middleware and server-side RBAC policy checks',
      'Zero-egress R2 document attachment flow using short-lived signed URLs',
    ],
    intendedOutcomes: [
      'Sub-second regional page delivery across edge POPs',
      'Predictable baseline hosting cost prior to heavy compute scaling',
      'Clean separation enabling future mobile client integration',
    ],
    stack: ['React', 'TypeScript', 'Hono', 'Cloudflare Workers', 'D1 & Drizzle ORM'],
  },
  {
    slug: 'grounded-intake-automation-concept',
    title: 'AI-Assisted Enquiry Triage & Routing Engine',
    category: 'AI & Automation',
    projectClassification: 'concept_demonstration',
    displayLabel: 'Concept Demonstration',
    summary:
      'A conceptual workflow demonstrating structured client intake validation, automated requirement classification, and human-reviewed CRM handoff.',
    challenge:
      'Unstructured contact emails and chat enquiries force technical teams to spend hours manually sorting scope, urgency, and required expertise.',
    approach:
      'Pair deterministic multi-step form capture with schema-validated AI summarization and explicit human approval before client communication.',
    implementation: [
      '4-step accessible intake wizard with field-level validation and Turnstile readiness',
      'Structured JSON categorization mapping enquiry scope to service disciplines',
      'Fallback email-draft and WhatsApp escalation paths for zero dropped leads',
    ],
    intendedOutcomes: [
      'Cleaner initial discovery calls with structured requirement briefs',
      'Zero unverified automated promises sent directly to prospective clients',
      'Auditable routing trail across sales and engineering leads',
    ],
    stack: ['TypeScript', 'Cloudflare Workers', 'Structured AI Schemas', 'Accessible Forms'],
  },
  {
    slug: 'regional-commerce-mobile-concept',
    title: 'Low-Bandwidth Mobile Commerce & Catalog System',
    category: 'Mobile & SaaS',
    projectClassification: 'concept_demonstration',
    displayLabel: 'Concept Demonstration',
    summary:
      'An interface and synchronization blueprint designed for retail merchants and buyers operating across variable mobile network conditions.',
    challenge:
      'Media-heavy retail apps often stall on congested networks, causing failed cart updates and frustrated regional shoppers.',
    approach:
      'Combine edge-optimized image sizing on R2 with optimistic local cart persistence and idempotent order submission APIs.',
    implementation: [
      'Compact payload catalog API with ETag caching',
      'Responsive thumb-zone navigation tested from 320px viewports upward',
      'Resilient retry queue for order status confirmation',
    ],
    intendedOutcomes: [
      'Reliable browsing experience on mid-range Android devices',
      'Elimination of duplicate order submissions during network drops',
      'Unified product catalog shared between web storefront and mobile app',
    ],
    stack: ['React Native / Web', 'TypeScript', 'Cloudflare R2', 'Edge REST APIs'],
  },
  {
    slug: 'enterprise-corporate-web-system',
    title: 'International B2B Technology Web Platform',
    category: 'Web Platforms',
    projectClassification: 'concept_demonstration',
    displayLabel: 'Concept Demonstration',
    summary:
      'A multi-route corporate architecture featuring mega-menu navigation, 14 service detail blueprints, dual-theme tokens, and technical SEO structure.',
    challenge:
      'Service-and-product technology firms often struggle to present broad capabilities clearly without overwhelming visitors or sacrificing page speed.',
    approach:
      'Organize services into four logical pillars (Engineering, Intelligence, Digital, Infrastructure) supported by dedicated, non-repetitive detail pages.',
    implementation: [
      'WCAG 2.2 AA light and dark themes powered by semantic CSS variables',
      'Original SVG technical diagrams tailored to each service discipline',
      'Static-first routing ready for Cloudflare Pages deployment',
    ],
    intendedOutcomes: [
      'Clear navigation across desktop mega-menus and mobile drawers',
      'Strong search and social metadata hygiene across every route',
      'Backend-ready API abstraction for future CMS and enquiry integration',
    ],
    stack: ['React', 'TypeScript', 'Tailwind CSS', 'Motion', 'Cloudflare Pages'],
  },
];

export function buildBaselinePricingSeedRows(nowIso: string): NewPricingConfigRow[] {
  return VERIFIED_SERVICE_SLUGS.map((serviceId) => ({
    serviceId,
    pricingType: 'unpublished',
    startingPrice: null,
    currency: PRICING_CURRENCY,
    locale: PRICING_LOCALE,
    billingInterval: 'custom',
    pricingStatus: 'unpublished',
    estimatedDuration: null,
    includedDeliverablesJson: '[]',
    exclusionsJson: '[]',
    isPublished: 0,
    version: 1,
    currentDraftRevisionId: null,
    publishedRevisionId: null,
    publishedSnapshotJson: null,
    publishedAt: null,
    publishedByIdentityId: null,
    unpublishedAt: null,
    updatedByIdentityId: null,
    updatedByActor: 'system_seed',
    updatedAt: nowIso,
  }));
}

export function buildBaselineAssistantSeedRow(nowIso: string): NewAssistantConfigRow {
  return {
    id: ASSISTANT_SINGLETON_ID,
    enabled: 1,
    aiBackendEnabled: 0,
    maxInputChars: 500,
    maxOutputTokens: 450,
    maxSessionAiRequests: 10,
    dailyAiBudgetRequests: 500,
    welcomeMessage: ASSISTANT_DEFAULT_WELCOME_MESSAGE,
    fallbackMessage: ASSISTANT_DEFAULT_FALLBACK_MESSAGE,
    updatedByIdentityId: null,
    updatedByActor: 'system_seed',
    updatedAt: nowIso,
  };
}

export async function buildBaselineCmsSeedRows(nowIso: string): Promise<{
  articles: NewCmsArticleRow[];
  articleRevisions: NewCmsArticleRevisionRow[];
  caseStudies: NewCmsCaseStudyRow[];
  caseStudyRevisions: NewCmsCaseStudyRevisionRow[];
}> {
  const articles: NewCmsArticleRow[] = [];
  const articleRevisions: NewCmsArticleRevisionRow[] = [];

  for (const src of BASELINE_VERIFIED_ARTICLES) {
    const articleId = `seed-article-${src.slug}`;
    const revisionId = `seed-artrev-${src.slug}-v1`;
    const canonicalPath = deriveArticleCanonicalPath(src.slug);
    const contentHash = await computeContentHash({
      slug: src.slug,
      title: src.title,
      category: src.category,
      summary: src.summary,
      readTime: src.readTime,
      authorAttribution: 'Suvra Technologies Engineering',
      sections: src.sections,
      relatedSlugs: src.relatedSlugs,
      seoTitle: src.title,
      seoDescription: src.summary,
      canonicalPath,
      noindex: false,
    });

    articles.push({
      id: articleId,
      slug: src.slug,
      status: 'published',
      version: 1,
      currentRevisionId: revisionId,
      publishedRevisionId: revisionId,
      publishedAt: nowIso,
      unpublishedAt: null,
      archivedAt: null,
      createdByIdentityId: null,
      createdByActor: 'system_seed',
      updatedByIdentityId: null,
      updatedByActor: 'system_seed',
      createdAt: nowIso,
      updatedAt: nowIso,
    });

    articleRevisions.push({
      id: revisionId,
      articleId,
      revisionNumber: 1,
      parentRevisionId: null,
      title: src.title,
      category: src.category,
      summary: src.summary,
      readTime: src.readTime,
      authorAttribution: 'Suvra Technologies Engineering',
      sectionsJson: JSON.stringify(src.sections),
      relatedSlugsJson: JSON.stringify(src.relatedSlugs),
      mediaRef: null,
      seoTitle: src.title,
      seoDescription: src.summary,
      canonicalPath,
      noindex: 0,
      reviewStatus: 'approved',
      changeSummary: 'Baseline verified website insight migration',
      contentHash,
      createdByIdentityId: null,
      createdByActor: 'system_seed',
      submittedByIdentityId: null,
      submittedByActor: 'system_seed',
      submittedAt: nowIso,
      approvedByIdentityId: null,
      approvedByActor: 'system_seed',
      approvedAt: nowIso,
      rejectedByIdentityId: null,
      rejectedReason: null,
      rejectedAt: null,
      createdAt: nowIso,
      updatedAt: nowIso,
    });
  }

  const caseStudies: NewCmsCaseStudyRow[] = [];
  const caseStudyRevisions: NewCmsCaseStudyRevisionRow[] = [];

  for (const src of BASELINE_CONCEPT_CASE_STUDIES) {
    const csId = `seed-cs-${src.slug}`;
    const revisionId = `seed-csrev-${src.slug}-v1`;
    const canonicalPath = deriveCaseStudyCanonicalPath(src.slug);
    const contentHash = await computeContentHash({
      slug: src.slug,
      title: src.title,
      category: src.category,
      projectClassification: src.projectClassification,
      displayLabel: src.displayLabel,
      summary: src.summary,
      challenge: src.challenge,
      approach: src.approach,
      implementation: src.implementation,
      intendedOutcomes: src.intendedOutcomes,
      stack: src.stack,
      seoTitle: src.title,
      seoDescription: src.summary,
      canonicalPath,
      noindex: false,
    });

    caseStudies.push({
      id: csId,
      slug: src.slug,
      status: 'published',
      projectClassification: src.projectClassification,
      isConcept: 1,
      version: 1,
      currentRevisionId: revisionId,
      publishedRevisionId: revisionId,
      publishedAt: nowIso,
      unpublishedAt: null,
      archivedAt: null,
      createdByIdentityId: null,
      createdByActor: 'system_seed',
      updatedByIdentityId: null,
      updatedByActor: 'system_seed',
      createdAt: nowIso,
      updatedAt: nowIso,
    });

    caseStudyRevisions.push({
      id: revisionId,
      caseStudyId: csId,
      revisionNumber: 1,
      parentRevisionId: null,
      title: src.title,
      category: src.category,
      displayLabel: src.displayLabel,
      summary: src.summary,
      challenge: src.challenge,
      approach: src.approach,
      implementationJson: JSON.stringify(src.implementation),
      intendedOutcomesJson: JSON.stringify(src.intendedOutcomes),
      stackJson: JSON.stringify(src.stack),
      mediaRef: null,
      clientAuthorizationId: null,
      seoTitle: src.title,
      seoDescription: src.summary,
      canonicalPath,
      noindex: 0,
      reviewStatus: 'approved',
      changeSummary: 'Baseline verified concept demonstration migration',
      contentHash,
      createdByIdentityId: null,
      createdByActor: 'system_seed',
      submittedByIdentityId: null,
      submittedByActor: 'system_seed',
      submittedAt: nowIso,
      approvedByIdentityId: null,
      approvedByActor: 'system_seed',
      approvedAt: nowIso,
      rejectedByIdentityId: null,
      rejectedReason: null,
      rejectedAt: null,
      createdAt: nowIso,
      updatedAt: nowIso,
    });
  }

  return { articles, articleRevisions, caseStudies, caseStudyRevisions };
}

export interface SeedExecutionSummary {
  seededPricingServiceCount: number;
  seededArticleCount: number;
  seededConceptCaseStudyCount: number;
  assistantSingletonSeeded: boolean;
  nonDestructive: true;
}

/**
 * Repeatable, non-destructive seed routine using `ON CONFLICT DO NOTHING`.
 * Repeated runs never overwrite admin pricing drafts/publications, assistant config,
 * or edited/unpublished/archived CMS articles and case studies.
 */
export async function seedBaselineDatabase(
  db: SuvraDatabase,
  nowIso = new Date().toISOString()
): Promise<SeedExecutionSummary> {
  const pricingRows = buildBaselinePricingSeedRows(nowIso);
  const assistantRow = buildBaselineAssistantSeedRow(nowIso);
  const cmsRows = await buildBaselineCmsSeedRows(nowIso);

  const [firstPricing, ...restPricing] = pricingRows.map((row) =>
    db.insert(pricingConfigs).values(row).onConflictDoNothing({
      target: pricingConfigs.serviceId,
    })
  );

  // Batch 1: baseline unpublished INR pricing (14 rows), assistant kill-switch, and verified parent CMS entities
  await db.batch([
    firstPricing!,
    ...restPricing,
    db.insert(assistantConfig).values(assistantRow).onConflictDoNothing({
      target: assistantConfig.id,
    }),
    ...cmsRows.articles.map((row) =>
      db.insert(cmsArticles).values(row).onConflictDoNothing({
        target: cmsArticles.slug,
      })
    ),
    ...cmsRows.caseStudies.map((row) =>
      db.insert(cmsCaseStudies).values(row).onConflictDoNothing({
        target: cmsCaseStudies.slug,
      })
    ),
  ]);

  // Batch 2: seed v1 baseline revisions (only inserted if FK parent exists & ID not yet present;
  // notice seed article/case study IDs are deterministic for baseline records)
  await db.batch([
    cmsRows.articleRevisions[0]
      ? db
          .insert(cmsArticleRevisions)
          .values(cmsRows.articleRevisions[0])
          .onConflictDoNothing({ target: cmsArticleRevisions.id })
      : db
          .insert(assistantConfig)
          .values(assistantRow)
          .onConflictDoNothing({ target: assistantConfig.id }),
    ...cmsRows.articleRevisions.slice(1).map((row) =>
      db.insert(cmsArticleRevisions).values(row).onConflictDoNothing({
        target: cmsArticleRevisions.id,
      })
    ),
    ...cmsRows.caseStudyRevisions.map((row) =>
      db.insert(cmsCaseStudyRevisions).values(row).onConflictDoNothing({
        target: cmsCaseStudyRevisions.id,
      })
    ),
  ]);

  return {
    seededPricingServiceCount: pricingRows.length,
    seededArticleCount: cmsRows.articles.length,
    seededConceptCaseStudyCount: cmsRows.caseStudies.length,
    assistantSingletonSeeded: true,
    nonDestructive: true,
  };
}
