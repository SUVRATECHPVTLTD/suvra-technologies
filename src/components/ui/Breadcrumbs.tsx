import { useEffect } from 'react';
import { ChevronRight } from 'lucide-react';
import { Link, useLocation } from 'react-router-dom';
import { resolveSiteOrigin } from '../../config/site';

export interface BreadcrumbItem {
  label: string;
  to?: string;
}

export function Breadcrumbs({
  items,
  emitJsonLd = true,
}: {
  items: BreadcrumbItem[];
  emitJsonLd?: boolean;
}) {
  const { pathname } = useLocation();

  useEffect(() => {
    const scriptId = 'suvra-breadcrumb-jsonld';
    const existing = document.getElementById(scriptId);
    if (existing) existing.remove();

    if (!emitJsonLd) {
      return;
    }

    const origin = resolveSiteOrigin();
    const resolveHref = (path: string) => (origin ? `${origin}${path}` : path);

    const listItems = [
      {
        '@type': 'ListItem',
        position: 1,
        name: 'Home',
        item: resolveHref('/'),
      },
      ...items.map((item, idx) => ({
        '@type': 'ListItem',
        position: idx + 2,
        name: item.label,
        item: resolveHref(item.to || pathname),
      })),
    ];

    const script = document.createElement('script');
    script.id = scriptId;
    script.type = 'application/ld+json';
    script.textContent = JSON.stringify({
      '@context': 'https://schema.org',
      '@type': 'BreadcrumbList',
      itemListElement: listItems,
    });
    document.head.appendChild(script);

    return () => {
      document.getElementById(scriptId)?.remove();
    };
  }, [items, pathname, emitJsonLd]);

  return (
    <nav aria-label="Breadcrumb" className="mb-6">
      <ol className="flex flex-wrap items-center gap-1.5 text-xs sm:text-sm text-[var(--text-muted)]">
        <li>
          <Link
            to="/"
            className="hover:text-[var(--text-primary)] transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#2563EB] rounded-sm"
          >
            Home
          </Link>
        </li>
        {items.map((item, idx) => {
          const isLast = idx === items.length - 1;
          return (
            <li key={`${item.label}-${idx}`} className="inline-flex items-center gap-1.5">
              <ChevronRight className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              {item.to && !isLast ? (
                <Link
                  to={item.to}
                  className="hover:text-[var(--text-primary)] transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#2563EB] rounded-sm"
                >
                  {item.label}
                </Link>
              ) : (
                <span aria-current={isLast ? 'page' : undefined} className="text-[var(--text-primary)] font-medium">
                  {item.label}
                </span>
              )}
            </li>
          );
        })}
      </ol>
    </nav>
  );
}
