import React, { useCallback, useEffect, useRef, useState } from 'react'
import { calculateFrameCenterTime, stallThresholdMs } from './utils'

export interface UseFramePlayerResult {
  currentFrame: number
  setCurrentFrame: React.Dispatch<React.SetStateAction<number>>
  seekToFrame: (targetFrame: number) => Promise<void>
  seekToTime: (second: number, exact?: boolean) => Promise<void>
  pauseForScrub: () => void
  isSeeking: React.RefObject<boolean>
}

interface SeekTarget {
  frame: number
  exactSecond?: number
}

interface SeekSession {
  completion: Promise<void> | null
  pending: SeekTarget | null
  finishWait: (() => void) | null
}

interface HtmlVideoElementWithCallback {
  requestVideoFrameCallback?: (
    callback: (now: DOMHighResTimeStamp, metadata: { mediaTime: number }) => void,
  ) => number
  cancelVideoFrameCallback?: (id: number) => void
}

// If requestVideoFrameCallback is supported but has not delivered a frame within
// this window after playback starts, fall back to the currentTime/RAF driver so
// the playhead can never freeze permanently on an engine that stops emitting rVFC.
const INITIAL_VFC_GRACE_MS = 1000

export function useFramePlayer(
  videoRef: React.RefObject<HTMLVideoElement | null>,
  frameRate: number,
  totalFrames: number,
  isAudio?: boolean,
): UseFramePlayerResult {
  const [currentFrame, setCurrentFrame] = useState<number>(0)
  const isSeekingRef = useRef<boolean>(false)
  const exactSeekRef = useRef<{ video: HTMLVideoElement; second: number } | null>(null)
  const seekSessionRef = useRef<SeekSession | null>(null)
  const isPlayingRef = useRef<boolean>(false)
  const scrubPauseRef = useRef(false)
  const currentFrameRef = useRef<number>(currentFrame)
  currentFrameRef.current = currentFrame

  // Track playing state of the HTML video element
  useEffect(() => {
    setCurrentFrame(0)
    const video = videoRef.current
    if (!video) return

    const handlePlay = () => {
      isPlayingRef.current = true
    }
    const handlePause = () => {
      isPlayingRef.current = false
    }

    video.addEventListener('play', handlePlay)
    video.addEventListener('pause', handlePause)

    // Initial check
    isPlayingRef.current = !video.paused

    return () => {
      video.removeEventListener('play', handlePlay)
      video.removeEventListener('pause', handlePause)
    }
  }, [videoRef.current])

  // Continuous frame updating loop during active playback
  useEffect(() => {
    const video = videoRef.current
    if (!video) return

    let rVfcId: number | null = null
    let rafId: number | null = null
    let active = true

    // Per-playback-session synchronization state.
    // `lastVfcTime` / `hasDeliveredVfc` gate when it is safe to trust
    // `video.currentTime` (see the fallback condition below). `lastMediaTime` is
    // the most recent compositor-presented time, used to lock the playhead on
    // pause to the frame the user is actually looking at.
    let lastVfcTime = Date.now()
    let hasDeliveredVfc = false
    let lastMediaTime = -1

    // Reset session state whenever playback (re)starts, so each play waits for a
    // fresh compositor frame before trusting the playback clock.
    const beginSession = () => {
      lastVfcTime = Date.now()
      hasDeliveredVfc = false
      lastMediaTime = -1
    }

    const updateFrameLoop = () => {
      if (!active) return

      if (video.paused || video.ended) {
        return
      }

      const videoWithCallback = video as unknown as HtmlVideoElementWithCallback
      const rVfcSupported = !!videoWithCallback.requestVideoFrameCallback

      // Calculate dynamic stall threshold (minimum 100ms, or 3 frames of duration)
      const stallThreshold = stallThresholdMs(frameRate)
      const sinceLastVfc = Date.now() - lastVfcTime

      // Decide whether the RAF path may drive the playhead from `video.currentTime`.
      //
      // `video.currentTime` is the playback (audio) clock. On some engines
      // (notably Safari/WebKit) it runs AHEAD of the frame actually presented on
      // screen right after playback starts, so trusting it before the compositor
      // catches up makes the playhead race forward and then snap backward when the
      // first requestVideoFrameCallback (mediaTime) arrives.
      //
      // We therefore only use the currentTime fallback when:
      //   - rVFC is unsupported (it is the only driver available), or
      //   - rVFC has delivered at least one frame this session AND has since
      //     stalled (e.g. the video track ended while audio keeps playing), or
      //   - rVFC never delivered within the initial grace window (safety net so
      //     the playhead cannot freeze forever).
      const rVfcStalledAfterDelivery = hasDeliveredVfc && sinceLastVfc > stallThreshold
      const rVfcNeverDelivered = !hasDeliveredVfc && sinceLastVfc > INITIAL_VFC_GRACE_MS
      const useCurrentTimeFallback =
        isAudio || !rVfcSupported || rVfcStalledAfterDelivery || rVfcNeverDelivered

      if (useCurrentTimeFallback) {
        const frame = Math.floor(video.currentTime * frameRate + 0.45)
        const clamped = Math.max(0, Math.min(frame, totalFrames - 1))
        setCurrentFrame(clamped)
      }

      // Always schedule the next update tick via requestAnimationFrame to keep the loop alive
      rafId = requestAnimationFrame(updateFrameLoop)

      // Schedule video frame callback for compositor-accurate synchronization
      if (videoWithCallback.requestVideoFrameCallback && rVfcId === null) {
        rVfcId = videoWithCallback.requestVideoFrameCallback(
          (_now: DOMHighResTimeStamp, metadata: { mediaTime: number }) => {
            rVfcId = null
            lastVfcTime = Date.now() // Reset stall timer
            hasDeliveredVfc = true
            lastMediaTime = metadata.mediaTime

            const compositorFrame = Math.floor(metadata.mediaTime * frameRate + 0.45)
            const compositorClamped = Math.max(0, Math.min(compositorFrame, totalFrames - 1))
            setCurrentFrame(compositorClamped)
          },
        )
      }
    }

    const handlePlay = () => {
      beginSession()
      updateFrameLoop()
    }

    const handlePause = () => {
      const scrubPause = scrubPauseRef.current
      scrubPauseRef.current = false
      if (rVfcId !== null) {
        const videoWithCallback = video as unknown as HtmlVideoElementWithCallback
        if (videoWithCallback.cancelVideoFrameCallback) {
          try {
            videoWithCallback.cancelVideoFrameCallback(rVfcId)
          } catch {
            // Ignore error during cancellation
          }
        }
        rVfcId = null
      }
      if (rafId !== null) {
        cancelAnimationFrame(rafId)
        rafId = null
      }

      // Synchronize the frame on pause. Prefer the last compositor-presented time
      // (mediaTime) when it is still fresh, because on Safari `video.currentTime`
      // can lead the on-screen frame — using it would snap the playhead forward
      // past the frame the user actually paused on. Fall back to currentTime when
      // rVFC is stale/unsupported (e.g. the video track ended while audio plays).
      const stallThreshold = stallThresholdMs(frameRate)
      const vfcFresh =
        hasDeliveredVfc && lastMediaTime >= 0 && Date.now() - lastVfcTime <= stallThreshold
      const syncTime = vfcFresh ? lastMediaTime : video.currentTime

      const frame = Math.floor(syncTime * frameRate + 0.45)
      const clamped = Math.max(0, Math.min(frame, totalFrames - 1))
      setCurrentFrame(clamped)

      // Snap the playhead to the center of the paused frame to align browser compositor
      // Skip snapping if the video has ended to preserve the native ended state and allow native replay
      const exactSeekPending =
        exactSeekRef.current?.video === video && (isSeekingRef.current || video.seeking)
      if (!video.ended && !scrubPause && !exactSeekPending) {
        const safeCenterTime = calculateFrameCenterTime(clamped, frameRate)
        video.currentTime = safeCenterTime
      }
    }

    const handleEnded = () => {
      setCurrentFrame(totalFrames - 1)
    }

    video.addEventListener('play', handlePlay)
    video.addEventListener('pause', handlePause)
    video.addEventListener('ended', handleEnded)

    // If it's already playing when this effect runs
    if (!video.paused) {
      beginSession()
      updateFrameLoop()
    }

    return () => {
      active = false
      video.removeEventListener('play', handlePlay)
      video.removeEventListener('pause', handlePause)
      video.removeEventListener('ended', handleEnded)
      if (rVfcId !== null) {
        const videoWithCallback = video as unknown as HtmlVideoElementWithCallback
        if (videoWithCallback.cancelVideoFrameCallback) {
          try {
            videoWithCallback.cancelVideoFrameCallback(rVfcId)
          } catch {
            // Ignore error during cancellation
          }
        }
      }
      if (rafId !== null) {
        cancelAnimationFrame(rafId)
      }
    }
  }, [videoRef.current, frameRate, totalFrames])

  const pauseForScrub = useCallback(() => {
    const video = videoRef.current
    if (video && !video.paused) {
      // The ordinary pause snaps to the nearest frame. Scrubbing defers the
      // first native seek until release.
      scrubPauseRef.current = true
      video.pause()
    }
  }, [videoRef])

  const seek = useCallback(
    async (target: SeekTarget) => {
      const video = videoRef.current
      if (!video) return

      // If a seek is already active, queue this target and update UI state optimistically
      const activeSession = seekSessionRef.current
      if (activeSession?.completion) {
        activeSession.pending = target
        setCurrentFrame(target.frame)
        return activeSession.completion
      }

      const session: SeekSession = { completion: null, pending: null, finishWait: null }
      seekSessionRef.current = session
      isSeekingRef.current = true
      setCurrentFrame(target.frame) // Optimistic update for active seek

      const performSeek = async ({ frame, exactSecond }: SeekTarget) => {
        exactSeekRef.current = exactSecond === undefined ? null : { video, second: exactSecond }
        const wasPlaying = !video.paused

        video.currentTime = exactSecond ?? calculateFrameCenterTime(frame, frameRate)

        // Wait for native seek to complete (with a 500ms fallback timeout to prevent hanging)
        await new Promise<void>((resolve) => {
          const finishWait = () => {
            clearTimeout(timeoutId)
            video.removeEventListener('seeked', onSeeked)
            session.finishWait = null
            resolve()
          }
          const onSeeked = () => {
            if (!video.seeking) finishWait()
          }
          const timeoutId = setTimeout(finishWait, 500)
          session.finishWait = finishWait
          video.addEventListener('seeked', onSeeked)
        })

        if (seekSessionRef.current !== session) return

        // Pause only if we started paused and the user hasn't pressed play in the meantime
        if (exactSecond === undefined && !wasPlaying && !isPlayingRef.current) {
          video.pause()
        }

        // Seek complete: update frame immediately using Math.floor
        const actualFrame = Math.floor(video.currentTime * frameRate + 0.45)
        const finalFrame = Math.max(0, Math.min(actualFrame, totalFrames - 1))
        setCurrentFrame(finalFrame)

        // Verify with requestVideoFrameCallback in the background (non-blocking)
        const videoWithCallback = video as unknown as HtmlVideoElementWithCallback
        if (videoWithCallback.requestVideoFrameCallback) {
          videoWithCallback.requestVideoFrameCallback((_now, metadata) => {
            const compositorFrame = Math.floor(metadata.mediaTime * frameRate + 0.45)
            const verifiedFrame = Math.max(0, Math.min(compositorFrame, totalFrames - 1))
            setCurrentFrame(verifiedFrame)
          })
        }
      }

      const runSeeks = async () => {
        try {
          // Process the latest queued seek before signaling completion to any caller.
          let next: SeekTarget | null = target
          while (next !== null && seekSessionRef.current === session) {
            await performSeek(next)
            next = session.pending
            session.pending = null
          }
        } finally {
          if (seekSessionRef.current === session) {
            seekSessionRef.current = null
            isSeekingRef.current = false
          }
        }
      }

      session.completion = runSeeks()
      return session.completion
    },
    [videoRef, frameRate, totalFrames],
  )

  const seekToFrame = useCallback(
    (targetFrame: number) =>
      seek({ frame: Math.max(0, Math.min(Math.round(targetFrame), totalFrames - 1)) }),
    [seek, totalFrames],
  )

  const seekToTime = useCallback(
    (second: number, exact = false) => {
      if (!exact) {
        // Ordinary timestamp seeks take effect immediately, superseding queued frame and transcript seeks.
        const previousSession = seekSessionRef.current
        seekSessionRef.current = null
        isSeekingRef.current = false
        previousSession?.finishWait?.()
        exactSeekRef.current = null
        const video = videoRef.current
        if (video) video.currentTime = second
        return Promise.resolve()
      }

      const frame = Math.floor(second * frameRate + 0.45)
      return seek({
        frame: Math.max(0, Math.min(frame, totalFrames - 1)),
        exactSecond: second,
      })
    },
    [seek, videoRef, frameRate, totalFrames],
  )

  // Keyboard Shortcuts Keydown Listener
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement
      if (
        target instanceof HTMLInputElement ||
        target instanceof HTMLTextAreaElement ||
        target.isContentEditable
      ) {
        return
      }

      if (e.key === 'ArrowRight') {
        e.preventDefault()
        const delta = e.shiftKey ? 10 : 1
        seekToFrame(currentFrameRef.current + delta)
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault()
        const delta = e.shiftKey ? 10 : 1
        seekToFrame(currentFrameRef.current - delta)
      }
    }

    window.addEventListener('keydown', handleKeyDown)
    return () => {
      window.removeEventListener('keydown', handleKeyDown)
    }
  }, [seekToFrame])

  // Listen to external seeks (like comment clicks or VideoJS timeline clicks)
  useEffect(() => {
    const video = videoRef.current
    if (!video) return

    const handleSeeking = () => {
      const exactSeek = exactSeekRef.current
      // A newer native seek can replace the pending target.
      if (exactSeek?.video === video && Math.abs(exactSeek.second - video.currentTime) > 0.000001) {
        exactSeekRef.current = null
      }
    }

    const handleExternalSeeked = () => {
      if (video.seeking) return
      // The queue may have timed out while the browser was still seeking.
      const preserveTime = exactSeekRef.current?.video === video
      if (preserveTime) exactSeekRef.current = null

      // The queue updates its own seeks when they settle.
      if (!isSeekingRef.current) {
        const actualFrame = Math.floor(video.currentTime * frameRate + 0.45)
        const finalFrame = Math.max(0, Math.min(actualFrame, totalFrames - 1))
        setCurrentFrame(finalFrame)
        if (preserveTime) return

        // Nudge to safe frame center to guarantee correct browser decoding
        const safeCenterTime = calculateFrameCenterTime(finalFrame, frameRate)
        const frameDuration = 1 / frameRate
        if (Math.abs(video.currentTime - safeCenterTime) > frameDuration / 4) {
          video.currentTime = safeCenterTime
        }
      }
    }

    video.addEventListener('seeking', handleSeeking)
    video.addEventListener('seeked', handleExternalSeeked)
    return () => {
      video.removeEventListener('seeking', handleSeeking)
      video.removeEventListener('seeked', handleExternalSeeked)
    }
  }, [videoRef.current, frameRate, totalFrames])

  return {
    currentFrame,
    setCurrentFrame,
    seekToFrame,
    seekToTime,
    pauseForScrub,
    isSeeking: isSeekingRef,
  }
}
