import { useCallback, useEffect, useRef, useState } from 'react'
import { DragDropProvider, KeyboardSensor, PointerSensor, type DragEndEvent } from '@dnd-kit/react'
import { PointerActivationConstraints } from '@dnd-kit/dom'
import { useMutation, useQueryClient, type InfiniteData } from '@tanstack/react-query'
import { client } from '@/ui/api/client'
import { toast } from 'sonner'
import { m } from '@/ui/paraglide/messages.js'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/ui/components/ui/alert-dialog'
import { Loader2 } from 'lucide-react'
import { KanbanTaskStatus, type KanbanTaskInfo, type ListKanbanTasksResponse } from '@shumai/dtos'
import { KANBAN_STATUS_COLUMNS, getStatusLabel } from './kanban-types'
import { KanbanColumn } from './kanban-column'
import { cn } from '@/ui/lib/utils'

/**
 * Touch drags start only after a short hold, so a horizontal swipe scrolls the board
 * instead of picking up a card. Mouse and pen keep the 8 px distance threshold.
 */
export function getPointerActivationConstraints(event: Pick<PointerEvent, 'pointerType'>) {
  if (event.pointerType === 'touch') {
    return [new PointerActivationConstraints.Delay({ value: 250, tolerance: 5 })]
  }
  return [new PointerActivationConstraints.Distance({ value: 8 })]
}

interface KanbanBoardProps {
  teamId: string
  selectedGoalId: string | null
  scope: 'team' | 'my'
  currentUserId?: string
  currentUserRole?: string
  onTaskClick: (task: KanbanTaskInfo) => void
  onCreateTaskInColumn: (status: KanbanTaskStatus) => void
}

