import { cn } from '@/ui/lib/utils'
import { m } from '@/ui/paraglide/messages.js'
import { useUiStore } from '@/ui/stores/ui'
import type { AssetInfo, VideoProxyCodec } from '@shumai/dtos'
import {
  Check,
  ChevronDown,
  Download,
  Maximize,
  Minimize,
  Minus,
  Pause,
  Play,
  Plus,
  Repeat,
  Settings,
  Volume2,
  VolumeX,
} from 'lucide-react'
import React from 'react'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '../../ui/dropdown-menu'
import { Slider } from '../../ui/slider'
import type { CommentTimelineProps } from './comment-timeline'
import ProgressBar, { type SeekbarScrubHandlers } from './progress-bar'
import { formatTime, formatTimecode } from './utils'
import { getVideoDownloadFormat, getVideoResolutionLabel } from '@/ui/lib/media'
import type { TranscriptToggle } from '../types'
import { TranscriptToggleButton } from './transcript-toggle-button'

export interface PlayerState {
  isPlaying: boolean
  progress: number // 0 to 100
  currentTime: number
  duration: number
  volume: number
  isMuted: boolean
  isLooping: boolean
  playbackRate: number
  isFullScreen: boolean
  showFrames: boolean // Toggle between time (02:30) and frames (1234)
  currentResolution: string // 'Original' or '720p', '480p' etc.
  currentSrc?: string
  isCurrentHdr?: boolean
  activeAutoResolution?: string
  isHlsManualSupported?: boolean
  isLoading?: boolean
}

export interface DisplayTranscode {
  id?: string
  url?: string
  key?: string
  width: number
  height: number
  size?: number
  hdr?: boolean
  codec?: VideoProxyCodec
  resolution: string
}

export interface ControlBarProps {
  state: PlayerState
  zoom: number
  isControlsVisible: boolean
  buffered: number
  data: AssetInfo
  resolutions: DisplayTranscode[]
  togglePlay: () => void
  toggleLoop: () => void
  toggleMute: () => void
  handleVolumeChange: (newVolume: number) => void
  changePlaybackRate: (rate: number) => void
  changeResolution: (res: DisplayTranscode) => void
  handleDownload: (key: string) => void
  toggleFullScreen: () => void
  onZoomChange: (zoom: number) => void
  onZoomReset: () => void
  // Frame-accurate props
  frameRate: number
  totalFrames: number
  currentFrame: number
  seekToFrame: (frame: number) => Promise<void> | void
  scrub?: SeekbarScrubHandlers
  /**
   * Whether the bar floats as an absolute overlay over the media while
   * fullscreen (single-file player). Compare mode sets this false so the bar
   * stays in-flow. Colors are always theme-aware regardless of this flag.
   */
  floatOverlayInFullScreen?: boolean
  /** Fired when the cursor enters/leaves the bar (used to pin it visible). */
  onMouseEnter?: () => void
  onMouseLeave?: () => void
  /** When false, hides the download affordance. Defaults to true. */
  allowDownload?: boolean
  isLoading?: boolean
  transcriptToggle?: TranscriptToggle
  commentTimeline?: CommentTimelineProps
}

