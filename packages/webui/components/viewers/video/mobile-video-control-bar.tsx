import { cn } from '@/ui/lib/utils'
import { m } from '@/ui/paraglide/messages.js'
import { useUiStore } from '@/ui/stores/ui'
import {
  Check,
  ChevronDown,
  Maximize,
  Minimize,
  Pause,
  Play,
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
import ProgressBar from './progress-bar'
import { formatTime, formatTimecode } from './utils'
import type { ControlBarProps, DisplayTranscode } from './video-control-bar'
import { TranscriptToggleButton } from './transcript-toggle-button'

export const MobileVideoControlBar: React.FC<ControlBarProps> = ({
  state,
  isControlsVisible,
  buffered,
  data,
  resolutions,
  togglePlay,
  toggleLoop,
  toggleMute,
  changePlaybackRate,
  changeResolution,
  toggleFullScreen,
  frameRate,
  totalFrames,
  currentFrame,
  seekToFrame,
  scrub,
  floatOverlayInFullScreen = true,
  onMouseEnter,
  onMouseLeave,
  isLoading: propIsLoading,
  transcriptToggle,
  commentTimeline,
}) => {
  const isLoading = propIsLoading ?? state.isLoading ?? false
  const { videoTimeDisplayMode, setVideoTimeDisplayMode } = useUiStore()

  if (!data.media?.metadata) {
    return null
  }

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
          ? 'absolute bottom-0 left-0 right-0 px-3 py-3 bg-card/90 backdrop-blur-md border-t border-border'
          : 'relative w-full bg-card border-t border-border px-3 pt-2.5 pb-1 z-10 transition-colors duration-200',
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
        <div className="mb-1 px-0.5">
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

        {/* Time readout on its own row, so long formats (frames, timecode) are never cut off */}
        <div className="flex min-h-11 items-center text-xs font-medium tabular-nums">
          <DropdownMenu modal={false}>
            <DropdownMenuTrigger asChild>
              <button
                className="inline-flex min-h-11 items-center gap-1 rounded px-1 text-muted-foreground hover:bg-muted hover:text-foreground transition-colors cursor-pointer focus:outline-none"
                aria-label={m.change_time_format()}
              >
                <span className="font-mono whitespace-nowrap" data-testid="time-readout">
                  {displayString}
                </span>
                <ChevronDown className="h-3 w-3 shrink-0" />
              </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start" className="w-40 z-30">
              <DropdownMenuLabel className="text-[10px] font-bold text-muted-foreground uppercase tracking-wider">
                {m.format()}
              </DropdownMenuLabel>
              <DropdownMenuItem
                onClick={() => setVideoTimeDisplayMode('standard')}
                className="flex items-center justify-between cursor-pointer text-xs"
              >
                <span>{m.standard_time()}</span>
                {videoTimeDisplayMode === 'standard' && (
                  <Check className="h-3.5 w-3.5 text-primary" />
                )}
              </DropdownMenuItem>
              <DropdownMenuItem
                onClick={() => setVideoTimeDisplayMode('frames')}
                className="flex items-center justify-between cursor-pointer text-xs"
              >
                <span>{m.frames()}</span>
                {videoTimeDisplayMode === 'frames' && (
                  <Check className="h-3.5 w-3.5 text-primary" />
                )}
              </DropdownMenuItem>
              <DropdownMenuItem
                onClick={() => setVideoTimeDisplayMode('timecode')}
                className="flex items-center justify-between cursor-pointer text-xs"
              >
                <span>{m.timecode()}</span>
                {videoTimeDisplayMode === 'timecode' && (
                  <Check className="h-3.5 w-3.5 text-primary" />
                )}
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>

        {/* Control Row */}
        <div className="flex items-center justify-between text-foreground gap-1 select-none">
          {/* Left Side: Play, Mute */}
          <div className="flex items-center min-w-0">
            <button
              onClick={togglePlay}
              className="inline-flex size-11 items-center justify-center hover:text-primary transition-colors cursor-pointer shrink-0"
              data-testid="play-toggle"
              data-playing={state.isPlaying}
              aria-label={state.isPlaying ? 'Pause' : 'Play'}
            >
              {state.isPlaying ? (
                <Pause className="w-5 h-5 fill-current" />
              ) : (
                <Play className="w-5 h-5 fill-current" />
              )}
            </button>

            <button
              onClick={toggleMute}
              className="inline-flex size-11 items-center justify-center hover:text-primary transition-colors cursor-pointer shrink-0"
              aria-label={state.isMuted ? 'Unmute' : 'Mute'}
            >
              {state.isMuted || state.volume === 0 ? (
                <VolumeX className="w-5 h-5" />
              ) : (
                <Volume2 className="w-5 h-5" />
              )}
            </button>
          </div>

          {/* Right Side: Settings (Quality + Speed) & Fullscreen */}
          <div className="flex items-center gap-1 shrink-0">
            {transcriptToggle && !isAudio && !state.isFullScreen && (
              <TranscriptToggleButton
                {...transcriptToggle}
                className="inline-flex size-11 items-center justify-center"
              />
            )}
            <DropdownMenu modal={false}>
              <DropdownMenuTrigger asChild>
                <button
                  className="relative flex items-center gap-1 rounded border border-border px-1.5 py-1 text-xs font-semibold hover:bg-muted transition-colors cursor-pointer before:absolute before:inset-x-0 before:-inset-y-2 before:content-['']"
                  title={m.settings()}
                  aria-label={m.settings()}
                >
                  <Settings className="h-3.5 w-3.5" />
                  <span className="flex items-center gap-1 text-[11px]">
                    <span>
                      {!isAudio && state.currentResolution
                        ? state.currentResolution === 'Auto'
                          ? state.activeAutoResolution
                            ? `${m.quality_auto()} (${state.activeAutoResolution})`
                            : m.quality_auto()
                          : state.currentResolution === 'Original'
                            ? m.original()
                            : state.currentResolution
                        : `${state.playbackRate}x`}
                    </span>
                    {!isAudio && state.isCurrentHdr && (
                      <span className="px-1 py-0.2 rounded text-[9px] font-bold bg-amber-500/20 text-amber-500 border border-amber-500/30">
                        {m.hdr()}
                      </span>
                    )}
                  </span>
                </button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-48 z-30">
                {!isAudio && resolutions.length > 0 && (
                  <>
                    <DropdownMenuLabel className="text-[10px] font-bold text-muted-foreground uppercase tracking-wider">
                      {m.quality()}
                    </DropdownMenuLabel>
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
                          'flex w-full items-center justify-between text-xs cursor-pointer',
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
                            'flex w-full items-center justify-between text-xs',
                            isSelected ? 'text-primary font-medium' : 'text-foreground',
                            isManualDisabled ? 'opacity-50 cursor-not-allowed' : 'cursor-pointer',
                          )}
                        >
                          <div className="flex items-center gap-1.5">
                            <span>
                              {res.resolution === 'Original' ? m.original() : res.resolution}
                            </span>
                            {res.hdr && (
                              <span className="px-1 py-0.2 rounded text-[9px] font-bold bg-amber-500/20 text-amber-500 border border-amber-500/30">
                                {m.hdr()}
                              </span>
                            )}
                          </div>
                          <span className="text-[10px] text-muted-foreground">
                            {res.width}x{res.height}
                          </span>
                        </DropdownMenuItem>
                      )
                    })}
                    <DropdownMenuSeparator />
                  </>
                )}

                <DropdownMenuLabel className="text-[10px] font-bold text-muted-foreground uppercase tracking-wider">
                  {m.playback_speed()}
                </DropdownMenuLabel>
                {[0.5, 1, 1.5, 2].map((rate) => (
                  <DropdownMenuItem
                    key={rate}
                    onClick={() => changePlaybackRate(rate)}
                    className={cn(
                      'flex items-center justify-between text-xs cursor-pointer',
                      state.playbackRate === rate ? 'text-primary font-medium' : 'text-foreground',
                    )}
                  >
                    <span>{rate}x</span>
                    {state.playbackRate === rate && <Check className="h-3.5 w-3.5 text-primary" />}
                  </DropdownMenuItem>
                ))}

                <DropdownMenuSeparator />
                <DropdownMenuItem
                  onClick={toggleLoop}
                  className="flex items-center justify-between text-xs cursor-pointer"
                >
                  <span className="flex items-center gap-1.5">
                    <Repeat className="h-3.5 w-3.5" />
                    <span>{m.loop()}</span>
                  </span>
                  {state.isLooping && <Check className="h-3.5 w-3.5 text-primary" />}
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>

            {/* Fullscreen */}
            <button
              onClick={toggleFullScreen}
              className="inline-flex size-11 items-center justify-center hover:text-primary transition-colors cursor-pointer shrink-0"
              title={m.fullscreen()}
              aria-label={m.fullscreen()}
            >
              {state.isFullScreen ? (
                <Minimize className="h-5 w-5" />
              ) : (
                <Maximize className="h-5 w-5" />
              )}
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}
