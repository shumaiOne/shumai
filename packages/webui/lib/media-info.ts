import type { AssetInfo, VideoProxyCodec } from '@shumai/dtos'

interface NclcEntry {
  code: number
  label: string
}

const COLOR_PRIMARIES_MAP: Record<string, NclcEntry> = {
  bt709: { code: 1, label: 'BT.709' },
  bt470m: { code: 4, label: 'BT.470M' },
  bt470bg: { code: 5, label: 'BT.601 PAL' },
  smpte170m: { code: 6, label: 'BT.601 NTSC' },
  smpte240m: { code: 7, label: 'SMPTE 240M' },
  film: { code: 8, label: 'Film' },
  bt2020: { code: 9, label: 'BT.2020' },
  smpte428: { code: 10, label: 'XYZ' },
  /* eslint-disable-next-line @typescript-eslint/naming-convention -- FFprobe color primary name */
  smpte428_1: { code: 10, label: 'XYZ' },
  smpte431: { code: 11, label: 'DCI-P3' },
  smpte432: { code: 12, label: 'Display P3' },
  'jedec-p22': { code: 22, label: 'EBU Tech 3213' },
  ebu3213: { code: 22, label: 'EBU Tech 3213' },
}

const COLOR_TRANSFER_MAP: Record<string, NclcEntry> = {
  bt709: { code: 1, label: 'BT.709' },
  gamma22: { code: 4, label: 'Gamma 2.2' },
  bt470m: { code: 4, label: 'Gamma 2.2' },
  gamma28: { code: 5, label: 'Gamma 2.8' },
  bt470bg: { code: 5, label: 'Gamma 2.8' },
  smpte170m: { code: 6, label: 'BT.601' },
  smpte240m: { code: 7, label: 'SMPTE 240M' },
  linear: { code: 8, label: 'Linear' },
  'iec61966-2-4': { code: 11, label: 'xvYCC' },
  bt1361e: { code: 12, label: 'BT.1361' },
  'iec61966-2-1': { code: 13, label: 'sRGB' },
  'bt2020-10': { code: 14, label: 'BT.2020 10-bit' },
  'bt2020-12': { code: 15, label: 'BT.2020 12-bit' },
  smpte2084: { code: 16, label: 'PQ' },
  smpte428: { code: 17, label: 'SMPTE 428' },
  'arib-std-b67': { code: 18, label: 'HLG' },
}

const COLOR_MATRIX_MAP: Record<string, NclcEntry> = {
  gbr: { code: 0, label: 'RGB' },
  bt709: { code: 1, label: 'BT.709' },
  fcc: { code: 4, label: 'FCC' },
  bt470bg: { code: 5, label: 'BT.601 PAL' },
  smpte170m: { code: 6, label: 'BT.601 NTSC' },
  smpte240m: { code: 7, label: 'SMPTE 240M' },
  ycgco: { code: 8, label: 'YCgCo' },
  bt2020nc: { code: 9, label: 'BT.2020 NCL' },
  bt2020c: { code: 10, label: 'BT.2020 CL' },
  smpte2085: { code: 11, label: 'SMPTE 2085' },
  'chroma-derived-nc': { code: 12, label: 'Chroma-derived NCL' },
  'chroma-derived-c': { code: 13, label: 'Chroma-derived CL' },
  ictcp: { code: 14, label: 'ICtCp' },
}

const VIDEO_CODEC_LABELS: Record<string, string> = {
  h264: 'H.264',
  avc: 'H.264',
  avc1: 'H.264',
  hevc: 'HEVC',
  h265: 'HEVC',
  hvc1: 'HEVC',
  hev1: 'HEVC',
  prores: 'ProRes',
  av1: 'AV1',
  av01: 'AV1',
  vp9: 'VP9',
  vp09: 'VP9',
  vp8: 'VP8',
  dnxhd: 'DNxHD',
  mpeg4: 'MPEG-4',
  mpeg2video: 'MPEG-2',
  mjpeg: 'MJPEG',
}

export interface NclcSummary {
  triplet: string
  description: string | null
  formatted: string
  primariesLabel: string | null
  transferLabel: string | null
  matrixLabel: string | null
}

function normalizeTag(value?: string | null): string | null {
  if (!value) return null
  const normalized = value.trim().toLowerCase()
  if (!normalized || normalized === 'unknown') return null
  return normalized
}

function formatComponent(
  raw: string | null,
  map: Record<string, NclcEntry>,
): { code: string; label: string; detailed: string } | null {
  if (!raw) return null
  const entry = map[raw]
  if (entry) {
    return {
      code: String(entry.code),
      label: entry.label,
      detailed: `${entry.label} (${entry.code})`,
    }
  }
  return { code: '?', label: raw, detailed: raw }
}

