import { z } from 'zod'
import { defineOperation } from '../define'
import { kanbanDefaults, goalId, goal, teamId } from './schemas'

export const listKanbanGoals = defineOperation({
  ...kanbanDefaults,
  name: 'list_kanban_goals',
  title: 'List Kanban Goals',
  description:
    'List Kanban goals with visible task counts, including the virtual unassigned group.',
  input: z.object({ teamId }),
  output: z.object({ data: z.array(goal).describe('Goals with task counts.') }),
  annotations: { readOnly: true, destructive: false },
  cli: { command: ['kanban', 'goal', 'ls'], positional: [] },
})

export const getKanbanGoal = defineOperation({
  ...kanbanDefaults,
  name: 'get_kanban_goal',
  title: 'Get Kanban Goal',
  description: 'Read a Kanban goal and the number of tasks visible to you.',
  input: z.object({ goalId }),
  output: goal,
  annotations: { readOnly: true, destructive: false },
  cli: { command: ['kanban', 'goal', 'get'], positional: ['goalId'] },
})

export const createKanbanGoal = defineOperation({
  ...kanbanDefaults,
  name: 'create_kanban_goal',
  title: 'Create Kanban Goal',
  description: 'Create a Kanban goal. Team owners only.',
  input: z.object({
    teamId,
    title: z.string().min(1).describe('Goal title.'),
    description: z.string().optional().describe('Goal details.'),
  }),
  output: goal,
  annotations: { readOnly: false, destructive: false },
  cli: { command: ['kanban', 'goal', 'create'], positional: ['title'] },
})

export const updateKanbanGoal = defineOperation({
  ...kanbanDefaults,
  name: 'update_kanban_goal',
  title: 'Update Kanban Goal',
  description: 'Edit a Kanban goal. Team owners only.',
  input: z.object({
    goalId,
    title: z.string().min(1).optional().describe('New goal title.'),
    description: z.string().optional().describe('New goal details.'),
    clearDescription: z.boolean().optional().describe('Remove the description.'),
  }),
  output: goal,
  annotations: { readOnly: false, destructive: false },
  cli: { command: ['kanban', 'goal', 'update'], positional: ['goalId'] },
})

export const deleteKanbanGoal = defineOperation({
  ...kanbanDefaults,
  name: 'delete_kanban_goal',
  title: 'Delete Kanban Goal',
  description: 'Delete a Kanban goal. Team owners only.',
  input: z.object({ goalId }),
  output: z.object({ ok: z.boolean().describe('Whether the goal was deleted.') }),
  annotations: { readOnly: false, destructive: true },
  cli: { command: ['kanban', 'goal', 'delete'], positional: ['goalId'] },
})
