import type { EncoderConfig, VideoProxyCodec, VideoOutput } from '../types'

export function software(codec: VideoProxyCodec): EncoderConfig {
  if (codec === 'h264') {
    const presetArgs = ['-preset', 'fast', '-crf', '23', '-bf', '0']
    return { name: 'libx264', presetArgs, outputArgs: ({ rate }) => [...presetArgs, ...rate] }
  }
  const presetArgs = ['-preset', 'medium', '-profile:v', 'main10', '-forced-idr', '1']
  return {
    name: 'libx265',
    presetArgs,
    outputArgs: ({ limits, params }) => [
      ...presetArgs,
      '-crf',
      '25',
      ...limits,
      '-pix_fmt',
      'yuv420p10le',
      ...hdrArgs(params),
    ],
  }
}

function hdrArgs(params: VideoOutput) {
  const args: string[] = []
  if (params.sourceHdrType === 'hlg') {
    args.push('-x265-params', 'atc-sei=18')
  } else if (params.sourceHdrType === 'pq') {
    const mastering = params.hdr10Metadata?.masterDisplay
    const light = params.hdr10Metadata?.maxCll
    const metadata = [light ? `max-cll=${light}` : 'cll=0']
    if (mastering) metadata.push(`master-display=${mastering}`)
    args.push('-x265-params', metadata.join(':'))
  }
  return args
}
