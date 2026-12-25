import type { MediaLogger, Hdr10Metadata, MediaMetadata, HdrType, Mp4ProxyInfo } from './types'
import { runFfprobe } from './process'
import { dataFormatNames } from './dataFormatNames'
import { getVideoBitDepth, readHdr10Metadata, readMp4VideoCodec } from './metadata'

/* eslint-disable @typescript-eslint/naming-convention -- FFprobe JSON keys */
export interface FfprobeStreamLike {
  index: number
  codec_type?: string
  codec_name?: string
  bit_rate?: string
  avg_frame_rate?: string
  r_frame_rate?: string
  nb_frames?: string
  width?: number
  height?: number
  channels?: number
  sample_rate?: string | number
  bits_per_raw_sample?: string | number
  pix_fmt?: string
  bits_per_sample?: string | number
  color_transfer?: string
  color_primaries?: string
  color_space?: string
  color_range?: string
  disposition?: Record<string, number | undefined>
  tags?: Record<string, string | undefined>
  side_data_list?: Array<Record<string, unknown>>
  mime_codec_string?: string
  [key: string]: unknown
}

/* eslint-enable @typescript-eslint/naming-convention */

/**
 * Immich-compatible stream comparator:
 * 1. Streams with disposition.default: 1 come first.
 * 2. Ties are broken by higher bit_rate.
 */
export function compareStreams<T extends FfprobeStreamLike>(a: T, b: T): number {
  const defDiff = (b.disposition?.default ?? 0) - (a.disposition?.default ?? 0)
  if (defDiff !== 0) return defDiff
  const aBitrate = parseInt(a.bit_rate || '0', 10) || 0
  const bBitrate = parseInt(b.bit_rate || '0', 10) || 0
  return bBitrate - aBitrate
}

export function selectPrimaryVideoStream<T extends FfprobeStreamLike>(streams: T[]): T | undefined {
  return streams
    .filter((s) => s.codec_type === 'video' && !s.disposition?.attached_pic)
    .sort(compareStreams)[0]
}

export function selectPrimaryAudioStream<T extends FfprobeStreamLike>(streams: T[]): T | undefined {
  return streams.filter((s) => s.codec_type === 'audio').sort(compareStreams)[0]
}

export function normalizeRotation(rotation: number): number {
  return ((Math.round(rotation) % 360) + 360) % 360
}

export class MediaProbe {
  constructor(private readonly logger: MediaLogger) {}
  private resolveCodecName(stream: {
    /* eslint-disable @typescript-eslint/naming-convention */
    codec_name?: string
    mime_codec_string?: string
    tags?: { mime_codec_string?: string }
    /* eslint-enable @typescript-eslint/naming-convention */
  }): string | undefined {
    const mimeCodec = stream.mime_codec_string || stream.tags?.mime_codec_string
    if (mimeCodec && typeof mimeCodec === 'string') {
      const shortCodec = mimeCodec.split('.')[0]
      if (dataFormatNames[shortCodec]) {
        return dataFormatNames[shortCodec]
      }
    }
    return stream.codec_name
  }

  private normalizeStreamTag(value: unknown): string | undefined {
    if (typeof value !== 'string') return undefined
    const normalized = value.trim().toLowerCase()
    if (!normalized || normalized === 'unknown') return undefined
    return normalized
  }

  private parsePositiveInt(value: unknown): number | undefined {
    const parsed = this.safeParseInt(value)
    return parsed !== undefined && parsed > 0 ? parsed : undefined
  }

  private safeParseInt(value: unknown): number | undefined {
    if (value === undefined || value === null) return undefined
    const parsed =
      typeof value === 'string'
        ? parseInt(value, 10)
        : typeof value === 'number'
          ? value
          : undefined
    return parsed !== undefined && Number.isFinite(parsed) ? parsed : undefined
  }

