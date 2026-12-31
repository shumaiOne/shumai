import { z } from 'zod'
import { defineOperation } from '../define'
import { kanbanDefaults, taskId, comment, event, success, uploadedAttachment } from './schemas'

export const listKanbanComments = defineOperation({
  ...kanbanDefaults,
  name: 'list_kanban_comments',
  title: 'List Kanban Comments',
  description: 'Read the comments on a Kanban task.',
  input: z.object({ taskId }),
  output: z.object({ data: z.array(comment).describe('Task comments.') }),
  annotations: { readOnly: true, destructive: false },
  cli: { command: ['kanban', 'comment', 'ls'], positional: ['taskId'] },
})

export const addKanbanComment = defineOperation({
  ...kanbanDefaults,
  name: 'add_kanban_comment',
  title: 'Add Kanban Comment',
  description: 'Post a comment to a Kanban task as the current user.',
  input: z.object({
    taskId,
    body: z.string().describe('Comment text.'),
    attachments: z
      .array(uploadedAttachment)
      .optional()
      .describe('Existing Kanban uploads belonging to the caller.'),
  }),
  output: comment,
  annotations: { readOnly: false, destructive: false },
  cli: {
    command: ['kanban', 'comment', 'add'],
    positional: ['taskId', 'body'],
    omit: ['attachments'],
  },
})

export const deleteKanbanComment = defineOperation({
  ...kanbanDefaults,
  name: 'delete_kanban_comment',
  title: 'Delete Kanban Comment',
  description: 'Delete a Kanban task comment as its author or a team owner.',
  input: z.object({ taskId, commentId: z.string().min(1).describe('Comment ID.') }),
  output: success,
  annotations: { readOnly: false, destructive: true },
  cli: { command: ['kanban', 'comment', 'delete'], positional: ['taskId', 'commentId'] },
})

export const listKanbanEvents = defineOperation({
  ...kanbanDefaults,
  name: 'list_kanban_events',
  title: 'List Kanban Events',
  description: 'Read visible change history for a Kanban task.',
  input: z.object({ taskId }),
  output: z.object({ data: z.array(event).describe('Task events, newest first.') }),
  annotations: { readOnly: true, destructive: false },
  cli: { command: ['kanban', 'task', 'events'], positional: ['taskId'] },
})
