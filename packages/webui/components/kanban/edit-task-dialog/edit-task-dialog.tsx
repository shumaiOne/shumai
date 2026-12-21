import { useTaskAccess } from '../use-task-access'
import { useQuery } from '@tanstack/react-query'
import { client } from '@/ui/api/client'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/ui/components/ui/dialog'
import { m } from '@/ui/paraglide/messages.js'
import { Loader2, Bot } from 'lucide-react'
import type { KanbanTaskDetail } from '@shumai/dtos'
import { cn } from '@/ui/lib/utils'
import { useIsMobile } from '@/ui/hooks/use-mobile'
import { getStatusBadgeColor, getStatusLabel } from '../kanban-types'
import { TaskInfoForm } from './task-info-form'
import { TaskActivityPane } from './task-activity-pane'
import { MobileTaskSheet, MobileTaskTabs } from './mobile-task-sheet'

interface EditTaskDialogProps {
  teamId: string
  taskId: string | null
  isOpen: boolean
  onClose: () => void
  canEdit?: boolean
  currentUserId?: string
  currentUserRole?: string
}

export function EditTaskDialog({
  teamId,
  taskId,
  isOpen,
  onClose,
  canEdit = true,
  currentUserId,
  currentUserRole,
}: EditTaskDialogProps) {
  const access = useTaskAccess(teamId)
  const isMobile = useIsMobile()
  const { data: task, isLoading } = useQuery({
    queryKey: ['teams', teamId, 'kanban', 'task', taskId],
    queryFn: async () => {
      if (!taskId) return null
      const res = await client.api.teams[':teamId'].kanban.tasks[':taskId'].$get({
        param: { teamId, taskId },
      })
      if (!res.ok) throw new Error('Failed to fetch task details')
      return (await res.json()) as KanbanTaskDetail
    },
    enabled: !!teamId && !!taskId && isOpen,
  })

  const badges = (
    <>
      {task?.isAgentTask && (
        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] font-semibold bg-orange-500/15 text-orange-600 dark:text-orange-400 border border-orange-500/30 shrink-0">
          <Bot className="w-3.5 h-3.5" />
          <span>{m.task_type_agent()}</span>
        </span>
      )}
      {task?.status && (
        <span
          className={cn(
            'px-2 py-0.5 rounded text-[11px] font-medium border uppercase shrink-0',
            getStatusBadgeColor(task.status),
          )}
        >
          {getStatusLabel(task.status)}
        </span>
      )}
    </>
  )
  const title = task?.title || m.edit_task()
  const details = task && (
    <TaskInfoForm
      key={task.id}
      teamId={teamId}
      task={task}
      canEdit={access.me ? access.canEdit(task.projectId) : canEdit}
      currentUserId={currentUserId}
      currentUserRole={access.me ? access.roleFor(task.projectId) : currentUserRole}
    />
  )
  const emptyState = isLoading ? (
    <div className="flex-1 flex items-center justify-center p-12">
      <Loader2 className="w-8 h-8 animate-spin text-muted-foreground" />
    </div>
  ) : (
    <div className="flex-1 flex items-center justify-center p-12 text-xs text-muted-foreground">
      {m.file_not_found()}
    </div>
  )

  if (isMobile) {
    return (
      <MobileTaskSheet isOpen={isOpen} onClose={onClose} title={title} badges={badges}>
        {task ? (
          <MobileTaskTabs key={task.id} teamId={teamId} task={task} details={details} />
        ) : (
          emptyState
        )}
      </MobileTaskSheet>
    )
  }

  return (
    <Dialog open={isOpen} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-5xl w-[95vw] h-[88vh] p-0 gap-0 flex flex-col overflow-hidden bg-background">
        <DialogHeader className="px-5 py-3 border-b border-border/70 flex flex-row items-center justify-between space-y-0 shrink-0 bg-card/80">
          <div className="flex items-center gap-2 min-w-0 pr-4">
            {badges}
            <DialogTitle className="text-sm font-semibold truncate text-foreground">
              {title}
            </DialogTitle>
          </div>
        </DialogHeader>

        <div className="flex-1 flex overflow-hidden">
          {task ? (
            <>
              <div className="flex-1 min-h-0 w-2/3 h-full overflow-hidden flex flex-col">
                {details}
              </div>
              <div className="shrink-0 w-1/3 h-full overflow-hidden flex flex-col">
                <TaskActivityPane teamId={teamId} task={task} />
              </div>
            </>
          ) : (
            emptyState
          )}
        </div>
      </DialogContent>
    </Dialog>
  )
}
