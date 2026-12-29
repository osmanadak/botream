import { useEffect } from 'react';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { MONITOR_EVENTS, type ListAuditLogsQuery, type SaveAgentGroupRequest, type SaveRoleRequest, type UpdateAgentAccessRequest, type UpdateAgentRequest, type UpdateRoleRequest } from '@botream/shared';
import { adminService } from '@/services/adminService';
import { getMonitorSocket } from '@/services/monitorSocket';
import { refreshCurrentUser } from './useUsers';

export const adminKeys = {
  settings: ['admin', 'settings'] as const,
  audit: (query: ListAuditLogsQuery) => ['admin', 'audit', query] as const,
  auditFacets: ['admin', 'audit', 'facets'] as const,
  agents: ['admin', 'agents'] as const,
  agentGroups: ['agent-groups'] as const,
  health: ['admin', 'health'] as const,
};

export function useSettings() {
  return useQuery({ queryKey: adminKeys.settings, queryFn: adminService.settings });
}

export function useSettingsMutations() {
  const queryClient = useQueryClient();
  return {
    save: useMutation({
      mutationFn: (values: Record<string, boolean | number | string>) => adminService.saveSettings(values),
      onSuccess: (settings) => queryClient.setQueryData(adminKeys.settings, settings),
    }),
    testEmail: useMutation({ mutationFn: (to: string) => adminService.sendTestEmail(to) }),
    testDirectory: useMutation({ mutationFn: ({ username, password }: { username: string; password: string }) => adminService.testDirectory(username, password) }),
    runRetention: useMutation({ mutationFn: adminService.runRetention }),
  };
}

export function useAuditLogs(query: ListAuditLogsQuery) {
  return useQuery({ queryKey: adminKeys.audit(query), queryFn: () => adminService.auditLogs(query), placeholderData: keepPreviousData });
}

export function useAuditFacets() {
  return useQuery({ queryKey: adminKeys.auditFacets, queryFn: adminService.auditFacets });
}

export function useRoleMutations() {
  const queryClient = useQueryClient();
  const invalidate = async () => {
    await queryClient.invalidateQueries({ queryKey: ['roles'] });
    await queryClient.invalidateQueries({ queryKey: ['users'] }); // role names and permissions shown with users
    await refreshCurrentUser();
  };
  return {
    create: useMutation({ mutationFn: (request: SaveRoleRequest) => adminService.createRole(request), onSuccess: invalidate }),
    update: useMutation({
      mutationFn: ({ id, request }: { id: number; request: UpdateRoleRequest }) => adminService.updateRole(id, request),
      onSuccess: invalidate,
    }),
    remove: useMutation({ mutationFn: (id: number) => adminService.deleteRole(id), onSuccess: invalidate }),
  };
}

/** All agents for administration, refreshed live when agents connect, disconnect or change. */
export function useAdminAgents() {
  const queryClient = useQueryClient();
  useEffect(() => {
    const socket = getMonitorSocket();
    const refresh = () => void queryClient.invalidateQueries({ queryKey: adminKeys.agents });
    socket.on(MONITOR_EVENTS.agents, refresh);
    return () => {
      socket.off(MONITOR_EVENTS.agents, refresh);
    };
  }, [queryClient]);
  return useQuery({ queryKey: adminKeys.agents, queryFn: adminService.agents });
}

export function useAgentMutations() {
  const queryClient = useQueryClient();
  const invalidate = async () => {
    await queryClient.invalidateQueries({ queryKey: adminKeys.agents });
    await queryClient.invalidateQueries({ queryKey: ['agents'] });
    await queryClient.invalidateQueries({ queryKey: adminKeys.agentGroups });
  };
  return {
    update: useMutation({
      mutationFn: ({ id, request }: { id: number; request: UpdateAgentRequest }) => adminService.updateAgent(id, request),
      onSuccess: invalidate,
    }),
    wake: useMutation({ mutationFn: (id: number) => adminService.wakeAgent(id) }),
    access: useMutation({
      mutationFn: ({ id, request }: { id: number; request: UpdateAgentAccessRequest }) => adminService.updateAgentAccess(id, request),
      onSuccess: invalidate,
    }),
    resetIdentity: useMutation({ mutationFn: (id: number) => adminService.resetAgentIdentity(id), onSuccess: invalidate }),
  };
}

/** Active users, for choosing a workstation agent's owner (agent managers). */
export function useAgentOwners(enabled: boolean) {
  return useQuery({ queryKey: [...adminKeys.agents, 'owners'], queryFn: adminService.agentOwners, enabled });
}

export function useAgentGroups(enabled = true) {
  return useQuery({ queryKey: adminKeys.agentGroups, queryFn: adminService.agentGroups, enabled });
}

export function useAgentGroupMutations() {
  const queryClient = useQueryClient();
  const invalidate = async () => {
    await queryClient.invalidateQueries({ queryKey: adminKeys.agentGroups });
    await queryClient.invalidateQueries({ queryKey: adminKeys.agents });
  };
  return {
    create: useMutation({ mutationFn: (request: SaveAgentGroupRequest) => adminService.createAgentGroup(request), onSuccess: invalidate }),
    update: useMutation({
      mutationFn: ({ id, request }: { id: number; request: SaveAgentGroupRequest }) => adminService.updateAgentGroup(id, request),
      onSuccess: invalidate,
    }),
    remove: useMutation({ mutationFn: (id: number) => adminService.deleteAgentGroup(id), onSuccess: invalidate }),
  };
}

export function useSystemHealth() {
  return useQuery({ queryKey: adminKeys.health, queryFn: adminService.health, refetchInterval: 10_000 });
}
