import type { EncoderConfig, VideoProxyCodec } from '../types'

export function qsv(codec: VideoProxyCodec): EncoderConfig {
  const profile = codec === 'hevc' ? ['-profile:v', 'main10'] : []
  const presetArgs = ['-preset', 'fast', ...profile, '-global_quality', '26']
  return {
    name: codec + '_qsv',
    presetArgs,
    outputArgs: ({ hls, target, kbps, rate }) => [
      ...presetArgs,
      ...(hls ? ['-b:v', target + 'k', '-maxrate', kbps + 'k', '-idr_interval', '0'] : rate),
    ],
  }
}
