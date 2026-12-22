import type { EncoderConfig, VideoOutput } from '../types'
import { type BitrateBudget, bitrateLimits, parseBitrateKbps } from '../bitrate'
import { resolveTuning } from './profiles'
import { software } from './software'
import { nvenc } from './nvenc'
import { qsv } from './qsv'
import { vaapi } from './vaapi'
import { amf } from './amf'
import { videoToolbox } from './videotoolbox'
import { rkmpp } from './rkmpp'

function registry(codec: 'h264' | 'hevc'): Record<string, EncoderConfig> {
  const configs = [
    software(codec),
    nvenc(codec),
    qsv(codec),
    vaapi(codec),
    amf(codec),
    videoToolbox(codec),
  ]
  if (codec === 'h264') configs.push(rkmpp)
  return Object.fromEntries(configs.map((config) => [config.name, config]))
}

export const H264_ENCODER_CONFIGS = registry('h264')
export const HEVC_ENCODER_CONFIGS = registry('hevc')

export function buildEncoderArgs(
  encoder: EncoderConfig,
  params: VideoOutput,
  budget: BitrateBudget,
  fps?: number | string,
) {
  if (params.profile) params = { ...params, tuning: resolveTuning(encoder.name, params.profile) }
  const hls = 'outputDir' in params
  // libx265 treats zero as automatic and uses the requested rate before HLS defaults.
  const main10Software = encoder.name === 'libx265'
  const frameRate = (main10Software ? params.frameRate : fps) ?? params.sourceFrameRate
  const requested = params.videoBitrate ? parseBitrateKbps(params.videoBitrate) : undefined
  const { kbps, maxrate, bufsize } = bitrateLimits(
    budget(
      params.height,
      params.width,
      params.sourceVideoBitrate,
      frameRate,
      params.tuning?.rateScale,
      params.tuning?.rateOverrides,
    ),
    main10Software && !requested ? undefined : requested,
  )
  const target = Math.max(25, Math.ceil(kbps / 1.45))
  const limits = ['-maxrate', maxrate, '-bufsize', params.tuning?.bufsize ?? bufsize]
  const rate = !hls && params.videoBitrate ? ['-b:v', params.videoBitrate] : limits
  return ['-c:v', encoder.name, ...encoder.outputArgs({ params, hls, kbps, target, limits, rate })]
}
