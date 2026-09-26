import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { CreateUserRequest, ListUsersQuery, UpdateUserRequest } from '@task1/shared';
import { userService } from '@/services/userService';

const usersKey = ['users'] as const;

export function useUsers(query: ListUsersQuery) {
  return useQuery({
    queryKey: [...usersKey, query],
    queryFn: () => userService.list(query),
    placeholderData: keepPreviousData,
  });
}

export function useRoles() {
  return useQuery({ queryKey: ['roles'], queryFn: userService.listRoles, staleTime: Infinity });
}

export function useUserMutations() {
  const queryClient = useQueryClient();
  const invalidate = async () => {
    await queryClient.invalidateQueries({ queryKey: usersKey });
    await queryClient.invalidateQueries({ queryKey: ['roles'] }); // user counts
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