export function formatNclcInfo(tags: {
  colorPrimaries?: string | null
  colorTransfer?: string | null
  colorSpace?: string | null
}): NclcSummary | null {
  const primaries = formatComponent(normalizeTag(tags.colorPrimaries), COLOR_PRIMARIES_MAP)
  const transfer = formatComponent(normalizeTag(tags.colorTransfer), COLOR_TRANSFER_MAP)
  const matrix = formatComponent(normalizeTag(tags.colorSpace), COLOR_MATRIX_MAP)

  if (!primaries && !transfer && !matrix) return null

  const triplet = `${primaries?.code ?? '?'}-${transfer?.code ?? '?'}-${matrix?.code ?? '?'}`

  let description: string | null
  if (triplet === '1-1-1') {
    description = 'BT.709'
  } else if (triplet === '9-16-9') {
    description = 'BT.2020 / PQ'
  } else if (triplet === '9-18-9') {
    description = 'BT.2020 / HLG'
  } else if (triplet === '6-1-6' || triplet === '6-6-6') {
    description = 'BT.601 NTSC'
  } else if (triplet === '5-1-5' || triplet === '5-5-5') {
    description = 'BT.601 PAL'
  } else if (primaries && transfer) {
    description =
      primaries.label === transfer.label
        ? primaries.label
        : `${primaries.label} / ${transfer.label}`
  } else {
    description = primaries?.label ?? transfer?.label ?? matrix?.label ?? null
  }

  const hasAnyCode =
    (primaries && primaries.code !== '?') ||
    (transfer && transfer.code !== '?') ||
    (matrix && matrix.code !== '?')

  const formatted = hasAnyCode
    ? description
      ? `${triplet} (${description})`
      : triplet
    : (description ?? triplet)

  return {
    triplet,
    description,
    formatted,
    primariesLabel: primaries?.detailed ?? null,
    transferLabel: transfer?.detailed ?? null,
    matrixLabel: matrix?.detailed ?? null,
  }
}

export type ColorRangeKind = 'limited' | 'full'

export function classifyColorRange(range?: string | null): ColorRangeKind | string | null {
  const normalized = normalizeTag(range)
  if (!normalized) return null
  if (normalized === 'tv' || normalized === 'mpeg' || normalized === 'limited') return 'limited'
  if (normalized === 'pc' || normalized === 'jpeg' || normalized === 'full') return 'full'
  return normalized
}

export function getHdrBadgeLabel(info: {
  isHdr?: boolean | null
  hdrType?: string | null
  videoRange?: string | null
  dvProfile?: number | null
}): string | null {
  const hdrType = normalizeTag(info.hdrType)
  if (hdrType === 'dovi_p5' || hdrType === 'dovi_p8') return 'Dolby Vision'
  if (info.isHdr && info.dvProfile !== undefined && info.dvProfile !== null) return 'Dolby Vision'
  if (hdrType === 'pq') return 'HDR10'
  if (hdrType === 'hlg') return 'HLG'

  const videoRange = normalizeTag(info.videoRange)
  if (videoRange === 'pq') return 'HDR10'
  if (videoRange === 'hlg') return 'HLG'

  if (info.isHdr) return 'HDR'
  return null
}

export function formatBitrate(bps?: number | null): string | null {
  if (bps === undefined || bps === null || !Number.isFinite(bps) || bps <= 0) return null
  if (bps >= 1_000_000 || Math.round(bps / 1_000) >= 1_000) {
    const mbps = bps / 1_000_000
    const decimals = mbps >= 100 ? 0 : mbps >= 10 ? 1 : 2
    return `${Number(mbps.toFixed(decimals))} Mbps`
  }
  if (bps >= 1_000) {
    return `${Math.round(bps / 1_000)} kbps`
  }
  return `${Math.round(bps)} bps`
}

export function resolveProxyCodec(
  item: { codec?: string | null; codecString?: string | null },
  fallbackCodec?: VideoProxyCodec,
): VideoProxyCodec | undefined {
  if (item.codec === 'hevc' || item.codec === 'h264') return item.codec
  const codecStr = item.codecString?.trim().toLowerCase()
  if (codecStr) {
    if (codecStr.startsWith('hvc1') || codecStr.startsWith('hev1')) return 'hevc'
    if (codecStr.startsWith('avc')) return 'h264'
  }
  return fallbackCodec
}

export function formatVideoCodec(codec?: string | null): string | null {
  if (!codec) return null
  const trimmed = codec.trim()
  if (!trimmed) return null
  return VIDEO_CODEC_LABELS[trimmed.toLowerCase()] ?? trimmed
}

