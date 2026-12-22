import { prisma, type Prisma } from '@shumai/db'
import { HTTPException } from 'hono/http-exception'
import { resolveEffectiveRole } from '../authz/authz'

interface Destination {
  teamId: string
  projectId?: string | null
  folderId?: string | null
  actorId: string
  assigneeId?: string | null
  preserveIfCompatible?: boolean
}

// A destination can belong to a project even when the task itself is team-scoped.
export async function resolveDeliveryFolder(tx: Prisma.TransactionClient, input: Destination) {
  const { teamId, projectId, folderId, actorId, assigneeId } = input
  if (!folderId) return null
  const folder = await tx.asset.findFirst({
    where: {
      id: folderId,
      project: { teamId },
      isDeleted: false,
      deletedAt: null,
      status: { not: 'trashed' },
    },
    select: { type: true, project: { select: { id: true, rootFolderId: true } } },
  })
  const project = folder?.project
  if (
    !project ||
    (projectId && projectId !== project.id) ||
    (folder.type !== 'folder' && !(folder.type === 'root' && project.rootFolderId === folderId))
  ) {
    if (input.preserveIfCompatible) return null
    throw new HTTPException(400, {
      message: 'Select an active delivery folder in the allowed project',
    })
  }
  if (!(await resolveEffectiveRole(teamId, project.id, actorId, tx))) {
    throw new HTTPException(403, { message: 'Delivery folder is unavailable' })
  }
  if (
    assigneeId &&
    assigneeId !== actorId &&
    !(await resolveEffectiveRole(teamId, project.id, assigneeId, tx))
  ) {
    throw new HTTPException(400, { message: 'The assignee needs access to the delivery project' })
  }
  return folderId
}

export interface DeliveryFolder {
  id: string
  name: string
  projectId: string
}

// Task participation alone does not grant access to the destination project.
export async function readableDeliveryFolders(
  teamId: string,
  viewerId: string | undefined,
  tasks: { targetFolderId: string | null }[],
) {
  const result = new Map<string, DeliveryFolder>()
  const ids = tasks.flatMap((t) => (t.targetFolderId ? [t.targetFolderId] : []))
  if (!ids.length) return result
  const folders = await prisma.asset.findMany({
    where: {
      id: { in: ids },
      isDeleted: false,
      deletedAt: null,
      status: { not: 'trashed' },
      project: {
        teamId,
        ...(viewerId
          ? {
              OR: [
                { team: { members: { some: { userId: viewerId, scope: 'team' } } } },
                { members: { some: { teamMember: { userId: viewerId, teamId } } } },
              ],
            }
          : {}),
      },
    },
    select: {
      id: true,
      name: true,
      type: true,
      project: { select: { id: true, name: true, rootFolderId: true } },
    },
  })
  for (const folder of folders) {
    const project = folder.project
    if (!project) continue
    const root = folder.type === 'root' && project.rootFolderId === folder.id
    if (root || folder.type === 'folder')
      result.set(folder.id, {
        id: folder.id,
        name: root ? project.name : folder.name,
        projectId: project.id,
      })
  }
  return result
}