  async getVideoInfo(inputFile: string): Promise<MediaMetadata> {
    const { stdout } = await runFfprobe([
      '-v',
      'quiet',
      '-print_format',
      'json',
      '-show_format',
      '-show_streams',
      inputFile,
    ])
    const info = JSON.parse(stdout)
    const videoStream = selectPrimaryVideoStream(info.streams || [])
    const audioStream = selectPrimaryAudioStream(info.streams || [])

    if (!videoStream) {
      throw new Error('No video stream found')
    }

    const pixelFormat = this.normalizeStreamTag(videoStream.pix_fmt)
    const videoBitDepth = getVideoBitDepth(videoStream.bits_per_raw_sample, pixelFormat)

    let fps = 0
    if (videoStream.avg_frame_rate) {
      const parts = videoStream.avg_frame_rate.split('/')
      if (parts.length === 2) {
        const num = parseFloat(parts[0])
        const den = parseFloat(parts[1])
        if (den > 0) {
          fps = num / den
        }
      }
    }

    if (fps === 0 && videoStream.r_frame_rate) {
      const parts = videoStream.r_frame_rate.split('/')
      if (parts.length === 2) {
        const num = parseFloat(parts[0])
        const den = parseFloat(parts[1])
        if (den > 0) {
          fps = num / den
        }
      }
    }

    const duration = parseFloat(info.format.duration)
    let totalFrames = 0
    if (videoStream.nb_frames) {
      totalFrames = parseInt(videoStream.nb_frames, 10)
    }

    if (!totalFrames && fps > 0 && !isNaN(duration)) {
      totalFrames = Math.round(duration * fps)
    }
    const startTimecode = videoStream.tags?.timecode || info.format?.tags?.timecode

    let videoBitRate: number | undefined
    if (videoStream.bit_rate && parseInt(videoStream.bit_rate, 10) > 0) {
      videoBitRate = parseInt(videoStream.bit_rate, 10)
    } else {
      const bpsTag = videoStream.tags?.BPS || videoStream.tags?.['BPS-eng']
      if (bpsTag && parseInt(bpsTag, 10) > 0) {
        videoBitRate = parseInt(bpsTag, 10)
      } else {
        const bytesTag =
          videoStream.tags?.NUMBER_OF_BYTES || videoStream.tags?.['NUMBER_OF_BYTES-eng']
        if (bytesTag && duration > 0) {
          videoBitRate = Math.round((parseInt(bytesTag, 10) * 8) / duration)
        } else {
          const totalBitrate = parseFloat(info.format.bit_rate)
          if (Number.isFinite(totalBitrate) && totalBitrate > 0) {
            const audioBitrate = audioStream?.bit_rate
              ? parseFloat(audioStream.bit_rate)
              : audioStream
                ? 128_000
                : 0
            videoBitRate = Math.max(100_000, Math.round(totalBitrate - audioBitrate))
          }
        }
      }
    }

    let colorTransfer = this.normalizeStreamTag(videoStream.color_transfer)
    const colorPrimaries = this.normalizeStreamTag(videoStream.color_primaries)
    const colorSpace = this.normalizeStreamTag(videoStream.color_space)
    const colorRange = this.normalizeStreamTag(videoStream.color_range)

    let dvProfile: number | undefined
    let dvCompatibilityId: number | undefined

    if (Array.isArray(videoStream.side_data_list)) {
      const dovi = videoStream.side_data_list.find(
        (sd: unknown): sd is Record<string, unknown> =>
          typeof (sd as Record<string, unknown>)?.side_data_type === 'string' &&
          String((sd as Record<string, unknown>).side_data_type)
            .toLowerCase()
            .includes('dovi'),
      )
      if (dovi) {
        dvProfile = this.safeParseInt(dovi.dv_profile)
        dvCompatibilityId = this.safeParseInt(dovi.dv_bl_signal_compatibility_id)
      }
    }

    let hdr10Metadata: Hdr10Metadata | undefined
    const mayUseHlgSei =
      videoStream.codec_name === 'hevc' &&
      colorPrimaries === 'bt2020' &&
      (videoBitDepth ?? 0) >= 10 &&
      colorTransfer !== 'arib-std-b67'
    const isDv8PqCompat = dvProfile === 8 && (dvCompatibilityId === 1 || dvCompatibilityId === 6)
    const needsDv8ColorProbe =
      dvProfile === 8 &&
      !colorTransfer &&
      (dvCompatibilityId === 1 || dvCompatibilityId === 4 || dvCompatibilityId === 6)
    if (
      dvProfile !== 5 &&
      (colorTransfer === 'smpte2084' || mayUseHlgSei || isDv8PqCompat || needsDv8ColorProbe)
    ) {
      const streamMetadata = readHdr10Metadata(videoStream.side_data_list ?? [])
      if (streamMetadata.masterDisplay && streamMetadata.maxCll) {
        hdr10Metadata = streamMetadata
      } else {
        const frame = await this.probeVideoColor(inputFile, videoStream.index)
        const frameTransfer = this.normalizeStreamTag(frame?.color_transfer)
        if (frameTransfer === 'arib-std-b67' && colorTransfer !== 'smpte2084') {
          colorTransfer = frameTransfer
        } else if (frameTransfer === 'smpte2084' && !colorTransfer) {
          colorTransfer = frameTransfer
        }
        hdr10Metadata = {
          ...streamMetadata,
          ...readHdr10Metadata(frame?.side_data_list ?? []),
        }
      }
    }

    let isHdr: boolean
    let hdrType: HdrType

    if (dvProfile === 5) {
      isHdr = true
      hdrType = 'dovi_p5'
    } else if (colorTransfer === 'smpte2084') {
      isHdr = true
      hdrType = 'pq'
    } else if (colorTransfer === 'arib-std-b67') {
      isHdr = true
      hdrType = 'hlg'
    } else if (dvProfile === 8 && (dvCompatibilityId === 1 || dvCompatibilityId === 6)) {
      isHdr = true
      hdrType = 'pq'
      colorTransfer ??= 'smpte2084'
    } else if (dvProfile === 8 && dvCompatibilityId === 4) {
      isHdr = true
      hdrType = 'hlg'
      colorTransfer ??= 'arib-std-b67'
    } else {
      isHdr = false
      hdrType = 'sdr'
    }

    let rotation = 0

    if (Array.isArray(videoStream.side_data_list)) {
      const displayMatrix = videoStream.side_data_list.find(
        (sd: unknown): sd is Record<string, unknown> =>
          typeof (sd as Record<string, unknown>)?.side_data_type === 'string' &&
          String((sd as Record<string, unknown>).side_data_type).toLowerCase() === 'display matrix',
      )
      if (displayMatrix && typeof displayMatrix.rotation === 'number') {
        rotation = displayMatrix.rotation
      }
    }

    if (!rotation) {
      const rotateTag = videoStream.tags?.rotate || info.format?.tags?.rotate
      if (rotateTag) {
        const parsed = parseFloat(rotateTag)
        if (Number.isFinite(parsed)) {
          rotation = parsed
        }
      }
    }

    const normalizedRotation = ((Math.round(rotation) % 360) + 360) % 360
    const isRotatedVertical = normalizedRotation === 90 || normalizedRotation === 270

    const rawWidth = typeof videoStream.width === 'number' ? videoStream.width : 0
    const rawHeight = typeof videoStream.height === 'number' ? videoStream.height : 0
    const originalWidth = isRotatedVertical ? rawHeight : rawWidth
    const originalHeight = isRotatedVertical ? rawWidth : rawHeight

    const rawBitRate = parseFloat(info.format.bit_rate)

    return {
      originalWidth,
      originalHeight,
      rotation: rotation || undefined,
      duration,
      bitRate: Number.isFinite(rawBitRate) ? rawBitRate : 0,
      videoBitRate,
      videoBitDepth,
      pixelFormat,
      hdr10Metadata: hdrType === 'pq' ? hdr10Metadata : undefined,
      frameRate: fps || 30,
      totalFrames: totalFrames || 0,
      startTimecode,
      hasAudio: !!audioStream,
      videoCodec: this.resolveCodecName(videoStream),
      audioCodec: audioStream ? this.resolveCodecName(audioStream) : undefined,
      audioChannels: audioStream?.channels,
      audioSampleRate: this.safeParseInt(audioStream?.sample_rate),
      audioBitDepth:
        this.safeParseInt(audioStream?.bits_per_raw_sample) ??
        this.safeParseInt(audioStream?.bits_per_sample),
      mimeType: '',
      colorTransfer,
      colorPrimaries,
      colorSpace,
      ...(colorRange !== undefined && { colorRange }),
      isHdr,
      hdrType,
      dvProfile,
      dvCompatibilityId,
      videoStreamIndex: videoStream.index,
      audioStreamIndex: audioStream ? audioStream.index : undefined,
    }
  }

