import type { EncoderConfig } from '../types'

const presetArgs = ['-level', '51', '-rc_mode', 'AVBR']
export const rkmpp: EncoderConfig = {
  name: 'h264_rkmpp',
  presetArgs,
  outputArgs: ({ params, hls, kbps }) => [
    ...presetArgs,
    '-b:v',
    !hls && params.videoBitrate ? params.videoBitrate : kbps + 'k',
  ],
}
