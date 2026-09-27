import type { FastifyPluginAsync } from 'fastify';
import { z } from 'zod';
import { createScheduleRequestSchema, updateScheduleRequestSchema, type ScheduleDto } from '@task1/shared';
import { requireUser } from '../plugins/auth.js';
import type { ScheduleService } from '../services/schedule-service.js';
import { parseOrThrow } from '../utils/errors.js';

const idParamsSchema = z.object({ id: z.coerce.number().int().positive() });

export interface ScheduleRoutesOptions {
  scheduleService: ScheduleService;
}

/** Schedules: Admin, Developer and Runner (who may run and schedule tasks). */
export const scheduleRoutes: FastifyPluginAsync<ScheduleRoutesOptions> = async (app, { scheduleService }) => {
  app.addHook('preHandler', app.requireRole('Admin', 'Developer', 'Runner'));

  app.get('/schedules', async (): Promise<ScheduleDto[]> => scheduleService.list());

  /** Whether schedules fire right now (the scheduler's checks succeed). */
  app.get('/schedules/status', async (): Promise<{ schedulerAvailable: boolean }> => ({ schedulerAvailable: scheduleService.schedulerAvailable }));

  app.post('/schedules', async (request, reply): Promise<ScheduleDto> => {
    const schedule = await scheduleService.create(parseOrThrow(createScheduleRequestSchema, request.body), requireUser(request), request.ip);
    reply.status(201);
    return schedule;
  });

  app.put('/schedules/:id', async (request): Promise<ScheduleDto> => {
    const { id } = parseOrThrow(idParamsSchema, request.params);
    return scheduleService.update(id, parseOrThrow(updateScheduleRequestSchema, request.body), requireUser(request), request.ip);
  });

  app.delete('/schedules/:id', async (request, reply) => {
    const { id } = parseOrThrow(idParamsSchema, request.params);
    await scheduleService.delete(id, requireUser(request), request.ip);
    return reply.status(204).send();
  });

  app.post('/schedules/:id/run', async (request, reply) => {
    const { id } = parseOrThrow(idParamsSchema, request.params);
    await scheduleService.runNow(id, requireUser(request), request.ip);
    return reply.status(202).send();
  });
};