export function KanbanBoard({
  teamId,
  selectedGoalId,
  scope,
  currentUserId,
  currentUserRole,
  onTaskClick,
  onCreateTaskInColumn,
}: KanbanBoardProps) {
  const queryClient = useQueryClient()
  const [taskToDelete, setTaskToDelete] = useState<KanbanTaskInfo | null>(null)

  const { mutate: deleteTask, isPending: isDeleting } = useMutation({
    mutationFn: async (taskId: string) => {
      const res = await client.api.teams[':teamId'].kanban.tasks[':taskId'].$delete({
        param: { teamId, taskId },
      })
      if (!res.ok) {
        const err = await res.json().catch(() => ({ message: m.error() }))
        throw new Error((err as { message?: string }).message || m.error())
      }
      return await res.json()
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['teams', teamId, 'kanban', 'tasks'] })
      queryClient.invalidateQueries({ queryKey: ['teams', teamId, 'kanban', 'goals'] })
      toast.success(m.task_deleted())
      setTaskToDelete(null)
    },
    onError: (err) => {
      toast.error(err.message)
    },
  })

  // Unified Update Mutation with Optimistic Updates
  const { mutate: updateTask } = useMutation({
    mutationFn: async ({
      taskId,
      fromStatus,
      status,
      reason,
      beforeIndex,
      afterIndex,
    }: {
      taskId: string
      fromStatus?: KanbanTaskStatus
      status: KanbanTaskStatus
      reason?: string
      beforeIndex?: string
      afterIndex?: string
      targetTaskId?: string
      position?: 'before' | 'after'
    }) => {
      const res = await client.api.teams[':teamId'].kanban.tasks[':taskId'].$patch({
        param: { teamId, taskId },
        json: { fromStatus, status, reason, beforeIndex, afterIndex },
      })
      if (!res.ok) {
        const err = await res.json().catch(() => ({ message: m.error() }))
        throw new Error((err as { message?: string }).message || m.error())
      }
      return await res.json()
    },
    onMutate: async ({ taskId, status, targetTaskId, position }) => {
      // Cancel any outgoing refetches so they don't overwrite optimistic update
      await queryClient.cancelQueries({ queryKey: ['teams', teamId, 'kanban', 'tasks'] })

      // Snapshot previous state
      const previousQueries = queryClient.getQueriesData({
        queryKey: ['teams', teamId, 'kanban', 'tasks'],
      })

      let movedTask: KanbanTaskInfo | null = null

      // Helper to check if a query is a Kanban column infinite query
      const isColumnQuery = (queryKey: readonly unknown[]) => {
        return (
          queryKey[0] === 'teams' &&
          queryKey[1] === teamId &&
          queryKey[2] === 'kanban' &&
          queryKey[3] === 'tasks' &&
          typeof queryKey[4] === 'object' &&
          queryKey[4] !== null &&
          'status' in queryKey[4]
        )
      }

      // 1. Remove task from current column in cache and save it
      queryClient.setQueriesData<InfiniteData<ListKanbanTasksResponse>>(
        {
          predicate: (query) => isColumnQuery(query.queryKey),
        },
        (oldData) => {
          if (!oldData || !Array.isArray(oldData.pages)) return oldData

          let found = false
          const newPages = oldData.pages.map((page) => {
            if (!page || !Array.isArray(page.data)) return page
            const task = page.data.find((t) => t.id === taskId)
            if (task) {
              movedTask = { ...task, status }
              found = true
              return {
                ...page,
                data: page.data.filter((t) => t.id !== taskId),
                pageInfo: {
                  ...page.pageInfo,
                  total: Math.max(0, (page.pageInfo?.total ?? page.data.length) - 1),
                },
              }
            }
            return page
          })

          return found ? { ...oldData, pages: newPages } : oldData
        },
      )

      // 2. Insert task into destination column cache at target position
      if (movedTask) {
        const taskToAdd = movedTask
        queryClient.setQueriesData<InfiniteData<ListKanbanTasksResponse>>(
          {
            predicate: (query) => {
              if (!isColumnQuery(query.queryKey)) return false
              const filter = query.queryKey[4] as { status?: KanbanTaskStatus } | undefined
              return filter?.status === status
            },
          },
          (oldData) => {
            if (!oldData || !Array.isArray(oldData.pages)) return oldData

            const allItems = oldData.pages
              .flatMap((page) => page?.data ?? [])
              .filter((t) => t.id !== taskId)

            let insertIndex = allItems.length
            if (targetTaskId) {
              const idx = allItems.findIndex((t) => t.id === targetTaskId)
              if (idx !== -1) {
                insertIndex = position === 'before' ? idx : idx + 1
              }
            }

            allItems.splice(insertIndex, 0, taskToAdd)

            let pointer = 0
            const newPages = oldData.pages.map((page, pageIdx) => {
              const pageSize = page?.data ? page.data.length : 0
              const takeSize =
                pageIdx === 0 && pageSize === 0
                  ? 1
                  : pageIdx === oldData.pages.length - 1
                    ? allItems.length - pointer
                    : pageSize
              const pageData = allItems.slice(pointer, pointer + takeSize)
              pointer += takeSize
              return {
                ...page,
                data: pageData,
                pageInfo: {
                  ...page?.pageInfo,
                  total: (page?.pageInfo?.total ?? 0) + 1,
                },
              }
            })

            if (pointer < allItems.length && newPages.length > 0) {
              const lastPageIndex = newPages.length - 1
              newPages[lastPageIndex] = {
                ...newPages[lastPageIndex],
                data: [...(newPages[lastPageIndex]?.data ?? []), ...allItems.slice(pointer)],
              }
            }

            return {
              ...oldData,
              pages: newPages,
            }
          },
        )
      }

      return { previousQueries }
    },
    onError: (err, _variables, context) => {
      if (context?.previousQueries) {
        for (const [queryKey, data] of context.previousQueries) {
          queryClient.setQueryData(queryKey, data)
        }
      }
      toast.error(err.message)
    },
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: ['teams', teamId, 'kanban', 'tasks'] })
    },
  })

  const handleDragEnd = (event: DragEndEvent) => {
    if (event.canceled) return
    const { source, target } = event.operation
    if (!source || !target) return

    const sourceData = source.data as { type?: string; task?: KanbanTaskInfo } | undefined
    if (sourceData?.type !== 'kanban_task' || !sourceData.task) return
    const task = sourceData.task

    // Check status change permission
    const isOwner = currentUserRole?.toLowerCase() === 'owner'
    const isEditor = currentUserRole?.toLowerCase() === 'editor'
    const isReporter = task.reporter?.id === currentUserId || task.creator?.id === currentUserId
    const isAssignee = task.assignee?.id === currentUserId
    if (!isOwner && !isEditor && !isReporter && !isAssignee) {
      toast.error(m.cannot_change_task_status_permission())
      return
    }

    const targetData = target.data as
      | { type?: 'reorder'; task?: KanbanTaskInfo; position?: 'before' | 'after' }
      | { type?: 'kanban_column'; status?: KanbanTaskStatus; lastTask?: KanbanTaskInfo }
      | undefined

    if (!targetData) return

    if (targetData.type === 'reorder' && targetData.task && targetData.position) {
      const targetTask = targetData.task
      const toStatus = targetTask.status

      if (task.id === targetTask.id) return

      const beforeIndex =
        targetData.position === 'before' ? (targetTask.sortIndex ?? undefined) : undefined
      const afterIndex =
        targetData.position === 'after' ? (targetTask.sortIndex ?? undefined) : undefined

      updateTask({
        taskId: task.id,
        fromStatus: task.status,
        status: toStatus,
        beforeIndex,
        afterIndex,
        targetTaskId: targetTask.id,
        position: targetData.position,
      })
      return
    }

    if (targetData.type === 'kanban_column' && targetData.status) {
      const toStatus = targetData.status
      const lastTask = targetData.lastTask

      if (lastTask) {
        if (task.id === lastTask.id) {
          if (task.status === toStatus) return
          updateTask({ taskId: task.id, fromStatus: task.status, status: toStatus })
          return
        }

        updateTask({
          taskId: task.id,
          fromStatus: task.status,
          status: toStatus,
          afterIndex: lastTask.sortIndex ?? undefined,
          targetTaskId: lastTask.id,
          position: 'after',
        })
        return
      }

      if (task.status === toStatus) return

      updateTask({ taskId: task.id, fromStatus: task.status, status: toStatus })
    }
  }

  const scrollRef = useRef<HTMLDivElement>(null)
  const [columnTotals, setColumnTotals] = useState<Partial<Record<KanbanTaskStatus, number>>>({})
  const [activeStatus, setActiveStatus] = useState<KanbanTaskStatus>(KANBAN_STATUS_COLUMNS[0])

  const handleTotalChange = useCallback((status: KanbanTaskStatus, total: number) => {
    setColumnTotals((prev) => (prev[status] === total ? prev : { ...prev, [status]: total }))
  }, [])

  const getColumnElements = () =>
    Array.from(scrollRef.current?.querySelectorAll<HTMLElement>('[data-kanban-column]') ?? [])

  const scrollToColumn = (status: KanbanTaskStatus) => {
    const column = getColumnElements().find((el) => el.dataset.kanbanColumn === status)
    column?.scrollIntoView({ behavior: 'smooth', inline: 'center', block: 'nearest' })
  }

  const scrollFrameRef = useRef<number | null>(null)
  const handleBoardScroll = () => {
    if (scrollFrameRef.current !== null) return
    scrollFrameRef.current = requestAnimationFrame(() => {
      scrollFrameRef.current = null
      const board = scrollRef.current
      if (!board) return
      const center = board.scrollLeft + board.clientWidth / 2
      let closest: HTMLElement | undefined
      for (const el of getColumnElements()) {
        const distance = Math.abs(el.offsetLeft + el.offsetWidth / 2 - center)
        if (
          !closest ||
          distance < Math.abs(closest.offsetLeft + closest.offsetWidth / 2 - center)
        ) {
          closest = el
        }
      }
      if (closest) setActiveStatus(closest.dataset.kanbanColumn as KanbanTaskStatus)
    })
  }

  useEffect(
    () => () => {
      if (scrollFrameRef.current !== null) cancelAnimationFrame(scrollFrameRef.current)
    },
    [],
  )

  return (
    <DragDropProvider
      sensors={[
        PointerSensor.configure({
          activationConstraints: getPointerActivationConstraints,
        }),
        KeyboardSensor,
      ]}
      onDragEnd={handleDragEnd}
    >
      {/* Phones: one column at a time; chips jump to a column and show its count */}
      <div
        role="toolbar"
        aria-label={m.kanban_status_columns()}
        className="md:hidden flex shrink-0 gap-2 overflow-x-auto px-4 pt-3 [scrollbar-width:none]"
      >
        {KANBAN_STATUS_COLUMNS.map((status) => (
          <button
            key={status}
            type="button"
            aria-current={activeStatus === status}
            onClick={() => scrollToColumn(status)}
            className={cn(
              'flex min-h-11 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full border bg-card px-3.5 text-sm font-semibold transition-colors',
              activeStatus === status
                ? 'border-primary text-primary'
                : 'border-border text-foreground',
            )}
          >
            {getStatusLabel(status)}
            {columnTotals[status] !== undefined && (
              <span className="font-medium text-muted-foreground">{columnTotals[status]}</span>
            )}
          </button>
        ))}
      </div>

      <div
        ref={scrollRef}
        onScroll={handleBoardScroll}
        className="@container flex-1 min-h-0 overflow-x-auto overflow-y-hidden p-4 bg-background/50 max-md:snap-x max-md:snap-mandatory max-md:px-0 max-md:pt-3"
      >
        <div className="flex gap-4 h-full min-w-max pb-2 max-md:px-[max(1rem,calc((100cqw-25rem)/2))]">
          {KANBAN_STATUS_COLUMNS.map((status) => (
            <KanbanColumn
              key={status}
              onTotalChange={handleTotalChange}
              className="max-md:w-[calc(100cqw-2rem)] max-md:max-w-100 max-md:snap-center max-md:snap-always"
              teamId={teamId}
              status={status}
              selectedGoalId={selectedGoalId}
              scope={scope}
              currentUserId={currentUserId}
              currentUserRole={currentUserRole}
              onTaskClick={onTaskClick}
              onDeleteTask={(task) => setTaskToDelete(task)}
              onCreateTaskInColumn={onCreateTaskInColumn}
            />
          ))}
        </div>
      </div>

      {/* Delete Task Confirmation */}
      {taskToDelete && (
        <AlertDialog open={!!taskToDelete} onOpenChange={(open) => !open && setTaskToDelete(null)}>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>{m.delete_task()}</AlertDialogTitle>
              <AlertDialogDescription>
                {m.delete_task_confirm({ title: taskToDelete.title })}
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel disabled={isDeleting}>{m.cancel()}</AlertDialogCancel>
              <AlertDialogAction
                onClick={() => deleteTask(taskToDelete.id)}
                disabled={isDeleting}
                className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
              >
                {isDeleting && <Loader2 className="w-4 h-4 mr-1.5 animate-spin" />}
                {m.delete()}
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      )}
    </DragDropProvider>
  )
}
