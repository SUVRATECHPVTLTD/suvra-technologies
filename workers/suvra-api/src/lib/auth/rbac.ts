import { ApiError } from '../errors';
import type { AdminPermission, AdminRole, RuntimeConfig } from '../../types/api';

export const ROLE_PERMISSIONS: Record<AdminRole, readonly AdminPermission[]> = {
  owner: [
    'enquiries:read',
    'enquiries:triage',
    'enquiries:export',
    'pricing:read',
    'pricing:draft_write',
    'pricing:submit_review',
    'pricing:approve',
    'pricing:publish',
    'pricing:unpublish',
    'pricing:history',
    'assistant:manage',
    'cms:read',
    'cms:write',
    'cms:draft_write',
    'cms:submit_review',
    'cms:approve',
    'cms:publish',
    'cms:unpublish',
    'cms:archive',
    'cms:history',
    'cms:delete',
    'seo:draft_write',
    'seo:approve',
    'seo:publish',
    'audit:read',
    'security:inspect',
  ],
  editor: [
    'enquiries:read',
    'enquiries:triage',
    'pricing:read',
    'pricing:draft_write',
    'pricing:submit_review',
    'pricing:history',
    'cms:read',
    'cms:write',
    'cms:draft_write',
    'cms:submit_review',
    'cms:history',
    'seo:draft_write',
  ],
};

export function resolveAdminRole(email: string, config: RuntimeConfig): AdminRole {
  const normalized = email.trim().toLowerCase();

  if (config.adminOwnerEmails.includes(normalized)) {
    return 'owner';
  }

  if (config.adminEditorEmails.includes(normalized)) {
    return 'editor';
  }

  throw new ApiError(
    403,
    'FORBIDDEN',
    'Authenticated identity is not authorized for Suvra admin access.'
  );
}

export function getPermissionsForRole(role: AdminRole): readonly AdminPermission[] {
  return ROLE_PERMISSIONS[role];
}

export function hasPermission(
  permissions: readonly AdminPermission[],
  required: AdminPermission
): boolean {
  return permissions.includes(required);
}
