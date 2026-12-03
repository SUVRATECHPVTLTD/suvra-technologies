import type {
  BillingInterval,
  PublicPricingApiItem,
  ServicePricingConfig,
  ServicePricingType,
  ServicePublicPricing,
} from '../types/pricing';
import { CURRENCY_CONFIG, formatINR, QUOTATION_LABELS } from './currency';

/**
 * Centralized, independent service pricing configuration prepared for future Admin Dashboard sync.
 *
 * IMPORTANT — PRICE APPROVAL & BUNDLE CONFIDENTIALITY POLICY:
 * Commercial numeric starting prices live exclusively in the protected Cloudflare D1 database
 * and are served via `GET /api/pricing` only after leadership approval (`pricingStatus === 'approved'`
 * and `isPublished === true`). This static client bundle stores ZERO unapproved draft figures (`null`).
 */
export const SERVICE_PRICING_CONFIG: Readonly<Record<string, ServicePricingConfig>> = {
  'website-development': {
    serviceId: 'website-development',
    pricingType: 'custom_quotation',
    startingPrice: null,
    currency: CURRENCY_CONFIG.code,
    billingInterval: 'one_time',
    pricingStatus: 'unpublished',
    estimatedDuration: null,
    includedDeliverables: [
      'Custom responsive website design',
      'Professional UI/UX',
      'Technical SEO foundations',
      'Performance optimization',
      'Scalable website architecture',
    ],
    exclusions: ['Domain registration & paid third-party SaaS licenses', 'Commercial photography/video shoots'],
    lastUpdated: '2026-11-28',
    isPublished: false,
  },
  'mobile-app-development': {
    serviceId: 'mobile-app-development',
    pricingType: 'custom_quotation',
    startingPrice: null,
    currency: CURRENCY_CONFIG.code,
    billingInterval: 'one_time',
    pricingStatus: 'unpublished',
    estimatedDuration: null,
    includedDeliverables: [
      'Android and iOS application development',
      'Custom application interfaces',
      'API integration',
      'Responsive mobile experiences',
      'Application deployment assistance',
    ],
    exclusions: ['Apple Developer / Google Play store enrollment fees', 'Dedicated cloud backend hosting'],
    lastUpdated: '2026-11-28',
    isPublished: false,
  },
  'custom-software-development': {
    serviceId: 'custom-software-development',
    pricingType: 'custom_quotation',
    startingPrice: null,
    currency: CURRENCY_CONFIG.code,
    billingInterval: 'one_time',
    pricingStatus: 'unpublished',
    estimatedDuration: null,
    includedDeliverables: [
      'Custom business software',
      'Business dashboards',
      'Database and API architecture',
      'Workflow integration',
      'Scalable modular systems',
    ],
    exclusions: ['Legacy hardware procurement', 'Third-party commercial ERP licensing'],
    lastUpdated: '2026-11-28',
    isPublished: false,
  },
  'ecommerce-development': {
    serviceId: 'ecommerce-development',
    pricingType: 'custom_quotation',
    startingPrice: null,
    currency: CURRENCY_CONFIG.code,
    billingInterval: 'one_time',
    pricingStatus: 'unpublished',
    estimatedDuration: null,
    includedDeliverables: [
      'Structured product catalog & filtering',
      'Responsive storefront UI/UX',
      'Cart & checkout workflow',
      'Payment gateway API readiness',
      'Order & inventory tracking foundation',
    ],
    exclusions: ['Merchant gateway transaction fees', 'Bulk SKU photography & copywriting'],
    lastUpdated: '2026-11-28',
    isPublished: false,
  },
  'ai-business-automation': {
    serviceId: 'ai-business-automation',
    pricingType: 'custom_quotation',
    startingPrice: null,
    currency: CURRENCY_CONFIG.code,
    billingInterval: 'one_time',
    pricingStatus: 'unpublished',
    estimatedDuration: null,
    includedDeliverables: [
      'AI-powered workflow integration',
      'Intelligent business automation',
      'Repetitive task optimization',
      'CRM and communication integrations',
      'Custom automation solutions',
    ],
    exclusions: ['Paid external LLM token consumption beyond free tiers', 'Paid third-party SaaS connectors'],
    lastUpdated: '2026-11-28',
    isPublished: false,
  },
  'ai-chatbots-agents': {
    serviceId: 'ai-chatbots-agents',
    pricingType: 'custom_quotation',
    startingPrice: null,
    currency: CURRENCY_CONFIG.code,
    billingInterval: 'one_time',
    pricingStatus: 'unpublished',
    estimatedDuration: null,
    includedDeliverables: [
      'Custom branded chat assistant UI',
      'Grounded company knowledge base',
      'Deterministic FAQ & fallback routing',
      'WhatsApp & enquiry form handoff',
      'Guardrails & rate-limit safeguards',
    ],
    exclusions: ['Paid AI gateway subscriptions', 'WhatsApp Business API per-message charges'],
    lastUpdated: '2026-11-28',
    isPublished: false,
  },
  'crm-erp-solutions': {
    serviceId: 'crm-erp-solutions',
    pricingType: 'custom_quotation',
    startingPrice: null,
    currency: CURRENCY_CONFIG.code,
    billingInterval: 'one_time',
    pricingStatus: 'unpublished',
    estimatedDuration: null,
    includedDeliverables: [
      'Customer & lead pipeline management',
      'Role-based access permissions',
      'Inventory, order & billing trackers',
      'Structured tabular reporting & CSV exports',
      'Relational database schema & API hooks',
    ],
    exclusions: ['Historical paper archive digitization', 'On-premise physical server hardware'],
    lastUpdated: '2026-11-28',
    isPublished: false,
  },
  'ui-ux-design-branding': {
    serviceId: 'ui-ux-design-branding',
    pricingType: 'custom_quotation',
    startingPrice: null,
    currency: CURRENCY_CONFIG.code,
    billingInterval: 'one_time',
    pricingStatus: 'unpublished',
    estimatedDuration: null,
    includedDeliverables: [
      'Visual identity & design token system',
      'Light & dark mode interface guidelines',
      'Responsive web & mobile wireframes',
      'Interactive UI state specifications',
      'WCAG 2.2 AA contrast verification',
    ],
    exclusions: ['Offset print production', 'Paid stock font licensing unless requested'],
    lastUpdated: '2026-11-28',
    isPublished: false,
  },
  'digital-marketing': {
    serviceId: 'digital-marketing',
    pricingType: 'monthly_retainer',
    startingPrice: null,
    currency: CURRENCY_CONFIG.code,
    billingInterval: 'monthly',
    pricingStatus: 'unpublished',
    estimatedDuration: null,
    includedDeliverables: [
      'Digital marketing strategy',
      'Campaign management',
      'Social media strategy',
      'Performance monitoring',
      'Analytics and reporting',
    ],
    exclusions: ['Direct paid media spend on ad platforms', 'Physical event sponsorship costs'],
    lastUpdated: '2026-11-28',
    isPublished: false,
  },
  'seo-local-seo': {
    serviceId: 'seo-local-seo',
    pricingType: 'monthly_retainer',
    startingPrice: null,
    currency: CURRENCY_CONFIG.code,
    billingInterval: 'monthly',
    pricingStatus: 'unpublished',
    estimatedDuration: null,
    includedDeliverables: [
      'Technical SEO',
      'On-page optimization',
      'Local search visibility',
      'Keyword strategy',
      'Search performance analysis',
    ],
    exclusions: ['Paid search ad budgets', 'Third-party PR wire fees'],
    lastUpdated: '2026-11-28',
    isPublished: false,
  },
  'cloud-devops': {
    serviceId: 'cloud-devops',
    pricingType: 'custom_quotation',
    startingPrice: null,
    currency: CURRENCY_CONFIG.code,
    billingInterval: 'custom',
    pricingStatus: 'unpublished',
    estimatedDuration: null,
    includedDeliverables: [
      'Cloudflare Pages, Workers & R2 setup',
      'Automated CI/CD build & deploy checks',
      'WAF, Turnstile & Zero Trust boundaries',
      'Tunnel-shielded backend topology',
      'Backup & rollback documentation',
    ],
    exclusions: ['Paid cloud provider usage invoices', 'Physical co-location hosting'],
    lastUpdated: '2026-11-28',
    isPublished: false,
  },
  'it-consulting': {
    serviceId: 'it-consulting',
    pricingType: 'custom_quotation',
    startingPrice: null,
    currency: CURRENCY_CONFIG.code,
    billingInterval: 'custom',
    pricingStatus: 'unpublished',
    estimatedDuration: null,
    includedDeliverables: [
      'Architecture & codebase audit',
      'Build-vs-buy & stack evaluation',
      'Cloud unit-cost & risk assessment',
      'Security & scalability review',
      'Phased technical execution roadmap',
    ],
    exclusions: ['Full software implementation (scoped separately)', 'Legal compliance certification'],
    lastUpdated: '2026-11-28',
    isPublished: false,
  },
  'api-development-integrations': {
    serviceId: 'api-development-integrations',
    pricingType: 'custom_quotation',
    startingPrice: null,
    currency: CURRENCY_CONFIG.code,
    billingInterval: 'one_time',
    pricingStatus: 'unpublished',
    estimatedDuration: null,
    includedDeliverables: [
      'Typed REST & Hono edge APIs',
      'Signed webhook consumers & dispatchers',
      'Schema validation & rate-limit guards',
      'CRM, payment & messaging connectors',
      'API contract documentation',
    ],
    exclusions: ['Paid third-party API subscription tiers', 'Legacy ERP vendor customization fees'],
    lastUpdated: '2026-11-28',
    isPublished: false,
  },
  'website-maintenance-support': {
    serviceId: 'website-maintenance-support',
    pricingType: 'monthly_retainer',
    startingPrice: null,
    currency: CURRENCY_CONFIG.code,
    billingInterval: 'monthly',
    pricingStatus: 'unpublished',
    estimatedDuration: null,
    includedDeliverables: [
      'Scheduled dependency & security updates',
      'Uptime & metadata integrity monitoring',
      'Staging verification before deployment',
      'Minor UI & content updates',
      'Backup & incident recovery readiness',
    ],
    exclusions: ['Major new product module builds', 'Dedicated 24/7 phone call center'],
    lastUpdated: '2026-11-28',
    isPublished: false,
  },
};