  private async probeVideoColor(
    inputFile: string,
    streamIndex: number | undefined,
  ): Promise<Pick<FfprobeStreamLike, 'color_transfer' | 'side_data_list'> | undefined> {
    if (streamIndex === undefined) return
    try {
      const { stdout } = await runFfprobe(
        [
          '-v',
          'error',
          '-select_streams',
          String(streamIndex),
          '-read_intervals',
          '%+0.5',
          '-show_entries',
          'frame=color_transfer:frame_side_data',
          '-of',
          'json',
          inputFile,
        ],
        { timeout: 5000 },
      )
      const info = JSON.parse(stdout) as { frames?: FfprobeStreamLike[] }
      return info.frames?.[0]
    } catch (error) {
      this.logger.debug({ error }, 'Could not probe HDR frame metadata')
    }
  }

  async inspectMp4Proxy(inputFile: string): Promise<Mp4ProxyInfo> {
    const { stdout } = await runFfprobe([
      '-v',
      'error',
      '-select_streams',
      'v:0',
      '-show_entries',
      'stream=codec_tag_string,extradata,width,height,bit_rate,bits_per_raw_sample,pix_fmt,color_primaries,color_transfer,color_space,color_range:format=bit_rate',
      '-show_data',
      '-of',
      'json',
      inputFile,
    ])
    const info = JSON.parse(stdout) as {
      streams?: FfprobeStreamLike[]
      /* eslint-disable @typescript-eslint/naming-convention -- FFprobe JSON keys */
      format?: { bit_rate?: string }
      /* eslint-enable @typescript-eslint/naming-convention */
    }
    const video = info.streams?.[0]
    if (
      !video?.width ||
      !video.height ||
      typeof video.codec_tag_string !== 'string' ||
      typeof video.extradata !== 'string'
    ) {
      throw new Error('Missing MP4 video codec configuration')
    }
    const isHlsPlaylist = inputFile.toLowerCase().endsWith('.m3u8')
    const bitrate =
      this.parsePositiveInt(video.bit_rate) ??
      (isHlsPlaylist ? undefined : this.parsePositiveInt(info.format?.bit_rate))
    const pixelFormat = this.normalizeStreamTag(video.pix_fmt)
    const bitDepth = getVideoBitDepth(video.bits_per_raw_sample, pixelFormat)
    const colorPrimaries = this.normalizeStreamTag(video.color_primaries)
    const colorTransfer = this.normalizeStreamTag(video.color_transfer)
    const colorSpace = this.normalizeStreamTag(video.color_space)
    const colorRange = this.normalizeStreamTag(video.color_range)

    return {
      width: video.width,
      height: video.height,
      codecString: readMp4VideoCodec(video.codec_tag_string, video.extradata),
      ...(bitrate !== undefined && { bitrate }),
      ...(bitDepth !== undefined && { bitDepth }),
      ...(pixelFormat !== undefined && { pixelFormat }),
      ...(colorPrimaries !== undefined && { colorPrimaries }),
      ...(colorTransfer !== undefined && { colorTransfer }),
      ...(colorSpace !== undefined && { colorSpace }),
      ...(colorRange !== undefined && { colorRange }),
    }
  }

