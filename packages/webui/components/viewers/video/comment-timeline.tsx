import { Avatar, AvatarFallback, AvatarImage } from '@/ui/components/ui/avatar'
import { ScrollArea } from '@/ui/components/ui/scroll-area'
import { m } from '@/ui/paraglide/messages.js'
import { useUiStore } from '@/ui/stores/ui'
import type { CommentTimelineMarker } from '@shumai/dtos'
import { Popover } from 'radix-ui'
import { useEffect, useMemo, useRef, useState } from 'react'
import { formatTimecode } from './utils'

export interface CommentTimelineProps {
  markers: CommentTimelineMarker[]
  onSelect: (marker: CommentTimelineMarker) => void
}

const MARKER_HIT_SIZE = 24
const MARKER_GAP = 4

interface MarkerGroup {
  x: number
  comments: [CommentTimelineMarker, ...CommentTimelineMarker[]]
}

export function groupTimelineComments(
  markers: CommentTimelineMarker[],
  width: number,
  duration: number,
): MarkerGroup[] {
  if (!Number.isFinite(width) || width <= 0 || !Number.isFinite(duration) || duration <= 0)
    return []

  const groups: MarkerGroup[] = []
  const inset = Math.min(MARKER_HIT_SIZE / 2, width / 2)
  const sorted = markers
    .filter(({ second }) => Number.isFinite(second) && second >= 0 && second <= duration)
    .sort((a, b) => a.second - b.second || a.id.localeCompare(b.id))

  for (const comment of sorted) {
    const position = (comment.second / duration) * width
    const x = Math.min(width - inset, Math.max(inset, position))
    const group = groups.at(-1)
    if (group && x - group.x < MARKER_HIT_SIZE + MARKER_GAP) {
      group.comments.push(comment)
    } else {
      groups.push({ x, comments: [comment] })
    }
  }

  return groups
}

function CommentAvatar({
  comment,
  compact = false,
}: {
  comment: CommentTimelineMarker
  compact?: boolean
}) {
  const name = comment.creator.name.trim()
  return (
    <Avatar className={compact ? 'size-full' : 'size-5'}>
      {comment.creator.image && (
        <AvatarImage className="object-cover" src={comment.creator.image} alt="" />
      )}
      <AvatarFallback className={compact ? 'text-[8px]' : 'text-[10px]'}>
        {Array.from(name)[0]?.toUpperCase() ?? '?'}
      </AvatarFallback>
    </Avatar>
  )
}

function CommentPreview({
  comment,
  timecode,
}: {
  comment: CommentTimelineMarker
  timecode: string
}) {
  return (
    <div className="flex items-start gap-2">
      <CommentAvatar comment={comment} />
      <div className="min-w-0 flex-1">
        <div className="flex items-baseline justify-between gap-2">
          <span className="truncate text-xs font-medium">
            {comment.creator.name || m.unknown_user()}
          </span>
          <span className="shrink-0 font-mono text-xs text-muted-foreground">{timecode}</span>
        </div>
        {comment.preview && (
          <p className="mt-1 whitespace-pre-wrap wrap-anywhere text-xs">{comment.preview}</p>
        )}
      </div>
    </div>
  )
}