const PRICING_TYPE_LABELS: Record<ServicePricingType, string> = {
  starting_price: 'Scope-Based Quotation',
  fixed_project: 'Fixed Project Scope',
  monthly_retainer: 'Monthly Engagement',
  annual_maintenance: 'Annual Support Plan',
  custom_quotation: 'Custom Quotation',
  unpublished: 'Quotation Basis',
};

const VALID_PUBLISHED_PRICING_TYPES = new Set<ServicePricingType>([
  'starting_price',
  'fixed_project',
  'monthly_retainer',
  'annual_maintenance',
  'custom_quotation',
]);

const VALID_BILLING_INTERVALS = new Set<BillingInterval>(['one_time', 'monthly', 'annual', 'custom']);

export function getServicePricingConfig(serviceId: string): ServicePricingConfig | undefined {
  return SERVICE_PRICING_CONFIG[serviceId];
}

export function getServiceDeliverables(serviceId: string): string[] {
  return SERVICE_PRICING_CONFIG[serviceId]?.includedDeliverables ?? [];
}

export function resolveServiceDeliverables(
  serviceId: string,
  dynamicOverride?: PublicPricingApiItem | null
): string[] {
  if (dynamicOverride && dynamicOverride.includedDeliverables.length > 0) {
    return dynamicOverride.includedDeliverables;
  }
  return getServiceDeliverables(serviceId);
}

