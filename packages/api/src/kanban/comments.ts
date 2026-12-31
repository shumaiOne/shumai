import { zValidator } from '@hono/zod-validator'
import { Hono } from 'hono'
import {
  runOperation,
  addKanbanCommentOp,
  listKanbanCommentsOp,
  deleteKanbanCommentOp,
  listKanbanEventsOp,
} from '@shumai/core/src/operations'
import { kanbanService } from '@shumai/core/src/kanban/kanban'
import { authzService, Permission, ResourceType } from '@shumai/core/src/authz/authz'

import { createKanbanCommentSchema, postAttachmentRequestSchema } from '@shumai/dtos'
import type { Prisma } from '@shumai/db'

type User = Prisma.UserGetPayload<Record<string, never>>
const route = new Hono<{ Variables: { user: User } }>()
  .post(
    '/teams/:teamId/kanban/attachments',
    zValidator('json', postAttachmentRequestSchema),
    async (c) => {
      const { teamId } = c.req.param()
      const req = c.req.valid('json')
      const user = c.get('user')

      await authzService.hasPermission({
        user,
        permission: Permission.Read,
        type: ResourceType.Team,
        id: teamId,
      })

      const attachment = await kanbanService.createAttachment(teamId, user.id, req)
      return c.json(attachment)
    },
  )
  .post(
    '/teams/:teamId/kanban/tasks/:taskId/comments',
    zValidator('json', createKanbanCommentSchema),
    async (c) => {
      const { teamId, taskId } = c.req.param()
      const req = c.req.valid('json')
      const user = c.get('user')
      const result = await runOperation(
        addKanbanCommentOp,
        { via: 'api', userId: user.id, teamId },
        {
          taskId,
          body: req.body,
          attachments: req.attachments?.map((a) => ({
            ...a,
            contentType: a.contentType ?? undefined,
            proxyType: a.proxyType ?? undefined,
          })),
        },
      )
      return c.json(result)
    },
  )
  .get('/teams/:teamId/kanban/tasks/:taskId/comments', async (c) => {
    const { teamId, taskId } = c.req.param()
    const user = c.get('user')
    const result = await runOperation(
      listKanbanCommentsOp,
      { via: 'api', userId: user.id, teamId },
      { taskId },
    )
    return c.json(result)
  })
  .delete('/teams/:teamId/kanban/tasks/:taskId/comments/:commentId', async (c) => {
    const { teamId, taskId, commentId } = c.req.param()
    const user = c.get('user')
    const result = await runOperation(
      deleteKanbanCommentOp,
      { via: 'api', userId: user.id, teamId },
      { taskId, commentId },
    )
    return c.json(result)
  })
  .get('/teams/:teamId/kanban/tasks/:taskId/events', async (c) => {
    const { teamId, taskId } = c.req.param()
    const user = c.get('user')
    const result = await runOperation(
      listKanbanEventsOp,
      { via: 'api', userId: user.id, teamId },
      { taskId },
    )
    return c.json(result)
  })

export default route
