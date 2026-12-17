import { it, expect } from 'vitest'
import { resolveTuning } from './profiles'
import { buildEncoderArgs, H264_ENCODER_CONFIGS, HEVC_ENCODER_CONFIGS } from './index'

it.each([
  {
    encoder: H264_ENCODER_CONFIGS.libx264,
    presets: ['faster', 'fast', 'medium'],
    crfs: [26, 22, 20],
    rates: [1500, 2875, 7500],
  },
  {
    encoder: HEVC_ENCODER_CONFIGS.libx265,
    presets: ['veryfast', 'medium', 'slow'],
    crfs: [27, 24, 16],
    slowerCrfs: [29, 25, 18],
    rates: [1500, 2750, 7500],
  },
  { encoder: H264_ENCODER_CONFIGS.h264_videotoolbox, rates: [1625, 2875, 7500] },
  { encoder: HEVC_ENCODER_CONFIGS.hevc_videotoolbox, rates: [1500, 2875, 5000] },
])(
  'applies browser profiles to MP4 and HLS for $encoder.name',
  ({ encoder, presets, crfs, slowerCrfs, rates }) => {
    const qualities = ['compact', 'balanced', 'high'] as const
    const speeds = ['faster', 'balanced', 'slower'] as const
    for (const [i, quality] of qualities.entries()) {
      for (const [j, speed] of speeds.entries()) {
        for (const output of [{ outputFile: 'a.mp4' }, { outputDir: 'hls' }]) {
          const args = buildEncoderArgs(
            encoder,
            { ...output, inputFile: 'a', height: 720, width: 1280, profile: { quality, speed } },
            (_h, _w, _s, _fps, scale = 1) => 2500000 * scale,
          )
          expect(args.join(' ')).toContain((presets ? '-maxrate ' : '-b:v ') + rates[i] + 'k')
          expect(args).not.toContain('-tune')
          expect(args.join(' ').includes('-x265-params aq-mode=3')).toBe(
            encoder.name === 'libx265' && quality === 'high',
          )
          if (presets && crfs) {
            const expected = speed === 'slower' && slowerCrfs ? slowerCrfs : crfs
            expect(args.join(' ')).toContain('-crf ' + expected[i])
            expect(args.join(' ')).toContain('-preset ' + presets[j])
          } else {
            expect(args).not.toContain('-preset')
            expect(args).not.toContain('-crf')
          }
        }
      }
    }
  },
)
it('leaves uncalibrated hardware on its own defaults', () => {
  expect(resolveTuning('hevc_nvenc', { quality: 'high', speed: 'slower' })).toBeUndefined()
})
