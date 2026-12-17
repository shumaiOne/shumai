import { describe, expect, it } from 'vitest'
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
      expected: 2250000,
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
      expected: 6000000,
    },
    { name: '4K', width: 3840, height: 2160, source: 100e6, fps: 60, scale: 1, expected: 12e6 },
    {
      name: 'source ceiling after scaling',
      width: 1920,
      height: 1080,
      source: 1e6,
      fps: 24,
      scale: 0.5,
      expected: 1200000,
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
