import {
  Bot,
  Briefcase,
  Building2,
  CheckCircle2,
  Cloud,
  Code2,
  Compass,
  Cpu,
  Database,
  Factory,
  Globe,
  GraduationCap,
  HeartPulse,
  HelpCircle,
  Hotel,
  Landmark,
  Layers,
  Megaphone,
  Palette,
  Rocket,
  Search,
  ShieldCheck,
  ShoppingBag,
  ShoppingCart,
  Smartphone,
  Sparkles,
  Truck,
  UserCheck,
  Users,
  Wrench,
  type LucideIcon,
} from 'lucide-react';
import { SITE_CONFIG } from './site';
import { LOCATION_DIRECTORY_ENTRIES, LOCATION_REGIONS, getLocationsByRegion } from '../data/company';
import { INDUSTRIES_DATA } from '../data/industries';
import { getServiceBySlug, getServicesByCategory } from '../data/services';
import type { ServiceCategoryId } from '../types/cms';

export const NAV_CALL_CTA = {
  label: 'CALL US',
  displayNumber: SITE_CONFIG.phoneDisplay,
  href: SITE_CONFIG.phoneHref,
  ariaLabel: `Call Suvra Technologies at ${SITE_CONFIG.phoneDisplay}`,
} as const;

export const SERVICE_CATEGORY_LABELS: Record<ServiceCategoryId, string> = {
  engineering: 'Web & Software Engineering',
  intelligence: 'AI & Business Intelligence',
  digital: 'Design & Digital Growth',
  infrastructure: 'Cloud & IT Infrastructure',
};

export const SERVICE_CATEGORY_ORDER: ServiceCategoryId[] = [
  'engineering',
  'intelligence',
  'digital',
  'infrastructure',
];

export const SERVICE_ICON_MAP: Record<string, LucideIcon> = {
  'website-development': Globe,
  'mobile-app-development': Smartphone,
  'custom-software-development': Code2,
  'ecommerce-development': ShoppingCart,
  'api-development-integrations': Layers,
  'ai-business-automation': Cpu,
  'ai-chatbots-agents': Bot,
  'crm-erp-solutions': Database,
  'ui-ux-design-branding': Palette,
  'digital-marketing': Megaphone,
  'seo-local-seo': Search,
  'cloud-devops': Cloud,
  'it-consulting': Compass,
  'website-maintenance-support': Wrench,
};

export const FEATURED_SERVICE_SLUGS = [
  'website-development',
  'mobile-app-development',
  'custom-software-development',
  'ai-business-automation',
] as const;

export function getFeaturedServices() {
  return FEATURED_SERVICE_SLUGS.map((slug) => getServiceBySlug(slug)).filter(
    (item): item is NonNullable<typeof item> => Boolean(item)
  );
}

export function getNavigationServiceGroups() {
  return SERVICE_CATEGORY_ORDER.map((categoryId) => ({
    id: categoryId,
    label: SERVICE_CATEGORY_LABELS[categoryId],
    services: getServicesByCategory(categoryId),
  }));
}

export const INDUSTRY_ICON_MAP: Record<string, LucideIcon> = {
  'education-edtech': GraduationCap,
  healthcare: HeartPulse,
  'retail-ecommerce': ShoppingBag,
  'real-estate': Building2,
  'finance-fintech': Landmark,
  'logistics-supply-chain': Truck,
  manufacturing: Factory,
  hospitality: Hotel,
  startups: Rocket,
  enterprises: Briefcase,
};

export function getNavigationIndustries() {
  return INDUSTRIES_DATA.map((industry) => ({
    ...industry,
    icon: INDUSTRY_ICON_MAP[industry.slug] ?? Briefcase,
  }));
}

export function getNavigationLocationGroups() {
  return LOCATION_REGIONS.map((region) => ({
    region,
    entries: getLocationsByRegion(region),
  }));
}

export const TOTAL_LOCATION_DIRECTORY_COUNT = LOCATION_DIRECTORY_ENTRIES.length;

export interface CompanyNavItem {
  label: string;
  to: string;
  description: string;
  icon: LucideIcon;
}

