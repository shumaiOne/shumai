import { useMutation, useQueryClient, type InfiniteData } from '@tanstack/react-query'
import { toast } from 'sonner'
import { client } from '@/ui/api/client'
import { m } from '@/ui/paraglide/messages.js'
import type {
  KanbanTaskDetail,
  KanbanTaskInfo,
  KanbanTaskStatus,
  ListKanbanTasksResponse,
} from '@shumai/dtos'

export interface MoveKanbanTaskVariables {
  taskId: string
  fromStatus?: KanbanTaskStatus
  status: KanbanTaskStatus
  reason?: string
  beforeIndex?: string
  afterIndex?: string
  /** Optimistic placement only: the task next to which the moved task is inserted. */
  targetTaskId?: string
  /** Optimistic placement only: insert before or after `targetTaskId`. */
  position?: 'before' | 'after'
}

/**
 * Moves a kanban task to another status and/or position.
 *
 * Shared by the board (drag and drop) and the task dialog (status field) so both send the
 * same request (`fromStatus` for conflict detection, optional sort indexes and reason) and
 * update the column caches the same way. Without `beforeIndex`/`afterIndex` the server
 * appends the task to the end of the target column; the optimistic update mirrors that.
 */
export function useMoveKanbanTask(teamId: string) {
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: async ({
      taskId,
      fromStatus,
      status,
      reason,
      beforeIndex,
      afterIndex,
    }: MoveKanbanTaskVariables) => {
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
      const detailKey = ['teams', teamId, 'kanban', 'task', taskId]

      // Cancel any outgoing refetches so they don't overwrite optimistic update
      await queryClient.cancelQueries({ queryKey: ['teams', teamId, 'kanban', 'tasks'] })
      await queryClient.cancelQueries({ queryKey: detailKey })

      // Snapshot previous state
      const previousQueries = queryClient.getQueriesData({
        queryKey: ['teams', teamId, 'kanban', 'tasks'],
      })
      const previousDetail = queryClient.getQueryData<KanbanTaskDetail>(detailKey)

      // Reflect the new status in an open task dialog right away
      if (previousDetail) {
        queryClient.setQueryData<KanbanTaskDetail>(detailKey, { ...previousDetail, status })
      }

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
        const taskToAdd: KanbanTaskInfo = movedTask
        queryClient.setQueriesData<InfiniteData<ListKanbanTasksResponse>>(
          {
            predicate: (query) => {
              if (!isColumnQuery(query.queryKey)) return false
              const filter = query.queryKey[4] as
                { status?: KanbanTaskStatus; projectId?: string | null } | undefined
              return (
                filter?.status === status &&
                (!filter.projectId || filter.projectId === taskToAdd.projectId)
              )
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

      return { previousQueries, previousDetail }
    },
    onError: (err, { taskId }, context) => {
      if (context?.previousQueries) {
        for (const [queryKey, data] of context.previousQueries) {
          queryClient.setQueryData(queryKey, data)
        }
      }
      if (context?.previousDetail) {
        queryClient.setQueryData(
          ['teams', teamId, 'kanban', 'task', taskId],
          context.previousDetail,
        )
      }
      toast.error(err.message)
    },
    onSettled: (_data, _err, { taskId }) => {
      queryClient.invalidateQueries({ queryKey: ['teams', teamId, 'kanban', 'tasks'] })
      queryClient.invalidateQueries({ queryKey: ['teams', teamId, 'kanban', 'task', taskId] })
    },
  })
}
