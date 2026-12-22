import { it, expect } from 'vitest'
import { resolveTuning } from './profiles'
import { buildEncoderArgs, H264_ENCODER_CONFIGS, HEVC_ENCODER_CONFIGS } from './index'

it.each([
  {
    encoder: H264_ENCODER_CONFIGS.libx264,
    preset: 'fast',
    crfs: [26, 22, 20],
    rates: [2000, 2875, 7500],
  },
  {
    encoder: HEVC_ENCODER_CONFIGS.libx265,
    preset: 'medium',
    crfs: [25, 24, 16],
    rates: [1500, 2750, 7500],
  },
  { encoder: H264_ENCODER_CONFIGS.h264_videotoolbox, rates: [2000, 2875, 7500] },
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
          (_h, _w, _s, _fps, scale = 1, overrides) => overrides?.[2_500_000] ?? 2_500_000 * scale,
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
  expect(resolveTuning('unknown_encoder', { quality: 'high' })).toBeUndefined()
})

it.each([H264_ENCODER_CONFIGS.h264_vaapi, HEVC_ENCODER_CONFIGS.hevc_vaapi])(
  'sets VBR targets and limits for $name MP4 and HLS proxies',
  (encoder) => {
    const hevc = encoder.name === 'hevc_vaapi'
    for (const [quality, target, max, min] of [
      ['compact', hevc ? 1035 : 1380, hevc ? 1500 : 2000, hevc ? 518 : 690],
      ['balanced', hevc ? 1897 : 1983, hevc ? 2750 : 2875, hevc ? 949 : 992],
      ['high', 5173, 7500, 2587],
    ] as const) {
      for (const output of [{ outputFile: 'a.mp4' }, { outputDir: 'hls' }]) {
        const args = buildEncoderArgs(
          encoder,
          { ...output, inputFile: 'a', height: 720, width: 1280, profile: { quality } },
          (_h, _w, _s, _fps, scale = 1, overrides) => overrides?.[2_500_000] ?? 2_500_000 * scale,
        )
        expect(args.join(' ')).toContain(
          `-rc_mode 3 -b:v ${target}k -maxrate ${max}k -minrate ${min}k`,
        )
        expect(args.includes('main10')).toBe(hevc)
      }
    }
  },
)

it.each([
  { encoder: H264_ENCODER_CONFIGS.h264_qsv, compact: [1380, 2000], balanced: [2156, 3125] },
  { encoder: HEVC_ENCODER_CONFIGS.hevc_qsv, compact: [1380, 2000], balanced: [2587, 3750] },
])('uses bounded VBR for $encoder.name profiles', ({ encoder, compact, balanced }) => {
  for (const output of [{ outputFile: 'a.mp4' }, { outputDir: 'hls' }]) {
    const input = { ...output, inputFile: 'a', height: 720, width: 1280 }
    const original = buildEncoderArgs(encoder, input, () => 2500000)
    expect(original.join(' ')).toContain('-global_quality 26')
    for (const [quality, [target, max]] of [
      ['compact', compact],
      ['balanced', balanced],
      ['high', encoder.name === 'hevc_qsv' ? [6897, 10000] : [5173, 7500]],
    ] as const) {
      const args = buildEncoderArgs(
        encoder,
        { ...input, profile: { quality } },
        (_h, _w, _s, _fps, scale = 1, overrides) => overrides?.[2_500_000] ?? 2_500_000 * scale,
      )
      expect(args).not.toContain('-global_quality')
      expect(args.join(' ')).toContain(`-b:v ${target}k -maxrate ${max}k`)
      expect(args.includes('main10')).toBe(encoder.name === 'hevc_qsv')
      expect(args.join(' ').includes('-idr_interval 0')).toBe('outputDir' in output)
    }
  }
})

it.each([
  { encoder: H264_ENCODER_CONFIGS.h264_nvenc, highCq: 20 },
  { encoder: HEVC_ENCODER_CONFIGS.hevc_nvenc, highCq: 19 },
])('sets NVENC CQ and VBR limits once per $encoder.name rendition', ({ encoder, highCq }) => {
  for (const [quality, cq, kbps] of [
    ['compact', 26, 2000],
    ['balanced', 25, 2875],
    ['high', highCq, 7500],
  ] as const) {
    for (const output of [{ outputFile: 'file.mp4' }, { outputDir: 'hls' }]) {
      const args = buildEncoderArgs(
        encoder,
        { inputFile: 'in', ...output, height: 720, width: 1280, profile: { quality } },
        (_h, _w, _s, _fps, scale = 1) => 2_500_000 * scale,
      )
      expect(args.join(' ')).toContain(
        `-rc:v vbr -cq:v ${cq} -b:v 0 -maxrate ${kbps}k -bufsize ${kbps * 2}k`,
      )
      expect(args.filter((arg) => arg === '-cq:v')).toHaveLength(1)
      expect(args.includes('main10')).toBe(encoder.name === 'hevc_nvenc')
      for (const flag of ['-spatial-aq', '-temporal-aq', '-forced-idr']) {
        expect(args.includes(flag)).toBe('outputDir' in output)
      }
    }
  }
})

it('keeps RKMPP AVBR and level 5.1 for MP4 and HLS with or without a profile', () => {
  for (const output of [{ outputFile: 'file.mp4' }, { outputDir: 'hls' }]) {
    const input = { inputFile: 'in', ...output, height: 1080, width: 1920 }
    const encoder = H264_ENCODER_CONFIGS.h264_rkmpp
    const base = ['-c:v', 'h264_rkmpp', '-level', '51', '-rc_mode', 'AVBR', '-b:v']
    expect(buildEncoderArgs(encoder, input, () => 4_500_000)).toEqual([...base, '4500k'])
    expect(
      buildEncoderArgs(
        encoder,
        { ...input, profile: { quality: 'high' } },
        (_h, _w, _s, _fps, scale = 1) => 4_500_000 * scale,
      ),
    ).toEqual([...base, '13500k'])
  }
})

it.each([
  { encoder: H264_ENCODER_CONFIGS.h264_amf, peaks: [2000, 3750, 7500] },
  { encoder: HEVC_ENCODER_CONFIGS.hevc_amf, peaks: [1500, 2875, 7500] },
])('applies peak VBR once for each $encoder.name profile', ({ encoder, peaks }) => {
  for (const [i, quality] of (['compact', 'balanced', 'high'] as const).entries()) {
    for (const output of [{ outputFile: 'a.mp4' }, { outputDir: 'hls' }]) {
      const args = buildEncoderArgs(
        encoder,
        { ...output, inputFile: 'a', height: 720, width: 1280, profile: { quality } },
        (_h, _w, _s, _fps, scale = 1, overrides) => overrides?.[2_500_000] ?? 2_500_000 * scale,
      )
      const peak = peaks[i]
      expect(args.join(' ')).toContain(
        `-rc vbr_peak -b:v ${Math.round(peak * 0.95)}k -maxrate ${peak}k -bufsize ${peak * 2}k`,
      )
      for (const flag of ['-rc', '-b:v', '-maxrate', '-bufsize'])
        expect(args.filter((arg) => arg === flag)).toHaveLength(1)
      expect(args).not.toContain('-qvbr_quality_level')
      expect(args.includes('main10')).toBe(encoder.name === 'hevc_amf')
    }
  }
})
