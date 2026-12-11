import type { VideoProxyCodec, VideoProxyMode, VideoProxyRange } from '@shumai/dtos'
import '@shumai/db/src/prisma-json-types'

export function getVideoBitDepth(
  rawSampleDepth?: string | number,
  pixelFormat?: string,
): number | undefined {
  const reported = Number(rawSampleDepth)
  if (Number.isInteger(reported) && reported > 0) return reported

  const format = pixelFormat ?? ''
  const planarDepth = /(?:p|gray|rgb|bgr|y)(9|10|12|14|16)(?:le|be)$/.exec(format)
  if (planarDepth) return Number(planarDepth[1])
  const packedDepth = /^p[024](10|12|16)(?:le|be)$/.exec(format)
  if (packedDepth) return Number(packedDepth[1])
  if (/^(?:yuvj?\d+p|yuva\d+p|nv12|nv21|gbrap?|gray|rgb24|bgr24)$/.test(format)) return 8
}

export function getVideoProxyCodecs(
  mode: VideoProxyMode | undefined,
  video: Pick<PrismaJson.Metadata, 'videoBitDepth' | 'dvProfile' | 'hdrType'>,
): VideoProxyCodec[] {
  if (
    (video.videoBitDepth ?? 0) < 10 ||
    video.dvProfile !== undefined ||
    video.hdrType === 'dovi_p5' ||
    video.hdrType === 'dovi_p8'
  ) {
    return ['h264']
  }
  if (mode === 'hevc') return ['hevc']
  if (mode === 'h264_hevc') return ['h264', 'hevc']
  return ['h264']
}

export function getHdrProxyRange(hdrType?: PrismaJson.HdrType): VideoProxyRange | undefined {
  if (hdrType === 'pq' || hdrType === 'hlg') return hdrType
}

function scaledInteger(value: unknown, scale: number): number | undefined {
  const match = /^(\d+)(?:\/(\d+))?$/.exec(String(value))
  if (!match) return
  const n = Math.round((Number(match[1]) * scale) / Number(match[2] ?? 1))
  return Number.isSafeInteger(n) && n <= 0xffffffff ? n : undefined
}

export function readHdr10Metadata(sideData: Record<string, unknown>[]): PrismaJson.Hdr10Metadata {
  const mastering = sideData.find((entry) => entry.side_data_type === 'Mastering display metadata')
  const light = sideData.find((entry) => entry.side_data_type === 'Content light level metadata')
  const metadata: PrismaJson.Hdr10Metadata = {}

  if (mastering) {
    const chromaticities = [
      'green_x',
      'green_y',
      'blue_x',
      'blue_y',
      'red_x',
      'red_y',
      'white_point_x',
      'white_point_y',
    ].map((key) => scaledInteger(mastering[key], 50_000))
    const max = scaledInteger(mastering.max_luminance, 10_000)
    const min = scaledInteger(mastering.min_luminance, 10_000)
    if (
      chromaticities.every((v) => v !== undefined && v <= 50_000) &&
      max !== undefined &&
      min !== undefined
    ) {
      const [gx, gy, bx, by, rx, ry, wx, wy] = chromaticities
      metadata.masterDisplay = `G(${gx},${gy})B(${bx},${by})R(${rx},${ry})WP(${wx},${wy})L(${max},${min})`
    }
  }

  if (light) {
    const maxContent = scaledInteger(light.max_content, 1)
    const maxAverage = scaledInteger(light.max_average, 1)
    if (
      maxContent !== undefined &&
      maxAverage !== undefined &&
      maxContent <= 65535 &&
      maxAverage <= 65535
    ) {
      metadata.maxCll = `${maxContent},${maxAverage}`
    }
  }

  return metadata
}

export function readMp4VideoCodec(tag: string, dump: string): string {
  const hex = dump
    .split('\n')
    .map((line) => /^\s*[0-9a-f]+:\s([0-9a-f ]+?)\s{2,}/i.exec(line)?.[1] ?? '')
    .join('')
    .replaceAll(' ', '')
  const config = Buffer.from(hex, 'hex')

  if (tag === 'avc1' && config.length >= 4) {
    return `avc1.${config.subarray(1, 4).toString('hex')}`
  }

  if (tag !== 'hvc1' || config.length < 23 || config[0] !== 1) {
    throw new Error(`Invalid MP4 codec configuration for ${tag}`)
  }

  const profile = config[1]
  const profileSpace = ['', 'A', 'B', 'C'][profile >> 6]
  const tier = (profile & 0x20) === 0 ? 'L' : 'H'
  const compatibility = config.readUInt32BE(2)
  let reversed = 0
  for (let bit = 0; bit < 32; bit++) {
    reversed = (reversed << 1) | ((compatibility >>> bit) & 1)
  }
  const constraints = Array.from(config.subarray(6, 12))
  while (constraints.at(-1) === 0) constraints.pop()
  return [
    tag,
    `${profileSpace}${profile & 31}`,
    (reversed >>> 0).toString(16).toUpperCase(),
    `${tier}${config[12]}`,
    ...constraints.map((value) => value.toString(16).padStart(2, '0').toUpperCase()),
  ].join('.')
}
