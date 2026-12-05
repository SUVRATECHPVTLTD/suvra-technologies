import type { SuvraDatabase } from '../client';
import {
  ASSISTANT_DEFAULT_FALLBACK_MESSAGE,
  ASSISTANT_DEFAULT_MAX_CONCURRENT_AI,
  ASSISTANT_DEFAULT_MAX_NEURONS_PER_DAY,
  ASSISTANT_DEFAULT_WELCOME_MESSAGE,
  ASSISTANT_SINGLETON_ID,
  DEFAULT_WORKERS_AI_MODEL,
  PRICING_CURRENCY,
  PRICING_LOCALE,
  VERIFIED_SERVICE_SLUGS,
  type AiKnowledgeCategory,
  type VerifiedServiceSlug,
} from '../constants';
import {
  aiKnowledgeEntries,
  aiKnowledgeRevisions,
  assistantCircuitBreaker,
  assistantConfig,
  cmsArticleRevisions,
  cmsArticles,
  cmsCaseStudies,
  cmsCaseStudyRevisions,
  pricingConfigs,
} from '../schema';
import type {
  NewAiKnowledgeEntryRow,
  NewAiKnowledgeRevisionRow,
  NewAssistantCircuitBreakerRow,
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

interface SeedAiKnowledgeSource {
  slug: string;
  category: AiKnowledgeCategory;
  serviceSlug: VerifiedServiceSlug | null;
  title: string;
  summaryEn: string;
  summaryHi: string;
  summaryHinglish: string;
  keywords: string[];
  internalRoute: string | null;
}

export const BASELINE_VERIFIED_AI_KNOWLEDGE: readonly SeedAiKnowledgeSource[] = [
  {
    slug: 'company-profile-suvra',
    category: 'company_profile',
    serviceSlug: null,
    title: 'About Suvra Technologies',
    summaryEn:
      'Suvra Technologies is a Technology & Innovation Company established in 2026 in Ramdyalu, Muzaffarpur, Bihar, India (842002). Tagline: Engineering Tomorrow. Empowering Today. We deliver web engineering, mobile apps, custom software, AI automation, CRM/ERP systems, digital design, SEO, and Cloudflare-first cloud solutions for Indian and international clients.',
    summaryHi:
      'Suvra Technologies (स्थापना 2026) रामदयालु, मुजफ्फरपुर, बिहार, भारत (842002) में स्थित एक Technology & Innovation Company है। हम वेब प्लेटफ़ॉर्म, मोबाइल ऐप, कस्टम सॉफ़्टवेयर, AI ऑटोमेशन, और क्लाउडफेयर-आधारित सेवाएँ प्रदान करते हैं।',
    summaryHinglish:
      'Suvra Technologies ek Technology & Innovation Company hai (established 2026, Ramdyalu, Muzaffarpur, Bihar - 842002). Hum Indian aur international clients ke liye websites, mobile apps, custom software, AI workflows aur cloud systems build karte hain.',
    keywords: ['suvra', 'company', 'about', 'muzaffarpur', 'bihar', 'established', '2026', 'overview'],
    internalRoute: '/about',
  },
  {
    slug: 'company-founder-and-suvrixa',
    category: 'company_profile',
    serviceSlug: null,
    title: 'Founder Leadership & SUVRIXA Distinction',
    summaryEn:
      'Suvra Technologies was founded in 2026 by Ravi Ranjan (Founder & CEO). Ravi Ranjan also leads SUVRIXA, a separate student-focused initiative helping students buy and sell second-hand books locally. SUVRIXA is independent and not a commercial SaaS product of Suvra Technologies.',
    summaryHi:
      'Suvra Technologies की स्थापना 2026 में Ravi Ranjan (Founder & CEO) ने की है। वे SUVRIXA पहल से भी जुड़े हैं, जो छात्रों को स्थानीय स्तर पर पुरानी किताबें खरीदने-बेचने में मदद करने की एक अलग छात्र पहल है।',
    summaryHinglish:
      'Suvra Technologies ke Founder & CEO Ravi Ranjan hain (2026). Ravi Ranjan ek alag student initiative SUVRIXA ke bhi founder hain jo students ko local second-hand books kharidne-bechne mein madad karta hai — ye Suvra Technologies ka commercial product nahi hai.',
    keywords: ['ravi ranjan', 'founder', 'ceo', 'leadership', 'suvrixa', 'books', 'owner'],
    internalRoute: '/leadership',
  },
  {
    slug: 'contact-and-location',
    category: 'contact_handoff',
    serviceSlug: null,
    title: 'Contact Details & Office Headquarters',
    summaryEn:
      'Official contact channels for Suvra Technologies: Email ofclsuvratech@gmail.com, Phone/WhatsApp +91 7281921311, Headquarters Ramdyalu, Muzaffarpur, Bihar, India – 842002. Prospective clients can share project scopes via /start-a-project or /contact.',
    summaryHi:
      'Suvra Technologies से संपर्क करने के लिए ईमेल ofclsuvratech@gmail.com, फ़ोन/WhatsApp +91 7281921311 और मुख्यालय रामदयालु, मुजफ्फरपुर, बिहार (842002) है। आप /start-a-project या /contact पेज पर विवरण भेज सकते हैं।',
    summaryHinglish:
      'Aap Suvra Technologies se ofclsuvratech@gmail.com ya WhatsApp/Phone +91 7281921311 par sampark kar sakte hain. Office: Ramdyalu, Muzaffarpur, Bihar – 842002. Project start karne ke liye /start-a-project page use karein.',
    keywords: ['contact', 'email', 'phone', 'whatsapp', 'address', 'office', 'headquarters', 'call'],
    internalRoute: '/contact',
  },
  {
    slug: 'pricing-policy-inr',
    category: 'pricing_policy',
    serviceSlug: null,
    title: 'Pricing Policy & INR Quotations',
    summaryEn:
      'Public pricing on Suvra Technologies is presented strictly in Indian Rupees (INR / ₹) only when explicitly approved and published. Services without published pricing show Custom Pricing / Request a Quote based on project scope, technical complexity, and timeline. Submit requirements at /start-a-project for a tailored INR proposal.',
    summaryHi:
      'Suvra Technologies में सभी प्रकाशित शुल्क केवल भारतीय रुपये (INR / ₹) में दिखाए जाते हैं। अनपब्लिश्ड सेवाओं के लिए Custom Pricing लागू होती है जो प्रोजेक्ट के स्कोप और समयसीमा पर निर्भर करती है। कोटेशन के लिए /start-a-project पर अनुरोध करें।',
    summaryHinglish:
      'Suvra Technologies ki pricing sirf approved INR (₹) mein publish hoti hai. Jin services ka public price published nahi hai wahan Custom Pricing hoti hai jo project scope par depend karti hai. Quote ke liye /start-a-project use karein.',
    keywords: ['pricing', 'price', 'cost', 'quote', 'budget', 'inr', 'rupees', 'rate', 'fees', 'kitna'],
    internalRoute: '/start-a-project',
  },
  {
    slug: 'engineering-process-and-stack',
    category: 'technology',
    serviceSlug: null,
    title: 'Engineering Methodology & Cloudflare-First Architecture',
    summaryEn:
      'Suvra Technologies follows a 4-phase delivery lifecycle (Discovery, Architecture & UI, Iterative Engineering, Verification & Launch) using React, TypeScript, Tailwind CSS, Hono, and a Cloudflare-first infrastructure strategy (Pages, Workers, D1, R2, Zero Trust, Turnstile) paired with Oracle Cloud Infrastructure when sustained stateful compute is needed.',
    summaryHi:
      'हम React, TypeScript, Hono और Cloudflare-first आर्किटेक्चर (Pages, Workers, D1, R2, Zero Trust) का उपयोग करते हैं ताकि तेज़, सुरक्षित और कम लागत वाले सिस्टम बन सकें।',
    summaryHinglish:
      'Hum React, TypeScript, Tailwind CSS, Hono aur Cloudflare-first stack (Pages, Workers, D1, R2, Zero Trust) ke saath 4-step process follow karte hain.',
    keywords: ['tech stack', 'technology', 'process', 'cloudflare', 'oci', 'methodology', 'timeline'],
    internalRoute: '/process',
  },
  {
    slug: 'faq-security-ownership',
    category: 'faq_general',
    serviceSlug: null,
    title: 'Source Code Ownership, Security & Delivery Standards',
    summaryEn:
      'Clients receive clean repositories, documentation, and ownership of agreed project deliverables upon completion milestones. Security defaults include server-side secret isolation, Zero Trust access controls for admin consoles, strict input validation, and WCAG 2.2 AA accessibility across light and dark modes.',
    summaryHi:
      'प्रोजेक्ट पूरा होने पर ग्राहकों को क्लीन सोर्स कोड, दस्तावेज़ और सुरक्षित आर्किटेक्चर (Zero Trust, सर्वर-साइड सुरक्षा, WCAG 2.2 AA) प्रदान किया जाता है।',
    summaryHinglish:
      'Client engagements mein clean source code repository handover, documentation, server-side security aur WCAG 2.2 AA accessibility shamil hoti hai.',
    keywords: ['ownership', 'security', 'code', 'accessibility', 'wcag', 'nda', 'privacy'],
    internalRoute: '/faq',
  },
  {
    slug: 'service-website-development',
    category: 'service',
    serviceSlug: 'website-development',
    title: 'Website Development',
    summaryEn:
      'Accessible, responsive corporate websites and web platforms engineered with React, TypeScript, dual light/dark themes, structured SEO metadata, and fast Cloudflare Pages edge delivery.',
    summaryHi:
      'React, TypeScript और Cloudflare Pages के साथ तेज़, मोबाइल-अनुकूल कॉर्पोरेट वेबसाइट और वेब प्लेटफ़ॉर्म।',
    summaryHinglish:
      'Fast, responsive corporate websites aur web platforms React, TypeScript aur Cloudflare Pages edge delivery ke saath.',
    keywords: ['website', 'web development', 'landing page', 'corporate site', 'react', 'frontend'],
    internalRoute: '/services/website-development',
  },
  {
    slug: 'service-mobile-app-development',
    category: 'service',
    serviceSlug: 'mobile-app-development',
    title: 'Mobile App Development',
    summaryEn:
      'Cross-platform iOS and Android applications built with shared TypeScript API contracts, offline-tolerant synchronization, encrypted token storage, and smooth ergonomics for budget and flagship phones.',
    summaryHi:
      'iOS और Android के लिए क्रॉस-प्लेटफ़ॉर्म मोबाइल ऐप, ऑफलाइन सपोर्ट और सुरक्षित API इंटीग्रेशन के साथ।',
    summaryHinglish:
      'iOS aur Android cross-platform mobile apps offline resilience aur unified API contracts ke saath.',
    keywords: ['mobile app', 'android', 'ios', 'react native', 'expo', 'smartphone'],
    internalRoute: '/services/mobile-app-development',
  },
  {
    slug: 'service-custom-software-development',
    category: 'service',
    serviceSlug: 'custom-software-development',
    title: 'Custom Software Development',
    summaryEn:
      'Tailored internal operational software, multi-tenant SaaS workspaces, and approval dashboards designed around your exact domain entities, RBAC permissions, and audit requirements.',
    summaryHi:
      'आपकी व्यावसायिक प्रक्रियाओं के अनुसार कस्टम सॉफ़्टवेयर, मल्टी-टेनेंट SaaS प्लेटफ़ॉर्म और RBAC डैशबोर्ड।',
    summaryHinglish:
      'Business rules ke hisaab se bespoke internal software, multi-tenant SaaS aur admin dashboards.',
    keywords: ['custom software', 'saas', 'internal tool', 'portal', 'dashboard', 'bespoke'],
    internalRoute: '/services/custom-software-development',
  },
  {
    slug: 'service-ecommerce-development',
    category: 'service',
    serviceSlug: 'ecommerce-development',
    title: 'E-commerce Development',
    summaryEn:
      'High-speed B2C and B2B online storefronts with faceted catalog filtering, idempotent payment gateway webhooks, inventory synchronization, and edge-optimized product media on Cloudflare R2.',
    summaryHi:
      'तेज़ ई-कॉमर्स स्टोरफ़्रंट, पेमेंट गेटवे वेबहुक और इन्वेंटरी सिंक इंटीग्रेशन के साथ।',
    summaryHinglish:
      'Fast B2C/B2B ecommerce storefronts, catalog search, payment gateway aur inventory webhook integration ke saath.',
    keywords: ['ecommerce', 'storefront', 'shop', 'checkout', 'payment', 'catalog', 'cart'],
    internalRoute: '/services/ecommerce-development',
  },
  {
    slug: 'service-ai-business-automation',
    category: 'service',
    serviceSlug: 'ai-business-automation',
    title: 'AI & Business Automation',
    summaryEn:
      'Structured AI and deterministic automation pipelines for document extraction, lead classification, ticket triage, and webhook workflows with strict schema validation and human review queues.',
    summaryHi:
      'दस्तावेज़ वर्गीकरण, लीड ट्राइएज और बैक-ऑफ़िस कार्यप्रवाह के लिए सुरक्षित AI व ऑटोमेशन पाइपलाइन।',
    summaryHinglish:
      'Document extraction, ticket triage aur workflow automation strict JSON schemas aur human oversight ke saath.',
    keywords: ['ai automation', 'workflow', 'automation', 'document processing', 'triage', 'pipeline'],
    internalRoute: '/services/ai-business-automation',
  },
  {
    slug: 'service-ai-chatbots-agents',
    category: 'service',
    serviceSlug: 'ai-chatbots-agents',
    title: 'AI Chatbots & Agents',
    summaryEn:
      'Retrieval-grounded conversational assistants and task agents constrained to verified documentation, strict safety guardrails, rate/budget limits, and instant human escalation via WhatsApp or enquiry forms.',
    summaryHi:
      'सत्यापित जानकारी पर आधारित सुरक्षित AI चैटबॉट और असिस्टेंट, जो स्पष्ट सुरक्षा सीमाओं और मानव हैंडऑफ़ के साथ काम करते हैं।',
    summaryHinglish:
      'Verified knowledge-grounded AI chatbots & assistants strict safety guardrails aur WhatsApp/enquiry handoff ke saath.',
    keywords: ['chatbot', 'ai assistant', 'agent', 'conversational ai', 'faq bot', 'support bot'],
    internalRoute: '/services/ai-chatbots-agents',
  },
  {
    slug: 'service-crm-erp-solutions',
    category: 'service',
    serviceSlug: 'crm-erp-solutions',
    title: 'CRM & ERP Solutions',
    summaryEn:
      'Unified customer pipeline, inventory, vendor, billing, and approval management web systems designed to replace fragmented spreadsheets with Zero Trust protected administrative views.',
    summaryHi:
      'लीड पाइपलाइन, इन्वेंटरी, बिलिंग और अनुमोदन प्रबंधन के लिए एकीकृत CRM व ERP वेब सिस्टम।',
    summaryHinglish:
      'Custom CRM aur ERP systems client pipeline, inventory, billing aur approvals manage karne ke liye.',
    keywords: ['crm', 'erp', 'inventory', 'billing', 'lead management', 'operations'],
    internalRoute: '/services/crm-erp-solutions',
  },
  {
    slug: 'service-ui-ux-design-branding',
    category: 'service',
    serviceSlug: 'ui-ux-design-branding',
    title: 'UI/UX Design & Branding',
    summaryEn:
      'Intentional digital visual identity systems, light and dark design tokens, wireframes, responsive prototypes, and WCAG 2.2 AA accessible component specifications.',
    summaryHi:
      'विज़ुअल ब्रांड सिस्टम, लाइट/डार्क थीम टोकन, और सुलभ UI/UX डिज़ाइन प्रोटोटाइप।',
    summaryHinglish:
      'Brand visual systems, light/dark UI design tokens aur accessible React/web prototypes.',
    keywords: ['ui', 'ux', 'design', 'branding', 'wireframe', 'figma', 'prototype', 'logo'],
    internalRoute: '/services/ui-ux-design-branding',
  },
  {
    slug: 'service-digital-marketing',
    category: 'service',
    serviceSlug: 'digital-marketing',
    title: 'Digital Marketing',
    summaryEn:
      'Conversion-focused landing pages, UTM-attributed enquiry funnels, and honest B2B/B2C digital campaign measurement without fabricated metrics or unsupported guarantees.',
    summaryHi:
      'स्पष्ट लैंडिंग पेज, कन्वर्ज़न फ़नल और पारदर्शी डिजिटल कैंपेन विश्लेषण।',
    summaryHinglish:
      'Conversion landing pages aur transparent enquiry funnel tracking bina kisi fake promises ke.',
    keywords: ['digital marketing', 'ads', 'campaigns', 'conversion', 'funnel', 'growth'],
    internalRoute: '/services/digital-marketing',
  },
  {
    slug: 'service-seo-local-seo',
    category: 'service',
    serviceSlug: 'seo-local-seo',
    title: 'SEO & Local SEO',
    summaryEn:
      'Technical SEO engineering, Schema.org JSON-LD structured data, Core Web Vitals optimization, semantic headings, clean XML sitemaps, and ethical regional discoverability.',
    summaryHi:
      'तकनीकी SEO, JSON-LD स्ट्रक्चर्ड डेटा, Core Web Vitals सुधार और क्षेत्रीय सर्च विज़िबिलिटी।',
    summaryHinglish:
      'Technical SEO, JSON-LD schema, Core Web Vitals aur ethical local discoverability.',
    keywords: ['seo', 'local seo', 'google search', 'ranking', 'schema', 'sitemap', 'discoverability'],
    internalRoute: '/services/seo-local-seo',
  },
  {
    slug: 'service-cloud-devops',
    category: 'service',
    serviceSlug: 'cloud-devops',
    title: 'Cloud & DevOps',
    summaryEn:
      'Cloudflare-first infrastructure setup (Pages, Workers, D1, R2, WAF, Tunnels, Zero Trust), GitHub Actions CI/CD automation, and justified Oracle Cloud Infrastructure (OCI) compute integration.',
    summaryHi:
      'Cloudflare-first क्लाउड आर्किटेक्चर (Workers, D1, R2, Zero Trust), CI/CD पाइपलाइन और आवश्यकतानुसार Oracle Cloud (OCI) सेटअप।',
    summaryHinglish:
      'Cloudflare Pages/Workers/D1/R2 setup, CI/CD pipelines aur stateful workloads ke liye Oracle Cloud (OCI) integration.',
    keywords: ['cloud', 'devops', 'cloudflare', 'oci', 'oracle', 'ci/cd', 'deployment', 'hosting'],
    internalRoute: '/services/cloud-devops',
  },
  {
    slug: 'service-it-consulting',
    category: 'service',
    serviceSlug: 'it-consulting',
    title: 'IT Consulting',
    summaryEn:
      'Architecture reviews, build-vs-buy advisory, cloud cost optimization, technical due diligence, and phased MVP or legacy modernization roadmaps backed by Architecture Decision Records.',
    summaryHi:
      'आर्किटेक्चर ऑडिट, लागत अनुकूलन, तकनीकी परामर्श और चरणबद्ध रोडमैप डिज़ाइन।',
    summaryHinglish:
      'Architecture audits, tech stack selection, cost optimization aur phased engineering roadmaps.',
    keywords: ['consulting', 'advisory', 'audit', 'architecture', 'strategy', 'mvp'],
    internalRoute: '/services/it-consulting',
  },
  {
    slug: 'service-api-development-integrations',
    category: 'service',
    serviceSlug: 'api-development-integrations',
    title: 'API Development & Integrations',
    summaryEn:
      'Contract-first edge and REST APIs with TypeScript and Hono, schema validation, idempotency enforcement, rate limiting, signed webhook pipelines, and legacy tool connectors.',
    summaryHi:
      'TypeScript और Hono के साथ सुरक्षित REST/एज API, वेबहुक पाइपलाइन और थर्ड-पार्टी सिस्टम इंटीग्रेशन।',
    summaryHinglish:
      'Typed Hono REST/edge APIs, payment/CRM webhooks, idempotency aur third-party system integrations.',
    keywords: ['api', 'integration', 'webhook', 'hono', 'rest', 'backend', 'sync'],
    internalRoute: '/services/api-development-integrations',
  },
  {
    slug: 'service-website-maintenance-support',
    category: 'service',
    serviceSlug: 'website-maintenance-support',
    title: 'Website Maintenance & Support',
    summaryEn:
      'Scheduled dependency updates, security patching, DNS/TLS hygiene, staging verification builds, backup checks, and incremental feature or content enhancements.',
    summaryHi:
      'नियमित सुरक्षा अपडेट, डिपेंडेंसी रखरखाव, बैकअप जाँच और वेबसाइट सुधार सेवाएँ।',
    summaryHinglish:
      'Regular dependency patching, DNS/TLS checks, staging builds aur ongoing website maintenance.',
    keywords: ['maintenance', 'support', 'retainer', 'updates', 'patching', 'bug fix', 'uptime'],
    internalRoute: '/services/website-maintenance-support',
  },
];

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
    activeModelId: DEFAULT_WORKERS_AI_MODEL,
    maxInputChars: 500,
    maxOutputTokens: 450,
    maxContextTurns: 4,
    maxSessionAiRequests: 10,
    sessionWindowSeconds: 600,
    dailyAiBudgetRequests: 500,
    dailyNeuronBudget: ASSISTANT_DEFAULT_MAX_NEURONS_PER_DAY,
    maxConcurrentAi: ASSISTANT_DEFAULT_MAX_CONCURRENT_AI,
    requestTimeoutMs: 12000,
    welcomeMessage: ASSISTANT_DEFAULT_WELCOME_MESSAGE,
    fallbackMessage: ASSISTANT_DEFAULT_FALLBACK_MESSAGE,
    version: 1,
    updatedByIdentityId: null,
    updatedByActor: 'system_seed',
    updatedAt: nowIso,
  };
}

