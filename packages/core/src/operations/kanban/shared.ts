import { Permission, ResourceType } from '@shumai/core/src/authz/authz'
import { kanbanService } from '@shumai/core/src/kanban/kanban'
import type { AuditAction } from '@shumai/dtos'
import type { OperationContext } from '../context'
import { resolveTeamId } from '../team'
import { badRequest } from '../errors'

export const teamScope = ({ teamId }: { teamId?: string }, ctx: OperationContext) =>
  resolveTeamId(teamId, ctx)
export const teamAccess =
  (permission: Permission) => async (input: { teamId?: string }, ctx: OperationContext) => [
    { permission, type: ResourceType.Team, id: await teamScope(input, ctx) },
  ]
export const taskAccess =
  (permission: Permission) =>
  ({ taskId }: { taskId: string }) => [{ permission, type: ResourceType.KanbanTask, id: taskId }]
export const assetChecks = (ids?: string[]) =>
  Array.from(new Set(ids), (id) => ({ permission: Permission.Read, type: ResourceType.Asset, id }))

export async function taskContext({ taskId }: { taskId: string }, ctx: OperationContext) {
  const task = await kanbanService.getTaskContext(taskId)
  if (ctx.teamId && ctx.teamId !== task.teamId) throw badRequest('Task belongs to another team')
  return task
}
export function taskAudit(
  action: AuditAction,
  task: { id: string; teamId: string; projectId?: string | null },
  itemId = task.id,
) {
  return [{ action, teamId: task.teamId, projectId: task.projectId ?? undefined, itemId }]
}
export function eventContext(
  task: { id: string; teamId: string; projectId?: string | null },
  creatorId: string,
) {
  return { teamId: task.teamId, projectId: task.projectId, creatorId, kanbanTaskId: task.id }
}
