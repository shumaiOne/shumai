import { HTTPException } from 'hono/http-exception'
import {
  createKanbanTask,
  listKanbanTasks,
  getKanbanTask,
  updateKanbanTask,
  deleteKanbanTask,
} from '@shumai/operations'
import { Permission, resolveEffectiveRole } from '@shumai/core/src/authz/authz'
import { kanbanService } from '@shumai/core/src/kanban/kanban'
import { notificationService } from '@shumai/core/src/notification/notification'
import { AuditAction, type UpdateKanbanTaskRequest } from '@shumai/dtos'
import { implementOperation } from '../implement'
import { badRequest } from '../errors'
import {
  teamAccess,
  teamScope,
  taskAccess,
  assetChecks,
  taskContext,
  taskAudit,
  eventContext,
} from './shared'

export const listKanbanTasksOp = implementOperation(listKanbanTasks, {
  authz: teamAccess(Permission.Read),
  prepare: teamScope,
  execute: async (filters, ctx, teamId) => {
    const {
      data,
      pageInfo: { total, cursor },
    } = await kanbanService.listTasks(teamId, filters, ctx.userId)
    return { data, pageInfo: { total, hasNextPage: Boolean(cursor), endCursor: cursor ?? null } }
  },
})
export const getKanbanTaskOp = implementOperation(getKanbanTask, {
  authz: taskAccess(Permission.Read),
  execute: async ({ taskId }, ctx) => kanbanService.getTask(taskId, ctx.userId),
})
export const createKanbanTaskOp = implementOperation(createKanbanTask, {
  authz: async (input, ctx) => [
    ...(await teamAccess(Permission.Read)(input, ctx)),
    ...assetChecks(input.assetIds),
  ],
  prepare: teamScope,
  execute: async (req, { userId }, teamId) => {
    const role = await resolveEffectiveRole(teamId, req.projectId, userId)
    if (!role) throw new HTTPException(403, { message: 'No access to the selected scope' })
    if (req.goalId) await kanbanService.getGoal(req.goalId, { teamId, userId })
    const task = await kanbanService.createTask(teamId, req, userId, role)
    const event = eventContext(task, userId)
    if (req.assigneeId && req.assigneeId !== userId)
      await notificationService.notifyKanbanTaskEvent({
        ...event,
        type: 'kanban_task_assigned',
        targetUserId: req.assigneeId,
      })
    if (req.reporterId && req.reporterId !== userId && req.reporterId !== req.assigneeId)
      await notificationService.notifyKanbanTaskEvent({
        ...event,
        type: 'kanban_task_created',
        targetUserId: req.reporterId,
      })
    return task
  },
  audit: (_, task) => taskAudit(AuditAction.kanban_task_create, task),
})
export const updateKanbanTaskOp = implementOperation(updateKanbanTask, {
  authz: (input) => [...taskAccess(Permission.Edit)(input), ...assetChecks(input.assetIds)],
  prepare: taskContext,
  execute: async ({ taskId, clearFields, ...fields }, { userId }, existing) => {
    const changes: UpdateKanbanTaskRequest = { ...fields }
    for (const field of clearFields ?? []) {
      if (fields[field] !== undefined) throw badRequest('Cannot set and clear the same field')
      if (field === 'assetIds' || field === 'parentIds') changes[field] = []
      else changes[field] = null
    }
    const { teamId, projectId } = existing
    const role = await resolveEffectiveRole(teamId, projectId ?? undefined, userId)
    if (changes.goalId) await kanbanService.getGoal(changes.goalId, { teamId, userId })
    const task = await kanbanService.updateTask(taskId, changes, userId, role)
    const event = eventContext(task, userId)
    const stakeholderIds = [task.creator.id, task.assignee?.id, task.reporter?.id]
    if (changes.status && changes.status !== existing.status) {
      await notificationService.notifyKanbanTaskEvent({
        ...event,
        type: 'kanban_task_status_updated',
        stakeholderIds,
      })
    }
    if (
      changes.assigneeId &&
      changes.assigneeId !== existing.assigneeId &&
      changes.assigneeId !== userId
    ) {
      await notificationService.notifyKanbanTaskEvent({
        ...event,
        type: 'kanban_task_assigned',
        targetUserId: changes.assigneeId,
      })
    }
    const detailsChanged =
      changes.title !== undefined ||
      changes.description !== undefined ||
      changes.priority !== undefined ||
      changes.startDate !== undefined ||
      changes.dueDate !== undefined ||
      changes.goalId !== undefined ||
      changes.reporterId !== undefined ||
      changes.projectId !== undefined ||
      changes.targetFolderId !== undefined
    if (detailsChanged && changes.status === undefined)
      await notificationService.notifyKanbanTaskEvent({
        ...event,
        type: 'kanban_task_updated',
        stakeholderIds,
      })
    return task
  },
  audit: (input, task, _ctx, existing) => {
    // A board reorder alone does not change task details.
    const changed = Object.entries(input).some(
      ([key, value]) =>
        value !== undefined &&
        !['taskId', 'beforeIndex', 'afterIndex', 'fromStatus', 'reason', 'status'].includes(key),
    )
    return changed || (input.status && input.status !== existing.status)
      ? taskAudit(AuditAction.kanban_task_update, task)
      : []
  },
})
export const deleteKanbanTaskOp = implementOperation(deleteKanbanTask, {
  authz: taskAccess(Permission.Edit),
  prepare: taskContext,
  execute: async ({ taskId }, { userId }, { teamId, projectId }) => {
    const role = await resolveEffectiveRole(teamId, projectId ?? undefined, userId)
    // Task notifications cascade on deletion. Keep only the audit record.
    await kanbanService.deleteTask(taskId, userId, role)
    return { success: true }
  },
  audit: (_input, _out, _ctx, task) => taskAudit(AuditAction.kanban_task_delete, task),
})
