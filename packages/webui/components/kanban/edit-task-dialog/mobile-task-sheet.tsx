import { useEffect, useRef, useState, type ReactNode } from 'react'
import { X } from 'lucide-react'
import type { KanbanTaskDetail } from '@shumai/dtos'
import { Sheet, SheetClose, SheetContent, SheetHeader, SheetTitle } from '@/ui/components/ui/sheet'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/ui/components/ui/tabs'
import { m } from '@/ui/paraglide/messages.js'
import { TaskCommentThread } from './task-comment-thread'
import { TaskEventTimeline } from './task-event-timeline'

interface MobileTaskSheetProps {
  isOpen: boolean
  onClose: () => void
  title: string
  badges: ReactNode
  children: ReactNode
}

export function MobileTaskSheet({
  isOpen,
  onClose,
  title,
  badges,
  children,
}: MobileTaskSheetProps) {
  const closeButton = useRef<HTMLButtonElement>(null)
  const opener = useRef<HTMLElement | null>(null)
  const [keyboardBounds, setKeyboardBounds] = useState<{ height: number; bottom: number }>()

  useEffect(() => {
    const viewport = window.visualViewport
    if (!isOpen || !viewport) return

    // Mobile keyboards can shrink the visible viewport without resizing fixed elements.
    const updateBounds = () => {
      const { height, offsetTop, scale } = viewport
      setKeyboardBounds(
        scale === 1 && height < window.innerHeight
          ? { height: height * 0.94, bottom: Math.max(0, window.innerHeight - height - offsetTop) }
          : undefined,
      )
    }
    updateBounds()
    viewport.addEventListener('resize', updateBounds)
    viewport.addEventListener('scroll', updateBounds)
    return () => {
      viewport.removeEventListener('resize', updateBounds)
      viewport.removeEventListener('scroll', updateBounds)
    }
  }, [isOpen])

  return (
    <Sheet open={isOpen} onOpenChange={(open) => !open && onClose()}>
      <SheetContent
        side="bottom"
        showCloseButton={false}
        aria-describedby={undefined}
        data-compact={keyboardBounds && keyboardBounds.height < 320}
        className="group/task-sheet h-[94dvh] gap-0 overflow-hidden rounded-t-xl pb-[env(safe-area-inset-bottom)]"
        style={keyboardBounds}
        onOpenAutoFocus={(event) => {
          event.preventDefault()
          const activeElement = document.activeElement
          opener.current = activeElement instanceof HTMLElement ? activeElement : null
          closeButton.current?.focus({ preventScroll: true })
        }}
        onCloseAutoFocus={(event) => {
          if (!opener.current?.isConnected) return
          event.preventDefault()
          opener.current.focus({ preventScroll: true })
        }}
      >
        <SheetHeader className="flex-row items-center gap-2 shrink-0 border-b border-border/70 bg-card/80 px-4 py-2 group-data-[compact=true]/task-sheet:py-1">
          <div className="flex min-w-0 flex-1 flex-col gap-1.5">
            <SheetTitle className="truncate text-base leading-tight">{title}</SheetTitle>
            <div className="flex flex-wrap gap-1.5 empty:hidden group-data-[compact=true]/task-sheet:hidden">
              {badges}
            </div>
          </div>
          <SheetClose
            ref={closeButton}
            aria-label={m.close()}
            className="inline-flex size-11 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-accent hover:text-accent-foreground focus-visible:outline-2 focus-visible:outline-ring group-data-[compact=true]/task-sheet:size-9"
          >
            <X className="size-5" aria-hidden="true" />
          </SheetClose>
        </SheetHeader>
        {children}
      </SheetContent>
    </Sheet>
  )
}

interface MobileTaskTabsProps {
  teamId: string
  task: KanbanTaskDetail
  details: ReactNode
}

export function MobileTaskTabs({ teamId, task, details }: MobileTaskTabsProps) {
  const [activeTab, setActiveTab] = useState('details')

  return (
    <Tabs value={activeTab} onValueChange={setActiveTab} className="min-h-0 flex-1 gap-0">
      <div className="shrink-0 border-b border-border/60 px-3 py-2 group-data-[compact=true]/task-sheet:py-1">
        <TabsList className="grid w-full grid-cols-3 group-data-[orientation=horizontal]/tabs:h-12 group-data-[compact=true]/task-sheet:h-10!">
          <TabsTrigger value="details">{m.kanban_task_details_tab()}</TabsTrigger>
          <TabsTrigger value="comments">{m.comments()}</TabsTrigger>
          <TabsTrigger value="activity">{m.activity()}</TabsTrigger>
        </TabsList>
      </div>
      {/* Keep the autosave and comment draft mounted across tab changes. */}
      <TabsContent value="details" forceMount className="min-h-0 data-[state=inactive]:hidden">
        {details}
      </TabsContent>
      <TabsContent value="comments" forceMount className="min-h-0 data-[state=inactive]:hidden">
        <TaskCommentThread
          teamId={teamId}
          taskId={task.id}
          initialComments={task.comments}
          active={activeTab === 'comments'}
        />
      </TabsContent>
      <TabsContent value="activity" className="min-h-0">
        <TaskEventTimeline teamId={teamId} taskId={task.id} initialEvents={task.events} />
      </TabsContent>
    </Tabs>
  )
}
