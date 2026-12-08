// @vitest-environment happy-dom
import React from 'react'
import {
  act,
  cleanup,
  fireEvent,
  render,
  renderHook,
  screen,
  waitFor,
} from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { QueryClient, QueryClientProvider, type InfiniteData } from '@tanstack/react-query'
import {
  KanbanTaskPriority,
  KanbanTaskStatus,
  type KanbanTaskDetail,
  type KanbanTaskInfo,
  type ListKanbanTasksResponse,
} from '@shumai/dtos'
import { useMoveKanbanTask } from '../use-move-kanban-task'
import { TaskInfoForm } from './task-info-form'

const mockPatchTask = vi.fn()

// Replace the Radix Select with a native <select> so options can be chosen in happy-dom.
vi.mock('@/ui/components/ui/select', async () => {
  const ReactModule = await import('react')
  const SelectContext = ReactModule.createContext<{
    value?: string
    onValueChange?: (value: string) => void
    disabled?: boolean
  }>({})
  return {
    Select: ({
      value,
      onValueChange,
      disabled,
      children,
    }: {
      value?: string
      onValueChange?: (value: string) => void
      disabled?: boolean
      children?: React.ReactNode
    }) => (
      <SelectContext.Provider value={{ value, onValueChange, disabled }}>
        {children}
      </SelectContext.Provider>
    ),
    SelectTrigger: ({ children, ...props }: { children?: React.ReactNode }) => (
      <div {...props}>{children}</div>
    ),
    SelectValue: () => null,
    SelectContent: ({ children }: { children?: React.ReactNode }) => {
      const ctx = ReactModule.useContext(SelectContext)
      return (
        <select
          value={ctx.value}
          disabled={ctx.disabled}
          onChange={(e) => ctx.onValueChange?.(e.target.value)}
        >
          {children}
        </select>
      )
    },
    SelectItem: ({ value }: { value: string; children?: React.ReactNode }) => (
      <option value={value}>{value}</option>
    ),
  }
})

vi.mock('@/ui/api/client', () => ({
  client: {
    api: {
      teams: {
        ':teamId': {
          kanban: {
            goals: {
              $get: vi.fn().mockResolvedValue({ ok: true, json: async () => ({ data: [] }) }),
            },
            tasks: {
              ':taskId': {
                $patch: (...args: unknown[]) => mockPatchTask(...args),
              },
            },
          },
          members: {
            $get: vi.fn().mockResolvedValue({ ok: true, json: async () => [] }),
          },
          agents: {
            $get: vi.fn().mockResolvedValue({ ok: true, json: async () => [] }),
          },
        },
      },
    },
  },
}))

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

const TEAM_ID = 'team-1'

