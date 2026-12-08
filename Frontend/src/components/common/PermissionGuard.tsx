import React from 'react';
import { useAuthStore } from '../../features/auth/store/authStore';
import { PermissionAction } from '../../types/permission.types';

interface PermissionGuardProps {
  screenCode: string;
  action?: PermissionAction;
  fallback?: React.ReactNode;
  children: React.ReactNode;
}

export const PermissionGuard: React.FC<PermissionGuardProps> = ({
  screenCode,
  action = 'canView',
  fallback = null,
  children,
}) => {
  const hasPermission = useAuthStore((state) => state.hasPermission);
  if (!hasPermission(screenCode, action)) {
    return <>{fallback}</>;
  }
  return <>{children}</>;
};