function TimelineMarker({
  group,
  timecodeFor,
  onSelect,
}: {
  group: MarkerGroup
  timecodeFor: (second: number) => string
  onSelect: CommentTimelineProps['onSelect']
}) {
  const [mode, setMode] = useState<'hover' | 'open' | null>(null)
  const closeTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const firstItemRef = useRef<HTMLButtonElement>(null)
  const [comment] = group.comments
  const clustered = group.comments.length > 1
  const label = clustered
    ? m.comment_timeline_group({ count: group.comments.length })
    : m.comment_timeline_marker({
        author: comment.creator.name || m.unknown_user(),
        timecode: timecodeFor(comment.second),
      })

  function clearTimer() {
    if (closeTimer.current) clearTimeout(closeTimer.current)
    closeTimer.current = null
  }

  function scheduleClose() {
    clearTimer()
    closeTimer.current = setTimeout(() => {
      setMode((current) => (current === 'hover' ? null : current))
    }, 180)
  }

  useEffect(() => clearTimer, [])

  useEffect(() => {
    if (mode === 'open') firstItemRef.current?.focus()
  }, [mode])

  function activate(target: CommentTimelineMarker) {
    clearTimer()
    setMode(null)
    if (clustered) triggerRef.current?.focus()
    onSelect(target)
  }

  return (
    <Popover.Root
      open={mode !== null}
      onOpenChange={(open) => {
        if (!open) setMode(null)
      }}
    >
      <Popover.Anchor asChild>
        <button
          ref={triggerRef}
          type="button"
          data-testid="comment-timeline-marker"
          data-count={group.comments.length}
          aria-label={label}
          aria-expanded={clustered ? mode !== null : undefined}
          aria-haspopup={clustered ? 'dialog' : undefined}
          className="group/marker absolute top-0 flex -translate-x-1/2 cursor-pointer items-start justify-center rounded-full focus-visible:ring-2 focus-visible:ring-ring"
          style={{ left: group.x, width: MARKER_HIT_SIZE, height: MARKER_HIT_SIZE }}
          onPointerEnter={(event) => {
            if (event.pointerType === 'touch') return
            clearTimer()
            setMode((current) => current ?? 'hover')
          }}
          onPointerLeave={scheduleClose}
          onFocus={(event) => {
            if (event.currentTarget.matches(':focus-visible')) {
              clearTimer()
              setMode((current) => current ?? 'hover')
            }
          }}
          onBlur={scheduleClose}
          onClick={() => {
            clearTimer()
            if (clustered) {
              setMode((current) => (current === 'open' ? null : 'open'))
            } else {
              activate(comment)
            }
          }}
        >
          <span className="flex size-5 items-center justify-center rounded-full border border-border bg-popover text-[9px] font-semibold text-popover-foreground shadow-sm group-hover/marker:border-primary">
            {clustered ? (
              group.comments.length > 99 ? (
                '99+'
              ) : (
                group.comments.length
              )
            ) : (
              <CommentAvatar comment={comment} compact />
            )}
          </span>
        </button>
      </Popover.Anchor>
      <Popover.Content
        aria-label={label}
        side="top"
        sideOffset={10}
        collisionPadding={8}
        className="z-50 w-72 max-w-[var(--radix-popover-content-available-width)] rounded-md border bg-popover text-popover-foreground shadow-md"
        onOpenAutoFocus={(event) => event.preventDefault()}
        onCloseAutoFocus={(event) => event.preventDefault()}
        onEscapeKeyDown={() => {
          if (mode === 'open') triggerRef.current?.focus()
        }}
        onPointerDownOutside={(event) => {
          if (event.target instanceof Node && triggerRef.current?.contains(event.target)) {
            event.preventDefault()
          }
        }}
        onPointerEnter={clearTimer}
        onPointerLeave={scheduleClose}
        onFocusCapture={clearTimer}
      >
        {clustered ? (
          <ScrollArea viewportProps={{ className: 'max-h-60 [&>div]:block!' }}>
            <div className="divide-y p-1">
              {group.comments.map((item, index) => (
                <button
                  key={item.id}
                  ref={index === 0 ? firstItemRef : undefined}
                  type="button"
                  className="block w-full cursor-pointer rounded p-2 text-start hover:bg-accent focus-visible:bg-accent"
                  onClick={() => activate(item)}
                >
                  <CommentPreview comment={item} timecode={timecodeFor(item.second)} />
                </button>
              ))}
            </div>
          </ScrollArea>
        ) : (
          <div className="p-3">
            <CommentPreview comment={comment} timecode={timecodeFor(comment.second)} />
          </div>
        )}
      </Popover.Content>
    </Popover.Root>
  )
}

export function CommentTimeline({
  markers,
  onSelect,
  totalFrames,
  fps,
  startTimecode,
}: CommentTimelineProps & { totalFrames: number; fps: number; startTimecode?: string }) {
  const rowRef = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(0)
  const displayMode = useUiStore((state) => state.videoTimeDisplayMode)

  useEffect(() => {
    const row = rowRef.current
    if (!row) return
    setWidth(row.getBoundingClientRect().width)
    const observer = new ResizeObserver(([entry]) => {
      if (entry) setWidth(entry.contentRect.width)
    })
    observer.observe(row)
    return () => observer.disconnect()
  }, [])

  const groups = useMemo(
    () => groupTimelineComments(markers, width, totalFrames / fps),
    [markers, width, totalFrames, fps],
  )

  return (
    <div
      ref={rowRef}
      className="relative mt-1 h-6"
      data-testid="comment-timeline"
      role={groups.length ? 'group' : undefined}
      aria-label={groups.length ? m.comment_timeline() : undefined}
    >
      {groups.map((group) => (
        <TimelineMarker
          key={group.comments[0].id}
          group={group}
          timecodeFor={(second) =>
            formatTimecode(Math.round(second * fps), fps, displayMode, startTimecode)
          }
          onSelect={onSelect}
        />
      ))}
    </div>
  )
}