const baseTask: KanbanTaskInfo = {
  id: 'task-1',
  title: 'Phone task',
  description: null,
  isAgentTask: false,
  status: KanbanTaskStatus.TODO,
  priority: KanbanTaskPriority.MEDIUM,
  startDate: null,
  dueDate: null,
  startedAt: null,
  completedAt: null,
  teamId: TEAM_ID,
  projectId: null,
  sortIndex: 'a0',
  creator: { id: 'creator-1', name: 'Creator' },
  reporter: null,
  assignee: { id: 'assignee-1', name: 'Assignee' },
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

const taskDetail: KanbanTaskDetail = {
  ...baseTask,
  dependencies: [],
  dependents: [],
  assets: [],
  comments: [],
  events: [],
}

function makeColumnPage(tasks: KanbanTaskInfo[]): InfiniteData<ListKanbanTasksResponse> {
  return {
    pages: [{ data: tasks, pageInfo: { total: tasks.length, hasNextPage: false } }],
    pageParams: [undefined],
  } as unknown as InfiniteData<ListKanbanTasksResponse>
}

function columnKey(status: KanbanTaskStatus) {
  return [
    'teams',
    TEAM_ID,
    'kanban',
    'tasks',
    { status, goalId: null, assigneeId: undefined },
  ] as const
}

function createQueryClient() {
  return new QueryClient({ defaultOptions: { queries: { retry: false } } })
}

function mockPatch(impl: () => Promise<unknown>) {
  mockPatchTask.mockReset()
  mockPatchTask.mockImplementation(impl)
  return mockPatchTask
}

function getStatusSelect() {
  const field = screen.getByTestId('task-status-field')
  return field.querySelector('select') as HTMLSelectElement
}

describe('TaskInfoForm status field', () => {
  afterEach(() => {
    cleanup()
    vi.clearAllMocks()
  })

  it('shows the current status and moves the task via the board update path', async () => {
    const patch = mockPatch(async () => ({
      ok: true,
      json: async () => ({ ...baseTask, status: KanbanTaskStatus.IN_PROGRESS }),
    }))
    const queryClient = createQueryClient()
    queryClient.setQueryData(['teams', TEAM_ID, 'kanban', 'task', baseTask.id], taskDetail)

    render(
      <QueryClientProvider client={queryClient}>
        <TaskInfoForm teamId={TEAM_ID} task={taskDetail} canEdit />
      </QueryClientProvider>,
    )

    const select = getStatusSelect()
    expect(select.disabled).toBe(false)

    fireEvent.change(select, { target: { value: KanbanTaskStatus.IN_PROGRESS } })

    await waitFor(() => expect(patch).toHaveBeenCalledTimes(1))
    expect(patch).toHaveBeenCalledWith({
      param: { teamId: TEAM_ID, taskId: baseTask.id },
      json: {
        fromStatus: KanbanTaskStatus.TODO,
        status: KanbanTaskStatus.IN_PROGRESS,
        reason: undefined,
        beforeIndex: undefined,
        afterIndex: undefined,
      },
    })
  })

  it('does not send an update when the same status is selected', async () => {
    const patch = mockPatch(async () => ({ ok: true, json: async () => baseTask }))
    render(
      <QueryClientProvider client={createQueryClient()}>
        <TaskInfoForm teamId={TEAM_ID} task={taskDetail} canEdit />
      </QueryClientProvider>,
    )

    fireEvent.change(getStatusSelect(), { target: { value: KanbanTaskStatus.TODO } })
    await new Promise((r) => setTimeout(r, 0))
    expect(patch).not.toHaveBeenCalled()
  })

  it('shows the status read-only for users who cannot change it', () => {
    render(
      <QueryClientProvider client={createQueryClient()}>
        <TaskInfoForm
          teamId={TEAM_ID}
          task={taskDetail}
          canEdit={false}
          currentUserId="someone-else"
          currentUserRole="viewer"
        />
      </QueryClientProvider>,
    )

    expect(getStatusSelect().disabled).toBe(true)
  })

  it('lets the assignee change status even without general edit rights', () => {
    render(
      <QueryClientProvider client={createQueryClient()}>
        <TaskInfoForm
          teamId={TEAM_ID}
          task={taskDetail}
          canEdit={false}
          currentUserId="assignee-1"
          currentUserRole="viewer"
        />
      </QueryClientProvider>,
    )

    expect(getStatusSelect().disabled).toBe(false)
  })

  it('disables the status select while a status move is in flight', async () => {
    let resolvePatch: (value: unknown) => void = () => {}
    mockPatch(
      () =>
        new Promise((resolve) => {
          resolvePatch = resolve
        }),
    )

    render(
      <QueryClientProvider client={createQueryClient()}>
        <TaskInfoForm teamId={TEAM_ID} task={taskDetail} canEdit />
      </QueryClientProvider>,
    )

    const select = getStatusSelect()
    expect(select.disabled).toBe(false)

    fireEvent.change(select, { target: { value: KanbanTaskStatus.IN_PROGRESS } })

    await waitFor(() => expect(getStatusSelect().disabled).toBe(true))

    await act(async () => {
      resolvePatch({
        ok: true,
        json: async () => ({ ...baseTask, status: KanbanTaskStatus.IN_PROGRESS }),
      })
    })

    await waitFor(() => expect(getStatusSelect().disabled).toBe(false))
  })
})

describe('useMoveKanbanTask', () => {
  afterEach(() => {
    cleanup()
    vi.clearAllMocks()
  })

  it('optimistically moves the task to the end of the target column and updates the detail', async () => {
    let resolvePatch: (value: unknown) => void = () => {}
    mockPatch(
      () =>
        new Promise((resolve) => {
          resolvePatch = resolve
        }),
    )
    const queryClient = createQueryClient()
    const doneTask: KanbanTaskInfo = {
      ...baseTask,
      id: 'task-done',
      status: KanbanTaskStatus.DONE,
      sortIndex: 'a5',
    }
    queryClient.setQueryData(columnKey(KanbanTaskStatus.TODO), makeColumnPage([baseTask]))
    queryClient.setQueryData(columnKey(KanbanTaskStatus.DONE), makeColumnPage([doneTask]))
    queryClient.setQueryData(['teams', TEAM_ID, 'kanban', 'task', baseTask.id], taskDetail)

    const wrapper = ({ children }: { children: React.ReactNode }) => (
      <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
    )
    const { result } = renderHook(() => useMoveKanbanTask(TEAM_ID), { wrapper })

    act(() => {
      result.current.mutate({
        taskId: baseTask.id,
        fromStatus: KanbanTaskStatus.TODO,
        status: KanbanTaskStatus.DONE,
      })
    })

    await waitFor(() => {
      const done = queryClient.getQueryData<InfiniteData<ListKanbanTasksResponse>>(
        columnKey(KanbanTaskStatus.DONE),
      )
      expect(done?.pages[0]?.data.map((t) => t.id)).toEqual(['task-done', 'task-1'])
    })

    const todo = queryClient.getQueryData<InfiniteData<ListKanbanTasksResponse>>(
      columnKey(KanbanTaskStatus.TODO),
    )
    expect(todo?.pages[0]?.data).toEqual([])
    expect(
      queryClient.getQueryData<KanbanTaskDetail>(['teams', TEAM_ID, 'kanban', 'task', baseTask.id])
        ?.status,
    ).toBe(KanbanTaskStatus.DONE)

    await act(async () => {
      resolvePatch({ ok: true, json: async () => ({ ...baseTask, status: KanbanTaskStatus.DONE }) })
    })
  })

  it('rolls back the detail and columns when the server rejects the move', async () => {
    mockPatch(async () => ({
      ok: false,
      json: async () => ({ message: 'Task status has been modified by another user.' }),
    }))
    const queryClient = createQueryClient()
    queryClient.setQueryData(columnKey(KanbanTaskStatus.TODO), makeColumnPage([baseTask]))
    queryClient.setQueryData(['teams', TEAM_ID, 'kanban', 'task', baseTask.id], taskDetail)
    // Keep cached data in place after the rollback instead of refetching (no queryFn in tests).
    const invalidate = vi.spyOn(queryClient, 'invalidateQueries').mockResolvedValue()

    const wrapper = ({ children }: { children: React.ReactNode }) => (
      <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
    )
    const { result } = renderHook(() => useMoveKanbanTask(TEAM_ID), { wrapper })

    act(() => {
      result.current.mutate({
        taskId: baseTask.id,
        fromStatus: KanbanTaskStatus.TODO,
        status: KanbanTaskStatus.BLOCKED,
      })
    })

    await waitFor(() => expect(result.current.isError).toBe(true))
    expect(
      queryClient.getQueryData<KanbanTaskDetail>(['teams', TEAM_ID, 'kanban', 'task', baseTask.id])
        ?.status,
    ).toBe(KanbanTaskStatus.TODO)
    const todo = queryClient.getQueryData<InfiniteData<ListKanbanTasksResponse>>(
      columnKey(KanbanTaskStatus.TODO),
    )
    expect(todo?.pages[0]?.data.map((t) => t.id)).toEqual(['task-1'])
    expect(invalidate).toHaveBeenCalledWith({
      queryKey: ['teams', TEAM_ID, 'kanban', 'task', baseTask.id],
    })
  })
})
