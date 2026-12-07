import { ADMIN_BRAND_ASSETS, ADMIN_SITE_CONFIG } from '../config/site';

interface BrandSymbolProps {
  theme: 'light' | 'dark';
  size?: number;
  className?: string;
}

export function BrandSymbol({ theme, size = 32, className = '' }: BrandSymbolProps) {
  const src =
    theme === 'dark' ? ADMIN_BRAND_ASSETS.symbolDarkBg : ADMIN_BRAND_ASSETS.symbolLightBg;
  return (
    <img
      src={src}
      alt={ADMIN_SITE_CONFIG.companyName}
      width={size}
      height={size}
      className={`shrink-0 rounded-md object-contain ${className}`.trim()}
    />
  );
}

interface BrandHorizontalLockupProps {
  theme: 'light' | 'dark';
  height?: number;
  className?: string;
}

export function BrandHorizontalLockup({
  theme,
  height = 36,
  className = '',
}: BrandHorizontalLockupProps) {
  const src =
    theme === 'dark' ? ADMIN_BRAND_ASSETS.horizontalDarkBg : ADMIN_BRAND_ASSETS.horizontalLightBg;
  return (
    <img
      src={src}
      alt={ADMIN_SITE_CONFIG.companyName}
      style={{ height: `${height}px` }}
      className={`w-auto object-contain ${className}`.trim()}
    />
  );
}