  /**
   * Rotation of the source video stream in degrees (0, 90, 180 or 270), from
   * the display matrix or the legacy `rotate` tag. Returns null if it cannot be
   * determined.
   */
  async getVideoRotation(inputFile: string, streamIndex?: number): Promise<number | null> {
    try {
      const { stdout } = await runFfprobe([
        '-v',
        'error',
        '-select_streams',
        streamIndex !== undefined ? String(streamIndex) : 'V:0',
        '-show_entries',
        'stream_side_data=rotation:stream_tags=rotate',
        '-of',
        'json',
        inputFile,
      ])
      const stream = JSON.parse(stdout)?.streams?.[0]
      if (!stream) {
        return null
      }
      let rotation = 0
      const sideData = Array.isArray(stream.side_data_list) ? stream.side_data_list : []
      const matrix = sideData.find((d: { rotation?: unknown }) => typeof d.rotation === 'number')
      if (matrix) {
        rotation = matrix.rotation
      } else if (stream.tags?.rotate !== undefined) {
        rotation = parseFloat(stream.tags.rotate) || 0
      }
      return normalizeRotation(rotation)
    } catch (err) {
      this.logger.debug({ err, inputFile }, 'Failed to probe video rotation')
      return null
    }
  }

  async getAudioInfo(inputFile: string): Promise<MediaMetadata> {
    const { stdout } = await runFfprobe([
      '-v',
      'quiet',
      '-print_format',
      'json',
      '-show_format',
      '-show_streams',
      inputFile,
    ])
    const info = JSON.parse(stdout)
    const audioStream = selectPrimaryAudioStream(info.streams || [])

    if (!audioStream) {
      throw new Error('No audio stream found')
    }

    const duration = parseFloat(info.format.duration)

    return {
      originalWidth: 0,
      originalHeight: 0,
      duration: isNaN(duration) ? 0 : duration,
      bitRate: parseFloat(info.format.bit_rate) || 0,
      frameRate: 0,
      totalFrames: 0,
      startTimecode: undefined,
      hasAudio: true,
      videoCodec: undefined,
      audioCodec: this.resolveCodecName(audioStream),
      audioChannels: audioStream?.channels,
      audioSampleRate: this.safeParseInt(audioStream?.sample_rate),
      audioBitDepth:
        this.safeParseInt(audioStream?.bits_per_raw_sample) ??
        this.safeParseInt(audioStream?.bits_per_sample),
      audioStreamIndex: audioStream.index,
      mimeType: '',
    }
  }
}
