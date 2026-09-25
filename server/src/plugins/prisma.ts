import fp from 'fastify-plugin';
import type { PrismaClient } from '../generated/prisma/client.js';
import { createPrismaClient } from '../prisma/client.js';

declare module 'fastify' {
  interface FastifyInstance {
    prisma: PrismaClient;
  }
}

export const prismaPlugin = fp(
  async (app, options: { databaseUrl: string }) => {
    const prisma = createPrismaClient(options.databaseUrl);
    app.decorate('prisma', prisma);
    app.addHook('onClose', async () => {
      await prisma.$disconnect();
    });
  },
  { name: 'prisma' },
);
