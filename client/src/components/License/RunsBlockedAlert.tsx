import { Alert } from 'antd';
import { t } from '@/i18n';
import { formatLicenseDate, useRunsBlocked } from '@/hooks/useLicense';

/** Where runs are started (Run dialog, schedules, triggers): why they cannot start while the license is over. */
export function RunsBlockedAlert({ className }: { className?: string }) {
  const { blocked, status, expiresAt } = useRunsBlocked();
  if (!blocked) return null;
  const date = formatLicenseDate(expiresAt);
  return (
    <Alert
      className={className}
      type="error"
      showIcon
      message={status === 'trialExpired' ? t('The Botream trial expired on {date}', { date }) : t('The Botream license expired on {date}', { date })}
      description={t('Tasks cannot run until an administrator uploads a new license under Administration → Licenses. Schedules and triggers record the refused runs.')}
    />
  );
}
