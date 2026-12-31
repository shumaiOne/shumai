import { z } from 'zod'

// Tool schemas must be JSON serializable and usable by the standalone CLI without Prisma.
export const kanbanDefaults = {
  category: 'kanban',
  defaultEnabled: false,
  surfaces: ['agent', 'mcp', 'cli'],
} as const

export const taskId = z.string().min(1).describe('Kanban task ID.')
export const goalId = z.string().min(1).describe('Kanban goal ID.')
export const assetId = z.string().min(1).describe('Shumai asset ID.')
export const teamId = z
  .string()
  .min(1)
  .optional()
  .describe('Team ID. Defaults to the active or sole team.')
export const status = z
  .enum(['TODO', 'READY', 'IN_PROGRESS', 'BLOCKED', 'IN_REVIEW', 'DONE'])
  .describe('Board column.')
export const priority = z.enum(['LOW', 'MEDIUM', 'HIGH', 'URGENT']).describe('Task priority.')
export const success = z.object({
  success: z.boolean().describe('Whether the operation succeeded.'),
})
const timestamp = z.preprocess(
  (v: string | Date) => (v instanceof Date ? v.toISOString() : v),
  z.string(),
)
const timestamps = {
  createdAt: timestamp.describe('Creation time.'),
  updatedAt: timestamp.describe('Last update time.'),
}
const user = z.object({
  id: z.string().describe('User ID.'),
  name: z.string().describe('Display name.'),
  image: z.string().optional().describe('Avatar URL.'),
})
const proxyType = z.enum(['image', 'video', 'audio', 'pdf', '3d'])
const attachment = z.object({
  id: z.string().describe('Attachment ID.'),
  name: z.string().describe('File name.'),
  sizeByte: z.number().describe('File size in bytes.'),
  contentType: z.string().optional().describe('MIME type.'),
  proxyType: proxyType.optional().describe('Preview format.'),
})
export const uploadedAttachment = attachment.extend({
  key: z.string().describe('Upload key issued to the comment author.'),
})
export const comment = z.object({
  id: z.string().describe('Comment ID.'),
  taskId,
  author: user.describe('Comment author.'),
  body: z.string().describe('Comment text.'),
  attachments: z
    .array(
      attachment.extend({
        contentType: z.string().nullish().describe('MIME type.'),
        proxyType: proxyType.nullish().describe('Preview format.'),
        url: z.string().describe('Signed attachment URL.'),
      }),
    )
    .describe('Attached files.'),
  ...timestamps,
})
const eventBase = z.object({
  id: z.string().describe('Event ID.'),
  actor: user.nullish().describe('User who made the change.'),
  type: z
    .enum([
      'CREATED',
      'STATUS_CHANGED',
      'ASSIGNED',
      'UNASSIGNED',
      'COMMENTED',
      'CHANGES_REQUESTED',
      'BLOCKED',
      'UNBLOCKED',
      'PRIORITY_CHANGED',
      'GOAL_CHANGED',
      'DEPENDENCY_ADDED',
      'DEPENDENCY_REMOVED',
    ])
    .describe('Kind of task change.'),
  createdAt: timestamps.createdAt,
})
export const event = eventBase.extend({
  taskId,
  fromStatus: status.nullish().describe('Previous column.'),
  toStatus: status.nullish().describe('New column.'),
  data: z
    .looseObject({
      summary: z.string().optional().describe('Change summary.'),
      blockReason: z.string().optional().describe('Reason for blocking.'),
      blockKind: z.string().optional().describe('Block category.'),
      reason: z.string().optional().describe('Reason supplied with a transition.'),
      assets: z
        .array(
          z.object({
            id: assetId,
            type: z.string().optional().describe('Asset kind.'),
            name: z.string().optional().describe('Asset name.'),
            description: z.string().optional().describe('Asset description.'),
          }),
        )
        .optional()
        .describe('Related assets.'),
    })
    .nullish()
    .describe('Event-specific details.'),
})
export const linkedAsset = z.object({
  id: assetId,
  name: z.string().describe('Asset name.'),
  type: z.string().describe('Asset kind.'),
  proxyType: proxyType.nullish().describe('Preview format.'),
  thumbnailUrl: z.string().nullish().describe('Thumbnail URL.'),
  path: z.string().describe('Folder path.'),
  creator: user.nullish().describe('Creator.'),
  sizeByte: z.number().optional().describe('Size in bytes.'),
  fileCount: z.number().optional().describe('Number of files.'),
  projectId: z.string().nullish().describe('Containing project.'),
  createdAt: timestamps.createdAt,
})
const goalSummary = z.object({ id: goalId, title: z.string().describe('Goal title.') })
export const goal = goalSummary.extend({
  description: z.string().nullish().describe('Goal description.'),
  teamId: z.string().describe('Owning team.'),
  creatorId: z.string().nullish().describe('Creator ID.'),
  taskCount: z.number().optional().describe('Visible task count.'),
  ...timestamps,
})
const taskSummary = z.object({
  id: taskId,
  title: z.string().describe('Task title.'),
  isAgentTask: z.boolean().describe('Whether this is an agent task.'),
  status,
  priority,
  sortIndex: z.string().nullish().describe('Position within the column.'),
})
export const task = taskSummary.extend({
  description: z.string().nullish().describe('Task description.'),
  startDate: timestamp.nullish().describe('Scheduled start.'),
  dueDate: timestamp.nullish().describe('Deadline.'),
  startedAt: timestamp.nullish().describe('Actual start time.'),
  completedAt: timestamp.nullish().describe('Completion time.'),
  teamId: z.string().describe('Owning team.'),
  projectId: z.string().nullish().describe('Project scope, or null for team-wide.'),
  projectName: z.string().optional().describe('Project name.'),
  targetFolderId: z.string().nullish().describe('Visible delivery folder ID.'),
  targetFolderProjectId: z.string().optional().describe('Delivery project ID.'),
  targetFolderName: z.string().optional().describe('Delivery folder name.'),
  creator: user.describe('Task creator.'),
  reporter: user.nullish().describe('Reporter.'),
  assignee: user.nullish().describe('Assignee.'),
  goal: goalSummary.nullish().describe('Associated goal.'),
  latestStatusEvent: eventBase
    .extend({
      summary: z.string().optional().describe('Summary.'),
      blockReason: z.string().optional().describe('Blocking reason.'),
      blockKind: z.string().optional().describe('Block category.'),
      reason: z.string().optional().describe('Transition reason.'),
    })
    .nullish()
    .describe('Most recent status change.'),
  commentCount: z.number().describe('Number of comments.'),
  dependencyCount: z.number().describe('Visible prerequisites.'),
  dependentCount: z.number().describe('Visible dependents.'),
  assetCount: z.number().describe('Number of linked assets.'),
  ...timestamps,
})
export const taskDetail = task.extend({
  dependencies: z.array(taskSummary).describe('Visible prerequisite tasks.'),
  dependents: z.array(taskSummary).describe('Visible tasks depending on this task.'),
  assets: z.array(linkedAsset).describe('Linked assets.'),
  comments: z.array(comment).describe('Task discussion.'),
  events: z.array(event).describe('Visible task history.'),
})
