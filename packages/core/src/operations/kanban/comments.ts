import {
  addKanbanComment,
  deleteKanbanComment,
  listKanbanComments,
  listKanbanEvents,
} from '@shumai/operations'
import { Permission, resolveEffectiveRole } from '@shumai/core/src/authz/authz'
import { kanbanService } from '@shumai/core/src/kanban/kanban'
import { notificationService } from '@shumai/core/src/notification/notification'
import { AuditAction } from '@shumai/dtos'
import { implementOperation } from '../implement'
import { badRequest } from '../errors'
import { taskAccess, taskContext, taskAudit, eventContext } from './shared'

export const listKanbanCommentsOp = implementOperation(listKanbanComments, {
  authz: taskAccess(Permission.Read),
  execute: async ({ taskId }) => ({ data: await kanbanService.listComments(taskId) }),
})
export const listKanbanEventsOp = implementOperation(listKanbanEvents, {
  authz: taskAccess(Permission.Read),
  execute: async ({ taskId }, { userId }) => ({
    data: await kanbanService.listEvents(taskId, userId),
  }),
})
export const addKanbanCommentOp = implementOperation(addKanbanComment, {
  authz: taskAccess(Permission.Read),
  prepare: taskContext,
  execute: async ({ taskId, body, attachments }, { userId }, task) => {
    if (!body.trim() && !attachments?.length)
      throw badRequest('Comment body or attachments required')
    const comment = await kanbanService.addComment(taskId, userId, body, attachments)
    await notificationService.notifyKanbanTaskEvent({
      ...eventContext(task, userId),
      type: 'kanban_task_comment_created',
      commentMessage: body,
      stakeholderIds: [task.creatorId, task.assigneeId, task.reporterId],
    })
    return comment
  },
  audit: (_, comment, _ctx, task) => taskAudit(AuditAction.kanban_comment_create, task, comment.id),
})
export const deleteKanbanCommentOp = implementOperation(deleteKanbanComment, {
  authz: taskAccess(Permission.Read),
  prepare: taskContext,
  execute: async ({ taskId, commentId }, { userId }, task) => {
    const role = await resolveEffectiveRole(task.teamId, undefined, userId)
    await kanbanService.deleteComment(taskId, commentId, userId, role)
    return { success: true }
  },
  audit: ({ commentId }, _out, _ctx, task) =>
    taskAudit(AuditAction.kanban_comment_delete, task, commentId),
})
