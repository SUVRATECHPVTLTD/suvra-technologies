export const ADMIN_SITE_CONFIG = {
  companyName: 'Suvra Technologies',
  positioning: 'Technology & Innovation Company',
  tagline: 'Engineering Tomorrow. Empowering Today.',
  founderName: 'Ravi Ranjan',
  founderTitle: 'Founder & Chief Executive Officer',
  establishedYear: 2026,
  email: 'ofclsuvratech@gmail.com',
  phoneDisplay: '+91 7281921311',
  whatsappBaseUrl: 'https://wa.me/917281921311',
  headquarters: 'Ramdyalu, Muzaffarpur, Bihar, India – 842002',
  publicWebsiteUrl: 'https://www.suvratech.workers.dev',
  suvrixaNote:
    'SUVRIXA is Ravi Ranjan’s separate student-focused local second-hand book initiative—not a subsidiary or commercial product of Suvra Technologies.',
} as const;

export const ADMIN_BRAND_ASSETS = {
  symbolLightBg: '/brand/logos/symbol-light-background.png',
  symbolDarkBg: '/brand/logos/symbol-transparent.png',
  horizontalLightBg: '/brand/logos/horizontal-light.png',
  horizontalDarkBg: '/brand/logos/horizontal-dark.png',
} as const;

export const VERIFIED_SERVICES_CATALOG: ReadonlyArray<{ slug: string; title: string }> = [
  { slug: 'website-development', title: 'Website Development' },
  { slug: 'mobile-app-development', title: 'Mobile App Development' },
  { slug: 'custom-software-development', title: 'Custom Software Development' },
  { slug: 'ecommerce-development', title: 'E-Commerce Development' },
  { slug: 'ai-business-automation', title: 'AI Business Automation' },
  { slug: 'ai-chatbots-agents', title: 'AI Chatbots & Agents' },
  { slug: 'crm-erp-solutions', title: 'CRM & ERP Solutions' },
  { slug: 'ui-ux-design-branding', title: 'UI/UX Design & Branding' },
  { slug: 'digital-marketing', title: 'Digital Marketing' },
  { slug: 'seo-local-seo', title: 'SEO & Local SEO' },
  { slug: 'cloud-devops', title: 'Cloud & DevOps' },
  { slug: 'it-consulting', title: 'IT Consulting' },
  { slug: 'api-development-integrations', title: 'API Development & Integrations' },
  { slug: 'website-maintenance-support', title: 'Website Maintenance & Support' },
];

export const ENQUIRY_STATUSES = ['new', 'reviewing', 'contacted', 'archived', 'spam'] as const;
export const ENQUIRY_CHANNELS = ['start_project', 'contact_page', 'contact_quick'] as const;

export const PRICING_TYPES = [
  'starting_price',
  'fixed_project',
  'monthly_retainer',
  'annual_maintenance',
  'custom_quotation',
  'unpublished',
] as const;

export const BILLING_INTERVALS = ['one_time', 'monthly', 'annual', 'custom'] as const;

export const ARTICLE_CATEGORIES = [
  'Architecture',
  'Cloud Strategy',
  'AI & Automation',
  'Product Engineering',
] as const;

export const CASE_STUDY_CATEGORIES = [
  'Web Platforms',
  'AI & Automation',
  'Enterprise Systems',
  'Mobile & SaaS',
] as const;

export const PROJECT_CLASSIFICATIONS = [
  'concept_demonstration',
  'architecture_blueprint',
  'authorized_client_project',
] as const;

export const AUTHOR_ATTRIBUTIONS = [
  'Suvra Technologies Engineering',
  'Ravi Ranjan',
] as const;

export const MEDIA_PUBLIC_CATEGORIES = [
  'cms_article_cover',
  'cms_case_study_visual',
  'cms_portfolio_asset',
] as const;

export const MEDIA_PRIVATE_CATEGORIES = [
  'client_authorization_evidence',
  'private_client_attachment',
  'private_admin_document',
] as const;

export const AI_KNOWLEDGE_CATEGORIES = [
  'company_profile',
  'service',
  'industry',
  'process',
  'technology',
  'pricing_policy',
  'contact_handoff',
  'faq_general',
] as const;

export const AI_KNOWLEDGE_SOURCE_TYPES = [
  'curated',
  'cms_article',
  'cms_case_study',
  'client_authorization',
] as const;
