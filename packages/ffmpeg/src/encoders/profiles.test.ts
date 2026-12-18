import { it, expect } from 'vitest'
import { resolveTuning } from './profiles'
import { buildEncoderArgs, H264_ENCODER_CONFIGS, HEVC_ENCODER_CONFIGS } from './index'

it.each([
  {
    encoder: H264_ENCODER_CONFIGS.libx264,
    preset: 'fast',
    crfs: [26, 22, 20],
    rates: [1500, 2875, 7500],
  },
  {
    encoder: HEVC_ENCODER_CONFIGS.libx265,
    preset: 'medium',
    crfs: [27, 24, 16],
    rates: [1500, 2750, 7500],
  },
  { encoder: H264_ENCODER_CONFIGS.h264_videotoolbox, rates: [1625, 2875, 7500] },
  { encoder: HEVC_ENCODER_CONFIGS.hevc_videotoolbox, rates: [1500, 2875, 5000] },
])(
  'applies browser profiles to MP4 and HLS for $encoder.name',
  ({ encoder, preset, crfs, rates }) => {
    const qualities = ['compact', 'balanced', 'high'] as const
    for (const [i, quality] of qualities.entries()) {
      for (const output of [{ outputFile: 'a.mp4' }, { outputDir: 'hls' }]) {
        const args = buildEncoderArgs(
          encoder,
          { ...output, inputFile: 'a', height: 720, width: 1280, profile: { quality } },
          (_h, _w, _s, _fps, scale = 1) => 2500000 * scale,
        )
        expect(args.join(' ')).toContain((preset ? '-maxrate ' : '-b:v ') + rates[i] + 'k')
        expect(args).not.toContain('-tune')
        expect(args.join(' ').includes('-x265-params aq-mode=3')).toBe(
          encoder.name === 'libx265' && quality === 'high',
        )
        if (preset && crfs) {
          expect(args.join(' ')).toContain('-crf ' + crfs[i])
          expect(args.join(' ')).toContain('-preset ' + preset)
        } else {
          expect(args).not.toContain('-preset')
          expect(args).not.toContain('-crf')
        }
      }
    }
  },
)
it('leaves uncalibrated hardware on its own defaults', () => {
  expect(resolveTuning('hevc_nvenc', { quality: 'high' })).toBeUndefined()
})

it.each([H264_ENCODER_CONFIGS.h264_vaapi, HEVC_ENCODER_CONFIGS.hevc_vaapi])(
  'sets VBR targets and limits for $name MP4 and HLS proxies',
  (encoder) => {
    const hevc = encoder.name === 'hevc_vaapi'
    for (const [quality, target, max, min] of [
      ['compact', 1035, 1500, 518],
      ['balanced', hevc ? 1897 : 1983, hevc ? 2750 : 2875, hevc ? 949 : 992],
      ['high', 5173, 7500, 2587],
    ] as const) {
      for (const output of [{ outputFile: 'a.mp4' }, { outputDir: 'hls' }]) {
        const args = buildEncoderArgs(
          encoder,
          { ...output, inputFile: 'a', height: 720, width: 1280, profile: { quality } },
          (_h, _w, _s, _fps, scale = 1) => 2500000 * scale,
        )
        expect(args.join(' ')).toContain(
          `-rc_mode 3 -b:v ${target}k -maxrate ${max}k -minrate ${min}k`,
        )
        expect(args.includes('main10')).toBe(hevc)
      }
    }
  },
)
