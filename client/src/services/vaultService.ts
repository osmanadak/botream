import {
  credentialDtoSchema,
  credentialListSchema,
  cyberArkTestResultSchema,
  vaultDtoSchema,
  vaultListSchema,
  vaultPermissionListSchema,
  type CreateCredentialRequest,
  type CreateVaultRequest,
  type CredentialDto,
  type CyberArkTestResult,
  type ReplaceVaultPermissionsRequest,
  type TestCyberArkConnectionRequest,
  type TestCyberArkCredentialRequest,
  type UpdateCredentialRequest,
  type UpdateVaultRequest,
  type VaultDto,
  type VaultPermissionDto,
} from '@botream/shared';
import { httpClient } from './httpClient';

export const vaultService = {
  async list(): Promise<VaultDto[]> {
    const { data } = await httpClient.get<unknown>('/vaults');
    return vaultListSchema.parse(data);
  },
  async create(request: CreateVaultRequest): Promise<VaultDto> {
    const { data } = await httpClient.post<unknown>('/vaults', request);
    return vaultDtoSchema.parse(data);
  },
  async update(id: number, request: UpdateVaultRequest): Promise<VaultDto> {
    const { data } = await httpClient.put<unknown>(`/vaults/${id}`, request);
    return vaultDtoSchema.parse(data);
  },
  async remove(id: number): Promise<void> {
    await httpClient.delete(`/vaults/${id}`);
  },
  async listPermissions(id: number): Promise<VaultPermissionDto[]> {
    const { data } = await httpClient.get<unknown>(`/vaults/${id}/permissions`);
    return vaultPermissionListSchema.parse(data);
  },
  async replacePermissions(id: number, request: ReplaceVaultPermissionsRequest): Promise<VaultPermissionDto[]> {
    const { data } = await httpClient.put<unknown>(`/vaults/${id}/permissions`, request);
    return vaultPermissionListSchema.parse(data);
  },
  async listCredentials(vaultId: number): Promise<CredentialDto[]> {
    const { data } = await httpClient.get<unknown>(`/vaults/${vaultId}/credentials`);
    return credentialListSchema.parse(data);
  },
  async createCredential(vaultId: number, request: CreateCredentialRequest): Promise<CredentialDto> {
    const { data } = await httpClient.post<unknown>(`/vaults/${vaultId}/credentials`, request);
    return credentialDtoSchema.parse(data);
  },
  async updateCredential(id: number, request: UpdateCredentialRequest): Promise<CredentialDto> {
    const { data } = await httpClient.put<unknown>(`/credentials/${id}`, request);
    return credentialDtoSchema.parse(data);
  },
  async removeCredential(id: number): Promise<void> {
    await httpClient.delete(`/credentials/${id}`);
  },
  /** Tries a CyberArk connection with a test lookup (answers with the username only). */
  async testCyberArkConnection(request: TestCyberArkConnectionRequest): Promise<CyberArkTestResult> {
    const { data } = await httpClient.post<unknown>('/vaults/test-connection', request);
    return cyberArkTestResultSchema.parse(data);
  },
  /** Tries a credential's lookup in its CyberArk vault (answers with the username only). */
  async testCyberArkCredential(vaultId: number, request: TestCyberArkCredentialRequest): Promise<CyberArkTestResult> {
    const { data } = await httpClient.post<unknown>(`/vaults/${vaultId}/credentials/test`, request);
    return cyberArkTestResultSchema.parse(data);
  },
};
