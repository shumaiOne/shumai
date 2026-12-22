import type { EncoderConfig, VideoProxyCodec } from '../types'

export function qsv(codec: VideoProxyCodec): EncoderConfig {
  const profile = codec === 'hevc' ? ['-profile:v', 'main10'] : []
  const preset = ['-preset', 'fast', ...profile]
  const presetArgs = [...preset, '-global_quality', '26']
  return {
    name: codec + '_qsv',
    presetArgs,
    outputArgs: ({ hls, target, kbps, rate, params }) => {
      // global_quality selects constant quantization, which can ignore maxrate.
      const vbr = params.tuning?.rateScale !== undefined
      const rates = ['-b:v', target + 'k', '-maxrate', kbps + 'k']
      return [
        ...(vbr ? preset : presetArgs),
        ...(vbr || hls ? rates : rate),
        ...(hls ? ['-idr_interval', '0'] : []),
      ]
    },
  }
}
