export type PermissionAction =
  | 'canView'
  | 'canAdd'
  | 'canEdit'
  | 'canDelete'
  | 'canPrint'
  | 'canApprove';

export interface ScreenPermission {
  canView: boolean;
  canAdd: boolean;
  canEdit: boolean;
  canDelete: boolean;
  canPrint: boolean;
  canApprove: boolean;
}

export type PermissionMap = Record<string, ScreenPermission>;

export interface ScreenItem {
  screenId: string;
  screenCode: string;
  screenName: string;
  moduleName: string;
  parentScreenId: string | null;
  routePath: string | null;
  displayOrder: number;
  isActive: boolean;
}

export interface GroupScreenPermissionRow {
  screenId: string;
  screenCode: string;
  screenName: string;
  moduleName: string;
  parentScreenId: string | null;
  routePath: string | null;
  displayOrder: number;
  canView: boolean;
  canAdd: boolean;
  canEdit: boolean;
  canDelete: boolean;
  canPrint: boolean;
  canApprove: boolean;
}
