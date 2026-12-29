import {
  directoryTestResultSchema,
  type DirectoryTestResult,
  adminAgentDtoSchema,
  adminAgentListSchema,
  agentInstallerInfoSchema,
  agentRegistrationTokenSchema,
  agentGroupDtoSchema,
  agentGroupListSchema,
  auditFacetsSchema,
  paginatedAuditLogsSchema,
  retentionResultSchema,
  roleDtoSchema,
  settingListSchema,
  systemHealthSchema,
  type AdminAgentDto,
  type AgentGroupDto,
  type AgentInstallerInfoDto,
  type AuditFacets,
  type ListAuditLogsQuery,
  type PaginatedAuditLogs,
  type RetentionResult,
  type RoleDto,
  type SaveAgentGroupRequest,
  type SaveRoleRequest,
  type SettingDto,
  type SystemHealth,
  type UpdateAgentAccessRequest,
  type UpdateAgentRequest,
  type UpdateRoleRequest,
} from '@botream/shared';
import { httpClient } from './httpClient';

/** Administration API: settings, audit log, roles, agents, agent groups and system health. */
export const adminService = {
  async settings(): Promise<SettingDto[]> {
    const { data } = await httpClient.get<unknown>('/settings');
    return settingListSchema.parse(data);
  },
  async saveSettings(values: Record<string, boolean | number | string>): Promise<SettingDto[]> {
    const { data } = await httpClient.put<unknown>('/settings', { values });
    return settingListSchema.parse(data);
  },
  async sendTestEmail(to: string): Promise<void> {
    await httpClient.post('/settings/mail/test', { to });
  },
  /** Tries an account with the saved directory settings; nothing is created. */
  async testDirectory(username: string, password: string): Promise<DirectoryTestResult> {
    const { data } = await httpClient.post<unknown>('/settings/directory/test', { username, password });
    return directoryTestResultSchema.parse(data);
  },
  async runRetention(): Promise<RetentionResult> {
    const { data } = await httpClient.post<unknown>('/settings/retention/run');
    return retentionResultSchema.parse(data);
  },

  async auditLogs(query: ListAuditLogsQuery): Promise<PaginatedAuditLogs> {
    const { data } = await httpClient.get<unknown>('/audit-logs', { params: query });
    return paginatedAuditLogsSchema.parse(data);
  },
  async auditFacets(): Promise<AuditFacets> {
    const { data } = await httpClient.get<unknown>('/audit-logs/facets');
    return auditFacetsSchema.parse(data);
  },

  async createRole(request: SaveRoleRequest): Promise<RoleDto> {
    const { data } = await httpClient.post<unknown>('/roles', request);
    return roleDtoSchema.parse(data);
  },
  /** The Admin role (isSystem) only takes description and directoryGroups. */
  async updateRole(id: number, request: UpdateRoleRequest): Promise<RoleDto> {
    const { data } = await httpClient.put<unknown>(`/roles/${id}`, request);
    return roleDtoSchema.parse(data);
  },
  /** Refused (409) for the Admin role and for a role that users still have. */
  async deleteRole(id: number): Promise<void> {
    await httpClient.delete(`/roles/${id}`);
  },

  async agents(): Promise<AdminAgentDto[]> {
    const { data } = await httpClient.get<unknown>('/admin/agents');
    return adminAgentListSchema.parse(data);
  },
  /** Audited on the server: only fetched when an administrator asks to see it. */
  async agentRegistrationToken(): Promise<string | null> {
    const { data } = await httpClient.get<unknown>('/admin/agents/registration-token');
    return agentRegistrationTokenSchema.parse(data).token;
  },
  async agentInstaller(): Promise<AgentInstallerInfoDto['installer']> {
    const { data } = await httpClient.get<unknown>('/admin/agents/installer');
    return agentInstallerInfoSchema.parse(data).installer;
  },
  /** A newer agent MSI, sent as the request body with its build signature (the .sig next to it); answers the installer now offered. */
  async uploadAgentInstaller(file: File, signature: string): Promise<AgentInstallerInfoDto['installer']> {
    const { data } = await httpClient.put<unknown>('/admin/agents/installer', file, {
      params: { fileName: file.name },
      headers: { 'Content-Type': 'application/octet-stream', 'X-Botream-Signature': signature.trim() },
      timeout: 10 * 60 * 1000,
    });
    return agentInstallerInfoSchema.parse(data).installer;
  },
  async updateAgent(id: number, request: UpdateAgentRequest): Promise<AdminAgentDto> {
    const { data } = await httpClient.put<unknown>(`/admin/agents/${id}`, request);
    return adminAgentDtoSchema.parse(data);
  },

  /** A workstation's owner, and for robots whether people who edit tasks may capture on it. */
  async updateAgentAccess(id: number, request: UpdateAgentAccessRequest): Promise<AdminAgentDto> {
    const { data } = await httpClient.put<unknown>(`/admin/agents/${id}/access`, request);
    return adminAgentDtoSchema.parse(data);
  },

  /** Clears the agent's own secret: its next connection is trusted and gets a new one. */
  async resetAgentIdentity(id: number): Promise<AdminAgentDto> {
    const { data } = await httpClient.post<unknown>(`/admin/agents/${id}/reset-identity`);
    return adminAgentDtoSchema.parse(data);
  },

  /** Active users, for choosing a workstation's owner. */
  async agentOwners(): Promise<{ id: number; username: string; name: string | null }[]> {
    const { data } = await httpClient.get<{ id: number; username: string; name: string | null }[]>('/admin/agents/owners');
    return data;
  },

  /** Wake-on-LAN for an offline agent's machine: `relays` online agents of its network passed it on. */
  async wakeAgent(id: number): Promise<{ sent: boolean; relays: number }> {
    const { data } = await httpClient.post<{ sent: boolean; relays: number }>(`/admin/agents/${id}/wake`);
    return data;
  },

  async agentGroups(): Promise<AgentGroupDto[]> {
    const { data } = await httpClient.get<unknown>('/agent-groups');
    return agentGroupListSchema.parse(data);
  },
  async createAgentGroup(request: SaveAgentGroupRequest): Promise<AgentGroupDto> {
    const { data } = await httpClient.post<unknown>('/agent-groups', request);
    return agentGroupDtoSchema.parse(data);
  },
  async updateAgentGroup(id: number, request: SaveAgentGroupRequest): Promise<AgentGroupDto> {
    const { data } = await httpClient.put<unknown>(`/agent-groups/${id}`, request);
    return agentGroupDtoSchema.parse(data);
  },
  async deleteAgentGroup(id: number): Promise<void> {
    await httpClient.delete(`/agent-groups/${id}`);
  },

  /** A 503 still carries the health report (the database is down). */
  async health(): Promise<SystemHealth> {
    const { data } = await httpClient.get<unknown>('/system/health/details', { validateStatus: (status) => status === 200 || status === 503 });
    return systemHealthSchema.parse(data);
  },
};
