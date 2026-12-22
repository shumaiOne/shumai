import type { EncoderTuning } from './types'

export function parseBitrateKbps(bitrate: string | number): number {
  if (typeof bitrate === 'number') {
    return Math.round(bitrate / 1000)
  }
  const clean = bitrate.trim().toLowerCase()
  if (clean.endsWith('m') || clean.endsWith('mbps')) {
    return Math.round(parseFloat(clean) * 1000)
  }
  if (clean.endsWith('k') || clean.endsWith('kbps')) {
    return Math.round(parseFloat(clean))
  }
  const num = parseFloat(clean)
  if (Number.isFinite(num)) {
    return num > 100_000 ? Math.round(num / 1000) : Math.round(num)
  }
  return 2500
}

export type BitrateBudget = (
  height: number,
  width: number,
  sourceBitrate?: number,
  frameRate?: number | string,
  rateScale?: number,
  rateOverrides?: EncoderTuning['rateOverrides'],
) => number

export function bitrateLimits(budgetBps: number, overrideKbps?: number) {
  const kbps = overrideKbps ?? Math.max(50, Math.round(budgetBps / 1000))
  return { kbps, maxrate: `${kbps}k`, bufsize: `${kbps * 2}k` }
}
