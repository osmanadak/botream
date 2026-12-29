import { useEffect } from 'react';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { CreateUserRequest, ListUsersQuery, UpdateUserRequest } from '@botream/shared';
import { authService } from '@/services/authService';
import { userService } from '@/services/userService';
import { useAuthStore } from '@/store/authStore';

const usersKey = ['users'] as const;

export function useUsers(query: ListUsersQuery) {
  return useQuery({
    queryKey: [...usersKey, query],
    queryFn: () => userService.list(query),
    placeholderData: keepPreviousData,
  });
}

/** All roles with their permissions (users.manage). */
export function useRoles(enabled = true) {
  return useQuery({ queryKey: ['roles'], queryFn: userService.listRoles, staleTime: 60_000, enabled });
}

/** The role names: from the full role list for user managers, from GET /roles/names for everyone else. */
export function useRoleNames(): string[] {
  const canManageUsers = useAuthStore((state) => state.can('users.manage'));
  const { data: roles } = useRoles(canManageUsers);
  const { data: names } = useQuery({ queryKey: ['roles', 'names'], queryFn: userService.listRoleNames, staleTime: 60_000, enabled: !canManageUsers });
  return canManageUsers ? (roles ?? []).map((role) => role.name) : (names ?? []);
}

/**
 * Reloads the signed-in user's roles and permissions after users or roles changed, so the menu and
 * buttons follow at once (the server applies the change immediately too).
 */
export async function refreshCurrentUser(): Promise<void> {
  try {
    const user = await authService.me();
    useAuthStore.setState({ user });
  } catch {
    // Keep the current session; the next sign-in or page load brings the new permissions.
  }
}

/** How often the permissions are checked again while the app is open, and at most how often on focus. */
const PERMISSIONS_REFRESH_MS = 5 * 60_000;
const FOCUS_REFRESH_MIN_MS = 15_000;

/**
 * Keeps the signed-in user's roles and permissions current while the app stays open: when an
 * administrator changes them, the menu and pages follow when the user comes back to the tab (and
 * every few minutes), without signing in again or reloading.
 */
export function usePermissionsRefresh(): void {
  const signedIn = useAuthStore((state) => state.status === 'authenticated');
  useEffect(() => {
    if (!signedIn) return;
    let last = 0;
    const refresh = (minimumGap: number) => {
      if (Date.now() - last < minimumGap) return;
      last = Date.now();
      void refreshCurrentUser();
    };
    const onFocus = () => refresh(FOCUS_REFRESH_MIN_MS);
    const onVisible = () => {
      if (document.visibilityState === 'visible') onFocus();
    };
    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', onVisible);
    const timer = window.setInterval(() => refresh(0), PERMISSIONS_REFRESH_MS);
    return () => {
      window.removeEventListener('focus', onFocus);
      document.removeEventListener('visibilitychange', onVisible);
      window.clearInterval(timer);
    };
  }, [signedIn]);
}

export function useUserMutations() {
  const queryClient = useQueryClient();
  const invalidate = async () => {
    await queryClient.invalidateQueries({ queryKey: usersKey });
    await queryClient.invalidateQueries({ queryKey: ['roles'] }); // user counts
    await refreshCurrentUser();
  };

  return {
    create: useMutation({
      mutationFn: (request: CreateUserRequest) => userService.create(request),
      onSuccess: invalidate,
    }),
    update: useMutation({
      mutationFn: ({ id, request }: { id: number; request: UpdateUserRequest }) => userService.update(id, request),
      onSuccess: invalidate,
    }),
    deactivate: useMutation({
      mutationFn: (id: number) => userService.deactivate(id),
      onSuccess: invalidate,
    }),
  };
}
