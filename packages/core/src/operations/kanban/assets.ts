import {
  listKanbanTaskAssets,
  linkKanbanTaskAssets,
  unlinkKanbanTaskAsset,
  listAssetKanbanTasks,
} from '@shumai/operations'
import { Permission } from '@shumai/core/src/authz/authz'
import { kanbanService } from '@shumai/core/src/kanban/kanban'
import { AuditAction } from '@shumai/dtos'
import { implementOperation } from '../implement'
import { teamScope, teamAccess, taskAccess, assetChecks, taskContext, taskAudit } from './shared'

export const listKanbanTaskAssetsOp = implementOperation(listKanbanTaskAssets, {
  authz: taskAccess(Permission.Read),
  execute: async ({ taskId }, { userId }) => ({
    data: await kanbanService.listTaskAssets(taskId, userId),
  }),
})
export const listAssetKanbanTasksOp = implementOperation(listAssetKanbanTasks, {
  authz: async (input, ctx) => [
    ...(await teamAccess(Permission.Read)(input, ctx)),
    ...assetChecks([input.assetId]),
  ],
  prepare: teamScope,
  execute: async ({ assetId }, { userId }, teamId) => {
    const data = await kanbanService.listTasksForAsset(teamId, assetId, userId)
    return { data, total: data.length }
  },
})
export const linkKanbanTaskAssetsOp = implementOperation(linkKanbanTaskAssets, {
  authz: (input) => [...taskAccess(Permission.Edit)(input), ...assetChecks(input.assetIds)],
  prepare: taskContext,
  execute: async ({ taskId, assetIds }, _ctx, { teamId }) => {
    if (assetIds.length === 1) await kanbanService.linkAsset(teamId, taskId, assetIds[0])
    else await kanbanService.linkAssets(teamId, taskId, assetIds)
    return { success: true }
  },
  audit: (_input, _out, _ctx, task) => taskAudit(AuditAction.kanban_task_update, task),
})
export const unlinkKanbanTaskAssetOp = implementOperation(unlinkKanbanTaskAsset, {
  authz: (input) => [...taskAccess(Permission.Edit)(input), ...assetChecks([input.assetId])],
  prepare: taskContext,
  execute: async ({ taskId, assetId }, _ctx, { teamId }) => {
    await kanbanService.unlinkAsset(teamId, taskId, assetId)
    return { success: true }
  },
  audit: (_input, _out, _ctx, task) => taskAudit(AuditAction.kanban_task_update, task),
})
