import type { EncoderConfig, VideoProxyCodec } from '../types'

export function amf(codec: VideoProxyCodec): EncoderConfig {
  const profile = codec === 'hevc' ? ['-profile:v', 'main10'] : []
  const presetArgs = [
    '-quality',
    'balanced',
    ...profile,
    '-rc',
    'qvbr',
    '-qvbr_quality_level',
    '26',
  ]
  return { name: codec + '_amf', presetArgs, outputArgs: ({ rate }) => [...presetArgs, ...rate] }
}
