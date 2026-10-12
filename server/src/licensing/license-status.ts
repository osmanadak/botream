import { LICENSE_EXPIRY_WARNING_DAYS, LICENSE_TRIAL_DAYS, type LicenseStatus } from '@task1/shared';

const DAY_MS = 24 * 60 * 60 * 1000;

/** The first moment after the last valid day (YYYY-MM-DD, valid through the end of that day, UTC). */
export function validUntil(lastDay: string): number {
  return Date.parse(`${lastDay}T00:00:00Z`) + DAY_MS;
}

/** Whole days left: 0 on the last day, 1 the day before, negative once it is over. */
export function daysLeft(lastDay: string, now: Date): number {
  const days = Math.ceil((validUntil(lastDay) - now.getTime()) / DAY_MS) - 1;
  return days === 0 ? 0 : days; // no -0
}

/** True once the last valid day is over. */
export function isPast(lastDay: string, now: Date): boolean {
  return now.getTime() >= validUntil(lastDay);
}

/** Status of a license that ends on `lastDay`. */
export function licenseStatusAt(lastDay: string, now: Date): Extract<LicenseStatus, 'valid' | 'expiringSoon' | 'expired'> {
  if (isPast(lastDay, now)) return 'expired';
  return daysLeft(lastDay, now) <= LICENSE_EXPIRY_WARNING_DAYS ? 'expiringSoon' : 'valid';
}

/** The last day of the trial: the start day (UTC) plus the trial days. */
export function trialLastDay(startedAt: Date): string {
  const startDay = Date.UTC(startedAt.getUTCFullYear(), startedAt.getUTCMonth(), startedAt.getUTCDate());
  return new Date(startDay + LICENSE_TRIAL_DAYS * DAY_MS).toISOString().slice(0, 10);
}

/** Status of the trial that started at `startedAt`. */
export function trialStatusAt(startedAt: Date, now: Date): Extract<LicenseStatus, 'trial' | 'trialExpired'> {
  return isPast(trialLastDay(startedAt), now) ? 'trialExpired' : 'trial';
}
