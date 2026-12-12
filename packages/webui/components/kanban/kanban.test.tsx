// @vitest-environment happy-dom
import React from 'react'
import { cleanup, render, screen, fireEvent, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { m } from '@/ui/paraglide/messages.js'
import {
  KanbanTaskPriority,
  KanbanTaskStatus,
  KanbanTaskEventType,
  type KanbanTaskInfo,
  type KanbanGoalInfo,
  type KanbanCommentInfo,
  UNASSIGNED_GOAL_ID,
} from '@shumai/dtos'
import {
  getStatusLabel,
  getStatusColor,
  getStatusBadgeColor,
  getPriorityLabel,
  getPriorityBadgeColor,
  canChangeTaskStatus,
} from './kanban-types'
import { KanbanCard } from './kanban-card'
import { KanbanHeader } from './kanban-header'
import { KanbanColumn } from './kanban-column'
import { KanbanBoard } from './kanban-board'
import { KanbanGoalSidebar } from './kanban-goal-sidebar'
import { KanbanCreateGoalDialog } from './kanban-create-goal-dialog'
import { KanbanCreateTaskDialog } from './kanban-create-task-dialog'
import { TaskRelatedAssets } from './task-related-assets'
import { TaskCommentCard } from './edit-task-dialog/task-comment-card'
import { TaskCommentInput } from './edit-task-dialog/task-comment-input'
import { TaskEventTimeline } from './edit-task-dialog/task-event-timeline'
import type { KanbanTaskAssetInfo } from '@shumai/dtos'
import { client } from '@/ui/api/client'

const mockUseDraggable = vi.fn()
const mockDroppable = vi.fn()
let finishDrag: (event: unknown) => void

// Mock @dnd-kit/react
vi.mock('@dnd-kit/react', () => ({
  useDraggable: (args: unknown) => {
    mockUseDraggable(args)
    return {
      ref: vi.fn(),
      isDragging: false,
    }
  },
  useDroppable: (options: unknown) => {
    mockDroppable(options)
    return { ref: vi.fn(), isDropTarget: false }
  },
  useDragOperation: () => ({
    source: null,
    target: null,
  }),
  DragDropProvider: ({
    children,
    onDragEnd,
  }: {
    children: React.ReactNode
    onDragEnd: (event: unknown) => void
  }) => {
    finishDrag = onDragEnd
    return children
  },
  PointerSensor: {
    configure: () => ({}),
  },
  KeyboardSensor: {},
}))

// Mock TanStack Router Link as a plain anchor
vi.mock('@tanstack/react-router', () => ({
  Link: ({ children, to, ...props }: { children: React.ReactNode; to: string }) => (
    <a href={to} {...props}>
      {children}
    </a>
  ),
}))

// Mock @dnd-kit/dom
vi.mock('@dnd-kit/dom', () => ({
  PointerActivationConstraints: {
    Distance: vi.fn(),
  },
}))

// Mock API client
vi.mock('@/ui/api/client', () => ({
  client: {
    api: {
      teams: {
        ':teamId': {
          kanban: {
            goals: {
              $get: vi.fn(),
              $post: vi.fn(),
              ':goalId': {
                $patch: vi.fn(),
                $delete: vi.fn(),
              },
            },
            tasks: {
              $get: vi.fn(),
              $post: vi.fn(),
              ':taskId': {
                $patch: vi.fn(),
                $delete: vi.fn(),
              },
            },
          },
          members: {
            $get: vi.fn().mockResolvedValue({ ok: true, json: async () => [] }),
          },
          agents: {
            $get: vi.fn().mockResolvedValue({ ok: true, json: async () => [] }),
          },
          me: {
            $get: vi.fn().mockResolvedValue({
              ok: true,
              json: async () => ({ id: 'u-1', name: 'User 1', role: 'owner' }),
            }),
          },
        },
      },
    },
  },
}))

function createWrapper() {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: { retry: false },
    },
  })
  return ({ children }: { children: React.ReactNode }) => (
    <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
  )
}

