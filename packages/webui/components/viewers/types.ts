import type { AssetInfo } from '@shumai/dtos'
import type { Annotation } from '@/ui/types'
import type { ComparePaneHandle, PaneReportedState } from '@/ui/components/compare/types'
import type React from 'react'
import type { CommentTimelineProps } from './video/comment-timeline'

export interface MediaController {
  play: () => void
  pause: () => void
  seekTo: (second: number, options?: { exact?: boolean }) => void
  getCurrentTime?: () => number
  getDuration?: () => number
  subscribeToPlaybackTime?: (listener: (second: number) => void) => (() => void) | undefined
}

export interface TranscriptToggle {
  panelId: string
  open: boolean
  buttonRef: React.RefObject<HTMLButtonElement | null>
  onToggle: () => void
}

export interface FileViewerProps {
  file: AssetInfo
  annotations?: Annotation[]
  onPlay?: () => void
  onPause?: () => void
  onTimeUpdate?: (time: number) => void
  onSeek?: () => void
  startTime?: number
  shareId?: string
  /** When false, the viewer hides its download affordances. Defaults to true. */
  allowDownload?: boolean
  autoPlay?: boolean
  transcriptToggle?: TranscriptToggle
  commentTimeline?: CommentTimelineProps
  children?: React.ReactNode
}

export interface ComparePaneProps {
  allowDownload?: boolean
  file: AssetInfo
  isActive: boolean
  annotations: Annotation[]
  onStateChange: (state: PaneReportedState) => void
  onActivate: () => void
  onUserPan?: (dx: number, dy: number) => void
  shareId?: string
  muted?: boolean
  volume?: number
  onPlay?: () => void
  onTimeUpdate?: (second: number) => void
  onRequestTogglePlay?: () => void
}

export interface FileTypeDefinition {
  id: string
  name: string
  match: (file: AssetInfo) => boolean
  viewer: React.ForwardRefExoticComponent<FileViewerProps & React.RefAttributes<MediaController>>
  comparePane?: React.ForwardRefExoticComponent<
    ComparePaneProps & React.RefAttributes<ComparePaneHandle>
  >
  commentsConfig?: {
    hasTimestamp?: boolean
    hasAnnotations?: boolean
    formatTimestamp?: (second: number) => string
  }
}