export const VideoControlBar: React.FC<ControlBarProps> = ({
  state,
  zoom,
  isControlsVisible,
  buffered,
  data,
  resolutions,
  togglePlay,
  toggleLoop,
  toggleMute,
  handleVolumeChange,
  changePlaybackRate,
  changeResolution,
  handleDownload,
  toggleFullScreen,
  onZoomChange,
  onZoomReset,
  frameRate,
  totalFrames,
  currentFrame,
  seekToFrame,
  scrub,
  floatOverlayInFullScreen = true,
  onMouseEnter,
  onMouseLeave,
  allowDownload = true,
  isLoading: propIsLoading,
  transcriptToggle,
  commentTimeline,
}) => {
  const isLoading = propIsLoading ?? state.isLoading ?? false
  const { videoTimeDisplayMode, setVideoTimeDisplayMode } = useUiStore()

  if (!data.media?.metadata) {
    return null
  }

  // Whether to render the bar as a floating overlay over the media (single-file
  // fullscreen). Compare keeps it in-flow. Colors stay theme-aware either way.
  const overlay = state.isFullScreen && floatOverlayInFullScreen

  const isAudio = data.proxyType === 'audio'

  const startTimecode = data.media?.metadata?.startTimecode
  const displayTotalFrames = Math.max(0, totalFrames - 1)
  const displayString =
    videoTimeDisplayMode === 'frames'
      ? `${currentFrame} / ${displayTotalFrames} fr`
      : videoTimeDisplayMode === 'standard'
        ? `${formatTimecode(currentFrame, frameRate, 'standard')} / ${formatTime(totalFrames / frameRate)}`
        : `${formatTimecode(currentFrame, frameRate, videoTimeDisplayMode, startTimecode)} / ${formatTimecode(displayTotalFrames, frameRate, videoTimeDisplayMode, startTimecode)}`

  return (
    <div
      className={cn(
        'transition-all duration-300 ease-in-out z-20 text-foreground',
        overlay
          ? 'absolute bottom-0 left-0 right-0 px-4 py-4 bg-card/90 backdrop-blur-md border-t border-border'
          : 'relative w-full bg-card border-t border-border px-4 py-3 z-10 transition-colors duration-200',
        isControlsVisible
          ? 'opacity-100 translate-y-0'
          : 'opacity-0 translate-y-4 pointer-events-none focus-within:pointer-events-auto focus-within:opacity-100 focus-within:translate-y-0',
      )}
      onMouseEnter={onMouseEnter}
      onMouseLeave={onMouseLeave}
    >
      <div
        className={cn(
          'transition-opacity duration-200',
          isLoading && 'pointer-events-none opacity-60 select-none',
        )}
      >
        {/* Progress Bar */}
        <div className="mb-2 px-1">
          <ProgressBar
            totalFrames={totalFrames}
            currentFrame={currentFrame}
            fps={frameRate}
            buffered={buffered}
            previewUrl={data.media.videoPreview?.url}
            onSeek={seekToFrame}
            scrub={scrub}
            commentTimeline={isAudio ? undefined : commentTimeline}
            metadata={{
              ...data.media.metadata,
              frameRate: frameRate,
            }}
          />
        </div>

        {/* Lower Controls Row */}
        <div className="flex items-center justify-between text-foreground">
          {/* Left Side: Play, Vol, Time */}
          <div className="flex items-center gap-4">
            <button
              onClick={togglePlay}
              className="hover:text-primary transition-colors"
              data-testid="play-toggle"
              data-playing={state.isPlaying}
              aria-label={state.isPlaying ? 'Pause' : 'Play'}
            >
              {state.isPlaying ? (
                <Pause className="w-6 h-6 fill-current" />
              ) : (
                <Play className="w-6 h-6 fill-current" />
              )}
            </button>

            <button
              onClick={toggleLoop}
              className={cn(
                'transition-colors',
                state.isLooping ? 'text-primary' : 'text-muted-foreground',
              )}
              title="Loop"
            >
              <Repeat className="w-5 h-5" />
            </button>

            <div className="flex items-center gap-3 group/vol">
              <button onClick={toggleMute} className="hover:text-primary">
                {state.isMuted || state.volume === 0 ? (
                  <VolumeX className="w-6 h-6" />
                ) : (
                  <Volume2 className="w-6 h-6" />
                )}
              </button>

              <div className="w-0 overflow-hidden group-hover/vol:w-24 transition-all duration-300 ease-in-out">
                <div className="w-24 px-1">
                  <Slider
                    value={state.isMuted ? [0] : [state.volume]}
                    onValueChange={(v: number[]) => handleVolumeChange(v[0])}
                    max={1}
                    step={0.05}
                  />
                </div>
              </div>
            </div>

            <div className="flex items-center gap-1 text-sm font-medium tabular-nums select-none min-w-[100px]">
              <span className="text-muted-foreground font-mono" data-testid="time-readout">
                {displayString}
              </span>
              <DropdownMenu modal={false}>
                <DropdownMenuTrigger asChild>
                  <button className="h-6 w-6 inline-flex items-center justify-center rounded-md hover:bg-muted text-muted-foreground hover:text-foreground transition-colors cursor-pointer focus:outline-none">
                    <ChevronDown className="h-3.5 w-3.5" />
                  </button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="start" className="w-40 z-30">
                  <DropdownMenuLabel className="text-[10px] font-bold text-muted-foreground uppercase tracking-wider">
                    Format
                  </DropdownMenuLabel>
                  <DropdownMenuItem
                    onClick={() => setVideoTimeDisplayMode('standard')}
                    className="flex items-center justify-between cursor-pointer text-xs"
                  >
                    <span>Standard Time</span>
                    {videoTimeDisplayMode === 'standard' && (
                      <Check className="h-3.5 w-3.5 text-primary" />
                    )}
                  </DropdownMenuItem>
                  <DropdownMenuItem
                    onClick={() => setVideoTimeDisplayMode('frames')}
                    className="flex items-center justify-between cursor-pointer text-xs"
                  >
                    <span>Frames</span>
                    {videoTimeDisplayMode === 'frames' && (
                      <Check className="h-3.5 w-3.5 text-primary" />
                    )}
                  </DropdownMenuItem>
                  <DropdownMenuItem
                    onClick={() => setVideoTimeDisplayMode('timecode')}
                    className="flex items-center justify-between cursor-pointer text-xs"
                  >
                    <span>Timecode</span>
                    {videoTimeDisplayMode === 'timecode' && (
                      <Check className="h-3.5 w-3.5 text-primary" />
                    )}
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            </div>
          </div>

          {/* Right Side: Zoom, Speed, Res, Download, Fullscreen */}
          <div className="relative flex items-center gap-3">
            {/* Zoom Controls */}
            {!isAudio && (
              <div className="flex items-center gap-1">
                <div className="flex items-center gap-1 rounded-md bg-muted p-0.5">
                  <button
                    onClick={() => onZoomChange(zoom * 0.8)}
                    className="p-1 hover:text-primary rounded"
                    title={m.zoom_out()}
                  >
                    <Minus size={14} />
                  </button>
                  <span className="text-xs w-8 text-center tabular-nums">
                    {Math.round(zoom * 100)}%
                  </span>
                  <button
                    onClick={() => onZoomChange(zoom * 1.2)}
                    className="p-1 hover:text-primary rounded"
                    title={m.zoom_in()}
                  >
                    <Plus size={14} />
                  </button>
                </div>
                <button
                  onClick={onZoomReset}
                  className="text-xs font-medium px-2 py-1 rounded bg-muted hover:text-primary transition-colors"
                >
                  {m.fit()}
                </button>
              </div>
            )}

            {/* Playback Rate */}
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <button className="w-8 text-sm font-bold hover:text-primary">
                  {state.playbackRate}x
                </button>
              </DropdownMenuTrigger>
              <DropdownMenuContent>
                {[0.5, 1, 1.5, 2].map((rate) => (
                  <DropdownMenuItem
                    key={rate}
                    onClick={() => changePlaybackRate(rate)}
                    className={cn(
                      'rounded py-1 px-2 text-left text-xs',
                      state.playbackRate === rate
                        ? 'bg-primary text-primary-foreground focus:bg-primary focus:text-primary-foreground'
                        : 'text-foreground',
                    )}
                  >
                    {rate}x
                  </DropdownMenuItem>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>

            {/* Settings / Resolution */}
            {!isAudio && resolutions.length > 0 && (
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <button className="flex items-center gap-1.5 rounded border border-border px-2 py-0.5 text-sm font-semibold hover:bg-muted transition-colors">
                    <Settings className="h-3.5 w-3.5" />
                    <span className="flex items-center gap-1">
                      <span>
                        {state.currentResolution === 'Auto'
                          ? state.activeAutoResolution
                            ? `${m.quality_auto()} (${state.activeAutoResolution})`
                            : m.quality_auto()
                          : state.currentResolution === 'Original'
                            ? m.original()
                            : state.currentResolution}
                      </span>
                      {state.isCurrentHdr && (
                        <span className="px-1 py-0.2 rounded text-[10px] font-bold bg-amber-500/20 text-amber-500 border border-amber-500/30">
                          {m.hdr()}
                        </span>
                      )}
                    </span>
                  </button>
                </DropdownMenuTrigger>

                <DropdownMenuContent>
                  <DropdownMenuLabel>{m.quality()}</DropdownMenuLabel>
                  {data.media?.isHls && (
                    <DropdownMenuItem
                      onClick={() =>
                        changeResolution({
                          resolution: 'Auto',
                          width: data.media?.metadata?.originalWidth ?? 0,
                          height: data.media?.metadata?.originalHeight ?? 0,
                        } as DisplayTranscode)
                      }
                      className={cn(
                        'flex w-full items-center justify-between cursor-pointer',
                        state.currentResolution === 'Auto'
                          ? 'text-primary font-medium'
                          : 'text-foreground',
                      )}
                    >
                      <span>{m.quality_auto()}</span>
                    </DropdownMenuItem>
                  )}
                  {resolutions.map((res) => {
                    const itemKey = `${res.resolution}-${res.hdr ? 'hdr' : 'sdr'}`
                    const isSelected =
                      state.currentResolution === res.resolution &&
                      Boolean(state.isCurrentHdr) === Boolean(res.hdr)
                    const isManualDisabled =
                      Boolean(data.media?.isHls) && state.isHlsManualSupported === false
                    return (
                      <DropdownMenuItem
                        key={itemKey}
                        disabled={isManualDisabled}
                        onClick={() => !isManualDisabled && changeResolution(res)}
                        className={cn(
                          'flex w-full items-center justify-between',
                          isSelected ? 'text-primary font-medium' : 'text-foreground',
                          isManualDisabled ? 'opacity-50 cursor-not-allowed' : 'cursor-pointer',
                        )}
                      >
                        <div className="flex items-center gap-1.5">
                          <span>
                            {res.resolution === 'Original' ? m.original() : res.resolution}
                          </span>
                          {res.hdr && (
                            <span className="px-1 py-0.2 rounded text-[10px] font-bold bg-amber-500/20 text-amber-500 border border-amber-500/30">
                              {m.hdr()}
                            </span>
                          )}
                        </div>
                        <span className="pl-5 text-xs text-muted-foreground">
                          {res.width}x{res.height}
                        </span>
                      </DropdownMenuItem>
                    )
                  })}
                </DropdownMenuContent>
              </DropdownMenu>
            )}

            {transcriptToggle && !isAudio && !state.isFullScreen && (
              <TranscriptToggleButton {...transcriptToggle} />
            )}

            {/* Download */}
            {allowDownload &&
              (isAudio ? (
                <button
                  onClick={() => handleDownload(data.media?.original?.key || '')}
                  className="transition-colors hover:text-primary disabled:opacity-50"
                  title={
                    data.status === 'archived' ||
                    data.status === 'archiving' ||
                    data.status === 'restoring'
                      ? m.original_archived_tooltip()
                      : m.download()
                  }
                  disabled={
                    !data.media?.original?.key ||
                    data.status === 'archived' ||
                    data.status === 'archiving' ||
                    data.status === 'restoring'
                  }
                >
                  <Download className="h-5 w-5" />
                </button>
              ) : (
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <button className="transition-colors hover:text-primary" title={m.download()}>
                      <Download className="h-5 w-5" />
                    </button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent>
                    <DropdownMenuLabel>{m.download()}</DropdownMenuLabel>
                    {(data.media?.videoTranscodes && data.media.videoTranscodes.length > 0
                      ? data.media.videoTranscodes
                      : resolutions
                    ).map((res) => {
                      const resLabel = getVideoResolutionLabel(res)
                      const itemKey = res.key || `${resLabel}-${res.hdr ? 'hdr' : 'sdr'}`
                      return (
                        <DropdownMenuItem
                          key={itemKey}
                          onClick={() => handleDownload(res.key ?? '')}
                          className="flex w-full items-center justify-between px-3 py-2 text-left text-sm text-foreground cursor-pointer"
                        >
                          <div className="flex items-center gap-1.5">
                            <span>{resLabel}</span>
                            {res.hdr && (
                              <span className="px-1 py-0.2 rounded text-[10px] font-bold bg-amber-500/20 text-amber-500 border border-amber-500/30">
                                {m.hdr()}
                              </span>
                            )}
                          </div>
                          <span className="text-xs text-muted-foreground">
                            {getVideoDownloadFormat(res.codec)}
                          </span>
                        </DropdownMenuItem>
                      )
                    })}
                    {data.media?.original?.key && (
                      <>
                        <DropdownMenuSeparator />
                        <DropdownMenuItem
                          disabled={
                            data.status === 'archived' ||
                            data.status === 'archiving' ||
                            data.status === 'restoring'
                          }
                          title={
                            data.status === 'archived' ||
                            data.status === 'archiving' ||
                            data.status === 'restoring'
                              ? m.original_archived_tooltip()
                              : undefined
                          }
                          onClick={() =>
                            data.status !== 'archived' &&
                            data.status !== 'archiving' &&
                            data.status !== 'restoring' &&
                            handleDownload(data.media?.original?.key ?? '')
                          }
                          className="flex w-full items-center justify-between px-3 py-2 text-left text-sm text-foreground"
                        >
                          <span>{m.original()}</span>
                          <span className="text-xs text-muted-foreground">
                            {data.name?.split('.').pop()?.toUpperCase() || 'RAW'}
                          </span>
                        </DropdownMenuItem>
                      </>
                    )}
                  </DropdownMenuContent>
                </DropdownMenu>
              ))}

            {/* Fullscreen */}
            <button
              onClick={toggleFullScreen}
              className="transition-colors hover:text-primary"
              title={m.fullscreen()}
            >
              {state.isFullScreen ? (
                <Minimize className="h-6 w-6" />
              ) : (
                <Maximize className="h-6 w-6" />
              )}
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}
