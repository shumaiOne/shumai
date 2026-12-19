import type { EncoderConfig, VideoProxyCodec } from '../types'

export function amf(codec: VideoProxyCodec): EncoderConfig {
  const profile = codec === 'hevc' ? ['-profile:v', 'main10'] : []
  const preset = ['-quality', 'balanced', ...profile]
  const vbr = [...preset, '-rc', 'vbr_peak']
  // V710 rejects QVBR for Main10. Keep the original H.264 mode for unprofiled encodes.
  const presetArgs =
    codec === 'hevc' ? vbr : [...preset, '-rc', 'qvbr', '-qvbr_quality_level', '26']
  return {
    name: codec + '_amf',
    presetArgs,
    outputArgs: ({ params, rate, kbps, limits }) =>
      codec === 'hevc' || params.tuning?.rateScale !== undefined
        ? [...vbr, '-b:v', Math.round(kbps * 0.95) + 'k', ...limits]
        : [...presetArgs, ...rate],
  }
}
