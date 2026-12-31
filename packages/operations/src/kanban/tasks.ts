import { z } from 'zod'
import { defineOperation } from '../define'
import {
  assetId,
  goalId,
  kanbanDefaults,
  priority,
  status,
  success,
  task,
  taskDetail,
  taskId,
  teamId,
} from './schemas'

const title = z.string().min(1).describe('Task title.')
const projectId = z
  .string()
  .min(1)
  .optional()
  .describe('Project ID. Omit on creation for a team-wide task.')
const assigneeId = z.string().min(1).optional().describe('Assignee user ID.')
const reporterId = z.string().min(1).optional().describe('Reporter user ID.')
const isAgentTask = z.boolean().optional().describe('Whether the task is for an agent.')
const date = z.string().refine((value) => !Number.isNaN(Date.parse(value)), 'Invalid date')
const fields = {
  description: z.string().optional().describe('Task details.'),
  projectId,
  assigneeId,
  reporterId,
  priority: priority.optional().describe('Task priority.'),
  goalId: goalId.optional().describe('Goal to associate with the task.'),
  startDate: date.optional().describe('Planned start as an ISO date or timestamp.'),
  dueDate: date.optional().describe('Deadline as an ISO date or timestamp.'),
  targetFolderId: z
    .string()
    .min(1)
    .optional()
    .describe('Destination folder ID for delivered files.'),
  parentIds: z
    .array(taskId)
    .optional()
    .describe(
      'Complete list of prerequisite task IDs. An empty list clears visible prerequisites.',
    ),
  assetIds: z
    .array(assetId)
    .optional()
    .describe('Complete list of linked asset IDs. An empty list removes all visible links.'),
}

export const listKanbanTasks = defineOperation({
  ...kanbanDefaults,
  name: 'list_kanban_tasks',
  title: 'List Kanban Tasks',
  description:
    'List visible Kanban tasks in board order. Filter by project, goal, status, priority, assignee, reporter or agent task. Pass pageInfo.endCursor as after for the next page.',
  input: z.object({
    teamId,
    projectId,
    assigneeId,
    reporterId,
    isAgentTask,
    goalId: goalId.optional().describe('Goal ID or "unassigned" for tasks without a goal.'),
    priority: fields.priority,
    status: status.optional().describe('Filter by board column.'),
    first: z.number().int().min(1).max(200).optional().describe('Page size, default 20.'),
    after: z.string().optional().describe('Cursor from the previous page.'),
  }),
  output: z.object({
    data: z.array(task).describe('Matching tasks.'),
    pageInfo: z
      .object({
        total: z.number().optional().describe('Total matching tasks.'),
        hasNextPage: z.boolean().describe('Whether more tasks exist.'),
        endCursor: z.string().nullable().describe('Next page cursor when more tasks exist.'),
      })
      .describe('Pagination details.'),
  }),
  annotations: { readOnly: true, destructive: false },
  cli: { command: ['kanban', 'task', 'ls'] },
})
export const getKanbanTask = defineOperation({
  ...kanbanDefaults,
  name: 'get_kanban_task',
  title: 'Get Kanban Task',
  description:
    'Read one Kanban task with dependencies, linked assets, comments and visible history.',
  input: z.object({ taskId }),
  output: taskDetail,
  annotations: { readOnly: true, destructive: false },
  cli: { command: ['kanban', 'task', 'get'], positional: ['taskId'] },
})
export const createKanbanTask = defineOperation({
  ...kanbanDefaults,
  name: 'create_kanban_task',
  title: 'Create Kanban Task',
  description:
    'Create a Kanban task in TODO, optionally scoped to a project, assigned to a user or linked to assets and prerequisites.',
  input: z.object({ teamId, title, isAgentTask, ...fields }),
  output: task,
  annotations: { readOnly: false, destructive: false },
  cli: { command: ['kanban', 'task', 'create'], positional: ['title'] },
})
export const clearableTaskFields = [
  'description',
  'projectId',
  'goalId',
  'assigneeId',
  'reporterId',
  'startDate',
  'dueDate',
  'targetFolderId',
  'assetIds',
  'parentIds',
] as const
export const updateKanbanTask = defineOperation({
  ...kanbanDefaults,
  name: 'update_kanban_task',
  title: 'Update Kanban Task',
  description:
    'Edit, assign, reorder or move a Kanban task. Only supply changed fields. Use fromStatus to reject stale moves and clearFields to unset values.',
  input: z.object({
    taskId,
    title: title.optional().describe('New task title.'),
    ...fields,
    status: status.optional().describe('Destination column.'),
    fromStatus: status.optional().describe('Expected current column for conflict detection.'),
    reason: z.string().optional().describe('Reason for blocking or requesting changes.'),
    beforeIndex: z.string().optional().describe('Position before this sort index.'),
    afterIndex: z.string().optional().describe('Position after this sort index.'),
    clearFields: z
      .array(z.enum(clearableTaskFields))
      .optional()
      .describe('Fields to clear. Clearing projectId moves the task to team-wide scope.'),
  }),
  output: task,
  annotations: { readOnly: false, destructive: false },
  cli: { command: ['kanban', 'task', 'update'], positional: ['taskId'] },
})
export const deleteKanbanTask = defineOperation({
  ...kanbanDefaults,
  name: 'delete_kanban_task',
  title: 'Delete Kanban Task',
  description: 'Permanently delete a Kanban task and its discussion. Linked files are retained.',
  input: z.object({ taskId }),
  output: success,
  annotations: { readOnly: false, destructive: true },
  cli: { command: ['kanban', 'task', 'delete'], positional: ['taskId'] },
})
