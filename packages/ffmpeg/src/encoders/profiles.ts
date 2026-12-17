import type { EncoderTuning } from '../types'

export interface ProxyProfile {
  quality: 'compact' | 'balanced' | 'high'
  speed: 'faster' | 'balanced' | 'slower'
}

// Calibrated against the browser bitrate ladder. See transcode-benchmark/CALIBRATION.md.
// Resolve per attempt so a software retry always gets its own CRF and preset.
export function resolveTuning(
  encoder: string,
  { quality, speed }: ProxyProfile,
): EncoderTuning | undefined {
  switch (encoder) {
    case 'libx264':
      return {
        preset: { faster: 'faster', balanced: 'fast', slower: 'medium' }[speed],
        crf: { compact: 26, balanced: 23, high: 21 }[quality],
        rateScale: { compact: 0.6, balanced: 0.8, high: 1 }[quality],
      }
    case 'libx265':
      return {
        preset: { faster: 'veryfast', balanced: 'medium', slower: 'slow' }[speed],
        // Slow retains more grain. Raise CRF to keep the size close to medium.
        crf:
          speed === 'slower'
            ? { compact: 29, balanced: 26, high: 24 }[quality]
            : { compact: 27, balanced: 25, high: 22 }[quality],
        rateScale: { compact: 0.6, balanced: 0.8, high: 1 }[quality],
      }
    case 'h264_videotoolbox':
      return { rateScale: { compact: 0.65, balanced: 0.85, high: 1 }[quality] }
    case 'hevc_videotoolbox':
      return { rateScale: { compact: 0.6, balanced: 0.8, high: 1 }[quality] }
  }
}
