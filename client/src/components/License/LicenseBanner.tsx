import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Alert, Button } from 'antd';
import type { LicenseStatusDto } from '@task1/shared';
import { t } from '@/i18n';
import { formatLicenseDate, useIsAdminRole, useLicenseStatus } from '@/hooks/useLicense';

/** "12 days left", "1 day left", "last day". */
export function daysLeftText(daysLeft: number | null): string {
  if (daysLeft === null) return '';
  if (daysLeft <= 0) return t('last day');
  return daysLeft === 1 ? t('1 day left') : t('{count} days left', { count: daysLeft });
}

function bannerOf(status: LicenseStatusDto): { type: 'info' | 'warning' | 'error'; text: string } | null {
  const date = formatLicenseDate(status.expiresAt);
  switch (status.status) {
    case 'trial':
      return { type: 'info', text: t('Botream runs as a trial until {date} ({left}). Upload a license to keep running tasks after that.', { date, left: daysLeftText(status.daysLeft) }) };
    case 'trialExpired':
      return { type: 'error', text: t('The Botream trial expired on {date}: tasks cannot run. Upload a license to run them again.', { date }) };
    case 'expiringSoon':
      return { type: 'warning', text: t('The Botream license expires on {date} ({left}). Upload the new license before then so tasks keep running.', { date, left: daysLeftText(status.daysLeft) }) };
    case 'expired':
      return { type: 'error', text: t('The Botream license expired on {date}: tasks cannot run. Upload a new license to run them again.', { date }) };
    default:
      return null;
  }
}

/** Top of the app, for members of the Admin role: the trial, a license about to expire, or one that has expired. */
export function LicenseBanner() {
  const isAdmin = useIsAdminRole();
  const { data } = useLicenseStatus();
  const navigate = useNavigate();
  const [dismissed, setDismissed] = useState<string | null>(null);
  if (!isAdmin || !data) return null;
  const banner = bannerOf(data);
  if (!banner) return null;
  // Reminders can be hidden until the next visit; an expired license cannot.
  const key = `${data.status}:${data.expiresAt ?? ''}`;
  const closable = banner.type !== 'error';
  if (closable && dismissed === key) return null;
  return (
    <Alert
      banner
      type={banner.type}
      showIcon
      message={banner.text}
      closable={closable}
      onClose={() => setDismissed(key)}
      action={
        <Button size="small" type={banner.type === 'error' ? 'primary' : 'default'} onClick={() => navigate('/admin/licenses')}>
          {t('Licenses')}
        </Button>
      }
    />
  );
}
