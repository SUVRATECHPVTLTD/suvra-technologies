import { APPROVED_PUBLIC_WORKERS_DEV_ORIGIN, BRAND_ASSETS, SITE_CONFIG } from './site.ts';
import { FOUNDER_EXECUTIVE_PROFILE } from '../data/company.ts';

export const FOUNDER_CANONICAL_IDS = {
  person: 'https://suvrixa.in/about#founder',
  suvraOrganization: `${APPROVED_PUBLIC_WORKERS_DEV_ORIGIN}/#organization`,
  suvrixaOrganization: 'https://suvrixa.in/#organization',
} as const;

export const FOUNDER_PAGE_SEO = {
  title: `Founder — ${FOUNDER_EXECUTIVE_PROFILE.name}`,
  fullTitle: `Founder — ${FOUNDER_EXECUTIVE_PROFILE.name} — ${SITE_CONFIG.companyName}`,
  description:
    'Ravi Ranjan — Indian Software Engineer, MCA graduate & entrepreneur in Jagdishpur, Muzaffarpur, Bihar. Founder & CEO of Suvra Technologies & Founder of SUVRIXA.',
} as const;

export function buildFounderPageJsonLd(options: {
  siteOrigin: string;
  canonicalUrl?: string;
}): Record<string, unknown> {
  const cleanOrigin = options.siteOrigin ? options.siteOrigin.replace(/\/$/, '') : '';
  const canonicalUrl = options.canonicalUrl ? options.canonicalUrl.replace(/\/$/, '') : '';
  const pageUrl = canonicalUrl || (cleanOrigin ? `${cleanOrigin}/founder` : '');
  const logoUrl = cleanOrigin
    ? `${cleanOrigin}${BRAND_ASSETS.siteIcon512}`
    : BRAND_ASSETS.siteIcon512;

  const profilePageId = pageUrl ? `${pageUrl}#profilepage` : '#profilepage';
  const breadcrumbId = pageUrl ? `${pageUrl}#breadcrumb` : '#breadcrumb';

  return {
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': 'ProfilePage',
        '@id': profilePageId,
        ...(pageUrl ? { url: pageUrl } : {}),
        name: FOUNDER_PAGE_SEO.fullTitle,
        description: FOUNDER_PAGE_SEO.description,
        inLanguage: 'en-IN',
        mainEntity: { '@id': FOUNDER_CANONICAL_IDS.person },
        about: { '@id': FOUNDER_CANONICAL_IDS.person },
        publisher: { '@id': FOUNDER_CANONICAL_IDS.suvraOrganization },
        breadcrumb: { '@id': breadcrumbId },
      },
      {
        '@type': 'Person',
        '@id': FOUNDER_CANONICAL_IDS.person,
        name: FOUNDER_EXECUTIVE_PROFILE.name,
        description: FOUNDER_EXECUTIVE_PROFILE.founderIntroduction,
        jobTitle: ['Founder & CEO', 'Software Engineer'],
        nationality: {
          '@type': 'Country',
          name: 'India',
        },
        homeLocation: {
          '@type': 'Place',
          name: FOUNDER_EXECUTIVE_PROFILE.founderLocation,
          address: {
            '@type': 'PostalAddress',
            streetAddress: 'Jagdishpur',
            addressLocality: 'Muzaffarpur',
            addressRegion: 'Bihar',
            addressCountry: 'IN',
          },
        },
        worksFor: [
          { '@id': FOUNDER_CANONICAL_IDS.suvraOrganization },
          { '@id': FOUNDER_CANONICAL_IDS.suvrixaOrganization },
        ],
        affiliation: [
          { '@id': FOUNDER_CANONICAL_IDS.suvraOrganization },
          { '@id': FOUNDER_CANONICAL_IDS.suvrixaOrganization },
        ],
        sameAs: [
          FOUNDER_EXECUTIVE_PROFILE.linkedInUrl,
          FOUNDER_EXECUTIVE_PROFILE.suvrixaAboutUrl,
        ],
      },
      {
        '@type': 'Organization',
        '@id': FOUNDER_CANONICAL_IDS.suvraOrganization,
        name: SITE_CONFIG.companyName,
        description: `${SITE_CONFIG.positioning} — ${SITE_CONFIG.tagline}`,
        foundingDate: String(SITE_CONFIG.establishedYear),
        email: SITE_CONFIG.email,
        telephone: SITE_CONFIG.phoneDisplay,
        logo: logoUrl,
        ...(cleanOrigin ? { url: cleanOrigin } : {}),
        address: {
          '@type': 'PostalAddress',
          streetAddress: 'Ramdyalu',
          addressLocality: 'Muzaffarpur',
          addressRegion: 'Bihar',
          postalCode: '842002',
          addressCountry: 'IN',
        },
        founder: { '@id': FOUNDER_CANONICAL_IDS.person },
      },
      {
        '@type': 'Organization',
        '@id': FOUNDER_CANONICAL_IDS.suvrixaOrganization,
        name: 'SUVRIXA',
        url: FOUNDER_EXECUTIVE_PROFILE.suvrixaUrl,
        description: 'India-focused hyperlocal second-hand book marketplace founded by Ravi Ranjan.',
        founder: { '@id': FOUNDER_CANONICAL_IDS.person },
      },
      {
        '@type': 'BreadcrumbList',
        '@id': breadcrumbId,
        itemListElement: [
          {
            '@type': 'ListItem',
            position: 1,
            name: 'Home',
            ...(cleanOrigin ? { item: `${cleanOrigin}/` } : {}),
          },
          {
            '@type': 'ListItem',
            position: 2,
            name: 'About Us',
            ...(cleanOrigin ? { item: `${cleanOrigin}/about` } : {}),
          },
          {
            '@type': 'ListItem',
            position: 3,
            name: FOUNDER_EXECUTIVE_PROFILE.name,
            ...(pageUrl ? { item: pageUrl } : {}),
          },
        ],
      },
    ],
  };
}
