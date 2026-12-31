import { z } from 'zod'
import { defineOperation } from '../define'
import { kanbanDefaults, taskId, assetId, teamId, linkedAsset, task, success } from './schemas'

export const listKanbanTaskAssets = defineOperation({
  ...kanbanDefaults,
  name: 'list_kanban_task_assets',
  title: 'List Kanban Task Assets',
  description: 'List assets linked to a Kanban task.',
  input: z.object({ taskId }),
  output: z.object({ data: z.array(linkedAsset).describe('Linked assets.') }),
  annotations: { readOnly: true, destructive: false },
  cli: { command: ['kanban', 'asset', 'ls'], positional: ['taskId'] },
})

export const linkKanbanTaskAssets = defineOperation({
  ...kanbanDefaults,
  name: 'link_kanban_task_assets',
  title: 'Link Kanban Task Assets',
  description:
    'Link one or more readable assets to a Kanban task without replacing existing links.',
  input: z.object({ taskId, assetIds: z.array(assetId).min(1).describe('Asset IDs to link.') }),
  output: success,
  annotations: { readOnly: false, destructive: false },
  cli: { command: ['kanban', 'asset', 'link'], positional: ['taskId', 'assetIds'] },
})

export const unlinkKanbanTaskAsset = defineOperation({
  ...kanbanDefaults,
  name: 'unlink_kanban_task_asset',
  title: 'Unlink Kanban Task Asset',
  description: 'Remove an asset link from a Kanban task without deleting the file.',
  input: z.object({ taskId, assetId }),
  output: success,
  annotations: { readOnly: false, destructive: false },
  cli: { command: ['kanban', 'asset', 'unlink'], positional: ['taskId', 'assetId'] },
})

export const listAssetKanbanTasks = defineOperation({
  ...kanbanDefaults,
  name: 'list_asset_kanban_tasks',
  title: 'List Asset Kanban Tasks',
  description: 'List visible Kanban tasks linked to an asset.',
  input: z.object({ teamId, assetId }),
  output: z.object({
    data: z.array(task).describe('Visible linked tasks.'),
    total: z.number().describe('Number of visible tasks.'),
  }),
  annotations: { readOnly: true, destructive: false },
  cli: { command: ['kanban', 'asset', 'tasks'], positional: ['assetId'] },
})
