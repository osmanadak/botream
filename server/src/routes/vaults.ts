import type { FastifyPluginAsync } from 'fastify';
import { z } from 'zod';
import {
  createCredentialRequestSchema,
  createVaultRequestSchema,
  replaceVaultPermissionsRequestSchema,
  testCyberArkConnectionRequestSchema,
  testCyberArkCredentialRequestSchema,
  updateVaultRequestSchema,
  type CredentialDto,
  type CyberArkTestResult,
  type VaultDto,
  type VaultPermissionDto,
} from '@botream/shared';
import { requireUser } from '../plugins/auth.js';
import type { VaultService } from '../services/vault-service.js';
import { parseOrThrow } from '../utils/errors.js';

const idParamsSchema = z.object({ id: z.coerce.number().int().positive() });

export interface VaultRoutesOptions {
  vaultService: VaultService;
}

/**
 * Vaults: vaults.manage manages vaults and their access; users who run tasks (or read every
 * vault) see the vaults granted to them and their credentials (never passwords).
 */
export const vaultRoutes: FastifyPluginAsync<VaultRoutesOptions> = async (app, { vaultService }) => {
  app.addHook('preHandler', app.requirePermission('tasks.run', 'vaults.readAll', 'vaults.manage'));
  const adminOnly = { preHandler: app.requirePermission('vaults.manage') };

  app.get('/vaults', async (request): Promise<VaultDto[]> => vaultService.list(requireUser(request)));

  app.post('/vaults', adminOnly, async (request, reply): Promise<VaultDto> => {
    const vault = await vaultService.create(parseOrThrow(createVaultRequestSchema, request.body), requireUser(request), request.ip);
    reply.status(201);
    return vault;
  });

  app.put('/vaults/:id', adminOnly, async (request): Promise<VaultDto> => {
    const { id } = parseOrThrow(idParamsSchema, request.params);
    return vaultService.update(id, parseOrThrow(updateVaultRequestSchema, request.body), requireUser(request), request.ip);
  });

  app.delete('/vaults/:id', adminOnly, async (request, reply) => {
    const { id } = parseOrThrow(idParamsSchema, request.params);
    await vaultService.delete(id, requireUser(request), request.ip);
    return reply.status(204).send();
  });

  app.get('/vaults/:id/permissions', adminOnly, async (request): Promise<VaultPermissionDto[]> => {
    return vaultService.listPermissions(parseOrThrow(idParamsSchema, request.params).id);
  });

  app.put('/vaults/:id/permissions', adminOnly, async (request): Promise<VaultPermissionDto[]> => {
    const { id } = parseOrThrow(idParamsSchema, request.params);
    const { permissions } = parseOrThrow(replaceVaultPermissionsRequestSchema, request.body);
    return vaultService.replacePermissions(id, permissions, requireUser(request), request.ip);
  });

  app.get('/vaults/:id/credentials', async (request): Promise<CredentialDto[]> => {
    return vaultService.listCredentials(parseOrThrow(idParamsSchema, request.params).id, requireUser(request));
  });

  app.post('/vaults/:id/credentials', async (request, reply): Promise<CredentialDto> => {
    const { id } = parseOrThrow(idParamsSchema, request.params);
    const credential = await vaultService.createCredential(id, parseOrThrow(createCredentialRequestSchema, request.body), requireUser(request), request.ip);
    reply.status(201);
    return credential;
  });

  // CyberArk: try a connection or a credential's lookup; the answer has the username, never the password.
  app.post('/vaults/test-connection', adminOnly, async (request): Promise<CyberArkTestResult> => {
    return vaultService.testConnection(parseOrThrow(testCyberArkConnectionRequestSchema, request.body), requireUser(request), request.ip);
  });

  app.post('/vaults/:id/credentials/test', async (request): Promise<CyberArkTestResult> => {
    const { id } = parseOrThrow(idParamsSchema, request.params);
    return vaultService.testCredential(id, parseOrThrow(testCyberArkCredentialRequestSchema, request.body), requireUser(request), request.ip);
  });
};
