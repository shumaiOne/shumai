import type { EncoderConfig, VideoProxyCodec } from '../types'

export function videoToolbox(codec: VideoProxyCodec): EncoderConfig {
  const profile = codec === 'hevc' ? ['-profile:v', 'main10'] : []
  return {
    name: codec + '_videotoolbox',
    presetArgs: profile,
    outputArgs: ({ params, kbps }) => [...profile, '-b:v', params.videoBitrate || kbps + 'k'],
  }
}