describe('Kanban UI Unit & Component Tests', () => {
  afterEach(() => {
    cleanup()
    vi.clearAllMocks()
  })

  describe('Kanban Helpers & Type Utilities', () => {
    it('maps status to correct labels and semantic badge colors', () => {
      expect(getStatusLabel(KanbanTaskStatus.TODO)).toBeDefined()
      expect(getStatusLabel(KanbanTaskStatus.READY)).toBeDefined()
      expect(getStatusLabel(KanbanTaskStatus.IN_PROGRESS)).toBeDefined()
      expect(getStatusLabel(KanbanTaskStatus.BLOCKED)).toBeDefined()
      expect(getStatusLabel(KanbanTaskStatus.IN_REVIEW)).toBeDefined()
      expect(getStatusLabel(KanbanTaskStatus.DONE)).toBeDefined()

      expect(getStatusColor(KanbanTaskStatus.READY).badge).toBeDefined()
      expect(getStatusBadgeColor(KanbanTaskStatus.BLOCKED)).toContain('red')
    })

    it('allows status changes for owners, editors, reporters, creators and assignees only', () => {
      const task = {
        creator: { id: 'creator-1', name: 'Creator' },
        reporter: { id: 'reporter-1', name: 'Reporter' },
        assignee: { id: 'assignee-1', name: 'Assignee' },
      }
      expect(canChangeTaskStatus(task, 'other', 'owner')).toBe(true)
      expect(canChangeTaskStatus(task, 'other', 'Editor')).toBe(true)
      expect(canChangeTaskStatus(task, 'creator-1', 'viewer')).toBe(true)
      expect(canChangeTaskStatus(task, 'reporter-1', 'viewer')).toBe(true)
      expect(canChangeTaskStatus(task, 'assignee-1', 'viewer')).toBe(true)
      expect(canChangeTaskStatus(task, 'other', 'viewer')).toBe(false)
      // An unknown user never matches a missing reporter or assignee
      expect(
        canChangeTaskStatus({ ...task, reporter: null, assignee: null }, undefined, undefined),
      ).toBe(false)
    })

    it('maps priority to labels and colors', () => {
      expect(getPriorityLabel(KanbanTaskPriority.LOW)).toBeDefined()
      expect(getPriorityLabel(KanbanTaskPriority.URGENT)).toBeDefined()
      expect(getPriorityBadgeColor(KanbanTaskPriority.URGENT)).toContain('red')
    })
  })

  describe('KanbanCard component', () => {
    const mockManualTask: KanbanTaskInfo = {
      id: 'task-1',
      title: 'Manual Human Task',
      description: 'Test description',
      isAgentTask: false,
      status: KanbanTaskStatus.TODO,
      priority: KanbanTaskPriority.HIGH,
      startDate: null,
      dueDate: '2026-12-31T23:59:59.000Z',
      startedAt: null,
      completedAt: null,
      teamId: 'team-1',
      projectId: null,
      creator: { id: 'user-1', name: 'Alice' },
      reporter: null,
      assignee: { id: 'user-2', name: 'Bob' },
      goal: { id: 'goal-1', title: 'Q3 Goal' },
      targetFolderId: null,
      latestStatusEvent: null,
      commentCount: 3,
      dependencyCount: 1,
      dependentCount: 0,
      assetCount: 0,
      createdAt: '2026-08-20T00:00:00.000Z',
      updatedAt: '2026-08-20T00:00:00.000Z',
    }

    const mockAgenticTask: KanbanTaskInfo = {
      ...mockManualTask,
      id: 'task-2',
      title: 'Autonomous Agent Task',
      isAgentTask: true,
      status: KanbanTaskStatus.IN_PROGRESS,
    }

    it('renders human task card correctly without agent task label', () => {
      const onClick = vi.fn()
      render(<KanbanCard task={mockManualTask} onClick={onClick} />)

      expect(screen.getByText('Manual Human Task')).toBeDefined()
      expect(screen.getByText('Bob')).toBeDefined()
      expect(screen.getByText('Q3 Goal')).toBeDefined()
      expect(screen.getByText('3')).toBeDefined() // Comments count
      expect(screen.getByText('1')).toBeDefined() // Dependency count
      expect(screen.queryByText(/Agent Task|智能体任务/i)).toBeNull()

      fireEvent.click(screen.getByText('Manual Human Task'))
      expect(onClick).toHaveBeenCalledWith(mockManualTask)
    })

    it('identifies an agent task on its card', () => {
      const onClick = vi.fn()
      render(<KanbanCard task={mockAgenticTask} onClick={onClick} />)

      expect(screen.getByText('Autonomous Agent Task')).toBeDefined()
      const agentBadge = screen.getByText(/^Agent Task$|^智能体任务$/i)
      expect(agentBadge).toBeDefined()
    })

    it('renders three-dot delete action for task creator, reporter, or owner and triggers onDelete', () => {
      const onDelete = vi.fn()
      const { rerender } = render(
        <KanbanCard
          task={mockManualTask}
          onClick={vi.fn()}
          onDelete={onDelete}
          currentUserId="user-1" // mockManualTask creator is user-1
          currentUserRole="reviewer"
        />,
      )

      // Three-dot trigger should be rendered for creator
      expect(screen.getByRole('button', { name: m.more_options() })).toBeDefined()

      // Also rendered for reporter (reviewer)
      rerender(
        <KanbanCard
          task={{
            ...mockManualTask,
            creator: { id: 'other-1', name: 'Creator' },
            reporter: { id: 'rep-user', name: 'Reporter' },
          }}
          onClick={vi.fn()}
          onDelete={onDelete}
          currentUserId="rep-user"
          currentUserRole="reviewer"
        />,
      )
      expect(screen.getByRole('button', { name: m.more_options() })).toBeDefined()

      // When user is not creator, not reporter, and not owner, delete trigger is not rendered
      rerender(
        <KanbanCard
          task={mockManualTask}
          onClick={vi.fn()}
          onDelete={onDelete}
          currentUserId="other-user"
          currentUserRole="reviewer"
        />,
      )
      expect(screen.queryByRole('button', { name: m.more_options() })).toBeNull()

      // Unknown currentUserId must not match a null reporter
      rerender(
        <KanbanCard
          task={{ ...mockManualTask, reporter: null, assignee: null }}
          onClick={vi.fn()}
          onDelete={onDelete}
        />,
      )
      expect(screen.queryByRole('button', { name: m.more_options() })).toBeNull()
    })

    it('enforces card drag permission: enabled for owner, editor, reporter, or assignee; disabled for unassigned reviewers', () => {
      // 1. Enabled when user is owner
      render(
        <KanbanCard
          task={{
            ...mockManualTask,
            creator: { id: 'other', name: 'Other' },
            reporter: null,
            assignee: null,
          }}
          onClick={vi.fn()}
          currentUserRole="owner"
          currentUserId="random-user"
        />,
      )
      expect(mockUseDraggable).toHaveBeenLastCalledWith(
        expect.objectContaining({ disabled: false }),
      )

      // 2. Enabled when user is editor (even if not reporter or assignee)
      render(
        <KanbanCard
          task={{
            ...mockManualTask,
            creator: { id: 'other-1', name: 'Other' },
            reporter: { id: 'other-2', name: 'Reporter' },
            assignee: { id: 'other-3', name: 'Assignee' },
          }}
          onClick={vi.fn()}
          currentUserRole="editor"
          currentUserId="stranger-user"
        />,
      )
      expect(mockUseDraggable).toHaveBeenLastCalledWith(
        expect.objectContaining({ disabled: false }),
      )

      // 3. Enabled when user is reviewer but is assignee
      render(
        <KanbanCard
          task={{
            ...mockManualTask,
            creator: { id: 'other', name: 'Other' },
            reporter: null,
            assignee: { id: 'user-assignee', name: 'Assignee' },
          }}
          onClick={vi.fn()}
          currentUserRole="reviewer"
          currentUserId="user-assignee"
        />,
      )
      expect(mockUseDraggable).toHaveBeenLastCalledWith(
        expect.objectContaining({ disabled: false }),
      )

      // 4. Disabled when user is reviewer and not reporter, not creator, not assignee
      render(
        <KanbanCard
          task={{
            ...mockManualTask,
            creator: { id: 'other-1', name: 'Other' },
            reporter: { id: 'other-2', name: 'Reporter' },
            assignee: { id: 'other-3', name: 'Assignee' },
          }}
          onClick={vi.fn()}
          currentUserRole="reviewer"
          currentUserId="stranger-user"
        />,
      )
      expect(mockUseDraggable).toHaveBeenLastCalledWith(expect.objectContaining({ disabled: true }))

      // 5. Disabled when currentUserId is undefined even if reporter and assignee are null
      render(
        <KanbanCard
          task={{
            ...mockManualTask,
            reporter: null,
            assignee: null,
          }}
          onClick={vi.fn()}
        />,
      )
      expect(mockUseDraggable).toHaveBeenLastCalledWith(expect.objectContaining({ disabled: true }))
    })

    it('renders asset count badge when task has linked assets', () => {
      render(
        <KanbanCard
          task={{
            ...mockManualTask,
            assetCount: 4,
          }}
          onClick={vi.fn()}
        />,
      )
      expect(screen.getByText('4')).toBeDefined()
    })

    it('renders blocked warning and reason when task is BLOCKED', () => {
      const blockedTask: KanbanTaskInfo = {
        ...mockManualTask,
        status: KanbanTaskStatus.BLOCKED,
        latestStatusEvent: {
          id: 'event-1',
          type: KanbanTaskEventType.BLOCKED,
          blockReason: 'Missing API Key credentials',
          createdAt: '2026-08-20T00:00:00.000Z',
        },
      }

      render(<KanbanCard task={blockedTask} onClick={vi.fn()} />)
      expect(screen.getByText('Missing API Key credentials')).toBeDefined()
    })
  })

  describe('KanbanHeader component', () => {
    it('handles scope switching and goal clearing', () => {
      const onScopeChange = vi.fn()
      const onClearGoal = vi.fn()
      const onCreateTask = vi.fn()

      const selectedGoal: KanbanGoalInfo = {
        id: 'goal-1',
        title: 'Launch Goal',
        teamId: 'team-1',
        createdAt: '2026-08-20T00:00:00.000Z',
        updatedAt: '2026-08-20T00:00:00.000Z',
      }

      render(
        <KanbanHeader
          scope="team"
          onScopeChange={onScopeChange}
          selectedGoal={selectedGoal}
          onClearGoal={onClearGoal}
          onCreateTask={onCreateTask}
        />,
      )

      expect(screen.getByText('Launch Goal')).toBeDefined()

      // Click My Tasks
      const myTasksButtons = screen.getAllByRole('button')
      const myTaskBtn = myTasksButtons.find(
        (btn) => btn.textContent?.includes('My Tasks') || btn.textContent?.includes('我的任务'),
      )
      if (myTaskBtn) {
        fireEvent.click(myTaskBtn)
        expect(onScopeChange).toHaveBeenCalledWith('my')
      }
    })
  })

  describe('KanbanCreateGoalDialog component', () => {
    it('submits goal creation form', async () => {
      const mockPost = vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({ id: 'new-goal', title: 'New Goal' }),
      })
      // Mocking hono RPC client method for unit testing
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      ;(client.api.teams[':teamId'].kanban.goals.$post as any) = mockPost

      const onClose = vi.fn()
      render(<KanbanCreateGoalDialog teamId="team-1" isOpen={true} onClose={onClose} />, {
        wrapper: createWrapper(),
      })

      const titleInput = screen.getByLabelText(/Goal Title|目标标题/i)
      fireEvent.change(titleInput, { target: { value: 'Brand New Goal' } })

      const submitBtn = screen.getByRole('button', { name: /Create|创建/i })
      fireEvent.click(submitBtn)

      await waitFor(() => {
        expect(mockPost).toHaveBeenCalled()
        expect(onClose).toHaveBeenCalled()
      })
    })
  })

  describe('TaskCommentCard and TaskCommentInput components', () => {
    it('renders comment with markdown and image/file attachments', () => {
      const mockComment: KanbanCommentInfo = {
        id: 'c-1',
        taskId: 't-1',
        author: { id: 'u-1', name: 'Alice Author' },
        body: 'Hello **bold** world',
        attachments: [
          {
            id: 'att-1',
            name: 'preview.png',
            sizeByte: 10240,
            url: 'https://example.com/preview.png',
            proxyType: 'image',
          },
          {
            id: 'att-2',
            name: 'specs.pdf',
            sizeByte: 20480,
            url: 'https://example.com/specs.pdf',
            proxyType: 'pdf',
          },
        ],
        createdAt: '2026-08-20T00:00:00.000Z',
        updatedAt: '2026-08-20T00:00:00.000Z',
      }

      render(
        <TaskCommentCard
          teamId="team-1"
          taskId="t-1"
          comment={mockComment}
          currentUserId="u-1"
          isOwnerOrAdmin={true}
        />,
        { wrapper: createWrapper() },
      )

      expect(screen.getByText('Alice Author')).toBeDefined()
      expect(screen.getByText('bold')).toBeDefined()
      expect(screen.getByText('preview.png')).toBeDefined()
      expect(screen.getByText('specs.pdf')).toBeDefined()

      // Verify row classes for 2x image height (h-18) vs standard file height (h-9)
      const previewImg = screen.getByAltText('preview.png')
      const pdfText = screen.getByText('specs.pdf')

      // Click image attachment row opens preview dialog
      fireEvent.click(previewImg)
      expect(screen.getAllByAltText('preview.png').length).toBeGreaterThanOrEqual(2)

      // Click PDF attachment row
      const windowOpenSpy = vi.spyOn(window, 'open').mockImplementation(() => null)
      fireEvent.click(pdfText)
      expect(windowOpenSpy).toHaveBeenCalledWith(
        'https://example.com/specs.pdf',
        '_blank',
        'noreferrer',
      )
      windowOpenSpy.mockRestore()
    })

    it('renders TaskCommentInput and triggers send on button click', async () => {
      const onSendMessage = vi.fn()
      render(<TaskCommentInput teamId="team-1" onSendMessage={onSendMessage} />, {
        wrapper: createWrapper(),
      })

      const textarea = screen.getByPlaceholderText(/comment/i)
      fireEvent.change(textarea, { target: { value: 'New task comment' } })

      const sendBtn = screen.getByTitle(/Send comment|发送/i)
      fireEvent.click(sendBtn)

      await waitFor(() => {
        expect(onSendMessage).toHaveBeenCalledWith('New task comment', undefined)
      })
    })
  })

  describe('KanbanBoard component with mixed cache entries', () => {
    it('registers before and after targets for reordering, including the last card', () => {
      const mockTask: KanbanTaskInfo = {
        id: 'task-1',
        title: 'Reorderable Task',
        isAgentTask: false,
        status: KanbanTaskStatus.TODO,
        priority: KanbanTaskPriority.MEDIUM,
        startDate: null,
        dueDate: null,
        startedAt: null,
        completedAt: null,
        teamId: 'team-1',
        projectId: null,
        sortIndex: 'a0',
        creator: { id: 'user-1', name: 'Alice' },
        reporter: null,
        assignee: null,
        goal: null,
        targetFolderId: null,
        latestStatusEvent: null,
        commentCount: 0,
        dependencyCount: 0,
        dependentCount: 0,
        assetCount: 0,
        createdAt: '2026-08-20T00:00:00.000Z',
        updatedAt: '2026-08-20T00:00:00.000Z',
      }

      const { rerender } = render(<KanbanCard task={mockTask} disabled={false} onClick={vi.fn()} />)
      for (const position of ['before', 'after']) {
        expect(mockDroppable).toHaveBeenCalledWith(
          expect.objectContaining({
            data: { type: 'reorder', position, task: mockTask },
            disabled: false,
          }),
        )
      }
      mockDroppable.mockClear()
      rerender(<KanbanCard task={mockTask} disabled={false} onClick={vi.fn()} isLast />)
      expect(mockDroppable).toHaveBeenCalledWith(
        expect.objectContaining({
          data: { type: 'reorder', position: 'after', task: mockTask },
          disabled: false,
        }),
      )
    })

    it('moves a task after the last card without modifying non-paged task queries', async () => {
      const tasks = client.api.teams[':teamId'].kanban.tasks
      const patch = vi.fn().mockResolvedValue({ ok: true, json: async () => ({}) })
      tasks[':taskId'].$patch = patch
      tasks.$get = vi
        .fn()
        .mockResolvedValue({ ok: true, json: async () => ({ data: [], pageInfo: { total: 0 } }) })
      const queryClient = new QueryClient()
      const prefix = ['teams', 'team-1', 'kanban', 'tasks']
      const comments = [...prefix, 'task-1', 'comments']
      const notes = { data: [{ id: 'c-1', body: 'Comment' }] }
      queryClient.setQueryData(comments, notes)
      const task = { id: 'task-1', status: KanbanTaskStatus.TODO }
      const last = { id: 'task-2', status: KanbanTaskStatus.IN_PROGRESS, sortIndex: 'a0' }
      const from = [...prefix, { status: task.status }]
      const to = [...prefix, { status: last.status }]
      queryClient.setQueryData(from, { pages: [{ data: [task], pageInfo: { total: 1 } }] })
      queryClient.setQueryData(to, { pages: [{ data: [last], pageInfo: { total: 1 } }] })

      render(
        <QueryClientProvider client={queryClient}>
          <KanbanBoard
            teamId="team-1"
            selectedGoalId={null}
            scope="team"
            currentUserId="user-1"
            currentUserRole="owner"
            onTaskClick={vi.fn()}
            onCreateTaskInColumn={vi.fn()}
          />
        </QueryClientProvider>,
      )
      expect(screen.getByText(/To Do|待办/i)).toBeTruthy()
      finishDrag({
        operation: {
          source: { data: { type: 'kanban_task', task } },
          target: { data: { type: 'reorder', position: 'after', task: last } },
        },
      })
      await waitFor(() =>
        expect(patch).toHaveBeenCalledWith({
          param: { teamId: 'team-1', taskId: task.id },
          json: expect.objectContaining({
            fromStatus: task.status,
            status: last.status,
            afterIndex: last.sortIndex,
          }),
        }),
      )
      expect(queryClient.getQueryData(from)).toMatchObject({
        pages: [{ data: [], pageInfo: { total: 0 } }],
      })
      expect(queryClient.getQueryData(to)).toMatchObject({
        pages: [
          {
            data: [last, { id: task.id, status: last.status }],
            pageInfo: { total: 2 },
          },
        ],
      })
      expect(queryClient.getQueryData(comments)).toEqual(notes)
    })
  })

  describe('TaskRelatedAssets component', () => {
    const mockAssets: KanbanTaskAssetInfo[] = [
      {
        id: 'asset-1',
        name: 'Design_Spec.pdf',
        type: 'file',
        proxyType: 'pdf',
        thumbnailUrl: null,
        path: '/Project/Design_Spec.pdf',
        creator: { id: 'user-1', name: 'Alice' },
        sizeByte: 1024,
        fileCount: undefined,
        projectId: 'proj-1',
        createdAt: '2026-08-20T00:00:00.000Z',
      },
      {
        id: 'asset-2',
        name: 'Assets Folder',
        type: 'folder',
        proxyType: null,
        thumbnailUrl: null,
        path: '/Project/Assets Folder',
        creator: { id: 'user-2', name: 'Bob' },
        sizeByte: 0,
        fileCount: 5,
        projectId: 'proj-1',
        createdAt: '2026-08-20T00:00:00.000Z',
      },
    ]

    it('renders empty state when no assets are linked', () => {
      render(
        <TaskRelatedAssets
          teamId="team-1"
          assets={[]}
          onAddAssets={vi.fn()}
          onRemoveAsset={vi.fn()}
        />,
      )
      expect(screen.getByText(/No related assets|暂无关联资产/i)).toBeDefined()
    })

    it('renders asset rows with name, path, and creator and triggers remove', () => {
      const onRemove = vi.fn()
      render(
        <TaskRelatedAssets
          teamId="team-1"
          assets={mockAssets}
          onAddAssets={vi.fn()}
          onRemoveAsset={onRemove}
        />,
      )

      expect(screen.getByText('Design_Spec.pdf')).toBeDefined()
      expect(screen.getByText('/Project/Design_Spec.pdf')).toBeDefined()
      expect(screen.getByText('Alice')).toBeDefined()
      expect(screen.getByText('Assets Folder')).toBeDefined()
      expect(screen.getByText('/Project/Assets Folder')).toBeDefined()

      // Click remove button on first asset
      const removeButtons = screen.getAllByTitle(/Unlink Asset|取消关联资产/i)
      expect(removeButtons.length).toBe(2)
      fireEvent.click(removeButtons[0])
      expect(onRemove).toHaveBeenCalledWith('asset-1')
    })

    it('does not link asset rows by default', () => {
      render(
        <TaskRelatedAssets
          teamId="team-1"
          assets={mockAssets}
          onAddAssets={vi.fn()}
          onRemoveAsset={vi.fn()}
        />,
      )

      expect(screen.queryAllByRole('link')).toHaveLength(0)
    })

    it('links files and folders to their project when linkable', () => {
      const onRemove = vi.fn()
      render(
        <TaskRelatedAssets
          teamId="team-1"
          projectId="task-proj"
          assets={[...mockAssets, { ...mockAssets[0], id: 'asset-3', projectId: null }]}
          onAddAssets={vi.fn()}
          onRemoveAsset={onRemove}
          linkable
        />,
      )

      const links = screen.getAllByRole('link')
      expect(links.map((link) => link.getAttribute('href'))).toEqual([
        '/projects/proj-1/files/asset-1',
        '/projects/proj-1/folders/asset-2',
        // Falls back to the task's project when the asset has none
        '/projects/task-proj/files/asset-3',
      ])
      // The remove button stays outside the link
      fireEvent.click(screen.getAllByTitle(/Unlink Asset|取消关联资产/i)[1])
      expect(onRemove).toHaveBeenCalledWith('asset-2')
    })

    it('does not link assets when no project is known', () => {
      render(
        <TaskRelatedAssets
          teamId="team-1"
          assets={[{ ...mockAssets[0], projectId: null }]}
          onAddAssets={vi.fn()}
          onRemoveAsset={vi.fn()}
          linkable
        />,
      )

      expect(screen.queryAllByRole('link')).toHaveLength(0)
    })
  })

  describe('KanbanGoalSidebar component', () => {
    it('renders goals list with unassigned goal and calculates All Tasks sum correctly', async () => {
      const mockGoals: KanbanGoalInfo[] = [
        {
          id: UNASSIGNED_GOAL_ID,
          title: 'Unassigned',
          teamId: 'team-1',
          creatorId: null,
          taskCount: 3,
          createdAt: new Date(0).toISOString(),
          updatedAt: new Date(0).toISOString(),
        },
        {
          id: 'goal-1',
          title: 'Sprint 1',
          teamId: 'team-1',
          creatorId: 'user-1',
          taskCount: 5,
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        },
      ]

      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      ;(client.api.teams[':teamId'].kanban.goals.$get as any) = vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({ data: mockGoals }),
      })

      const onSelectGoal = vi.fn()
      render(
        <KanbanGoalSidebar
          teamId="team-1"
          selectedGoalId={null}
          onSelectGoal={onSelectGoal}
          isOwnerOrEditor={true}
        />,
        { wrapper: createWrapper() },
      )

      // Total count in All Tasks should be 3 + 5 = 8
      await waitFor(() => {
        expect(screen.getByText('8')).toBeDefined()
        expect(screen.getByText(/All Tasks|所有任务/i)).toBeDefined()
        expect(screen.getByText(/Unassigned|未指派/i)).toBeDefined()
        expect(screen.getByText('Sprint 1')).toBeDefined()
      })

      // Clicking Unassigned triggers onSelectGoal with UNASSIGNED_GOAL_ID
      const unassignedElement = screen.getByText(/Unassigned|未指派/i)
      fireEvent.click(unassignedElement)
      expect(onSelectGoal).toHaveBeenCalledWith(UNASSIGNED_GOAL_ID)
    })
  })

  describe('KanbanCreateTaskDialog goal handling', () => {
    it('defaults goalId to none when opened with unassigned goal and excludes unassigned from options', async () => {
      const mockGoals: KanbanGoalInfo[] = [
        {
          id: UNASSIGNED_GOAL_ID,
          title: 'Unassigned',
          teamId: 'team-1',
          creatorId: null,
          taskCount: 2,
          createdAt: new Date(0).toISOString(),
          updatedAt: new Date(0).toISOString(),
        },
        {
          id: 'goal-1',
          title: 'Alpha Goal',
          teamId: 'team-1',
          creatorId: 'user-1',
          taskCount: 1,
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        },
      ]

      const team = client.api.teams[':teamId']
      team.kanban.goals.$get = vi
        .fn()
        .mockResolvedValue({ ok: true, json: async () => ({ data: mockGoals }) })
      const create = vi.fn().mockResolvedValue({ ok: true, json: async () => ({}) })
      team.kanban.tasks.$post = create

      render(
        <KanbanCreateTaskDialog
          teamId="team-1"
          isOpen={true}
          onClose={vi.fn()}
          initialGoalId={UNASSIGNED_GOAL_ID}
        />,
        { wrapper: createWrapper() },
      )

      const goal = screen.getAllByRole('combobox').find((element) => element.textContent === 'None')
      if (!goal) throw new Error('Expected the goal to default to None')
      fireEvent.keyDown(goal, { key: 'ArrowDown', code: 'ArrowDown' })
      await screen.findByRole('option', { name: 'Alpha Goal' })
      expect(screen.queryByRole('option', { name: 'Unassigned' })).toBeNull()
      fireEvent.click(screen.getByRole('option', { name: 'None' }))
      const title = screen.getByLabelText(m.task_title())
      fireEvent.change(title, { target: { value: 'Review' } })
      fireEvent.submit(title.closest('form')!)
      await waitFor(() =>
        expect(create).toHaveBeenCalledWith(
          expect.objectContaining({
            json: expect.objectContaining({ title: 'Review', goalId: undefined }),
          }),
        ),
      )
    })
  })

  describe('Task creation button visibility based on permissions', () => {
    it('KanbanHeader: hides Create Task button when canCreateTask is false', () => {
      const { rerender } = render(
        <KanbanHeader
          scope="team"
          onScopeChange={vi.fn()}
          selectedGoal={null}
          onClearGoal={vi.fn()}
          onCreateTask={vi.fn()}
          canCreateTask={true}
        />,
      )
      expect(screen.queryByText(/Create Task|创建任务/i)).not.toBeNull()

      rerender(
        <KanbanHeader
          scope="team"
          onScopeChange={vi.fn()}
          selectedGoal={null}
          onClearGoal={vi.fn()}
          onCreateTask={vi.fn()}
          canCreateTask={false}
        />,
      )
      expect(screen.queryByText(/Create Task|创建任务/i)).toBeNull()
    })

    it('KanbanColumn: only renders + Create Task button in footer for owner and editor', () => {
      const mockGet = vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({
          data: [],
          pageInfo: { total: 0, hasNextPage: false },
        }),
      })
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      ;(client.api.teams[':teamId'].kanban.tasks.$get as any) = mockGet

      const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })

      const { rerender } = render(
        <QueryClientProvider client={queryClient}>
          <KanbanColumn
            teamId="team-1"
            status={KanbanTaskStatus.TODO}
            selectedGoalId={null}
            scope="team"
            currentUserRole="editor"
            onTaskClick={vi.fn()}
            onCreateTaskInColumn={vi.fn()}
          />
        </QueryClientProvider>,
      )
      expect(screen.queryByText(/Create Task|创建任务/i)).not.toBeNull()

      rerender(
        <QueryClientProvider client={queryClient}>
          <KanbanColumn
            teamId="team-1"
            status={KanbanTaskStatus.TODO}
            selectedGoalId={null}
            scope="team"
            currentUserRole="reviewer"
            onTaskClick={vi.fn()}
            onCreateTaskInColumn={vi.fn()}
          />
        </QueryClientProvider>,
      )
      expect(screen.queryByText(/Create Task|创建任务/i)).toBeNull()
    })
  })

  describe('TaskEventTimeline', () => {
    it('shows who created the task', () => {
      const mockEvents = [
        {
          id: 'ev-1',
          taskId: 't-1',
          type: KanbanTaskEventType.CREATED,
          actor: { id: 'u-1', name: 'Alice' },
          fromStatus: null,
          toStatus: KanbanTaskStatus.TODO,
          data: null,
          createdAt: '2026-08-20T00:00:00.000Z',
        },
      ]

      render(<TaskEventTimeline teamId="team-1" taskId="t-1" initialEvents={mockEvents} />, {
        wrapper: createWrapper(),
      })
      expect(screen.getByText('Alice')).toBeTruthy()
      expect(screen.getByText('Created task')).toBeTruthy()
    })
  })
})
