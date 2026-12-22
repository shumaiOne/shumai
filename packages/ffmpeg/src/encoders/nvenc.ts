import type { EncoderConfig, VideoProxyCodec } from '../types'

export function nvenc(codec: VideoProxyCodec): EncoderConfig {
  const profile = codec === 'hevc' ? ['-profile:v', 'main10'] : []
  // HLS historically overrides MP4's CQ 26 with CQ 23. Emit each option once.
  const preset = (cq: string, bitrate: string) => [
    '-preset',
    'p4',
    ...profile,
    '-rc:v',
    'vbr',
    '-cq:v',
    cq,
    '-b:v',
    bitrate,
  ]
  return {
    name: codec + '_nvenc',
    presetArgs: preset('26', '0'),
    outputArgs: ({ hls, params, limits }) =>
      hls
        ? [
            ...preset(String(params.tuning?.cq ?? 23), '0'),
            ...limits,
            '-spatial-aq',
            '1',
            '-temporal-aq',
            '1',
            '-forced-idr',
            '1',
          ]
        : [
            ...preset(String(params.tuning?.cq ?? 26), params.videoBitrate || '0'),
            ...(params.videoBitrate ? [] : limits),
          ],
  }
}
