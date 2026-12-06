import { useQuery } from '@tanstack/react-query'
import { client } from '@/ui/api/client'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/ui/components/ui/dialog'
import { m } from '@/ui/paraglide/messages.js'
import { Loader2, Bot } from 'lucide-react'
import type { KanbanTaskDetail } from '@shumai/dtos'
import { cn } from '@/ui/lib/utils'
import { getStatusBadgeColor, getStatusLabel } from '../kanban-types'
import { TaskInfoForm } from './task-info-form'
import { TaskActivityPane } from './task-activity-pane'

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
  const {
    data: task,
    isLoading,
    error,
  } = useQuery({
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

  return (
    <Dialog open={isOpen} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-5xl w-[95vw] h-[88vh] p-0 gap-0 flex flex-col overflow-hidden bg-background">
        <DialogHeader className="px-5 py-3 border-b border-border/70 flex flex-row items-center justify-between space-y-0 shrink-0 bg-card/80">
          <div className="flex items-center gap-2 min-w-0 pr-4">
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

            <DialogTitle className="text-sm font-semibold truncate text-foreground">
              {task?.title || m.edit_task()}
            </DialogTitle>
          </div>
        </DialogHeader>

        {/* 2-Columns Body: Left 2/3, Right 1/3 */}
        <div className="flex-1 flex flex-col md:flex-row overflow-hidden">
          {isLoading ? (
            <div className="flex-1 flex items-center justify-center p-12">
              <Loader2 className="w-8 h-8 animate-spin text-muted-foreground" />
            </div>
          ) : error || !task ? (
            <div className="flex-1 flex items-center justify-center p-12 text-xs text-muted-foreground">
              {m.file_not_found()}
            </div>
          ) : (
            <>
              {/* Left Column (2/3 width; on phones the top part, so the fields stay visible) */}
              <div className="flex-1 min-h-0 md:w-2/3 md:h-full overflow-hidden flex flex-col">
                <TaskInfoForm
                  teamId={teamId}
                  task={task}
                  canEdit={canEdit}
                  currentUserId={currentUserId}
                  currentUserRole={currentUserRole}
                />
              </div>

              {/* Right Column (1/3 width; on phones the bottom part) */}
              <div className="h-2/5 shrink-0 border-t border-border/60 md:border-t-0 md:w-1/3 md:h-full overflow-hidden flex flex-col">
                <TaskActivityPane teamId={teamId} task={task} />
              </div>
            </>
          )}
        </div>
      </DialogContent>
    </Dialog>
  )
}
