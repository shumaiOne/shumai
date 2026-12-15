import * as fs from 'fs'
import * as path from 'path'
import type { VideoProxyCodec, EncoderConfig, MediaLogger } from './types'
import { runFfmpeg } from './process'
import { H264_ENCODER_CONFIGS, HEVC_ENCODER_CONFIGS } from './encoders'

export function isHevcEncoder(encoderName: string): boolean {
  return encoderName === 'libx265' || encoderName.startsWith('hevc_')
}

export function isSoftwareEncoder(encoderName: string): boolean {
  return encoderName === 'libx264' || encoderName === 'libx265'
}

export function isVaapiEncoder(encoderName: string): boolean {
  return encoderName.endsWith('_vaapi')
}

export function isQsvEncoder(encoderName: string): boolean {
  return encoderName.endsWith('_qsv')
}

/**
 * How an encoder can also decode and scale on its own device, so frames stay in
 * GPU memory instead of being decoded and scaled on the CPU and uploaded.
 * Matches Immich's hardware acceleration pipelines for NVENC (CUDA), QSV, VAAPI,
 * and RKMPP.
 */
export interface HardwareDecodeConfig {
  /** Input options placed before `-i` (after any `-init_hw_device`). */
  inputArgs: string[]
  /** Dynamic input options generator taking device info if applicable. */
  getInputArgs?: (driDevice?: string) => string[]
  /** Output options placed after the filter graph. */
  outputArgs: string[]
  /** GPU filter fitting the frame within width x height with even dimensions. */
  scaleFilter: (width: number, height: number) => string
}

export function resolveHwDecodeInputArgs(
  config: HardwareDecodeConfig,
  driDevice?: string,
): string[] {
  return config.getInputArgs ? config.getInputArgs(driDevice) : config.inputArgs
}

export function buildQsvDeviceInitArgs(driDevice?: string | null): string[] {
  return process.platform === 'linux' && driDevice
    ? ['-init_hw_device', `qsv=hw,child_device=${driDevice}`]
    : []
}

function buildQsvHwDecodeConfig(format: 'nv12' | 'p010le'): HardwareDecodeConfig {
  const inputArgs = [
    '-hwaccel',
    'qsv',
    '-hwaccel_output_format',
    'qsv',
    '-async_depth',
    '4',
    '-threads',
    '1',
  ]
  return {
    inputArgs,
    getInputArgs: (driDevice?: string) => [
      ...inputArgs,
      ...(driDevice ? ['-qsv_device', driDevice] : []),
    ],
    outputArgs: ['-noautoscale'],
    scaleFilter: (width, height) => `scale_qsv=w=${width}:h=${height}:mode=hq:format=${format}`,
  }
}

/* eslint-disable @typescript-eslint/naming-convention -- FFmpeg encoder names */
export const HW_DECODE_CONFIGS: Partial<Record<string, HardwareDecodeConfig>> = {
  h264_nvenc: {
    inputArgs: ['-hwaccel', 'cuda', '-hwaccel_output_format', 'cuda', '-threads', '1'],
    outputArgs: ['-noautoscale'],
    scaleFilter: (width, height) =>
      `scale_cuda=w=${width}:h=${height}:force_original_aspect_ratio=decrease:force_divisible_by=2:format=nv12`,
  },
  h264_qsv: buildQsvHwDecodeConfig('nv12'),
  h264_vaapi: {
    inputArgs: ['-hwaccel', 'vaapi', '-hwaccel_device', 'accel', '-hwaccel_output_format', 'vaapi'],
    // If the decoder reinitializes mid-stream with a different coded size
    // (e.g. 1080 -> 1088), ffmpeg would otherwise auto-insert a software
    // scaler, which cannot take GPU frames, and fail.
    outputArgs: ['-noautoscale'],
    // Output range is left as-is (matching the software path): on i965,
    // out_range only retags the stream without converting levels.
    scaleFilter: (width, height) =>
      `scale_vaapi=w=${width}:h=${height}:force_original_aspect_ratio=decrease:force_divisible_by=2:format=nv12:mode=hq`,
  },
  h264_rkmpp: {
    inputArgs: ['-hwaccel', 'rkmpp', '-hwaccel_output_format', 'drm_prime', '-afbc', 'rga'],
    outputArgs: ['-noautoscale'],
    scaleFilter: (width, height) =>
      `scale_rkrga=w=${width}:h=${height}:format=nv12:afbc=1:async_depth=4`,
  },
  hevc_nvenc: {
    inputArgs: ['-hwaccel', 'cuda', '-hwaccel_output_format', 'cuda', '-threads', '1'],
    outputArgs: ['-noautoscale'],
    scaleFilter: (width, height) =>
      `scale_cuda=w=${width}:h=${height}:force_original_aspect_ratio=decrease:force_divisible_by=2:format=p010le`,
  },
  hevc_qsv: buildQsvHwDecodeConfig('p010le'),
  hevc_vaapi: {
    inputArgs: ['-hwaccel', 'vaapi', '-hwaccel_device', 'accel', '-hwaccel_output_format', 'vaapi'],
    outputArgs: ['-noautoscale'],
    scaleFilter: (width, height) =>
      `scale_vaapi=w=${width}:h=${height}:force_original_aspect_ratio=decrease:force_divisible_by=2:format=p010:mode=hq`,
  },
}

