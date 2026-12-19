import { describe, expect, it } from 'vitest'
import {
  buildEncoderArgs,
  H264_ENCODER_CONFIGS,
  HEVC_ENCODER_CONFIGS,
} from '@shumai/ffmpeg/src/encoders'
import { calculateEffectiveBitrateBps } from './bitrate'

describe('browser proxy rate budget', () => {
  it.each([
    {
      name: '1080p',
      width: 1920,
      height: 1080,
      source: 10e6,
      fps: 24,
      scale: 1,
      expected: 4500000,
    },
    {
      name: 'portrait',
      width: 1080,
      height: 1920,
      source: 10e6,
      fps: 60,
      scale: 0.5,
      expected: 2700000,
    },
    {
      name: 'above the reference rate',
      width: 1920,
      height: 1080,
      source: 75000000,
      fps: 24,
      scale: 2.5,
      expected: 11250000,
    },
    {
      name: 'source safeguard above the reference rate',
      width: 1920,
      height: 1080,
      source: 5000000,
      fps: 24,
      scale: 3,
      expected: 4750000,
    },
    ...[48, 49.99, '1/0', 50, 120].map((fps) => ({
      name: 'threshold at ' + fps,
      width: 1920,
      height: 1080,
      source: 100e6,
      fps,
      scale: 1,
      expected: Number(fps) >= 50 ? 5400000 : 4500000,
    })),
    { name: '4K', width: 3840, height: 2160, source: 100e6, fps: 60, scale: 1, expected: 14.4e6 },
    {
      name: 'source ceiling after scaling',
      width: 1920,
      height: 1080,
      source: 1e6,
      fps: 24,
      scale: 0.5,
      expected: 950000,
    },
    {
      name: 'low frame rate',
      width: 1280,
      height: 720,
      source: 10e6,
      fps: '12/1',
      scale: 0.5,
      expected: 625000,
    },
    {
      name: 'minimum rate',
      width: 1280,
      height: 720,
      source: 1000,
      fps: 12,
      scale: 0.5,
      expected: 50000,
    },
  ])('$name', ({ width, height, source, fps, scale, expected }) => {
    expect(calculateEffectiveBitrateBps(height, width, source, fps, scale)).toBe(expected)
  })
})

it.each([H264_ENCODER_CONFIGS.libx264, HEVC_ENCODER_CONFIGS.libx265])(
  'uses source fps for $name without forcing a frame rate on watermarked MP4s',
  (encoder) => {
    const params = {
      inputFile: 'input',
      outputFile: 'output.mp4',
      width: 1920,
      height: 1080,
      sourceFrameRate: 60,
    }
    const args = buildEncoderArgs(encoder, params, calculateEffectiveBitrateBps)
    expect(args.join(' ')).toContain('-maxrate 5400k')
    const downsampled = buildEncoderArgs(
      encoder,
      { ...params, frameRate: 30 },
      calculateEffectiveBitrateBps,
      30,
    )
    expect(downsampled.join(' ')).toContain('-maxrate 4500k')
  },
)

describe('shared source limit', () => {
  it.each([
    { source: 5_000_000, targets: [4750, 4750, 4750] },
    { source: 10_000_000, targets: [9500, 9500, 9500] },
    { source: 28_894_185, targets: [12000, 16560, 27449] },
    { source: 100_000_000, targets: [12000, 16560, 43200] },
    { source: undefined, targets: [12000, 16560, 43200] },
  ])('caps 4K H.264 VideoToolbox at the lower budget for $source bps', ({ source, targets }) => {
    for (const [i, quality] of (['compact', 'balanced', 'high'] as const).entries()) {
      const args = buildEncoderArgs(
        H264_ENCODER_CONFIGS.h264_videotoolbox,
        {
          inputFile: 'input',
          outputFile: 'file.mp4',
          width: 3840,
          height: 2160,
          sourceVideoBitrate: source,
          profile: { quality },
        },
        calculateEffectiveBitrateBps,
        60,
      )
      expect(args.join(' ')).toContain(`-b:v ${targets[i]}k`)
    }
  })

  it.each([
    { encoder: H264_ENCODER_CONFIGS.h264_vaapi, target: 3276 },
    { encoder: HEVC_ENCODER_CONFIGS.hevc_qsv, target: 3276 },
    { encoder: H264_ENCODER_CONFIGS.h264_amf, target: 4513 },
    { encoder: HEVC_ENCODER_CONFIGS.hevc_amf, target: 4513 },
  ])('applies the $encoder.name VBR target after the source cap', ({ encoder, target }) => {
    const args = buildEncoderArgs(
      encoder,
      {
        inputFile: 'input',
        outputDir: 'hls',
        width: 3840,
        height: 2160,
        sourceVideoBitrate: 5_000_000,
        profile: { quality: 'high' },
      },
      calculateEffectiveBitrateBps,
      60,
    )
    expect(args.join(' ')).toContain(`-b:v ${target}k -maxrate 4750k`)
  })
})

