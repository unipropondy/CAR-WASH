import { apiFetch } from './apiConfig';
import {
  GroupScreenPermissionRow,
  PermissionMap,
  ScreenItem,
} from '../types/permission.types';

export async function fetchAllScreens(): Promise<ScreenItem[]> {
  const res = await apiFetch('/api/permissions/screens');
  const json = await res.json();
  if (!res.ok || !json.success) {
    throw new Error(json.message || 'Failed to fetch screens');
  }
  return json.data || [];
}

export async function fetchGroupPermissions(
  userGroupId: string
): Promise<GroupScreenPermissionRow[]> {
  const res = await apiFetch(`/api/permissions/group/${userGroupId}`);
  const json = await res.json();
  if (!res.ok || !json.success) {
    throw new Error(json.message || 'Failed to fetch group permissions');
  }
  return json.data || [];
}

export async function saveGroupPermissions(
  userGroupId: string,
  permissions: Array<{
    screenId: string;
    canView: boolean;
    canAdd: boolean;
    canEdit: boolean;
    canDelete: boolean;
    canPrint: boolean;
    canApprove: boolean;
  }>
): Promise<void> {
  const res = await apiFetch(`/api/permissions/group/${userGroupId}`, {
    method: 'PUT',
    headers: {
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ permissions }),
  });
  const json = await res.json();
  if (!res.ok || !json.success) {
    throw new Error(json.message || 'Failed to save group permissions');
  }
}

export async function fetchMyPermissions(): Promise<PermissionMap> {
  const res = await apiFetch('/api/permissions/my');
  const json = await res.json();
  if (!res.ok || !json.success) {
    throw new Error(json.message || 'Failed to fetch user permissions');
  }
  return json.data || {};
}
