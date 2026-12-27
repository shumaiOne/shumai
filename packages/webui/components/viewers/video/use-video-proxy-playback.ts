import type { AssetInfo } from '@shumai/dtos'
import Hls from 'hls.js'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'

type VideoMedia = NonNullable<AssetInfo['media']>
type Main10Rendition = NonNullable<NonNullable<VideoMedia['hls']>['resolutions']>[number]
type PlaybackPath = 'file' | 'media-source'
type Main10Selection = {
  path: PlaybackPath
  renditionKeys: string[]
}
type Selection = 'h264' | Main10Selection | 'unavailable'

function renditionKey(rendition: Main10Rendition) {
  return `${rendition.codecString}:${rendition.width}x${rendition.height}`
}

export function hasHdrVideoDisplay() {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false
  if (window.matchMedia('(video-dynamic-range: high)').matches) return true
  if (window.matchMedia('(video-dynamic-range: standard)').matches) return false
  return window.matchMedia('(dynamic-range: high)').matches
}

async function supportsHdrRendition(
  rendition: Main10Rendition,
  path: PlaybackPath,
  contentType: string,
  frameRate: number,
) {
  const transferFunction = rendition.videoRange
  if (transferFunction !== 'pq' && transferFunction !== 'hlg') return true
  if (!hasHdrVideoDisplay() || !navigator.mediaCapabilities?.decodingInfo) return false
  try {
    const information = await navigator.mediaCapabilities.decodingInfo({
      type: path,
      video: {
        contentType,
        width: rendition.width,
        height: rendition.height,
        bitrate: rendition.bitrate ?? 1_000_000,
        framerate: frameRate,
        colorGamut: 'rec2020',
        transferFunction,
        ...(rendition.masteringDisplay && { hdrMetadataType: 'smpteSt2086' as const }),
      },
    })
    return information.supported
  } catch {
    return false
  }
}

export async function selectMain10Playback(
  video: Pick<HTMLVideoElement, 'canPlayType'>,
  renditions: Main10Rendition[],
  options: { isHls: boolean; hasAvc: boolean; frameRate: number },
): Promise<Selection> {
  let selection: Main10Selection | undefined
  for (const rendition of renditions) {
    if (!rendition.codecString) continue
    const contentType = `video/mp4; codecs="${rendition.codecString}"`
    const paths: PlaybackPath[] = []
    if (options.isHls && Hls.isSupported() && Hls.getMediaSource()?.isTypeSupported(contentType)) {
      paths.push('media-source')
    }
    if (
      (!options.isHls || video.canPlayType('application/vnd.apple.mpegurl')) &&
      video.canPlayType(contentType)
    ) {
      paths.push('file')
    }
    for (const path of paths) {
      if (selection && path !== selection.path) continue
      if (
        options.hasAvc &&
        !(await supportsHdrRendition(rendition, path, contentType, options.frameRate))
      )
        continue
      selection ??= { path, renditionKeys: [] }
      selection.renditionKeys.push(renditionKey(rendition))
      break
    }
  }
  return selection ?? (options.hasAvc ? 'h264' : 'unavailable')
}

export function useVideoProxyPlayback(file: AssetInfo) {
  const media = file.media
  const isHls = Boolean(media?.isHls && media.hls?.url)
  const hlsMain10 = isHls
    ? (media?.hevcHls ?? (media?.hls?.codec === 'hevc' ? media.hls : undefined))
    : undefined
  const renditions = useMemo(
    () =>
      isHls
        ? (hlsMain10?.resolutions ?? [])
        : (media?.videoTranscodes?.filter((rendition) => rendition.codec === 'hevc') ?? []),
    [isHls, hlsMain10?.resolutions, media?.videoTranscodes],
  )
  const hasMain10 = isHls ? Boolean(hlsMain10?.url) : renditions.length > 0
  const hasAvc = isHls
    ? media?.hls?.codec !== 'hevc'
    : Boolean(media?.videoTranscodes?.some((rendition) => rendition.codec !== 'hevc'))
  const frameRate = media?.metadata?.frameRate || 30
  // Archive and restore change the candidates for the same file. Expiring URLs
  // don't affect decoder support and must not reset a playback fallback.
  const selectionKey = JSON.stringify([
    file.id,
    isHls,
    hasAvc,
    frameRate,
    renditions.map((r) => [renditionKey(r), r.videoRange, r.bitrate, Boolean(r.masteringDisplay)]),
  ])
  const [selected, setSelected] = useState<{ key: string; selection: Selection }>()
  const resume = useRef<{ fileId: string; time: number; playing: boolean } | null>(null)
  const selection = !hasMain10
    ? 'h264'
    : selected?.key === selectionKey
      ? selected.selection
      : undefined

  useEffect(() => {
    if (!hasMain10 || selected?.key === selectionKey) return
    let active = true
    void selectMain10Playback(document.createElement('video'), renditions, {
      isHls,
      hasAvc,
      frameRate,
    }).then((result) => {
      if (active) setSelected({ key: selectionKey, selection: result })
    })
    return () => {
      active = false
    }
  }, [frameRate, hasAvc, hasMain10, isHls, renditions, selected?.key, selectionKey])

  const failMain10 = useCallback(
    (video: HTMLVideoElement) => {
      if (typeof selection !== 'object') return false
      if (hasAvc && resume.current?.fileId !== file.id) {
        resume.current = { fileId: file.id, time: video.currentTime, playing: !video.paused }
      }
      setSelected({ key: selectionKey, selection: hasAvc ? 'h264' : 'unavailable' })
      return true
    },
    [file.id, hasAvc, selection, selectionKey],
  )

  const restorePlayback = useCallback(
    (video: HTMLVideoElement) => {
      if (selection !== 'h264' || resume.current?.fileId !== file.id) return false
      const { time, playing } = resume.current
      resume.current = null
      video.currentTime = time
      if (playing) void video.play()?.catch(() => {})
      return true
    },
    [file.id, selection],
  )

  const main10 = typeof selection === 'object' ? selection : undefined
  const ready = Boolean(main10) || selection === 'h264'
  const hls = ready ? (main10 ? hlsMain10 : media?.hls) : undefined
  const availableResolutions = isHls
    ? (hls?.resolutions ?? [])
    : ready
      ? (media?.videoTranscodes?.filter(
          (rendition) => (rendition.codec === 'hevc') === Boolean(main10),
        ) ?? [])
      : []
  const resolutions = main10
    ? availableResolutions.filter((rendition) =>
        main10.renditionKeys.includes(renditionKey(rendition)),
      )
    : availableResolutions
  const downloadKey = media?.videoTranscodes?.find(({ codec, key }) => codec === 'hevc' && key)?.key
  let hlsUrl = hls?.url
  if (main10 && hlsUrl && resolutions.length < availableResolutions.length) {
    const url = new URL(hlsUrl, window.location.href)
    url.searchParams.set('renditions', resolutions.map(({ resolution }) => resolution).join(','))
    hlsUrl = url.href
  }

  return {
    isHls,
    resolutions,
    hlsUrl,
    nativeHls: main10?.path === 'file',
    usingMain10: Boolean(main10),
    waiting: selection === undefined,
    unavailable: selection === 'unavailable',
    downloadKey,
    failMain10,
    restorePlayback,
  }
}
