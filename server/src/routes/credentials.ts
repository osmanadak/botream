import type { FastifyPluginAsync } from 'fastify';
import { z } from 'zod';
import { updateCredentialRequestSchema, type CredentialDto } from '@botream/shared';
import { requireUser } from '../plugins/auth.js';
import type { VaultService } from '../services/vault-service.js';
import { parseOrThrow } from '../utils/errors.js';

const idParamsSchema = z.object({ id: z.coerce.number().int().positive() });

export interface CredentialRoutesOptions {
  vaultService: VaultService;
}

/** Changing and deleting credentials; the vault's write access is checked per request. */
export const credentialRoutes: FastifyPluginAsync<CredentialRoutesOptions> = async (app, { vaultService }) => {
  app.addHook('preHandler', app.requirePermission('tasks.run', 'vaults.readAll', 'vaults.manage'));

  app.put('/credentials/:id', async (request): Promise<CredentialDto> => {
    const { id } = parseOrThrow(idParamsSchema, request.params);
    return vaultService.updateCredential(id, parseOrThrow(updateCredentialRequestSchema, request.body), requireUser(request), request.ip);
  });

  app.delete('/credentials/:id', async (request, reply) => {
    const { id } = parseOrThrow(idParamsSchema, request.params);
    await vaultService.deleteCredential(id, requireUser(request), request.ip);
    return reply.status(204).send();
  });
};
