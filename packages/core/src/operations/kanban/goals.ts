import {
  listKanbanGoals,
  getKanbanGoal,
  createKanbanGoal,
  updateKanbanGoal,
  deleteKanbanGoal,
} from '@shumai/operations'
import { Permission, ResourceType, resolveEffectiveRole } from '@shumai/core/src/authz/authz'
import { kanbanService } from '@shumai/core/src/kanban/kanban'
import { AuditAction } from '@shumai/dtos'
import { implementOperation } from '../implement'
import { badRequest } from '../errors'
import { teamAccess, teamScope } from './shared'
import type { OperationContext } from '../context'

const goalAccess =
  (permission: Permission) =>
  ({ goalId }: { goalId: string }) => [{ permission, type: ResourceType.KanbanGoal, id: goalId }]
async function goalContext({ goalId }: { goalId: string }, ctx: OperationContext) {
  const { teamId } = await kanbanService.getGoal(goalId)
  if (ctx.teamId && ctx.teamId !== teamId) throw badRequest('Goal belongs to another team')
  return { teamId, role: await resolveEffectiveRole(teamId, undefined, ctx.userId) }
}
export const listKanbanGoalsOp = implementOperation(listKanbanGoals, {
  authz: teamAccess(Permission.Read),
  prepare: teamScope,
  execute: async (_input, ctx, teamId) => ({
    data: await kanbanService.listGoals(teamId, {}, ctx.userId),
  }),
})
export const getKanbanGoalOp = implementOperation(getKanbanGoal, {
  authz: goalAccess(Permission.Read),
  execute: async ({ goalId }, ctx) =>
    kanbanService.getGoal(goalId, { teamId: await teamScope({}, ctx), userId: ctx.userId }),
})
export const createKanbanGoalOp = implementOperation(createKanbanGoal, {
  authz: teamAccess(Permission.Admin),
  prepare: teamScope,
  execute: async ({ title, description }, ctx, teamId) =>
    kanbanService.createGoal(
      teamId,
      { title, description },
      ctx.userId,
      await resolveEffectiveRole(teamId, undefined, ctx.userId),
    ),
  audit: (_, goal) => [
    { action: AuditAction.kanban_goal_create, teamId: goal.teamId, itemId: goal.id },
  ],
})
export const updateKanbanGoalOp = implementOperation(updateKanbanGoal, {
  authz: goalAccess(Permission.Admin),
  prepare: goalContext,
  execute: async ({ goalId, clearDescription, ...changes }, _ctx, { role }) => {
    if (clearDescription && changes.description !== undefined)
      throw badRequest('Cannot set and clear description together')
    return kanbanService.updateGoal(
      goalId,
      clearDescription ? { ...changes, description: null } : changes,
      role,
    )
  },
  audit: (_, goal) => [
    { action: AuditAction.kanban_goal_update, teamId: goal.teamId, itemId: goal.id },
  ],
})
export const deleteKanbanGoalOp = implementOperation(deleteKanbanGoal, {
  authz: goalAccess(Permission.Admin),
  prepare: goalContext,
  execute: async ({ goalId }, _ctx, { role }) => {
    await kanbanService.deleteGoal(goalId, role)
    return { ok: true }
  },
  audit: ({ goalId }, _out, _ctx, { teamId }) => [
    { action: AuditAction.kanban_goal_delete, teamId, itemId: goalId },
  ],
})