/**
 * Validates an untrusted public pricing item from `GET /api/pricing` at runtime.
 * Rejects non-INR currencies, unpublished records, negative/fractional amounts, or malformed fields.
 */
export function parsePublicPricingApiItem(raw: unknown): PublicPricingApiItem | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;

  if (typeof r.serviceId !== 'string' || !(r.serviceId in SERVICE_PRICING_CONFIG)) return null;
  if (
    typeof r.pricingType !== 'string' ||
    !VALID_PUBLISHED_PRICING_TYPES.has(r.pricingType as ServicePricingType)
  ) {
    return null;
  }
  if (r.currency !== 'INR') return null;
  if (r.locale !== undefined && r.locale !== 'en-IN') return null;
  if (
    typeof r.billingInterval !== 'string' ||
    !VALID_BILLING_INTERVALS.has(r.billingInterval as BillingInterval)
  ) {
    return null;
  }

  const pricingType = r.pricingType as ServicePricingType;
  const rawPrice = r.startingPrice;
  if (pricingType === 'custom_quotation') {
    if (rawPrice !== null && rawPrice !== undefined) return null;
  } else {
    if (typeof rawPrice !== 'number' || !Number.isInteger(rawPrice) || rawPrice <= 0) {
      return null;
    }
  }

  const includedDeliverables = Array.isArray(r.includedDeliverables)
    ? r.includedDeliverables.filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
    : [];
  const exclusions = Array.isArray(r.exclusions)
    ? r.exclusions.filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
    : [];

  return {
    serviceId: r.serviceId,
    pricingType,
    startingPrice: rawPrice === undefined ? null : (rawPrice as number | null),
    currency: 'INR',
    locale: 'en-IN',
    billingInterval: r.billingInterval as BillingInterval,
    estimatedDuration: typeof r.estimatedDuration === 'string' && r.estimatedDuration.trim() ? r.estimatedDuration.trim() : null,
    includedDeliverables,
    exclusions,
    publishedAt: typeof r.publishedAt === 'string' ? r.publishedAt : null,
    updatedAt: typeof r.updatedAt === 'string' ? r.updatedAt : '',
  };
}