/* eslint-enable @typescript-eslint/naming-convention */

export function getPlatformEncoderCandidates(
  platform: NodeJS.Platform = process.platform,
  codec: VideoProxyCodec = 'h264',
): string[] {
  if (codec === 'hevc') {
    switch (platform) {
      case 'darwin':
        return ['hevc_videotoolbox', 'hevc_nvenc', 'hevc_qsv', 'hevc_amf']
      case 'win32':
        return ['hevc_nvenc', 'hevc_qsv', 'hevc_amf']
      case 'linux':
      default:
        // Rockchip RK3588 MPP hardware HEVC encoder is 8-bit only, so hevc_rkmpp is omitted from 10-bit Main10 candidates.
        return ['hevc_nvenc', 'hevc_vaapi', 'hevc_qsv', 'hevc_amf']
    }
  }
  switch (platform) {
    case 'darwin':
      return ['h264_videotoolbox', 'h264_nvenc', 'h264_qsv', 'h264_amf']
    case 'win32':
      return ['h264_nvenc', 'h264_qsv', 'h264_amf']
    case 'linux':
    default:
      return ['h264_nvenc', 'h264_vaapi', 'h264_qsv', 'h264_rkmpp', 'h264_amf']
  }
}

export function getDriDevice(driDir = '/dev/dri'): string | null {
  const envDevice =
    process.env.SHUMAI_HW_DEVICE || process.env.SHUMAI_VAAPI_DEVICE || process.env.VAAPI_DEVICE
  if (envDevice) {
    return envDevice
  }

  try {
    if (!fs.existsSync(driDir)) {
      return null
    }
    const entries = fs.readdirSync(driDir)
    const renderNodes = entries
      .filter((entry) => entry.startsWith('renderD') || entry.startsWith('card'))
      .sort((a, b) => b.localeCompare(a, undefined, { numeric: true }))

    if (renderNodes.length > 0) {
      return path.join(driDir, renderNodes[0])
    }
  } catch {
    return null
  }

  return null
}

export function getVaapiDevice(driDir = '/dev/dri'): string | null {
  return getDriDevice(driDir)
}

/**
 * Whether hardware encoders with a {@link HW_DECODE_CONFIGS} entry also decode
 * and scale on the GPU. Enabled by default; set SHUMAI_HW_DECODE=false to disable.
 */
export function isHwDecodeEnabled(): boolean {
  const value = process.env.SHUMAI_HW_DECODE?.trim().toLowerCase()
  return value !== 'false' && value !== '0' && value !== 'off'
}

export class HardwareCapabilities {
  constructor(protected readonly logger: MediaLogger) {}
  private availableEncodersCache: Set<string> | null = null
  private usableEncodersCache: Map<string, boolean> = new Map()

  clearEncodersCache(): void {
    this.availableEncodersCache = null
    this.usableEncodersCache.clear()
  }

  async getAvailableEncoders(): Promise<Set<string>> {
    if (this.availableEncodersCache) {
      return this.availableEncodersCache
    }
    try {
      const { stdout } = await runFfmpeg(['-encoders'])
      const encoders = new Set<string>()
      const lines = stdout.split('\n')
      for (const line of lines) {
        const match = line.match(/^\s*[A-Z.]{6}\s+([a-zA-Z0-9_-]+)/)
        if (match) {
          encoders.add(match[1])
        }
      }
      this.availableEncodersCache = encoders
      return encoders
    } catch (err) {
      this.logger.warn({ err }, 'Failed to probe ffmpeg encoders')
      return new Set<string>()
    }
  }

  private availableFiltersCache: Set<string> | null = null

  clearFiltersCache(): void {
    this.availableFiltersCache = null
  }

