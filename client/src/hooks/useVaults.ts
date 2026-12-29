import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type {
  CreateCredentialRequest,
  CreateVaultRequest,
  ReplaceVaultPermissionsRequest,
  TestCyberArkConnectionRequest,
  TestCyberArkCredentialRequest,
  UpdateCredentialRequest,
  UpdateVaultRequest,
} from '@botream/shared';
import { vaultService } from '@/services/vaultService';

export const vaultKeys = {
  all: ['vaults'] as const,
  list: ['vaults', 'list'] as const,
  credentials: (vaultId: number) => ['vaults', 'credentials', vaultId] as const,
  permissions: (vaultId: number) => ['vaults', 'permissions', vaultId] as const,
};

export function useVaults(enabled = true) {
  return useQuery({ queryKey: vaultKeys.list, queryFn: vaultService.list, enabled });
}

export function useVaultCredentials(vaultId: number | undefined) {
  return useQuery({
    queryKey: vaultKeys.credentials(vaultId ?? 0),
    queryFn: () => vaultService.listCredentials(vaultId!),
    enabled: vaultId !== undefined,
  });
}

export function useVaultPermissions(vaultId: number | undefined) {
  return useQuery({
    queryKey: vaultKeys.permissions(vaultId ?? 0),
    queryFn: () => vaultService.listPermissions(vaultId!),
    enabled: vaultId !== undefined,
  });
}

/** Every change refreshes all vault data (lists are small). */
export function useVaultMutations() {
  const queryClient = useQueryClient();
  const refresh = () => queryClient.invalidateQueries({ queryKey: vaultKeys.all });
  return {
    create: useMutation({ mutationFn: (request: CreateVaultRequest) => vaultService.create(request), onSuccess: refresh }),
    update: useMutation({
      mutationFn: ({ id, request }: { id: number; request: UpdateVaultRequest }) => vaultService.update(id, request),
      onSuccess: refresh,
    }),
    remove: useMutation({ mutationFn: (id: number) => vaultService.remove(id), onSuccess: refresh }),
    replacePermissions: useMutation({
      mutationFn: ({ id, request }: { id: number; request: ReplaceVaultPermissionsRequest }) => vaultService.replacePermissions(id, request),
      onSuccess: refresh,
    }),
    createCredential: useMutation({
      mutationFn: ({ vaultId, request }: { vaultId: number; request: CreateCredentialRequest }) => vaultService.createCredential(vaultId, request),
      onSuccess: refresh,
    }),
    updateCredential: useMutation({
      mutationFn: ({ id, request }: { id: number; request: UpdateCredentialRequest }) => vaultService.updateCredential(id, request),
      onSuccess: refresh,
    }),
    removeCredential: useMutation({ mutationFn: (id: number) => vaultService.removeCredential(id), onSuccess: refresh }),
    testConnection: useMutation({ mutationFn: (request: TestCyberArkConnectionRequest) => vaultService.testCyberArkConnection(request) }),
    testCredential: useMutation({
      mutationFn: ({ vaultId, request }: { vaultId: number; request: TestCyberArkCredentialRequest }) => vaultService.testCyberArkCredential(vaultId, request),
    }),
  };
}
