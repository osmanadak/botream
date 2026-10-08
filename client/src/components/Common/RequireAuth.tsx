import type { ReactNode } from 'react';
import { Navigate, useLocation } from 'react-router-dom';
import { Result } from 'antd';
import type { RoleName } from '@task1/shared';
import { t } from '@/i18n';
import { useAuthStore } from '@/store/authStore';

interface RequireAuthProps {
  children: ReactNode;
  /** When set, the user must have one of these roles. */
  roles?: RoleName[];
}

export function RequireAuth({ children, roles }: RequireAuthProps) {
  const status = useAuthStore((state) => state.status);
  const role = useAuthStore((state) => state.user?.role);
  const location = useLocation();

  if (status !== 'authenticated') {
    return <Navigate to="/login" replace state={{ from: location.pathname }} />;
  }
  if (roles && (!role || !roles.includes(role))) {
    return <Result status="403" title={t('Access denied')} subTitle={t('You do not have permission to view this page.')} />;
  }
  return <>{children}</>;
}