  async getAvailableFilters(): Promise<Set<string>> {
    if (this.availableFiltersCache) {
      return this.availableFiltersCache
    }
    try {
      const { stdout } = await runFfmpeg(['-filters'])
      const filters = new Set<string>()
      const lines = stdout.split('\n')
      for (const line of lines) {
        const match = line.match(/^\s*[A-Z.]{2,4}\s+([a-zA-Z0-9_-]+)/)
        if (match) {
          filters.add(match[1])
        }
      }
      this.availableFiltersCache = filters
      return filters
    } catch (err) {
      this.logger.warn({ err }, 'Failed to probe ffmpeg filters')
      return new Set<string>()
    }
  }

  getDriDevice(driDir = '/dev/dri'): string | null {
    return this.getVaapiDevice(driDir)
  }

  getVaapiDevice(driDir = '/dev/dri'): string | null {
    return getDriDevice(driDir)
  }

  async isEncoderUsable(encoder: string): Promise<boolean> {
    const cached = this.usableEncodersCache.get(encoder)
    if (cached !== undefined) {
      return cached
    }

    const isHevc = isHevcEncoder(encoder)

    if (isVaapiEncoder(encoder)) {
      const vaapiDevice = this.getVaapiDevice()
      if (!vaapiDevice) {
        this.usableEncodersCache.set(encoder, false)
        return false
      }
      try {
        await runFfmpeg([
          '-loglevel',
          'error',
          '-init_hw_device',
          `vaapi=accel:${vaapiDevice}`,
          '-filter_hw_device',
          'accel',
          '-f',
          'lavfi',
          '-i',
          'color=c=black:s=256x256:d=0.04',
          '-vf',
          isHevc ? 'format=p010,hwupload' : 'format=nv12,hwupload',
          '-frames:v',
          '1',
          '-c:v',
          encoder,
          ...(isHevc ? ['-profile:v', 'main10'] : []),
          '-f',
          'null',
          '-',
        ])
        this.usableEncodersCache.set(encoder, true)
        return true
      } catch (err) {
        this.logger.debug({ encoder, err }, 'Encoder failed usability probe')
        this.usableEncodersCache.set(encoder, false)
        return false
      }
    }

    try {
      const qsvInitArgs = isQsvEncoder(encoder) ? buildQsvDeviceInitArgs(this.getDriDevice()) : []
      await runFfmpeg([
        '-loglevel',
        'error',
        ...qsvInitArgs,
        '-f',
        'lavfi',
        '-i',
        'color=c=black:s=256x256:d=0.04',
        '-frames:v',
        '1',
        ...(isHevc ? ['-pix_fmt', 'p010le'] : []),
        '-c:v',
        encoder,
        ...(isHevc ? ['-profile:v', 'main10'] : []),
        '-f',
        'null',
        '-',
      ])
      this.usableEncodersCache.set(encoder, true)
      return true
    } catch (err) {
      this.logger.debug({ encoder, err }, 'Encoder failed usability probe')
      this.usableEncodersCache.set(encoder, false)
      return false
    }
  }

  async selectVideoEncoder(
    codec: VideoProxyCodec = 'h264',
    hardwareAcceleration?: 'off' | 'auto',
    platform: NodeJS.Platform = process.platform,
  ): Promise<EncoderConfig> {
    const configs = codec === 'hevc' ? HEVC_ENCODER_CONFIGS : H264_ENCODER_CONFIGS
    const softwareEncoder = codec === 'hevc' ? configs.libx265 : configs.libx264

    if (hardwareAcceleration !== 'auto') {
      return softwareEncoder
    }

    const available = await this.getAvailableEncoders()
    const candidates = getPlatformEncoderCandidates(platform, codec)
    for (const enc of candidates) {
      if (available.has(enc) && configs[enc]) {
        const usable = await this.isEncoderUsable(enc)
        if (!usable) {
          continue
        }
        return configs[enc]
      }
    }

    return softwareEncoder
  }

  async selectH264Encoder(
    hardwareAcceleration?: 'off' | 'auto',
    platform: NodeJS.Platform = process.platform,
  ): Promise<EncoderConfig> {
    return this.selectVideoEncoder('h264', hardwareAcceleration, platform)
  }

  async selectHevcEncoder(
    hardwareAcceleration?: 'off' | 'auto',
    platform: NodeJS.Platform = process.platform,
  ): Promise<EncoderConfig> {
    return this.selectVideoEncoder('hevc', hardwareAcceleration, platform)
  }
}
