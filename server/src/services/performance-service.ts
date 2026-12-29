import ExcelJS from 'exceljs';
import type {
  AgentPerformancePayload,
  BusinessUnitDto,
  ExecutionDto,
  PerformanceGroup,
  PerformanceRecordDto,
  PerformanceReport,
  PerformanceScope,
  PerformanceTotals,
  PerformanceTrendPoint,
  PerformanceValue,
  performanceQuerySchema,
  SaveBusinessUnitRequest,
} from '@botream/shared';
import type { z } from 'zod';
import type { Prisma, PrismaClient } from '../generated/prisma/client.js';
import { AppError } from '../utils/errors.js';
import type { AuthUser } from '../utils/jwt.js';
import { AUDIT_ACTIONS, type AuditService } from './audit-service.js';
import type { SettingsService } from './settings-service.js';

type PerformanceQueryInput = z.output<typeof performanceQuerySchema>;

const RECORD_INCLUDE = {
  task: { select: { name: true } },
  businessUnit: { select: { name: true } },
  agent: { select: { name: true } },
} satisfies Prisma.PerformanceRecordInclude;
type RecordWithRelations = Prisma.PerformanceRecordGetPayload<{ include: typeof RECORD_INCLUDE }>;

const DAY_MS = 24 * 60 * 60 * 1000;
const DEFAULT_PERIOD_DAYS = 30;
/** Days of an average month: FTE hours per month are spread over the days of any span. */
const MONTH_DAYS = 365.25 / 12;
/** Longer periods are charted per month. */
const TREND_DAY_LIMIT = 92;

/** What the FTE and cost figures are based on (Settings → Performance). */
interface ValueBasis {
  fteHoursPerMonth: number;
  hourlyCost: number;
}

type Sums = Omit<PerformanceTotals, 'fte' | 'costSaved'>;

const emptySums = (): Sums => ({ records: 0, succeeded: 0, unitCount: 0, humanSeconds: 0, robotSeconds: 0, succeededHumanSeconds: 0 });

/** Days of [start, end) that fall into the period. */
function overlapDays(start: Date, end: Date, from: Date, to: Date): number {
  return Math.max(0, (Math.min(end.getTime(), to.getTime()) - Math.max(start.getTime(), from.getTime())) / DAY_MS);
}

/** Sums with the FTE they stand for over `days` and their cost. */
function withValue(sums: Sums, days: number, basis: ValueBasis): PerformanceTotals {
  const hours = sums.succeededHumanSeconds / 3600;
  const fteHours = (basis.fteHoursPerMonth * days) / MONTH_DAYS;
  return { ...sums, fte: fteHours > 0 ? hours / fteHours : 0, costSaved: basis.hourlyCost > 0 ? hours * basis.hourlyCost : null };
}

/** Local midnight of a `YYYY-MM-DD` day or the first of a `YYYY-MM` month, and the start of the next one. */
function spanOf(key: string): [Date, Date] {
  const month = key.length === 7;
  const start = new Date(`${month ? `${key}-01` : key}T00:00:00`);
  const end = new Date(start);
  if (month) end.setMonth(end.getMonth() + 1);
  else end.setDate(end.getDate() + 1);
  return [start, end];
}

function toRecordDto(record: RecordWithRelations): PerformanceRecordDto {
  return {
    id: record.id.toString(),
    executionId: record.executionId.toString(),
    taskId: record.taskId,
    taskName: record.task.name,
    businessUnit: record.businessUnit?.name ?? null,
    agentName: record.agent.name,
    machineName: record.machineName,
    scope: record.scope as PerformanceScope,
    line: record.line,
    startedAt: record.startedAt.toISOString(),
    completedAt: record.completedAt.toISOString(),
    unitCount: record.unitCount,
    humanSeconds: record.humanSeconds,
    robotSeconds: record.robotSeconds,
    succeeded: record.succeeded,
  };
}

/** Start of the day (local time of the server) for `YYYY-MM-DD`, else the instant given. */
function parseBoundary(value: string | undefined, fallback: Date): Date {
  if (!value) return fallback;
  const date = /^\d{4}-\d{2}-\d{2}$/.test(value) ? new Date(`${value}T00:00:00`) : new Date(value);
  if (Number.isNaN(date.getTime())) throw AppError.badRequest(`Invalid date: ${value}`);
  return date;
}

