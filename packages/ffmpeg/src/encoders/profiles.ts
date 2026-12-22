import type { EncoderTuning } from '../types'

export interface ProxyProfile {
  quality: 'compact' | 'balanced' | 'high'
}

// Keys are resolution ladder reference rates in bps. Apply before source and fps caps.
const compactH264Hd = { 2_500_000: 2_000_000, 4_500_000: 4_200_000 }
const compactH264 = { ...compactH264Hd, 8_000_000: 6_500_000, 12_000_000: 10_000_000 }
const compactHevcHd = { 4_500_000: 3_200_000 }
const compactHevc = { ...compactHevcHd, 8_000_000: 5_000_000, 12_000_000: 8_000_000 }

// Calibrated against the browser bitrate ladder. See transcode-calibration/CALIBRATION.md.
// Resolve per attempt so a software retry always gets its own CRF and preset.
export function resolveTuning(
  encoder: string,
  { quality }: ProxyProfile,
): EncoderTuning | undefined {
  switch (encoder) {
    case 'libx264':
      return {
        rateOverrides: quality === 'compact' ? compactH264 : undefined,
        crf: { compact: 26, balanced: 22, high: 20 }[quality],
        rateScale: { compact: 0.6, balanced: 1.15, high: 3 }[quality],
      }
    case 'libx265':
      return {
        rateOverrides: quality === 'compact' ? compactHevc : undefined,
        crf: { compact: 25, balanced: 24, high: 16 }[quality],
        detail: quality === 'high' ? 'dark' : undefined,
        rateScale: { compact: 0.6, balanced: 1.1, high: 3 }[quality],
      }
    case 'h264_amf':
      return {
        rateOverrides: quality === 'compact' ? compactH264 : undefined,
        rateScale: { compact: 0.8, balanced: 1.5, high: 3 }[quality],
      }
    case 'hevc_amf':
      return {
        rateOverrides: quality === 'compact' ? compactHevc : undefined,
        rateScale: { compact: 0.6, balanced: 1.15, high: 3 }[quality],
      }
    case 'h264_nvenc':
      return {
        cq: { compact: 26, balanced: 25, high: 20 }[quality],
        rateOverrides: quality === 'compact' ? compactH264 : undefined,
        rateScale: { compact: 0.8, balanced: 1.15, high: 3 }[quality],
      }
    case 'hevc_nvenc':
      return {
        cq: { compact: 26, balanced: 25, high: 19 }[quality],
        rateScale: { compact: 0.8, balanced: 1.15, high: 3 }[quality],
      }
    case 'h264_qsv':
      return {
        rateOverrides: quality === 'compact' ? compactH264Hd : undefined,
        rateScale: { compact: 0.6, balanced: 1.25, high: 3 }[quality],
      }
    case 'hevc_qsv':
      return { rateScale: { compact: 0.8, balanced: 1.5, high: 4 }[quality] }
    case 'h264_vaapi':
      return {
        rateOverrides: quality === 'compact' ? compactH264Hd : undefined,
        rateScale: { compact: 0.6, balanced: 1.15, high: 3 }[quality],
      }
    case 'hevc_vaapi':
      return {
        rateOverrides: quality === 'compact' ? compactHevcHd : undefined,
        rateScale: { compact: 0.6, balanced: 1.1, high: 3 }[quality],
      }
    // RKMPP provisionally shares the VideoToolbox H.264 budgets pending device measurements.
    case 'h264_rkmpp':
    case 'h264_videotoolbox':
      return {
        rateOverrides: quality === 'compact' ? compactH264 : undefined,
        rateScale: { compact: 0.65, balanced: 1.15, high: 3 }[quality],
      }
    case 'hevc_videotoolbox':
      return {
        rateOverrides: quality === 'compact' ? compactHevc : undefined,
        rateScale: { compact: 0.6, balanced: 1.15, high: 2 }[quality],
      }
  }
}
