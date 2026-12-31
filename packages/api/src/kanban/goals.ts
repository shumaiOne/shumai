import { zValidator } from '@hono/zod-validator'
import { Hono } from 'hono'
import {
  runOperation,
  createKanbanGoalOp,
  listKanbanGoalsOp,
  getKanbanGoalOp,
  updateKanbanGoalOp,
  deleteKanbanGoalOp,
} from '@shumai/core/src/operations'

import {
  createKanbanGoalSchema,
  updateKanbanGoalSchema,
  listKanbanGoalsRequestSchema,
} from '@shumai/dtos'
import type { Prisma } from '@shumai/db'

type User = Prisma.UserGetPayload<Record<string, never>>
const route = new Hono<{ Variables: { user: User } }>()
  .post('/teams/:teamId/kanban/goals', zValidator('json', createKanbanGoalSchema), async (c) => {
    const { teamId } = c.req.param()
    const req = c.req.valid('json')
    const user = c.get('user')
    const result = await runOperation(
      createKanbanGoalOp,
      { via: 'api', userId: user.id, teamId },
      { teamId, ...req },
    )
    return c.json(result)
  })
  .get(
    '/teams/:teamId/kanban/goals',
    zValidator('query', listKanbanGoalsRequestSchema),
    async (c) => {
      const { teamId } = c.req.param()
      const req = c.req.valid('query')
      const user = c.get('user')
      const result = await runOperation(
        listKanbanGoalsOp,
        { via: 'api', userId: user.id, teamId },
        { teamId, ...req },
      )
      return c.json(result)
    },
  )
  .get('/teams/:teamId/kanban/goals/:goalId', async (c) => {
    const { teamId, goalId } = c.req.param()
    const user = c.get('user')
    const result = await runOperation(
      getKanbanGoalOp,
      { via: 'api', userId: user.id, teamId },
      { goalId },
    )
    return c.json(result)
  })
  .patch(
    '/teams/:teamId/kanban/goals/:goalId',
    zValidator('json', updateKanbanGoalSchema),
    async (c) => {
      const { teamId, goalId } = c.req.param()
      const req = c.req.valid('json')
      const user = c.get('user')
      const result = await runOperation(
        updateKanbanGoalOp,
        { via: 'api', userId: user.id, teamId },
        {
          goalId,
          ...req,
          description: req.description ?? undefined,
          clearDescription: req.description === null,
        },
      )
      return c.json(result)
    },
  )
  .delete('/teams/:teamId/kanban/goals/:goalId', async (c) => {
    const { teamId, goalId } = c.req.param()
    const user = c.get('user')
    const result = await runOperation(
      deleteKanbanGoalOp,
      { via: 'api', userId: user.id, teamId },
      { goalId },
    )
    return c.json(result)
  })

export default route