export function buildBaselineCircuitBreakerSeedRow(nowIso: string): NewAssistantCircuitBreakerRow {
  return {
    id: ASSISTANT_SINGLETON_ID,
    state: 'closed',
    consecutiveFailures: 0,
    lastFailureCode: null,
    lastFailureAt: null,
    openedAt: null,
    openedUntil: null,
    halfOpenProbeRequestId: null,
    overshootTrippedCount: 0,
    updatedAt: nowIso,
  };
}

export async function buildBaselineAiKnowledgeSeedRows(nowIso: string): Promise<{
  entries: NewAiKnowledgeEntryRow[];
  revisions: NewAiKnowledgeRevisionRow[];
}> {
  const entries: NewAiKnowledgeEntryRow[] = [];
  const revisions: NewAiKnowledgeRevisionRow[] = [];

  for (const src of BASELINE_VERIFIED_AI_KNOWLEDGE) {
    const entryId = `seed-aikb-${src.slug}`;
    const revisionId = `seed-aikbrev-${src.slug}-v1`;
    const keywordsJson = JSON.stringify(src.keywords);
    const contentHash = await computeContentHash({
      slug: src.slug,
      category: src.category,
      serviceSlug: src.serviceSlug,
      title: src.title,
      summaryEn: src.summaryEn,
      summaryHi: src.summaryHi,
      summaryHinglish: src.summaryHinglish,
      keywords: src.keywords,
      internalRoute: src.internalRoute,
    });

    entries.push({
      id: entryId,
      slug: src.slug,
      category: src.category,
      serviceSlug: src.serviceSlug,
      title: src.title,
      summaryEn: src.summaryEn,
      summaryHi: src.summaryHi,
      summaryHinglish: src.summaryHinglish,
      keywordsJson,
      internalRoute: src.internalRoute,
      sourceType: 'curated',
      sourceId: null,
      sourceRevisionId: null,
      clientAuthorizationId: null,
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

    revisions.push({
      id: revisionId,
      entryId,
      revisionNumber: 1,
      parentRevisionId: null,
      title: src.title,
      category: src.category,
      serviceSlug: src.serviceSlug,
      summaryEn: src.summaryEn,
      summaryHi: src.summaryHi,
      summaryHinglish: src.summaryHinglish,
      keywordsJson,
      internalRoute: src.internalRoute,
      sourceType: 'curated',
      sourceId: null,
      sourceRevisionId: null,
      clientAuthorizationId: null,
      reviewStatus: 'approved',
      changeSummary: 'Baseline verified grounding knowledge entry',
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

  return { entries, revisions };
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
  seededAiKnowledgeCount: number;
  assistantSingletonSeeded: boolean;
  nonDestructive: true;
}

/**
 * Repeatable, non-destructive seed routine using `ON CONFLICT DO NOTHING`.
 * Repeated runs never overwrite admin pricing drafts/publications, assistant config,
 * or edited/unpublished/archived CMS articles, case studies, and AI knowledge entries.
 */
export async function seedBaselineDatabase(
  db: SuvraDatabase,
  nowIso = new Date().toISOString()
): Promise<SeedExecutionSummary> {
  const pricingRows = buildBaselinePricingSeedRows(nowIso);
  const assistantRow = buildBaselineAssistantSeedRow(nowIso);
  const circuitBreakerRow = buildBaselineCircuitBreakerSeedRow(nowIso);
  const cmsRows = await buildBaselineCmsSeedRows(nowIso);
  const aiKnowledgeRows = await buildBaselineAiKnowledgeSeedRows(nowIso);

  const [firstPricing, ...restPricing] = pricingRows.map((row) =>
    db.insert(pricingConfigs).values(row).onConflictDoNothing({
      target: pricingConfigs.serviceId,
    })
  );

  // Batch 1: baseline unpublished INR pricing (14 rows), assistant kill-switch, circuit breaker, parent CMS & AI knowledge entries
  await db.batch([
    firstPricing!,
    ...restPricing,
    db.insert(assistantConfig).values(assistantRow).onConflictDoNothing({
      target: assistantConfig.id,
    }),
    db.insert(assistantCircuitBreaker).values(circuitBreakerRow).onConflictDoNothing({
      target: assistantCircuitBreaker.id,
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
    ...aiKnowledgeRows.entries.map((row) =>
      db.insert(aiKnowledgeEntries).values(row).onConflictDoNothing({
        target: aiKnowledgeEntries.slug,
      })
    ),
  ]);

  // Batch 2: seed v1 baseline revisions (only inserted if FK parent exists & ID not yet present)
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
    ...aiKnowledgeRows.revisions.map((row) =>
      db.insert(aiKnowledgeRevisions).values(row).onConflictDoNothing({
        target: aiKnowledgeRevisions.id,
      })
    ),
  ]);

  return {
    seededPricingServiceCount: pricingRows.length,
    seededArticleCount: cmsRows.articles.length,
    seededConceptCaseStudyCount: cmsRows.caseStudies.length,
    seededAiKnowledgeCount: aiKnowledgeRows.entries.length,
    assistantSingletonSeeded: true,
    nonDestructive: true,
  };
}
