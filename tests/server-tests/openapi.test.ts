import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { bearer, createTestApp, login, resetData } from './setup/helpers.js';

let app: FastifyInstance;

interface OpenApiDocument {
  openapi: string;
  paths: Record<string, Record<string, { summary?: string; tags?: string[]; security?: unknown[]; requestBody?: unknown; parameters?: { name: string; in: string }[] }>>;
}

beforeAll(async () => {
  app = await createTestApp({ realtime: false, scheduler: false });
  await resetData(app);
});

afterAll(async () => {
  await app.close();
});

describe('OpenAPI documentation', () => {
  it('serves the spec without a token and documents every API route', async () => {
    const response = await app.inject({ method: 'GET', url: '/api/docs/json' });
    expect(response.statusCode).toBe(200);
    const spec = response.json<OpenApiDocument>();
    expect(spec.openapi).toBe('3.1.0');

    const operations = Object.entries(spec.paths).flatMap(([path, methods]) => Object.entries(methods).map(([method, operation]) => ({ path, method, operation })));
    expect(operations.length).toBeGreaterThanOrEqual(60);
    // Every documented operation has a summary and a tag; nothing fell through as undocumented.
    for (const { path, method, operation } of operations) {
      expect(operation.summary, `${method} ${path}`).toBeTruthy();
      expect(operation.tags?.[0], `${method} ${path}`).not.toBe('Other');
    }

    const createTask = spec.paths['/api/tasks']?.post;
    expect(createTask?.requestBody).toBeDefined();
    expect(spec.paths['/api/auth/login']?.post?.security).toEqual([]);
    expect(spec.paths['/api/executions']?.get?.parameters?.map((parameter) => parameter.name)).toEqual(
      expect.arrayContaining(['page', 'pageSize', 'status', 'search']),
    );
    expect(spec.paths['/api/tasks/{id}/versions']?.post).toBeDefined();

    // Recursive schemas (commands contain commands) must use references that resolve in the document.
    const refs = [...new Set(response.body.match(/"\$ref$":"[^"]+"/g) ?? [])].map((ref) => ref.slice(8, -1));
    for (const ref of refs) {
      expect(ref.startsWith('#/'), ref).toBe(true);
      const target = ref
        .slice(2)
        .split('/')
        .reduce<unknown>((node, key) => (node as Record<string, unknown> | undefined)?.[decodeURIComponent(key)], spec);
      expect(target, ref).toBeDefined();
    }
  });

  it('serves the Swagger UI publicly while the API stays protected', async () => {
    const ui = await app.inject({ method: 'GET', url: '/api/docs/' });
    expect(ui.statusCode).toBe(200);
    expect(ui.headers['content-type']).toContain('text/html');
    expect((await app.inject({ method: 'GET', url: '/api/tasks' })).statusCode).toBe(401);
  });

  it('does not change how requests are validated', async () => {
    const token = (await login(app, 'admin')).body.accessToken;
    const invalid = await app.inject({ method: 'POST', url: '/api/tasks', headers: bearer(token), payload: { name: '' } });
    expect(invalid.statusCode).toBe(400);
    expect(invalid.json<{ code: string }>().code).toBe('BAD_REQUEST');
  });
});
