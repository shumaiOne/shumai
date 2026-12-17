import { ApplicationFailure } from '@shumai/workflow-core'
import { readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'

// FFmpeg writes one muxed fMP4 track per rendition. Count its audio and container
// overhead once, and exclude the initialization file from media segment rates.
export function measureHlsBandwidth(directory: string) {
  const playlist = readFileSync(join(directory, 'index.m3u8'), 'utf8')
  const target = Number(/^#EXT-X-TARGETDURATION:(\d+)/m.exec(playlist)?.[1])
  const segments = Array.from(
    playlist.matchAll(/^#EXTINF:([\d.]+),.*\r?\n(segment_\d+\.m4s)\r?$/gm),
    ([, seconds, file]) => ({
      seconds: Number(seconds),
      bits: statSync(join(directory, file)).size * 8,
    }),
  )
  if (
    !segments.length ||
    segments.length !== playlist.split('#EXTINF:').length - 1 ||
    segments.some((s) => !(s.seconds > 0) || !s.bits)
  )
    throw ApplicationFailure.create({ message: 'Invalid HLS media segments', nonRetryable: true })
  const totalBits = segments.reduce((sum, s) => sum + s.bits, 0)
  const duration = segments.reduce((sum, s) => sum + s.seconds, 0)
  const bitrate = Math.ceil(totalBits / duration)
  // Peak uses contiguous windows between 0.5 and 1.5 target durations.
  // Very short renditions may have no such window.
  let peakBitrate = 0
  if (target > 0) {
    for (let i = 0; i < segments.length; i++) {
      let seconds = 0
      let bits = 0
      for (let j = i; j < segments.length; j++) {
        seconds += segments[j].seconds
        if (seconds > 1.5 * target) break
        bits += segments[j].bits
        if (seconds >= 0.5 * target) peakBitrate = Math.max(peakBitrate, Math.ceil(bits / seconds))
      }
    }
  }
  return { bitrate, peakBitrate: peakBitrate || bitrate }
}