export function formatResolution(width?: number | null, height?: number | null): string | null {
  if (!width || !height || width <= 0 || height <= 0) return null
  return `${width} × ${height}`
}

export function formatFrameRate(fps?: number | null): string | null {
  if (!fps || !Number.isFinite(fps) || fps <= 0) return null
  if (Math.abs(fps - 23.976) < 0.005) return '23.976 fps'
  if (Math.abs(fps - 29.97) < 0.005) return '29.97 fps'
  if (Math.abs(fps - 59.94) < 0.005) return '59.94 fps'
  if (Math.abs(fps - Math.round(fps)) < 0.005) return `${Math.round(fps)} fps`
  return `${Number(fps.toFixed(2))} fps`
}

export function formatDuration(seconds?: number | null): string | null {
  if (seconds === undefined || seconds === null || !Number.isFinite(seconds) || seconds <= 0) {
    return null
  }
  const total = Math.round(seconds)
  const hrs = Math.floor(total / 3600)
  const mins = Math.floor((total % 3600) / 60)
  const secs = total % 60
  const pad = (n: number) => String(n).padStart(2, '0')
  return hrs > 0 ? `${pad(hrs)}:${pad(mins)}:${pad(secs)}` : `${pad(mins)}:${pad(secs)}`
}

export interface AudioSummaryLabels {
  mono: string
  stereo: string
  channels: (count: number) => string
  bitDepth: (bits: number) => string
}

const DEFAULT_AUDIO_SUMMARY_LABELS: AudioSummaryLabels = {
  mono: 'Mono',
  stereo: 'Stereo',
  channels: (count) => `${count} ch`,
  bitDepth: (bits) => `${bits}-bit`,
}

export function formatAudioSummary(
  meta?: {
    audioCodec?: string | null
    audioChannels?: number | null
    audioSampleRate?: number | null
    audioBitDepth?: number | null
  },
  labels: AudioSummaryLabels = DEFAULT_AUDIO_SUMMARY_LABELS,
): string | null {
  if (!meta) return null
  const parts: string[] = []
  if (meta.audioCodec) parts.push(meta.audioCodec.toUpperCase())
  if (meta.audioChannels && meta.audioChannels > 0) {
    if (meta.audioChannels === 1) parts.push(labels.mono)
    else if (meta.audioChannels === 2) parts.push(labels.stereo)
    else parts.push(labels.channels(meta.audioChannels))
  }
  if (meta.audioSampleRate && meta.audioSampleRate > 0) {
    const khz = Number((meta.audioSampleRate / 1000).toFixed(1))
    parts.push(`${khz} kHz`)
  }
  if (meta.audioBitDepth && meta.audioBitDepth > 0) {
    parts.push(labels.bitDepth(meta.audioBitDepth))
  }
  return parts.length > 0 ? parts.join(' · ') : null
}

type VideoMedia = NonNullable<AssetInfo['media']>
export type VideoProxyItem = NonNullable<VideoMedia['videoTranscodes']>[number]
export interface HlsProxyGroup {
  codec: 'h264' | 'hevc'
  renditions: VideoProxyItem[]
}

function isDisplayableProxy(item: VideoProxyItem): boolean {
  if (item.resolution === '180p') return false
  if (item.width <= 0 && item.height <= 0) return false
  return true
}

function compareProxies(a: VideoProxyItem, b: VideoProxyItem): number {
  const heightDiff = (b.height ?? 0) - (a.height ?? 0)
  if (heightDiff !== 0) return heightDiff
  const widthDiff = (b.width ?? 0) - (a.width ?? 0)
  if (widthDiff !== 0) return widthDiff
  const codecOrder = (c?: string) => (c === 'hevc' ? 0 : 1)
  return codecOrder(a.codec) - codecOrder(b.codec)
}

export function getDisplayVideoProxies(media?: AssetInfo['media']): {
  mp4Proxies: VideoProxyItem[]
  hlsGroups: HlsProxyGroup[]
} {
  const mp4Proxies = (media?.videoTranscodes ?? []).filter(isDisplayableProxy).sort(compareProxies)

  const hlsGroups: HlsProxyGroup[] = []
  const streams = [media?.hls, media?.hevcHls]
  for (const stream of streams) {
    if (!stream?.resolutions?.length) continue
    const renditions = stream.resolutions.filter(isDisplayableProxy).sort(compareProxies)
    if (renditions.length === 0) continue
    const codec: 'h264' | 'hevc' =
      stream.codec === 'hevc' || renditions.every((r) => r.codec === 'hevc') ? 'hevc' : 'h264'
    hlsGroups.push({ codec, renditions })
  }

  return { mp4Proxies, hlsGroups }
}
