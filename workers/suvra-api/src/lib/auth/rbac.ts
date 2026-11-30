import { ApiError } from '../errors';
import type { AdminPermission, AdminRole, RuntimeConfig } from '../../types/api';

export const ROLE_PERMISSIONS: Record<AdminRole, readonly AdminPermission[]> = {
  owner: [
    'enquiries:read',
    'enquiries:triage',
    'enquiries:export',
    'pricing:read',
    'pricing:publish',
    'assistant:manage',
    'cms:write',
    'cms:delete',
    'audit:read',
    'security:inspect',
  ],
  editor: ['enquiries:read', 'enquiries:triage', 'pricing:read', 'cms:write'],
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
