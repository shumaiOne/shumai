import { describe, it, expect } from 'vitest'
import { bitrateLimits, parseBitrateKbps } from './bitrate'

describe('bitrate', () => {
  it('parseBitrateKbps should parse number and various string bitrate units', () => {
    expect(parseBitrateKbps(2_500_000)).toBe(2500)
    expect(parseBitrateKbps('4500k')).toBe(4500)
    expect(parseBitrateKbps('4500kbps')).toBe(4500)
    expect(parseBitrateKbps('12M')).toBe(12000)
    expect(parseBitrateKbps('1.5Mbps')).toBe(1500)
    expect(parseBitrateKbps('invalid')).toBe(2500)
  })

  it.each([
    { name: 'rounds to the nearest kbps', budget: 1_500_500, expected: 1501 },
    { name: 'applies the automatic floor', budget: 30_000, expected: 50 },
    { name: 'respects an explicit lower limit', budget: 500_000, override: 40, expected: 40 },
  ])('$name', ({ budget, override, expected }) => {
    expect(bitrateLimits(budget, override)).toEqual({
      kbps: expected,
      maxrate: expected + 'k',
      bufsize: expected * 2 + 'k',
    })
  })
})
