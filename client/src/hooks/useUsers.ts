import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { CreateUserRequest, ListUsersQuery, UpdateUserRequest } from '@task1/shared';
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
