import { describe, expect, it } from 'vitest'
import { getHdrProxyRange, getVideoProxyCodecs } from './video-proxy'

describe('getVideoProxyCodecs', () => {
  it.each([
    {
      name: '10-bit SDR in dual mode',
      mode: 'h264_hevc' as const,
      video: { videoBitDepth: 10, hdrType: 'sdr' as const },
      expected: ['h264', 'hevc'],
    },
    {
      name: '10-bit HDR10 PQ in dual mode',
      mode: 'h264_hevc' as const,
      video: { videoBitDepth: 10, hdrType: 'pq' as const },
      expected: ['h264', 'hevc'],
    },
    {
      name: '10-bit HLG in HEVC-only mode',
      mode: 'hevc' as const,
      video: { videoBitDepth: 10, hdrType: 'hlg' as const },
      expected: ['hevc'],
    },
    {
      name: 'Dolby Vision Profile 8.1 (PQ) in dual mode',
      mode: 'h264_hevc' as const,
      video: { videoBitDepth: 10, dvProfile: 8, dvCompatibilityId: 1, hdrType: 'pq' as const },
      expected: ['h264', 'hevc'],
    },
    {
      name: 'Dolby Vision Profile 8.6 (Blu-ray HDR10 PQ) in dual mode',
      mode: 'h264_hevc' as const,
      video: { videoBitDepth: 10, dvProfile: 8, dvCompatibilityId: 6, hdrType: 'pq' as const },
      expected: ['h264', 'hevc'],
    },
    {
      name: 'Dolby Vision Profile 8.4 (HLG / iPhone) in dual mode',
      mode: 'h264_hevc' as const,
      video: { videoBitDepth: 10, dvProfile: 8, dvCompatibilityId: 4, hdrType: 'hlg' as const },
      expected: ['h264', 'hevc'],
    },
    {
      name: 'Dolby Vision Profile 8.4 (HLG) in HEVC-only mode',
      mode: 'hevc' as const,
      video: { videoBitDepth: 10, dvProfile: 8, dvCompatibilityId: 4, hdrType: 'hlg' as const },
      expected: ['hevc'],
    },
    {
      name: 'Dolby Vision Profile 8.2 (SDR) in dual mode',
      mode: 'h264_hevc' as const,
      video: { videoBitDepth: 10, dvProfile: 8, dvCompatibilityId: 2, hdrType: 'sdr' as const },
      expected: ['h264', 'hevc'],
    },
    {
      name: 'Dolby Vision Profile 8 PQ without compatibility ID',
      mode: 'h264_hevc' as const,
      video: { videoBitDepth: 10, dvProfile: 8, hdrType: 'pq' as const },
      expected: ['h264', 'hevc'],
    },
    {
      name: 'Dolby Vision Profile 8 SDR without compatibility ID when transfer is bt709',
      mode: 'h264_hevc' as const,
      video: {
        videoBitDepth: 10,
        dvProfile: 8,
        hdrType: 'sdr' as const,
        colorTransfer: 'bt709',
      },
      expected: ['h264', 'hevc'],
    },
    {
      name: 'Dolby Vision Profile 8 in H.264-only mode',
      mode: 'h264' as const,
      video: { videoBitDepth: 10, dvProfile: 8, dvCompatibilityId: 1, hdrType: 'pq' as const },
      expected: ['h264'],
    },
    {
      name: 'Dolby Vision Profile 8 with incompatible base layer (id 0)',
      mode: 'h264_hevc' as const,
      video: { videoBitDepth: 10, dvProfile: 8, dvCompatibilityId: 0, hdrType: 'pq' as const },
      expected: ['h264'],
    },
    {
      name: 'Dolby Vision Profile 8 SDR with missing compatibility ID and unknown transfer',
      mode: 'h264_hevc' as const,
      video: { videoBitDepth: 10, dvProfile: 8, hdrType: 'sdr' as const },
      expected: ['h264'],
    },
    {
      name: 'Dolby Vision Profile 8 with mismatched compatibility ID (PQ id with SDR hdrType)',
      mode: 'h264_hevc' as const,
      video: { videoBitDepth: 10, dvProfile: 8, dvCompatibilityId: 1, hdrType: 'sdr' as const },
      expected: ['h264'],
    },
    {
      name: 'Dolby Vision Profile 8 with mismatched compatibility ID (HLG id with SDR hdrType)',
      mode: 'h264_hevc' as const,
      video: { videoBitDepth: 10, dvProfile: 8, dvCompatibilityId: 4, hdrType: 'sdr' as const },
      expected: ['h264'],
    },
    {
      name: 'Dolby Vision Profile 8 with reserved compatibility ID (id 5)',
      mode: 'h264_hevc' as const,
      video: { videoBitDepth: 10, dvProfile: 8, dvCompatibilityId: 5, hdrType: 'sdr' as const },
      expected: ['h264'],
    },
    {
      name: 'Dolby Vision Profile 8 without resolved hdrType',
      mode: 'h264_hevc' as const,
      video: { videoBitDepth: 10, dvProfile: 8 },
      expected: ['h264'],
    },
    {
      name: 'Dolby Vision Profile 5 (IPTPQc2)',
      mode: 'h264_hevc' as const,
      video: { videoBitDepth: 10, dvProfile: 5, hdrType: 'dovi_p5' as const },
      expected: ['h264'],
    },
    {
      name: 'Dolby Vision Profile 7 (dual-layer)',
      mode: 'h264_hevc' as const,
      video: { videoBitDepth: 10, dvProfile: 7, hdrType: 'pq' as const },
      expected: ['h264'],
    },
    {
      name: 'legacy dovi_p8 metadata without resolved base layer',
      mode: 'h264_hevc' as const,
      video: { videoBitDepth: 10, hdrType: 'dovi_p8' as const },
      expected: ['h264'],
    },
    {
      name: '8-bit source in HEVC-only mode',
      mode: 'hevc' as const,
      video: { videoBitDepth: 8, hdrType: 'sdr' as const },
      expected: ['h264'],
    },
  ])('returns $expected for $name', ({ mode, video, expected }) => {
    expect(getVideoProxyCodecs(mode, video)).toEqual(expected)
  })
})

describe('getHdrProxyRange', () => {
  it.each([
    { hdrType: 'pq' as const, expected: 'pq' },
    { hdrType: 'hlg' as const, expected: 'hlg' },
    { hdrType: 'sdr' as const, expected: undefined },
    { hdrType: 'dovi_p5' as const, expected: undefined },
    { hdrType: 'dovi_p8' as const, expected: undefined },
    { hdrType: undefined, expected: undefined },
  ])('maps $hdrType to $expected', ({ hdrType, expected }) => {
    expect(getHdrProxyRange(hdrType)).toBe(expected)
  })
})