function dayKey(date: Date): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

/** Seconds as `h:mm:ss`, for the Excel sheet. */
function clock(seconds: number): string {
  const whole = Math.round(seconds);
  const h = Math.floor(whole / 3600);
  const m = Math.floor((whole % 3600) / 60);
  const s = whole % 60;
  return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

/**
 * Performance measurement: how long robots take against how long people would, per business
 * unit, task and robot. Records come from runs of tasks with measurement on (written here when
 * the run finishes) and from `loop --measure:true` rounds (reported by the agent while it runs).
 */
export class PerformanceService {
  constructor(
    private readonly prisma: PrismaClient,
    private readonly audit: AuditService,
    private readonly settings: SettingsService,
  ) {}

  // ─── Business units ─────────────────────────────────────────────────

  async listBusinessUnits(includeInactive = false): Promise<BusinessUnitDto[]> {
    const units = await this.prisma.businessUnit.findMany({
      where: includeInactive ? {} : { isActive: true },
      include: { _count: { select: { tasks: { where: { isActive: true } } } } },
      orderBy: { name: 'asc' },
    });
    return units.map((unit) => ({ id: unit.id, name: unit.name, description: unit.description, isActive: unit.isActive, taskCount: unit._count.tasks }));
  }

  async createBusinessUnit(request: SaveBusinessUnitRequest, actor: AuthUser, ipAddress: string): Promise<BusinessUnitDto> {
    if (await this.prisma.businessUnit.findUnique({ where: { name: request.name } })) throw AppError.conflict(`A business unit named '${request.name}' already exists`);
    const unit = await this.prisma.businessUnit.create({ data: { name: request.name, description: request.description || null, isActive: request.isActive ?? true } });
    await this.audit.record({ userId: actor.id, action: AUDIT_ACTIONS.businessUnitCreate, entityType: 'BusinessUnit', entityId: unit.id, details: { name: unit.name }, ipAddress });
    return { id: unit.id, name: unit.name, description: unit.description, isActive: unit.isActive, taskCount: 0 };
  }

  async updateBusinessUnit(id: number, request: Partial<SaveBusinessUnitRequest>, actor: AuthUser, ipAddress: string): Promise<BusinessUnitDto> {
    const existing = await this.prisma.businessUnit.findUnique({ where: { id } });
    if (!existing) throw AppError.notFound('Business unit not found');
    if (request.name && request.name !== existing.name && (await this.prisma.businessUnit.findUnique({ where: { name: request.name } }))) {
      throw AppError.conflict(`A business unit named '${request.name}' already exists`);
    }
    const unit = await this.prisma.businessUnit.update({
      where: { id },
      data: {
        ...(request.name !== undefined ? { name: request.name } : {}),
        ...(request.description !== undefined ? { description: request.description || null } : {}),
        ...(request.isActive !== undefined ? { isActive: request.isActive } : {}),
      },
      include: { _count: { select: { tasks: { where: { isActive: true } } } } },
    });
    await this.audit.record({ userId: actor.id, action: AUDIT_ACTIONS.businessUnitUpdate, entityType: 'BusinessUnit', entityId: id, details: { name: unit.name }, ipAddress });
    return { id: unit.id, name: unit.name, description: unit.description, isActive: unit.isActive, taskCount: unit._count.tasks };
  }

  /** Units with records or tasks are deactivated instead of deleted, so history keeps its labels. */
  async deleteBusinessUnit(id: number, actor: AuthUser, ipAddress: string): Promise<void> {
    const unit = await this.prisma.businessUnit.findUnique({ where: { id }, include: { _count: { select: { tasks: true, records: true } } } });
    if (!unit) throw AppError.notFound('Business unit not found');
    if (unit._count.tasks > 0 || unit._count.records > 0) {
      await this.prisma.businessUnit.update({ where: { id }, data: { isActive: false } });
    } else {
      await this.prisma.businessUnit.delete({ where: { id } });
    }
    await this.audit.record({ userId: actor.id, action: AUDIT_ACTIONS.businessUnitDelete, entityType: 'BusinessUnit', entityId: id, details: { name: unit.name, deactivated: unit._count.tasks > 0 || unit._count.records > 0 }, ipAddress });
  }

  // ─── Recording ──────────────────────────────────────────────────────

  /** A finished run of a task with measurement on becomes one Task-scope record. */
  async recordRun(execution: ExecutionDto): Promise<void> {
    if (execution.status === 'Pending' || execution.status === 'Running') return;
    const task = await this.prisma.task.findUnique({
      where: { id: execution.taskId },
      select: { measurePerformance: true, businessUnitId: true, unitCount: true, humanSeconds: true },
    });
    if (!task?.measurePerformance || !execution.startedAt || !execution.completedAt) return;
    const agent = await this.prisma.agent.findUnique({ where: { id: execution.agentId }, select: { machineName: true } });
    const startedAt = new Date(execution.startedAt);
    const completedAt = new Date(execution.completedAt);
    await this.prisma.performanceRecord.create({
      data: {
        executionId: BigInt(execution.id),
        taskId: execution.taskId,
        businessUnitId: task.businessUnitId,
        agentId: execution.agentId,
        machineName: agent?.machineName ?? null,
        scope: 'Task',
        startedAt,
        completedAt,
        unitCount: task.unitCount,
        humanSeconds: (task.humanSeconds ?? 0) * task.unitCount,
        robotSeconds: Math.max(0, (completedAt.getTime() - startedAt.getTime()) / 1000),
        succeeded: execution.status === 'Completed',
      },
    });
  }

  /** Measured loop rounds the agent reports while the execution runs (Loop-scope records). */
  async recordLoopRounds(agentId: number, payload: AgentPerformancePayload): Promise<void> {
    const execution = await this.prisma.execution.findFirst({
      where: { id: BigInt(payload.executionId), agentId },
      select: { id: true, taskId: true, task: { select: { businessUnitId: true } }, agent: { select: { machineName: true } } },
    });
    if (!execution || payload.entries.length === 0) return;
    // Business units named in the loop are looked up once per batch (case-insensitive, like SQL Server).
    const names = [...new Set(payload.entries.map((entry) => entry.businessUnit?.trim()).filter((name): name is string => Boolean(name)))];
    const units = names.length > 0 ? await this.prisma.businessUnit.findMany({ where: { name: { in: names } }, select: { id: true, name: true } }) : [];
    const unitByName = new Map(units.map((unit) => [unit.name.toLowerCase(), unit.id]));
    await this.prisma.performanceRecord.createMany({
      data: payload.entries.map((entry) => {
        const startedAt = new Date(entry.startedAt);
        const completedAt = new Date(entry.completedAt);
        const named = entry.businessUnit?.trim();
        return {
          executionId: execution.id,
          taskId: execution.taskId,
          businessUnitId: named ? (unitByName.get(named.toLowerCase()) ?? execution.task.businessUnitId) : execution.task.businessUnitId,
          agentId,
          machineName: execution.agent.machineName,
          scope: 'Loop',
          line: entry.line ?? null,
          startedAt,
          completedAt,
          unitCount: entry.unitCount,
          humanSeconds: entry.humanSeconds,
          robotSeconds: Math.max(0, (completedAt.getTime() - startedAt.getTime()) / 1000),
          succeeded: entry.succeeded,
        };
      }),
    });
  }

  // ─── Report ─────────────────────────────────────────────────────────

  private whereOf(query: PerformanceQueryInput): { where: Prisma.PerformanceRecordWhereInput; from: Date; to: Date } {
    const now = new Date();
    const to = parseBoundary(query.to, new Date(now.getTime() + DAY_MS));
    const from = parseBoundary(query.from, new Date(to.getTime() - DEFAULT_PERIOD_DAYS * DAY_MS));
    if (from >= to) throw AppError.badRequest('The period is empty: "from" must be before "to"');
    return {
      from,
      to,
      where: {
        startedAt: { gte: from, lt: to },
        ...(query.businessUnitId !== undefined ? { businessUnitId: query.businessUnitId } : {}),
        ...(query.agentId !== undefined ? { agentId: query.agentId } : {}),
        ...(query.taskId !== undefined ? { taskId: query.taskId } : {}),
        ...(query.scope ? { scope: query.scope } : {}),
      },
    };
  }

  async report(query: PerformanceQueryInput): Promise<PerformanceReport> {
    const { where, from, to } = this.whereOf(query);
    const [rows, total, page, settings] = await Promise.all([
      // Grouping needs every row of the period; the figures are small (ids, counts, seconds).
      this.prisma.performanceRecord.findMany({
        where,
        select: { taskId: true, businessUnitId: true, agentId: true, startedAt: true, unitCount: true, humanSeconds: true, robotSeconds: true, succeeded: true, task: { select: { name: true } }, businessUnit: { select: { name: true } }, agent: { select: { name: true } } },
      }),
      this.prisma.performanceRecord.count({ where }),
      this.prisma.performanceRecord.findMany({ where, include: RECORD_INCLUDE, orderBy: { startedAt: 'desc' }, skip: (query.page - 1) * query.pageSize, take: query.pageSize }),
      this.settings.getMany(['performance.fteHoursPerMonth', 'performance.hourlyCost', 'performance.currency']),
    ]);
    const basis: ValueBasis = { fteHoursPerMonth: settings['performance.fteHoursPerMonth'], hourlyCost: settings['performance.hourlyCost'] };
    const periodDays = (to.getTime() - from.getTime()) / DAY_MS;
    const trendUnit = periodDays <= TREND_DAY_LIMIT ? 'day' : 'month';

    const totals = emptySums();
    const groups = new Map<string | null, Sums & { key: string | null; label: string }>();
    const trend = new Map<string, PerformanceTrendPoint>();
    for (const row of rows) {
      const [key, label] = ((): [string | null, string] => {
        switch (query.groupBy) {
          case 'businessUnit':
            return [row.businessUnitId?.toString() ?? null, row.businessUnit?.name ?? 'No business unit'];
          case 'agent':
            return [row.agentId.toString(), row.agent.name];
          case 'day':
            return [dayKey(row.startedAt), dayKey(row.startedAt)];
          case 'month':
            return [dayKey(row.startedAt).slice(0, 7), dayKey(row.startedAt).slice(0, 7)];
          default:
            return [row.taskId.toString(), row.task.name];
        }
      })();
      const group = groups.get(key) ?? { key, label, ...emptySums() };
      for (const bucket of [totals, group]) {
        bucket.records++;
        if (row.succeeded) {
          bucket.succeeded++;
          bucket.succeededHumanSeconds += row.humanSeconds;
        }
        bucket.unitCount += row.unitCount;
        bucket.humanSeconds += row.humanSeconds;
        bucket.robotSeconds += row.robotSeconds;
      }
      groups.set(key, group);
      const period = trendUnit === 'day' ? dayKey(row.startedAt) : dayKey(row.startedAt).slice(0, 7);
      const point = trend.get(period) ?? { period, humanSeconds: 0, robotSeconds: 0, succeededHumanSeconds: 0 };
      point.humanSeconds += row.humanSeconds;
      point.robotSeconds += row.robotSeconds;
      if (row.succeeded) point.succeededHumanSeconds += row.humanSeconds;
      trend.set(period, point);
    }

    // A day or month group stands for the FTE of its own days; the others for the whole period.
    const timeGroups = query.groupBy === 'day' || query.groupBy === 'month';
    const ordered: PerformanceGroup[] = [...groups.values()]
      .map(({ key, label, ...sums }) => {
        const days = timeGroups && key ? overlapDays(...spanOf(key), from, to) : periodDays;
        return { key, label, ...withValue(sums, days, basis) };
      })
      .sort((a, b) => (timeGroups ? a.label.localeCompare(b.label) : b.humanSeconds - b.robotSeconds - (a.humanSeconds - a.robotSeconds)));

    const annualHoursSaved = (totals.succeededHumanSeconds / 3600) * (365.25 / periodDays);
    const value: PerformanceValue = {
      ...basis,
      currency: settings['performance.currency'],
      periodDays,
      annualHoursSaved,
      annualCostSaved: basis.hourlyCost > 0 ? annualHoursSaved * basis.hourlyCost : null,
    };
    return {
      from: from.toISOString(),
      to: to.toISOString(),
      totals: withValue(totals, periodDays, basis),
      value,
      groups: ordered,
      trend: { unit: trendUnit, points: this.trendPoints(trend, trendUnit, from, to) },
      records: { items: page.map(toRecordDto), total, page: query.page, pageSize: query.pageSize },
    };
  }

  /** Every day or month of the period in order, empty ones included, so the chart shows the gaps. */
  private trendPoints(measured: Map<string, PerformanceTrendPoint>, unit: 'day' | 'month', from: Date, to: Date): PerformanceTrendPoint[] {
    const points: PerformanceTrendPoint[] = [];
    const cursor = new Date(from.getFullYear(), from.getMonth(), unit === 'day' ? from.getDate() : 1);
    while (cursor < to) {
      const period = unit === 'day' ? dayKey(cursor) : dayKey(cursor).slice(0, 7);
      points.push(measured.get(period) ?? { period, humanSeconds: 0, robotSeconds: 0, succeededHumanSeconds: 0 });
      if (unit === 'day') cursor.setDate(cursor.getDate() + 1);
      else cursor.setMonth(cursor.getMonth() + 1);
    }
    return points;
  }

  /** The report as an Excel workbook: a summary sheet (totals and groups) and every record. */
  async exportWorkbook(query: PerformanceQueryInput): Promise<Buffer> {
    const { where, from, to } = this.whereOf(query);
    const report = await this.report({ ...query, page: 1, pageSize: 1 });
    const workbook = new ExcelJS.Workbook();
    workbook.creator = 'Botream';
    workbook.created = new Date();

    const { value } = report;
    const withCost = value.hourlyCost > 0;
    const money = `#,##0${value.currency ? ` "${value.currency.replace(/"/g, '')}"` : ''}`;
    const summary = workbook.addWorksheet('Summary');
    summary.columns = [{ width: 36 }, { width: 14 }, { width: 14 }, { width: 14 }, { width: 16 }, { width: 16 }, { width: 16 }, { width: 12 }, { width: 10 }, { width: 18 }];
    summary.addRow(['Botream performance report']).font = { bold: true, size: 14 };
    summary.addRow([`Period: ${from.toLocaleString()} – ${to.toLocaleString()}`]);
    summary.addRow([]);

    // What the robots are worth: FTE and cost of the succeeded work, for the period and for a year.
    summary.addRow(['Value', 'Period', 'Per year']).font = { bold: true };
    const valueRow = (label: string, period: number | null, year: number | null, format: string) => {
      const row = summary.addRow([label, period, year]);
      row.getCell(2).numFmt = format;
      row.getCell(3).numFmt = format;
    };
    const hoursTakenOver = report.totals.succeededHumanSeconds / 3600;
    valueRow('Human work taken over (hours)', hoursTakenOver, value.annualHoursSaved, '#,##0.0');
    valueRow('Full-time employees (FTE)', report.totals.fte, report.totals.fte, '0.00');
    if (withCost) valueRow('Labour cost saved', report.totals.costSaved, value.annualCostSaved, money);
    const basis = summary.addRow([
      `1 FTE = ${value.fteHoursPerMonth} working hours a month${withCost ? `; one hour costs ${value.hourlyCost.toLocaleString()}${value.currency ? ` ${value.currency}` : ''}` : ''}. Failed work is not counted; per year = the period's pace over 365 days.`,
    ]);
    basis.font = { italic: true, color: { argb: 'FF6B7280' } };
    summary.addRow([]);

    const header = (label: string) => {
      const row = summary.addRow([label, 'Records', 'Succeeded', 'Units', 'Human time', 'Robot time', 'Time saved', 'Saved %', 'FTE', ...(withCost ? ['Cost saved'] : [])]);
      row.font = { bold: true };
    };
    const totalsRow = (label: string, totals: PerformanceTotals) => {
      const saved = totals.humanSeconds - totals.robotSeconds;
      const row = summary.addRow([
        label,
        totals.records,
        totals.succeeded,
        totals.unitCount,
        clock(totals.humanSeconds),
        clock(totals.robotSeconds),
        clock(saved),
        totals.humanSeconds > 0 ? Math.round((saved / totals.humanSeconds) * 100) / 100 : null,
        totals.fte,
        ...(withCost ? [totals.costSaved] : []),
      ]);
      row.getCell(8).numFmt = '0%';
      row.getCell(9).numFmt = '0.00';
      if (withCost) row.getCell(10).numFmt = money;
    };
    header('Total');
    totalsRow('All records', report.totals);
    summary.addRow([]);
    header({ task: 'Task', businessUnit: 'Business unit', agent: 'Robot', day: 'Day', month: 'Month' }[query.groupBy]);
    for (const group of report.groups) totalsRow(group.label, group);

    const trend = workbook.addWorksheet('Trend');
    trend.columns = [
      { header: report.trend.unit === 'day' ? 'Day' : 'Month', key: 'period', width: 12 },
      { header: 'Human hours', key: 'human', width: 14, style: { numFmt: '#,##0.0' } },
      { header: 'Robot hours', key: 'robot', width: 14, style: { numFmt: '#,##0.0' } },
      { header: 'Hours taken over', key: 'takenOver', width: 16, style: { numFmt: '#,##0.0' } },
      ...(withCost ? [{ header: 'Cost saved', key: 'cost', width: 16, style: { numFmt: money } }] : []),
    ];
    trend.getRow(1).font = { bold: true };
    trend.views = [{ state: 'frozen', ySplit: 1 }];
    for (const point of report.trend.points) {
      const takenOver = point.succeededHumanSeconds / 3600;
      trend.addRow({ period: point.period, human: point.humanSeconds / 3600, robot: point.robotSeconds / 3600, takenOver, cost: takenOver * value.hourlyCost });
    }

    const sheet = workbook.addWorksheet('Records');
    sheet.columns = [
      { header: 'Started', key: 'startedAt', width: 20 },
      { header: 'Completed', key: 'completedAt', width: 20 },
      { header: 'Business unit', key: 'businessUnit', width: 20 },
      { header: 'Task', key: 'taskName', width: 32 },
      { header: 'Scope', key: 'scope', width: 8 },
      { header: 'Line', key: 'line', width: 7 },
      { header: 'Robot', key: 'agentName', width: 16 },
      { header: 'Machine', key: 'machineName', width: 18 },
      { header: 'Units', key: 'unitCount', width: 8 },
      { header: 'Human seconds', key: 'humanSeconds', width: 14 },
      { header: 'Robot seconds', key: 'robotSeconds', width: 14 },
      { header: 'Saved seconds', key: 'saved', width: 14 },
      { header: 'Succeeded', key: 'succeeded', width: 10 },
      { header: 'Execution', key: 'executionId', width: 11 },
    ];
    sheet.getRow(1).font = { bold: true };
    sheet.views = [{ state: 'frozen', ySplit: 1 }];
    sheet.autoFilter = { from: 'A1', to: 'N1' };
    // Streamed in pages: a busy month holds hundreds of thousands of loop rounds.
    const pageSize = 5000;
    for (let skip = 0; ; skip += pageSize) {
      const records = await this.prisma.performanceRecord.findMany({ where, include: RECORD_INCLUDE, orderBy: { startedAt: 'asc' }, skip, take: pageSize });
      for (const record of records) {
        const dto = toRecordDto(record);
        sheet.addRow({
          ...dto,
          startedAt: record.startedAt,
          completedAt: record.completedAt,
          businessUnit: dto.businessUnit ?? '',
          machineName: dto.machineName ?? '',
          humanSeconds: Math.round(dto.humanSeconds * 10) / 10,
          robotSeconds: Math.round(dto.robotSeconds * 10) / 10,
          saved: Math.round((dto.humanSeconds - dto.robotSeconds) * 10) / 10,
          succeeded: dto.succeeded ? 'Yes' : 'No',
        });
      }
      if (records.length < pageSize) break;
    }
    sheet.getColumn('startedAt').numFmt = 'yyyy-mm-dd hh:mm:ss';
    sheet.getColumn('completedAt').numFmt = 'yyyy-mm-dd hh:mm:ss';
    return Buffer.from(await workbook.xlsx.writeBuffer());
  }
}
