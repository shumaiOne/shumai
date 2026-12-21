import { useState } from 'react'
import { DragDropProvider, KeyboardSensor, PointerSensor, type DragEndEvent } from '@dnd-kit/react'
import { PointerActivationConstraints } from '@dnd-kit/dom'
import { useMutation, useQueryClient } from '@tanstack/react-query'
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
import { KanbanTaskStatus, type KanbanTaskInfo } from '@shumai/dtos'
import { KANBAN_STATUS_COLUMNS, canChangeTaskStatus } from './kanban-types'
import { KanbanColumn } from './kanban-column'
import { useMoveKanbanTask } from './use-move-kanban-task'

interface KanbanBoardProps {
  teamId: string
  selectedGoalId: string | null
  scope: 'team' | 'my'
  currentUserId?: string
  projectId?: string | null
  roleFor?: (projectId?: string | null) => string | undefined
  canCreate?: boolean
  currentUserRole?: string
  onTaskClick: (task: KanbanTaskInfo) => void
  onCreateTaskInColumn: (status: KanbanTaskStatus) => void
}

export function KanbanBoard({
  teamId,
  selectedGoalId,
  scope,
  currentUserId,
  projectId,
  roleFor,
  canCreate,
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

  const { mutate: updateTask } = useMoveKanbanTask(teamId)

  const handleDragEnd = (event: DragEndEvent) => {
    if (event.canceled) return
    const { source, target } = event.operation
    if (!source || !target) return

    const sourceData = source.data as { type?: string; task?: KanbanTaskInfo } | undefined
    if (sourceData?.type !== 'kanban_task' || !sourceData.task) return
    const task = sourceData.task

    // Check status change permission
    if (
      !canChangeTaskStatus(task, currentUserId, roleFor ? roleFor(task.projectId) : currentUserRole)
    ) {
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

  return (
    <DragDropProvider
      sensors={[
        PointerSensor.configure({
          activationConstraints: [new PointerActivationConstraints.Distance({ value: 8 })],
        }),
        KeyboardSensor,
      ]}
      onDragEnd={handleDragEnd}
    >
      <div className="flex-1 min-h-0 overflow-x-auto overflow-y-hidden p-4 bg-background/50">
        <div className="flex gap-4 h-full min-w-max pb-2">
          {KANBAN_STATUS_COLUMNS.map((status) => (
            <KanbanColumn
              projectId={projectId}
              roleFor={roleFor}
              canCreate={canCreate}
              key={status}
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
