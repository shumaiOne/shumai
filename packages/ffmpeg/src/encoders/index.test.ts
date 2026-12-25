import { describe, expect, it } from 'vitest'
import { buildEncoderArgs, H264_ENCODER_CONFIGS, HEVC_ENCODER_CONFIGS } from './index'

const input = { inputFile: 'source.mov', width: 1280, height: 720 }
const budget = () => 2_500_000
const encoders = [...Object.values(H264_ENCODER_CONFIGS), ...Object.values(HEVC_ENCODER_CONFIGS)]
const outputs = [
  { format: 'MP4', output: { outputFile: 'review.mp4' } },
  { format: 'HLS', output: { outputDir: 'rendition' } },
]

function values(args: string[], option: string) {
  return args.flatMap((arg, i) => (arg === option || arg === option + ':v' ? [args[i + 1]] : []))
}

describe.each(outputs)('$format encoder arguments', ({ format, output }) => {
  it.each(encoders)('$name keeps a single rate control configuration', (encoder) => {
    for (const videoBitrate of [undefined, '3M']) {
      const args = buildEncoderArgs(encoder, { ...input, ...output, videoBitrate }, budget, 30)
      expect(values(args, '-c')).toEqual([encoder.name])
      for (const option of [
        '-b',
        '-maxrate',
        '-bufsize',
        '-rc',
        '-cq',
        '-crf',
        '-global_quality',
        '-qvbr_quality_level',
      ]) {
        expect(values(args, option).length, option).toBeLessThanOrEqual(1)
      }
      const main10 = encoder.name.startsWith('hevc_') || encoder.name === 'libx265'
      expect(values(args, '-profile')).toEqual(main10 ? ['main10'] : [])
      if (encoder.name.endsWith('_nvenc')) {
        expect(values(args, '-cq')).toEqual([format === 'HLS' ? '23' : '26'])
        expect(values(args, '-rc')).toEqual(['vbr'])
        expect(values(args, '-b')).toEqual([format === 'MP4' && videoBitrate ? videoBitrate : '0'])
      }
      if (encoder.name === 'libx264' || encoder.name === 'libx265') {
        expect(values(args, '-crf')).toEqual([main10 ? '25' : '23'])
      }
      if (encoder.name.endsWith('_videotoolbox'))
        expect(values(args, '-b')).toEqual([videoBitrate ?? '2500k'])
      else if (format === 'HLS' && !encoder.name.endsWith('_rkmpp'))
        expect(values(args, '-maxrate')).toEqual([videoBitrate ? '3000k' : '2500k'])
    }
  })
})

it.each(outputs)('keeps the automatic Main10 budget for a zero $format bitrate', ({ output }) => {
  const args = buildEncoderArgs(
    HEVC_ENCODER_CONFIGS.libx265,
    { ...input, ...output, videoBitrate: '0k' },
    budget,
  )
  expect(values(args, '-maxrate')).toEqual(['2500k'])
  expect(values(args, '-bufsize')).toEqual(['5000k'])
})

// Captured from dd778cf2, independently of the benchmark's argument builder.
describe.each(outputs)('$format baseline at 720p', ({ output }) => {
  it.each([
    [H264_ENCODER_CONFIGS.libx264, '-preset fast -crf 23 -bf 0 -maxrate 2500k -bufsize 5000k'],
    [
      HEVC_ENCODER_CONFIGS.libx265,
      '-preset medium -profile:v main10 -forced-idr 1 -dolbyvision 0 -crf 25 -maxrate 2500k -bufsize 5000k -pix_fmt yuv420p10le',
    ],
    [H264_ENCODER_CONFIGS.h264_videotoolbox, '-b:v 2500k'],
    [HEVC_ENCODER_CONFIGS.hevc_videotoolbox, '-profile:v main10 -b:v 2500k'],
  ] as const)('preserves %s arguments', (encoder, expected) => {
    expect(buildEncoderArgs(encoder, { ...input, ...output }, budget)).toEqual([
      '-c:v',
      encoder.name,
      ...expected.split(' '),
    ])
  })
})
