import type { PublicSafeMediaProjection } from '../../db/types';

export type CmsMediaValidationStage = 'draft' | 'approve' | 'publish';

export type CmsMediaBindingValidationOutcome =
  | {
      ok: true;
    }
  | {
      ok: false;
      code: 'PRECONDITION_FAILED';
      message: string;
    };

export async function validateMediaAssetForCmsBinding(
  d1: D1Database,
  params: {
    mediaAssetId: string | null | undefined;
    stage: CmsMediaValidationStage;
    nowIso: string;
  }
): Promise<
  | { ok: true }
  | { ok: false; code: 'PRECONDITION_FAILED'; message: string }
> {
  if (!params.mediaAssetId) {
    return { ok: true };
  }

  const asset = await d1
    .prepare(
      `SELECT
         id, bucket_scope, lifecycle_status, validation_status, screening_status,
         is_client_authorized_project, client_authorization_id
       FROM media_assets
       WHERE id = ?
       LIMIT 1`
    )
    .bind(params.mediaAssetId)
    .first<{
      id: string;
      bucket_scope: string;
      lifecycle_status: string;
      validation_status: string;
      screening_status: string;
      is_client_authorized_project: number;
      client_authorization_id: string | null;
    }>();

  if (!asset) {
    return {
      ok: false,
      code: 'PRECONDITION_FAILED',
      message: 'Referenced media asset was not found.',
    };
  }

  if (asset.bucket_scope !== 'public_cms') {
    return {
      ok: false,
      code: 'PRECONDITION_FAILED',
      message: 'Private attachment assets cannot be linked to public CMS content.',
    };
  }

  if (asset.validation_status !== 'passed') {
    return {
      ok: false,
      code: 'PRECONDITION_FAILED',
      message: 'Linked media asset must pass binary validation.',
    };
  }

  if (
    asset.screening_status !== 'passed_synthetic_local' &&
    asset.screening_status !== 'passed_external'
  ) {
    return {
      ok: false,
      code: 'PRECONDITION_FAILED',
      message: 'Linked media asset must clear malware screening.',
    };
  }

  if (
    asset.lifecycle_status === 'quarantined' ||
    asset.lifecycle_status === 'rejected' ||
    asset.lifecycle_status === 'withdrawn' ||
    asset.lifecycle_status === 'delete_pending' ||
    asset.lifecycle_status === 'deleted'
  ) {
    return {
      ok: false,
      code: 'PRECONDITION_FAILED',
      message: `Media asset in lifecycle status '${asset.lifecycle_status}' cannot be used in CMS revisions.`,
    };
  }

  if (
    (params.stage === 'approve' || params.stage === 'publish') &&
    asset.lifecycle_status !== 'approved'
  ) {
    return {
      ok: false,
      code: 'PRECONDITION_FAILED',
      message: 'Attached media asset must be Owner-approved before CMS revision approval or publication.',
    };
  }

  if (asset.is_client_authorized_project === 1) {
    if (!asset.client_authorization_id) {
      return {
        ok: false,
        code: 'PRECONDITION_FAILED',
        message: 'Client-project media asset requires an active verified client authorization.',
      };
    }

    const auth = await d1
      .prepare(
        `SELECT verification_status, expires_at
         FROM client_authorizations
         WHERE id = ?
         LIMIT 1`
      )
      .bind(asset.client_authorization_id)
      .first<{ verification_status: string; expires_at: string | null }>();

    if (
      !auth ||
      auth.verification_status !== 'verified' ||
      (auth.expires_at && auth.expires_at <= params.nowIso)
    ) {
      return {
        ok: false,
        code: 'PRECONDITION_FAILED',
        message: 'Linked media asset client authorization is revoked, unverified, or expired.',
      };
    }
  }

  return { ok: true };
}

export function buildPublicMediaProjection(row: {
  mediaId: string | null;
  mediaBucketScope: string | null;
  mediaLifecycleStatus: string | null;
  mediaValidationStatus: string | null;
  mediaScreeningStatus: string | null;
  mediaSniffedMimeType: string | null;
  mediaWidth: number | null;
  mediaHeight: number | null;
  mediaAltText: string | null;
  mediaCaption: string | null;
  mediaIsClientAuthorizedProject: number | null;
  mediaClientAuthStatus: string | null;
  mediaClientAuthExpiresAt: string | null;
}, nowIso: string): PublicSafeMediaProjection | null {
  if (
    !row.mediaId ||
    row.mediaBucketScope !== 'public_cms' ||
    row.mediaLifecycleStatus !== 'approved' ||
    row.mediaValidationStatus !== 'passed' ||
    (row.mediaScreeningStatus !== 'passed_synthetic_local' &&
      row.mediaScreeningStatus !== 'passed_external')
  ) {
    return null;
  }

  if (row.mediaIsClientAuthorizedProject === 1) {
    if (
      row.mediaClientAuthStatus !== 'verified' ||
      (row.mediaClientAuthExpiresAt && row.mediaClientAuthExpiresAt <= nowIso)
    ) {
      return null;
    }
  }

  return {
    assetId: row.mediaId,
    url: `/api/media/${row.mediaId}`,
    mimeType: row.mediaSniffedMimeType ?? 'image/png',
    width: row.mediaWidth ?? null,
    height: row.mediaHeight ?? null,
    altText: row.mediaAltText ?? null,
    caption: row.mediaCaption ?? null,
  };
}
