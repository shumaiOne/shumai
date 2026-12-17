import type { EncoderTuning, EncoderConfig, VideoProxyCodec, VideoOutput } from '../types'

function detailArgs(codec: VideoProxyCodec, tuning?: EncoderTuning) {
  if (tuning?.detail === 'grain') return ['-tune', 'grain']
  // x265 combines AQ and HDR metadata in a single -x265-params option.
  if (tuning?.detail === 'dark' && codec === 'h264') return ['-aq-mode', '3']
  return []
}

export function software(codec: VideoProxyCodec): EncoderConfig {
  if (codec === 'h264') {
    const preset = (t?: EncoderTuning) => [
      '-preset',
      t?.preset ?? 'fast',
      '-crf',
      String(t?.crf ?? 23),
      '-bf',
      '0',
    ]
    return {
      name: 'libx264',
      presetArgs: preset(),
      outputArgs: ({ rate, params }) => [
        ...preset(params.tuning),
        ...detailArgs(codec, params.tuning),
        ...rate,
      ],
    }
  }
  const preset = (t?: EncoderTuning) => [
    '-preset',
    t?.preset ?? 'medium',
    '-profile:v',
    'main10',
    '-forced-idr',
    '1',
  ]
  return {
    name: 'libx265',
    presetArgs: preset(),
    outputArgs: ({ limits, params }) => [
      ...preset(params.tuning),
      ...detailArgs(codec, params.tuning),
      '-crf',
      String(params.tuning?.crf ?? 25),
      ...limits,
      '-pix_fmt',
      'yuv420p10le',
      ...x265Args(params),
    ],
  }
}

function x265Args(params: VideoOutput) {
  const args: string[] = params.tuning?.detail === 'dark' ? ['aq-mode=3'] : []
  if (params.sourceHdrType === 'hlg') {
    args.push('atc-sei=18')
  } else if (params.sourceHdrType === 'pq') {
    const mastering = params.hdr10Metadata?.masterDisplay
    const light = params.hdr10Metadata?.maxCll
    const metadata = [light ? `max-cll=${light}` : 'cll=0']
    if (mastering) metadata.push(`master-display=${mastering}`)
    args.push(...metadata)
  }
  return args.length ? ['-x265-params', args.join(':')] : []
}
