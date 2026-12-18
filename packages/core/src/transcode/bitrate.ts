export function getDefaultBitrateBps(height: number, width?: number): number {
  const longSide = Math.max(width || 0, height)
  const shortSide = Math.min(width || height, height)
  const effectiveHeight = shortSide > 0 ? shortSide : height

  if (effectiveHeight >= 2160 || longSide >= 3840) return 12_000_000
  if (effectiveHeight >= 1440 || longSide >= 2560) return 8_000_000
  if (effectiveHeight >= 1080 || longSide >= 1920) return 4_500_000
  if (effectiveHeight >= 720 || longSide >= 1280) return 2_500_000
  if (effectiveHeight >= 540 || longSide >= 960) return 1_200_000
  if (effectiveHeight >= 480 || longSide >= 854) return 1_400_000
  if (effectiveHeight >= 360 || longSide >= 640) return 800_000
  return 100_000
}

export function getDefaultBitrate(height: number, width?: number): string {
  const bps = getDefaultBitrateBps(height, width)
  return `${Math.round(bps / 1000)}k`
}

export function calculateEffectiveBitrateBps(
  targetHeight: number,
  targetWidth?: number,
  sourceVideoBitrate?: number,
  targetFps?: number | string,
  rateScale = 1,
): number {
  let configuredMaxBps = Math.round(getDefaultBitrateBps(targetHeight, targetWidth) * rateScale)

  // If frame rate is downsampled (e.g. 180p preview with < 24 fps), scale the bitrate ceiling proportionally
  if (targetFps) {
    let parsedFps: number | undefined
    if (typeof targetFps === 'number') {
      parsedFps = targetFps
    } else {
      const parts = targetFps.split('/')
      if (parts.length === 2) {
        parsedFps = parseFloat(parts[0]) / parseFloat(parts[1])
      } else {
        parsedFps = parseFloat(targetFps)
      }
    }
    if (Number.isFinite(parsedFps) && parsedFps > 0 && parsedFps < 24) {
      const fpsRatio = Math.max(0.1, parsedFps / 24)
      configuredMaxBps = Math.max(50_000, Math.round(configuredMaxBps * fpsRatio))
    }
  }

  const effectiveMaxBps =
    sourceVideoBitrate && sourceVideoBitrate > 0
      ? Math.min(configuredMaxBps, Math.round(sourceVideoBitrate * 1.2))
      : configuredMaxBps

  const minFloor = targetFps ? 50_000 : 100_000
  return Math.max(minFloor, effectiveMaxBps)
}
