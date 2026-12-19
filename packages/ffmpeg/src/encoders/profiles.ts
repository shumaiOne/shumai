import type { EncoderTuning } from '../types'

export interface ProxyProfile {
  quality: 'compact' | 'balanced' | 'high'
}

// Calibrated against the browser bitrate ladder. See transcode-benchmark/CALIBRATION.md.
// Resolve per attempt so a software retry always gets its own CRF and preset.
export function resolveTuning(
  encoder: string,
  { quality }: ProxyProfile,
): EncoderTuning | undefined {
  switch (encoder) {
    case 'libx264':
      return {
        crf: { compact: 26, balanced: 22, high: 20 }[quality],
        rateScale: { compact: 0.6, balanced: 1.15, high: 3 }[quality],
      }
    case 'libx265':
      return {
        crf: { compact: 27, balanced: 24, high: 16 }[quality],
        detail: quality === 'high' ? 'dark' : undefined,
        rateScale: { compact: 0.6, balanced: 1.1, high: 3 }[quality],
      }
    case 'h264_qsv':
      return { rateScale: { compact: 0.6, balanced: 1.25, high: 3 }[quality] }
    case 'hevc_qsv':
      return { rateScale: { compact: 0.8, balanced: 1.5, high: 4 }[quality] }
    case 'h264_vaapi':
      return { rateScale: { compact: 0.6, balanced: 1.15, high: 3 }[quality] }
    case 'hevc_vaapi':
      return { rateScale: { compact: 0.6, balanced: 1.1, high: 3 }[quality] }
    case 'h264_videotoolbox':
      if (quality === 'compact') {
        return {
          rateScale: 0.65,
          rateOverride: { referenceBps: 4_500_000, targetBps: 4_200_000 },
        }
      }
      return { rateScale: quality === 'balanced' ? 1.15 : 3 }
    case 'hevc_videotoolbox':
      return { rateScale: { compact: 0.6, balanced: 1.15, high: 2 }[quality] }
  }
}
