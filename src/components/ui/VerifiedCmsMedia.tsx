import { useEffect, useState } from 'react';
import { suvraApi } from '../../services/apiClient';
import type { PublicSafeMediaProjection } from '../../types/cms';

export interface VerifiedCmsMediaProps {
  media?: PublicSafeMediaProjection | null;
  fallbackAlt: string;
  className?: string;
  imgClassName?: string;
  showCaption?: boolean;
  aspectClassName?: string;
  onLoadError?: () => void;
}

export function VerifiedCmsMedia({
  media,
  fallbackAlt,
  className = '',
  imgClassName = 'w-full h-full object-cover',
  showCaption = false,
  aspectClassName = '',
  onLoadError,
}: VerifiedCmsMediaProps) {
  const [loadFailed, setLoadFailed] = useState(false);

  const resolvedUrl = suvraApi.resolvePublicMediaUrl(media?.url);

  useEffect(() => {
    setLoadFailed(false);
  }, [resolvedUrl]);

  if (!suvraApi.isMediaApiEnabled() || !media || !resolvedUrl || loadFailed) {
    return null;
  }

  return (
    <figure className={className}>
      <div className={`overflow-hidden ${aspectClassName}`}>
        <img
          src={resolvedUrl}
          alt={media.altText?.trim() || fallbackAlt}
          width={media.width ?? undefined}
          height={media.height ?? undefined}
          loading="lazy"
          decoding="async"
          onError={() => {
            setLoadFailed(true);
            onLoadError?.();
          }}
          className={imgClassName}
        />
      </div>
      {showCaption && media.caption && (
        <figcaption className="mt-2 font-mono text-xs text-[var(--text-muted)]">
          {media.caption}
        </figcaption>
      )}
    </figure>
  );
}
