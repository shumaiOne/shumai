import { zValidator } from '@hono/zod-validator'
import { Hono } from 'hono'
import {
  runOperation,
  createKanbanTaskOp,
  listKanbanTasksOp,
  getKanbanTaskOp,
  updateKanbanTaskOp,
  deleteKanbanTaskOp,
  listKanbanTaskAssetsOp,
  linkKanbanTaskAssetsOp,
  unlinkKanbanTaskAssetOp,
  listAssetKanbanTasksOp,
} from '@shumai/core/src/operations'
import { clearableTaskFields } from '@shumai/operations'

import {
  createKanbanTaskSchema,
  updateKanbanTaskSchema,
  listKanbanTasksRequestSchema,
  linkTaskAssetsSchema,
  linkAssetToTaskSchema,
} from '@shumai/dtos'
import type { Prisma } from '@shumai/db'

type User = Prisma.UserGetPayload<Record<string, never>>
const route = new Hono<{ Variables: { user: User } }>()
  .post('/teams/:teamId/kanban/tasks', zValidator('json', createKanbanTaskSchema), async (c) => {
    const { teamId } = c.req.param()
    const req = c.req.valid('json')
    const user = c.get('user')
    const result = await runOperation(
      createKanbanTaskOp,
      { via: 'api', userId: user.id, teamId },
      { teamId, ...req },
    )
    return c.json(result)
  })
  .get(
    '/teams/:teamId/kanban/tasks',
    zValidator('query', listKanbanTasksRequestSchema),
    async (c) => {
      const { teamId } = c.req.param()
      const req = c.req.valid('query')
      const user = c.get('user')
      const result = await runOperation(
        listKanbanTasksOp,
        { via: 'api', userId: user.id, teamId },
        { teamId, ...req },
      )
      const { total, endCursor } = result.pageInfo
      return c.json({ data: result.data, pageInfo: { total, cursor: endCursor ?? undefined } })
    },
  )
  .get('/teams/:teamId/kanban/tasks/:taskId', async (c) => {
    const { teamId, taskId } = c.req.param()
    const user = c.get('user')
    const result = await runOperation(
      getKanbanTaskOp,
      { via: 'api', userId: user.id, teamId },
      { taskId },
    )
    return c.json(result)
  })
  .patch(
    '/teams/:teamId/kanban/tasks/:taskId',
    zValidator('json', updateKanbanTaskSchema),
    async (c) => {
      const { teamId, taskId } = c.req.param()
      const req = c.req.valid('json')
      const user = c.get('user')
      // Tool schemas use explicit clears because models often send null for omitted options.
      const clearFields = clearableTaskFields.filter((key) => req[key] === null)
      const fields = Object.fromEntries(Object.entries(req).filter(([, value]) => value !== null))

      const result = await runOperation(
        updateKanbanTaskOp,
        { via: 'api', userId: user.id, teamId },
        { taskId, ...fields, ...(clearFields.length ? { clearFields } : {}) },
      )
      return c.json(result)
    },
  )
  .delete('/teams/:teamId/kanban/tasks/:taskId', async (c) => {
    const { teamId, taskId } = c.req.param()
    const user = c.get('user')
    const result = await runOperation(
      deleteKanbanTaskOp,
      { via: 'api', userId: user.id, teamId },
      { taskId },
    )
    return c.json(result)
  })
  .get('/teams/:teamId/kanban/tasks/:taskId/assets', async (c) => {
    const { teamId, taskId } = c.req.param()
    const user = c.get('user')
    const result = await runOperation(
      listKanbanTaskAssetsOp,
      { via: 'api', userId: user.id, teamId },
      { taskId },
    )
    return c.json(result.data)
  })
  .post(
    '/teams/:teamId/kanban/tasks/:taskId/assets',
    zValidator('json', linkTaskAssetsSchema),
    async (c) => {
      const { teamId, taskId } = c.req.param()
      const req = c.req.valid('json')
      const user = c.get('user')
      const result = await runOperation(
        linkKanbanTaskAssetsOp,
        { via: 'api', userId: user.id, teamId },
        { taskId, assetIds: req.assetIds },
      )
      return c.json(result)
    },
  )
  .delete('/teams/:teamId/kanban/tasks/:taskId/assets/:assetId', async (c) => {
    const { teamId, taskId, assetId } = c.req.param()
    const user = c.get('user')
    const result = await runOperation(
      unlinkKanbanTaskAssetOp,
      { via: 'api', userId: user.id, teamId },
      { taskId, assetId },
    )
    return c.json(result)
  })
  .get('/teams/:teamId/kanban/assets/:assetId/tasks', async (c) => {
    const { teamId, assetId } = c.req.param()
    const user = c.get('user')
    const result = await runOperation(
      listAssetKanbanTasksOp,
      { via: 'api', userId: user.id, teamId },
      { teamId, assetId },
    )
    return c.json(result)
  })
  .post(
    '/teams/:teamId/kanban/assets/:assetId/tasks',
    zValidator('json', linkAssetToTaskSchema),
    async (c) => {
      const { teamId, assetId } = c.req.param()
      const req = c.req.valid('json')
      const user = c.get('user')
      const result = await runOperation(
        linkKanbanTaskAssetsOp,
        { via: 'api', userId: user.id, teamId },
        { taskId: req.taskId, assetIds: [assetId] },
      )
      return c.json(result)
    },
  )
  .delete('/teams/:teamId/kanban/assets/:assetId/tasks/:taskId', async (c) => {
    const { teamId, assetId, taskId } = c.req.param()
    const user = c.get('user')
    const result = await runOperation(
      unlinkKanbanTaskAssetOp,
      { via: 'api', userId: user.id, teamId },
      { taskId, assetId },
    )
    return c.json(result)
  })

export default route
