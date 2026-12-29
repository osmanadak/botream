import type { CreateFolderRequest, FolderDto, TaskWorkspace, UpdateFolderRequest } from '@botream/shared';
import type { Prisma, PrismaClient, TaskFolder } from '../generated/prisma/client.js';
import { AppError } from '../utils/errors.js';
import type { AuthUser } from '../utils/jwt.js';

/**
 * Counts the tasks the user sees in the workspace: public tasks, their own local ones, or both
 * (others' never pushed tasks exist only in their local workspace).
 */
function withCounts(userId: number, workspace?: TaskWorkspace) {
  const isPublic: Prisma.TaskWhereInput = { currentVersionId: { not: null } };
  const isLocal: Prisma.TaskWhereInput = { localCopies: { some: { userId } } };
  const where: Prisma.TaskWhereInput = { isActive: true, ...(workspace === 'public' ? isPublic : workspace === 'local' ? isLocal : { OR: [isPublic, isLocal] }) };
  return { _count: { select: { tasks: { where }, subFolders: true } } } satisfies Prisma.TaskFolderInclude;
}
type FolderWithCounts = Prisma.TaskFolderGetPayload<{ include: ReturnType<typeof withCounts> }>;

function toFolderDto(folder: FolderWithCounts): FolderDto {
  return {
    id: folder.id,
    name: folder.name,
    parentFolderId: folder.parentFolderId,
    taskCount: folder._count.tasks,
    subFolderCount: folder._count.subFolders,
    createdAt: folder.createdAt.toISOString(),
  };
}

export class FolderService {
  constructor(private readonly prisma: PrismaClient) {}

  /** All folders as a flat list; clients build the tree. */
  async list(actor: AuthUser, workspace?: TaskWorkspace): Promise<FolderDto[]> {
    const folders = await this.prisma.taskFolder.findMany({ include: withCounts(actor.id, workspace), orderBy: { name: 'asc' } });
    return folders.map(toFolderDto);
  }

  async create(input: Required<CreateFolderRequest>, actor: AuthUser): Promise<FolderDto> {
    if (input.parentFolderId !== null) await this.getOrThrow(input.parentFolderId);
    await this.assertNameFree(input.name, input.parentFolderId);
    const folder = await this.prisma.taskFolder.create({
      data: { name: input.name, parentFolderId: input.parentFolderId, createdById: actor.id },
      include: withCounts(actor.id),
    });
    return toFolderDto(folder);
  }

  async update(id: number, input: UpdateFolderRequest, actor: AuthUser): Promise<FolderDto> {
    const folder = await this.getOrThrow(id);
    const parentFolderId = input.parentFolderId === undefined ? folder.parentFolderId : input.parentFolderId;
    const name = input.name ?? folder.name;

    if (parentFolderId !== folder.parentFolderId && parentFolderId !== null) {
      await this.getOrThrow(parentFolderId);
      await this.assertNotDescendant(id, parentFolderId);
    }
    if (name !== folder.name || parentFolderId !== folder.parentFolderId) {
      await this.assertNameFree(name, parentFolderId, id);
    }

    const updated = await this.prisma.taskFolder.update({ where: { id }, data: { name, parentFolderId }, include: withCounts(actor.id) });
    return toFolderDto(updated);
  }

  /** Only empty folders can be deleted, so tasks are never removed by accident. */
  async delete(id: number): Promise<void> {
    await this.getOrThrow(id);
    const [subFolders, tasks] = await Promise.all([
      this.prisma.taskFolder.count({ where: { parentFolderId: id } }),
      this.prisma.task.count({ where: { folderId: id } }),
    ]);
    if (subFolders > 0 || tasks > 0) {
      throw AppError.conflict('Folder is not empty. Move or delete its tasks and subfolders first.');
    }
    await this.prisma.taskFolder.delete({ where: { id } });
  }

  async getOrThrow(id: number): Promise<TaskFolder> {
    const folder = await this.prisma.taskFolder.findUnique({ where: { id } });
    if (!folder) throw AppError.notFound('Folder not found');
    return folder;
  }

  private async assertNameFree(name: string, parentFolderId: number | null, excludeId?: number): Promise<void> {
    const existing = await this.prisma.taskFolder.findFirst({
      where: { name, parentFolderId, ...(excludeId ? { id: { not: excludeId } } : {}) },
    });
    if (existing) throw AppError.conflict(`A folder named '${name}' already exists here`);
  }

  /** Rejects moving a folder into itself or one of its descendants. */
  private async assertNotDescendant(folderId: number, newParentId: number): Promise<void> {
    let current: number | null = newParentId;
    const visited = new Set<number>();
    while (current !== null && !visited.has(current)) {
      if (current === folderId) throw AppError.badRequest('A folder cannot be moved into itself or its subfolders');
      visited.add(current);
      const parent: { parentFolderId: number | null } | null = await this.prisma.taskFolder.findUnique({
        where: { id: current },
        select: { parentFolderId: true },
      });
      current = parent?.parentFolderId ?? null;
    }
  }
}