describe.each([H264_ENCODER_CONFIGS.h264_videotoolbox, H264_ENCODER_CONFIGS.h264_rkmpp])(
  '$name review target',
  (encoder) => {
    it.each([
      { width: 3840, height: 2160, source: 100e6, fps: 60, targets: [12000, 16560, 43200] },
      { width: 1920, height: 1080, source: 40e6, fps: '60000/1001', targets: [5040, 6210, 16200] },
      { width: 1920, height: 1080, source: 8e6, fps: 50, targets: [5040, 6210, 7600] },
      { width: 1080, height: 1920, source: 5e6, fps: 30, targets: [4200, 4750, 4750] },
      { width: 1280, height: 1280, source: 8e6, fps: 30, targets: [4200, 5175, 7600] },
      { width: 1920, height: 800, source: 3e6, fps: 24, targets: [2850, 2850, 2850] },
      { width: 1920, height: 1080, source: 8e6, fps: 12, targets: [2100, 2588, 6750] },
      { width: 1280, height: 720, source: 8e6, fps: 60, targets: [2400, 3450, 7600] },
      { width: 2560, height: 1440, source: 40e6, fps: 60, targets: [7800, 11040, 28800] },
    ])(
      'applies the ladder before the caps at $width × $height and $fps fps',
      ({ width, height, source, fps, targets }) => {
        for (const [i, quality] of (['compact', 'balanced', 'high'] as const).entries()) {
          for (const output of [{ outputFile: 'file.mp4' }, { outputDir: 'hls' }]) {
            const args = buildEncoderArgs(
              encoder,
              {
                inputFile: 'input',
                ...output,
                width,
                height,
                sourceVideoBitrate: source,
                profile: { quality },
              },
              calculateEffectiveBitrateBps,
              fps,
            )
            expect(args.join(' ')).toContain(`-b:v ${targets[i]}k`)
          }
        }
      },
    )
  },
)

describe('Compact budgets by encoder', () => {
  it.each([
    { encoder: H264_ENCODER_CONFIGS.h264_amf, rates: [2000, 4200, 6500, 10000] },
    { encoder: HEVC_ENCODER_CONFIGS.hevc_amf, rates: [1500, 3200, 5000, 8000] },
    { encoder: H264_ENCODER_CONFIGS.h264_nvenc, rates: [2000, 4200, 6500, 10000] },
    { encoder: HEVC_ENCODER_CONFIGS.hevc_nvenc, rates: [2000, 3600, 6400, 9600] },
    { encoder: H264_ENCODER_CONFIGS.libx264, rates: [2000, 4200, 6500, 10000] },
    { encoder: H264_ENCODER_CONFIGS.h264_videotoolbox, rates: [2000, 4200, 6500, 10000] },
    { encoder: H264_ENCODER_CONFIGS.h264_vaapi, rates: [2000, 4200, 4800, 7200] },
    { encoder: H264_ENCODER_CONFIGS.h264_qsv, rates: [2000, 4200, 4800, 7200] },
    { encoder: HEVC_ENCODER_CONFIGS.libx265, rates: [1500, 3200, 5000, 8000] },
    { encoder: HEVC_ENCODER_CONFIGS.hevc_videotoolbox, rates: [1500, 3200, 5000, 8000] },
    { encoder: HEVC_ENCODER_CONFIGS.hevc_vaapi, rates: [1500, 3200, 4800, 7200] },
    { encoder: HEVC_ENCODER_CONFIGS.hevc_qsv, rates: [2000, 3600, 6400, 9600] },
  ])('uses the calibrated budget for $encoder.name', ({ encoder, rates }) => {
    for (const [i, height] of [720, 1080, 1440, 2160].entries()) {
      for (const output of [{ outputFile: 'file.mp4' }, { outputDir: 'hls' }]) {
        const args = buildEncoderArgs(
          encoder,
          {
            inputFile: 'in',
            ...output,
            height,
            width: (height * 16) / 9,
            profile: { quality: 'compact' },
          },
          calculateEffectiveBitrateBps,
          30,
        )
        const flag = encoder.name.endsWith('_videotoolbox') ? '-b:v' : '-maxrate'
        expect(args.join(' ')).toContain(`${flag} ${rates[i]}k`)
      }
    }
  })
})