export const COMPANY_NAV_ITEMS: CompanyNavItem[] = [
  {
    label: 'About Us',
    to: '/about',
    description: 'Corporate overview, engineering focus, and background.',
    icon: Building2,
  },
  {
    label: 'Founder & Leadership',
    to: '/founder',
    description: 'Executive profile of Founder & CEO Ravi Ranjan.',
    icon: UserCheck,
  },
  {
    label: 'Team',
    to: '/team',
    description: 'Transparent leadership-first multidisciplinary model.',
    icon: Users,
  },
  {
    label: 'Products & Innovation',
    to: '/products',
    description: 'Proprietary software research and AI R&D tracks.',
    icon: Sparkles,
  },
  {
    label: 'Vision & Mission',
    to: '/about#vision-mission',
    description: 'Long-term direction balancing delivery and R&D.',
    icon: Compass,
  },
  {
    label: 'Engineering Quality',
    to: '/about#engineering-quality',
    description: 'TypeScript discipline, WCAG 2.2 AA, and edge infrastructure.',
    icon: ShieldCheck,
  },
  {
    label: 'FAQs',
    to: '/faq',
    description: 'Answers on pricing in INR, scope, and support.',
    icon: HelpCircle,
  },
];

export interface DirectNavItem {
  label: string;
  to: string;
}

export const DIRECT_NAV_ITEMS: DirectNavItem[] = [
  { label: 'Portfolio', to: '/portfolio' },
  { label: 'Blog', to: '/blog' },
  { label: 'Careers', to: '/careers' },
  { label: 'Contact', to: '/contact' },
];

export const FOOTER_COMPANY_RESOURCE_LINKS: DirectNavItem[] = [
  { label: 'About Us', to: '/about' },
  { label: 'Founder & Leadership', to: '/founder' },
  { label: 'Products & Innovation', to: '/products' },
  { label: 'Portfolio', to: '/portfolio' },
  { label: 'Case Studies', to: '/case-studies' },
  { label: 'Technology Blog', to: '/blog' },
  { label: 'FAQs', to: '/faq' },
  { label: 'Careers', to: '/careers' },
];

export const FOOTER_LOCATION_LINKS: DirectNavItem[] = [
  { label: 'Muzaffarpur (HQ)', to: '/locations/muzaffarpur' },
  { label: 'Patna', to: '/locations/patna' },
  { label: 'Delhi NCR', to: '/locations#delhi-ncr' },
  { label: 'Bengaluru', to: '/locations#bengaluru' },
  { label: 'Mumbai', to: '/locations#mumbai' },
  { label: 'Across Bihar', to: '/locations/bihar' },
  { label: 'Across India', to: '/locations/india' },
  { label: 'International Services', to: '/locations/international-services' },
];

export const FOOTER_LEGAL_LINKS: DirectNavItem[] = [
  { label: 'Privacy Policy', to: '/privacy-policy' },
  { label: 'Terms & Conditions', to: '/terms-and-conditions' },
  { label: 'Refund Policy', to: '/refund-policy' },
  { label: 'Cookie Policy', to: '/cookie-policy' },
  { label: 'Sitemap', to: '/sitemap' },
];

export const FOOTER_COMPANY_LINKS: DirectNavItem[] = [
  { label: 'About Us', to: '/about' },
  { label: 'Founder', to: '/founder' },
  { label: 'Team', to: '/team' },
  { label: 'Products & Innovation', to: '/products' },
  { label: 'Careers', to: '/careers' },
  { label: 'Service Locations', to: '/locations' },
];

export const FOOTER_RESOURCE_LINKS: DirectNavItem[] = [
  { label: 'Portfolio', to: '/portfolio' },
  { label: 'Case Studies', to: '/case-studies' },
  { label: 'Technology Blog', to: '/blog' },
  { label: 'FAQs', to: '/faq' },
  { label: 'Start a Project', to: '/start-a-project' },
  { label: 'Contact', to: '/contact' },
];

export const QUALITY_HIGHLIGHT_ICON = CheckCircle2;
