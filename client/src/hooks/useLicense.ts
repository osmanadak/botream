import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ADMIN_ROLE_NAME, licenseBlocksRuns, type LicenseStatus } from '@task1/shared';
import { getLocale } from '@/i18n';
import { licenseService } from '@/services/licenseService';
import { useAuthStore } from '@/store/authStore';

export const licenseKeys = {
  status: ['license', 'status'] as const,
  info: ['license', 'info'] as const,
};

/** True when the signed-in user has the built-in Admin role (the license is theirs only). */
export function useIsAdminRole(): boolean {
  return useAuthStore((state) => state.user?.roles.includes(ADMIN_ROLE_NAME) ?? false);
}

/** The license status (no counts), for banners and run buttons. Checked again every 10 minutes. */
export function useLicenseStatus() {
  const signedIn = useAuthStore((state) => state.status === 'authenticated');
  return useQuery({ queryKey: licenseKeys.status, queryFn: licenseService.status, enabled: signedIn, staleTime: 5 * 60_000, refetchInterval: 10 * 60_000 });
}

/** True while runs cannot start (the license or the trial is over). */
export function useRunsBlocked(): { blocked: boolean; status: LicenseStatus | undefined; expiresAt: string | null } {
  const { data } = useLicenseStatus();
  return { blocked: data ? licenseBlocksRuns(data.status) : false, status: data?.status, expiresAt: data?.expiresAt ?? null };
}

/** The Licenses page: the license, usage and history. */
export function useLicenseInfo() {
  const isAdmin = useIsAdminRole();
  return useQuery({ queryKey: licenseKeys.info, queryFn: licenseService.info, enabled: isAdmin });
}

export function useLicenseMutations() {
  const queryClient = useQueryClient();
  return {
    check: useMutation({ mutationFn: (content: string) => licenseService.check(content) }),
    upload: useMutation({
      mutationFn: (content: string) => licenseService.upload(content),
      onSuccess: async (result) => {
        queryClient.setQueryData(licenseKeys.info, result.info);
        await queryClient.invalidateQueries({ queryKey: licenseKeys.status });
      },
    }),
  };
}

/** A license date (YYYY-MM-DD, UTC) in the app's language: "31 Dec 2027". */
export function formatLicenseDate(date: string | null): string {
  if (!date) return '–';
  return new Date(`${date}T00:00:00Z`).toLocaleDateString(getLocale(), { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
}
