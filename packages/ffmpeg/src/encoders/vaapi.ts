import type { EncoderConfig, VideoProxyCodec } from '../types'

export function vaapi(codec: VideoProxyCodec): EncoderConfig {
  const profile = codec === 'hevc' ? ['-profile:v', 'main10'] : []
  const presetArgs = ['-compression_level', '4', ...profile]
  return {
    name: codec + '_vaapi',
    presetArgs,
    outputArgs: ({ hls, target, kbps }) => [
      ...presetArgs,
      '-rc_mode',
      '3',
      '-b:v',
      target + 'k',
      '-maxrate',
      kbps + 'k',
      '-minrate',
      Math.max(10, Math.round(target / 2)) + 'k',
      ...(hls && codec === 'hevc' ? ['-idr_interval', '0'] : []),
    ],
  }
}
