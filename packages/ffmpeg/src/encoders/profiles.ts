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
        crf: { compact: 26, balanced: 22, high: 20 }[quality],
        rateScale: { compact: 0.6, balanced: 1.15, high: 3 }[quality],
      }
    case 'libx265':
      return {
        preset: { faster: 'veryfast', balanced: 'medium', slower: 'slow' }[speed],
        // Raise CRF on slow to limit the extra bits spent on fine texture.
        crf:
          speed === 'slower'
            ? { compact: 29, balanced: 25, high: 18 }[quality]
            : { compact: 27, balanced: 24, high: 16 }[quality],
        detail: quality === 'high' ? 'dark' : undefined,
        rateScale: { compact: 0.6, balanced: 1.1, high: 3 }[quality],
      }
    case 'h264_videotoolbox':
      return { rateScale: { compact: 0.65, balanced: 1.15, high: 3 }[quality] }
    case 'hevc_videotoolbox':
      return { rateScale: { compact: 0.6, balanced: 1.15, high: 2 }[quality] }
  }
}
