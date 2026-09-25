import { PrismaMssql } from '@prisma/adapter-mssql';
import { PrismaClient } from '../generated/prisma/client.js';
import { loadEnv } from '../config/env.js';

export function createPrismaClient(databaseUrl: string): PrismaClient {
  return new PrismaClient({ adapter: new PrismaMssql(databaseUrl) });
}

let instance: PrismaClient | undefined;

/** Process-wide Prisma client, created lazily on first use. */
export function getPrisma(): PrismaClient {
  instance ??= createPrismaClient(loadEnv().DATABASE_URL);
  return instance;
}

export async function disconnectPrisma(): Promise<void> {
  if (instance) {
    await instance.$disconnect();
    instance = undefined;
  }
}
