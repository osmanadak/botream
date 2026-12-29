import type { ReactNode } from 'react';
import { Navigate, useLocation } from 'react-router-dom';
import { Result } from 'antd';
import type { Permission } from '@botream/shared';
import { t } from '@/i18n';
import { useAuthStore } from '@/store/authStore';

interface RequireAuthProps {
  children: ReactNode;
  /** When set, the user must have at least one of these permissions. */
  permissions?: Permission[];
}

export function RequireAuth({ children, permissions }: RequireAuthProps) {
  const status = useAuthStore((state) => state.status);
  const allowed = useAuthStore((state) => !permissions || state.can(...permissions));
  const location = useLocation();

  if (status !== 'authenticated') {
    return <Navigate to="/login" replace state={{ from: location.pathname }} />;
  }
  if (!allowed) {
    return <Result status="403" title={t('Access denied')} subTitle={t('You do not have permission to view this page.')} />;
  }
  return <>{children}</>;
}