/**
 * Returns public-safe pricing metadata.
 * Never exposes unpublished draft figures on any public surface.
 */
export function getPublicServicePricing(serviceId: string): ServicePublicPricing {
  const config = SERVICE_PRICING_CONFIG[serviceId];

  if (!config) {
    return {
      serviceId,
      isPublished: false,
      pricingTypeLabel: 'Quotation Basis',
      displayPrice: QUOTATION_LABELS.customPricing,
      billingSuffix: `${CURRENCY_CONFIG.code} (${CURRENCY_CONFIG.symbol})`,
      ctaLabel: QUOTATION_LABELS.requestQuote,
      estimatedDuration: null,
      approvalNotice: QUOTATION_LABELS.discoveryNote,
    };
  }

  const isApprovedAndPublished =
    config.isPublished &&
    config.pricingStatus === 'approved' &&
    typeof config.startingPrice === 'number' &&
    config.startingPrice > 0;

  if (!isApprovedAndPublished) {
    return {
      serviceId,
      isPublished: false,
      pricingTypeLabel:
        config.pricingType === 'monthly_retainer'
          ? 'Retainer / Custom Scope'
          : PRICING_TYPE_LABELS[config.pricingType],
      displayPrice: QUOTATION_LABELS.customPricing,
      billingSuffix: `${CURRENCY_CONFIG.code} (${CURRENCY_CONFIG.symbol})`,
      ctaLabel: QUOTATION_LABELS.requestQuote,
      estimatedDuration: null,
      approvalNotice: QUOTATION_LABELS.discoveryNote,
    };
  }

  const formattedAmount = formatINR(config.startingPrice as number);
  const billingSuffix =
    config.billingInterval === 'monthly'
      ? '/ month'
      : config.billingInterval === 'annual'
        ? '/ year'
        : 'starting';

  return {
    serviceId,
    isPublished: true,
    pricingTypeLabel: PRICING_TYPE_LABELS[config.pricingType],
    displayPrice:
      config.pricingType === 'starting_price' ? `Starting ${formattedAmount}` : formattedAmount,
    billingSuffix,
    ctaLabel: 'Request Proposal',
    estimatedDuration: config.estimatedDuration,
    approvalNotice: `Indicative commercial rate in ${CURRENCY_CONFIG.code} (${CURRENCY_CONFIG.symbol}). Final scope confirmed after technical discovery.`,
  };
}

/**
 * Resolves public-safe pricing using an authoritative published API item when available,
 * falling back strictly to `Custom Pricing` whenever unavailable, disabled, or invalid.
 */
export function resolvePublicServicePricing(
  serviceId: string,
  dynamicOverride?: PublicPricingApiItem | null
): ServicePublicPricing {
  if (!dynamicOverride) {
    return getPublicServicePricing(serviceId);
  }

  if (
    dynamicOverride.pricingType === 'custom_quotation' ||
    typeof dynamicOverride.startingPrice !== 'number' ||
    !Number.isInteger(dynamicOverride.startingPrice) ||
    dynamicOverride.startingPrice <= 0
  ) {
    return {
      serviceId,
      isPublished: true,
      pricingTypeLabel: PRICING_TYPE_LABELS.custom_quotation,
      displayPrice: QUOTATION_LABELS.customPricing,
      billingSuffix: `${CURRENCY_CONFIG.code} (${CURRENCY_CONFIG.symbol})`,
      ctaLabel: QUOTATION_LABELS.requestQuote,
      estimatedDuration: dynamicOverride.estimatedDuration,
      approvalNotice: QUOTATION_LABELS.discoveryNote,
    };
  }

  const formattedAmount = formatINR(dynamicOverride.startingPrice);
  const billingSuffix =
    dynamicOverride.billingInterval === 'monthly'
      ? '/ month'
      : dynamicOverride.billingInterval === 'annual'
        ? '/ year'
        : dynamicOverride.pricingType === 'fixed_project'
          ? 'fixed scope'
          : 'starting';

  return {
    serviceId,
    isPublished: true,
    pricingTypeLabel: PRICING_TYPE_LABELS[dynamicOverride.pricingType],
    displayPrice:
      dynamicOverride.pricingType === 'starting_price' ? `Starting ${formattedAmount}` : formattedAmount,
    billingSuffix,
    ctaLabel: 'Request Proposal',
    estimatedDuration: dynamicOverride.estimatedDuration,
    approvalNotice: `Indicative commercial rate in ${CURRENCY_CONFIG.code} (${CURRENCY_CONFIG.symbol}). Final scope confirmed after technical discovery.`,
  };
}
