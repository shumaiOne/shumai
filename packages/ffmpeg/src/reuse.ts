import { open } from 'node:fs/promises'
import { runFfprobe } from './process'

// A nominal five-second GOP at 30000/1001 fps spans 5.005 seconds (150 frames).
const MAX_GOP_MS = 5000 + 10

// Only a top-level moov before media data enables progressive playback.
// Skip box payloads, including extended-size boxes, without reading the whole file.
async function hasFastStart(file: string, size: number): Promise<boolean> {
  const handle = await open(file, 'r')
  try {
    const header = Buffer.alloc(16)
    let offset = 0
    for (let i = 0; i < 128 && offset + 16 <= size; i++) {
      if ((await handle.read(header, 0, 16, offset)).bytesRead !== 16) return false
      const type = header.toString('latin1', 4, 8)
      const length = header.readUInt32BE()
      const bytes = length === 1 ? Number(header.readBigUInt64BE(8)) : length
      if (bytes < (length === 1 ? 16 : 8) || offset + bytes > size) return false
      if (i === 0 && type !== 'ftyp') return false
      if (type === 'moov') return true
      if (type === 'mdat' || type === 'moof') return false
      offset += bytes
    }
    return false
  } finally {
    await handle.close()
  }
}

/* eslint-disable @typescript-eslint/naming-convention -- ffprobe field names */
interface Stream {
  codec_type: string
  codec_name: string
  codec_tag_string: string
  profile: string
  level: number
  field_order?: string
  sample_aspect_ratio?: string
  pix_fmt: string
  time_base: string
  nb_frames: string
  duration_ts: number
}
/* eslint-enable @typescript-eslint/naming-convention */

export function compatibleVideo(streams: Stream[], codec: 'h264' | 'hevc') {
  const videos = streams.filter((s) => s.codec_type === 'video')
  const audio = streams.filter((s) => s.codec_type === 'audio')
  if (videos.length !== 1 || audio.length > 1) return
  if (audio.some((s) => s.codec_name !== 'aac' || s.profile !== 'LC')) return
  if (
    streams.some((s) => !['video', 'audio'].includes(s.codec_type) && s.codec_tag_string !== 'tmcd')
  )
    return
  const video = videos[0]
  if (video.field_order && !['progressive', 'unknown'].includes(video.field_order)) return
  if (video.sample_aspect_ratio && video.sample_aspect_ratio !== '1:1') return
  if (video.codec_name !== codec || !(video.level > 0)) return
  if (codec === 'h264') {
    if (
      video.codec_tag_string !== 'avc1' ||
      video.pix_fmt !== 'yuv420p' ||
      video.level > 52 ||
      !['Constrained Baseline', 'Baseline', 'Main', 'High'].includes(video.profile)
    )
      return
  } else if (
    video.codec_tag_string !== 'hvc1' ||
    video.pix_fmt !== 'yuv420p10le' ||
    video.profile !== 'Main 10' ||
    video.level > 156
  )
    return
  return video
}

// Packets arrive in decode order. Use presentation timestamps so B-frames
// don't look like variable frame rate, and check the final GOP as well.
export function hasReviewTiming(
  csv: string,
  video: Pick<Stream, 'time_base' | 'nb_frames' | 'duration_ts'>,
  fps: number,
) {
  const [num, den] = video.time_base.split('/').map(Number)
  const count = Number(video.nb_frames)
  const step = video.duration_ts / count
  if (!(num > 0 && den > 0 && count > 0 && step > 0 && Number.isSafeInteger(step) && fps > 0))
    return false
  if (Math.abs(den / (num * step) - fps) > 0.0001) return false
  const packets = csv.trim().split('\n')
  if (packets.length !== count) return false
  const frames = new Uint8Array(count)
  for (const packet of packets) {
    const [pts, duration, flags] = packet.split(',')
    const index = Number(pts) / step
    if (
      !pts ||
      !flags ||
      flags.includes('D') ||
      flags.includes('C') ||
      Number(duration) !== step ||
      !Number.isInteger(index) ||
      index < 0 ||
      index >= count ||
      frames[index]
    )
      return false
    frames[index] = flags.startsWith('K') ? 2 : 1
  }
  if (frames[0] !== 2) return false
  let lastKey = 0
  for (let i = 1; i <= count; i++) {
    if ((i - lastKey) * step * num * 1000 > MAX_GOP_MS * den) return false
    if (frames[i] === 2) lastKey = i
  }
  return true
}

export async function canReuseMp4(
  file: string,
  size: number,
  codec: 'h264' | 'hevc',
  fps: number,
  signal?: AbortSignal,
) {
  if (!(await hasFastStart(file, size))) return false
  const info = await runFfprobe(
    [
      '-v',
      'error',
      '-show_entries',
      'stream=codec_type,codec_name,codec_tag_string,profile,level,field_order,sample_aspect_ratio,pix_fmt,time_base,nb_frames,duration_ts:format_tags=major_brand',
      '-of',
      'json',
      file,
    ],
    { signal },
  )
  const { streams, format } = JSON.parse(info.stdout) as {
    streams: Stream[]
    format: { tags?: Record<string, string> }
  }
  if (info.stderr) return false
  if (!/^(isom|iso[2-9]|mp4[12]|avc1|M4V )$/.test(format.tags?.major_brand ?? '')) return false
  const video = compatibleVideo(streams, codec)
  if (!video) return false
  const packets = await runFfprobe(
    [
      '-v',
      'error',
      '-select_streams',
      'v:0',
      '-show_entries',
      'packet=pts,duration,flags',
      '-of',
      'csv=p=0',
      file,
    ],
    { signal, maxBuffer: 32 * 1024 * 1024 },
  )
  return !packets.stderr && hasReviewTiming(packets.stdout, video, fps)
}
