import type { EncoderConfig, VideoProxyCodec } from '../types'

export function videoToolbox(codec: VideoProxyCodec): EncoderConfig {
  const profile = codec === 'hevc' ? ['-profile:v', 'main10'] : []
  return {
    name: codec + '_videotoolbox',
    presetArgs: profile,
    outputArgs: ({ params, kbps }) => [
      ...profile,
      ...(params.tuning?.prioritizeSpeed === undefined
        ? []
        : ['-prio_speed', params.tuning.prioritizeSpeed ? '1' : '0']),
      ...(params.tuning?.realtime === undefined
        ? []
        : ['-realtime', params.tuning.realtime ? '1' : '0']),
      '-b:v',
      params.videoBitrate || kbps + 'k',
    ],
  }
}
