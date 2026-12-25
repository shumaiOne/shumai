import { describe, expect, it } from 'vitest'
import { assetFixture } from '@/ui/test/asset-fixture'
import {
  classifyColorRange,
  formatAudioSummary,
  formatBitrate,
  formatDuration,
  formatFrameRate,
  formatNclcInfo,
  formatResolution,
  formatVideoCodec,
  getDisplayVideoProxies,
  getHdrBadgeLabel,
  resolveProxyCodec,
} from './media-info'

describe('media-info formatting helpers', () => {
  it.each([
    {
      name: 'BT.709 SDR',
      tags: { colorPrimaries: 'bt709', colorTransfer: 'bt709', colorSpace: 'bt709' },
      triplet: '1-1-1',
      formatted: '1-1-1 (BT.709)',
    },
    {
      name: 'BT.2020 PQ HDR10',
      tags: { colorPrimaries: 'bt2020', colorTransfer: 'smpte2084', colorSpace: 'bt2020nc' },
      triplet: '9-16-9',
      formatted: '9-16-9 (BT.2020 / PQ)',
    },
    {
      name: 'BT.2020 HLG',
      tags: { colorPrimaries: 'bt2020', colorTransfer: 'arib-std-b67', colorSpace: 'bt2020nc' },
      triplet: '9-18-9',
      formatted: '9-18-9 (BT.2020 / HLG)',
    },
    {
      name: 'Display P3 with BT.709 transfer',
      tags: { colorPrimaries: 'smpte432', colorTransfer: 'bt709', colorSpace: 'bt709' },
      triplet: '12-1-1',
      formatted: '12-1-1 (Display P3 / BT.709)',
    },
    {
      name: 'partial tags with unknown matrix',
      tags: { colorPrimaries: 'bt709', colorTransfer: 'bt709', colorSpace: 'unknown' },
      triplet: '1-1-?',
      formatted: '1-1-? (BT.709)',
    },
  ])('formatNclcInfo formats $name', ({ tags, triplet, formatted }) => {
    const result = formatNclcInfo(tags)
    expect(result).not.toBeNull()
    expect(result?.triplet).toBe(triplet)
    expect(result?.formatted).toBe(formatted)
  })

  it('returns null when no color tags are present or all are unknown', () => {
    expect(formatNclcInfo({})).toBeNull()
    expect(
      formatNclcInfo({ colorPrimaries: 'unknown', colorTransfer: 'unknown', colorSpace: '' }),
    ).toBeNull()
  })

  it.each([
    { raw: 'tv', expected: 'limited' },
    { raw: 'mpeg', expected: 'limited' },
    { raw: 'pc', expected: 'full' },
    { raw: 'jpeg', expected: 'full' },
    { raw: 'unknown', expected: null },
    { raw: undefined, expected: null },
  ])('classifyColorRange maps $raw to $expected', ({ raw, expected }) => {
    expect(classifyColorRange(raw)).toBe(expected)
  })

  it.each([
    { input: { isHdr: true, hdrType: 'dovi_p5' }, expected: 'Dolby Vision' },
    { input: { isHdr: true, hdrType: 'dovi_p8' }, expected: 'Dolby Vision' },
    { input: { isHdr: true, hdrType: 'hlg', dvProfile: 8 }, expected: 'Dolby Vision' },
    { input: { isHdr: true, hdrType: 'pq', dvProfile: 8 }, expected: 'Dolby Vision' },
    { input: { isHdr: false, hdrType: 'sdr', dvProfile: 8 }, expected: null },
    { input: { isHdr: true, hdrType: 'pq' }, expected: 'HDR10' },
    { input: { isHdr: true, hdrType: 'hlg' }, expected: 'HLG' },
    { input: { isHdr: true, videoRange: 'pq' }, expected: 'HDR10' },
    { input: { isHdr: true, videoRange: 'hlg' }, expected: 'HLG' },
    { input: { isHdr: true }, expected: 'HDR' },
    { input: { isHdr: false, hdrType: 'sdr' }, expected: null },
  ])('getHdrBadgeLabel returns $expected', ({ input, expected }) => {
    expect(getHdrBadgeLabel(input)).toBe(expected)
  })

  it.each([
    { bps: 120_000_000, expected: '120 Mbps' },
    { bps: 24_560_000, expected: '24.6 Mbps' },
    { bps: 4_250_000, expected: '4.25 Mbps' },
    { bps: 999_600, expected: '1 Mbps' },
    { bps: 850_000, expected: '850 kbps' },
    { bps: 0, expected: null },
    { bps: undefined, expected: null },
  ])('formatBitrate formats $bps to $expected', ({ bps, expected }) => {
    expect(formatBitrate(bps)).toBe(expected)
  })

  it.each([
    { item: { codec: 'hevc' }, fallback: undefined, expected: 'hevc' },
    { item: { codecString: 'hvc1.2.4.L120.B0' }, fallback: undefined, expected: 'hevc' },
    { item: { codecString: 'avc1.64001f' }, fallback: undefined, expected: 'h264' },
    { item: {}, fallback: 'h264' as const, expected: 'h264' },
    { item: {}, fallback: undefined, expected: undefined },
  ])('resolveProxyCodec resolves $expected', ({ item, fallback, expected }) => {
    expect(resolveProxyCodec(item, fallback)).toBe(expected)
  })

  it.each([
    { codec: 'h264', expected: 'H.264' },
    { codec: 'hevc', expected: 'HEVC' },
    { codec: 'prores', expected: 'ProRes' },
    { codec: 'Apple ProRes 422 HQ', expected: 'Apple ProRes 422 HQ' },
    { codec: '', expected: null },
  ])('formatVideoCodec formats $codec to $expected', ({ codec, expected }) => {
    expect(formatVideoCodec(codec)).toBe(expected)
  })

  it.each([
    { fps: 23.9760239, expected: '23.976 fps' },
    { fps: 24, expected: '24 fps' },
    { fps: 29.97, expected: '29.97 fps' },
    { fps: 59.94, expected: '59.94 fps' },
    { fps: 60, expected: '60 fps' },
    { fps: 0, expected: null },
  ])('formatFrameRate formats $fps to $expected', ({ fps, expected }) => {
    expect(formatFrameRate(fps)).toBe(expected)
  })

  it('formats resolution, duration, and audio summary', () => {
    expect(formatResolution(3840, 2160)).toBe('3840 × 2160')
    expect(formatResolution(0, 1080)).toBeNull()
    expect(formatDuration(135)).toBe('02:15')
    expect(formatDuration(3665)).toBe('01:01:05')
    expect(
      formatAudioSummary({
        audioCodec: 'aac',
        audioChannels: 2,
        audioSampleRate: 48000,
        audioBitDepth: 24,
      }),
    ).toBe('AAC · Stereo · 48 kHz · 24-bit')
  })

  it('filters out 180p proxies and sorts MP4 and HLS ladders descending', () => {
    const file = assetFixture({
      proxyType: 'video',
      media: {
        videoPreview: { key: 'preview-180p.mp4', codec: 'h264' },
        videoTranscodes: [
          { key: '180p.mp4', resolution: '180p', width: 320, height: 180, codec: 'h264' },
          { key: '720p.mp4', resolution: '720p', width: 1280, height: 720, codec: 'h264' },
          { key: '1080p-h264.mp4', resolution: '1080p', width: 1920, height: 1080, codec: 'h264' },
          { key: '1080p-hevc.mp4', resolution: '1080p', width: 1920, height: 1080, codec: 'hevc' },
        ],
        hls: {
          key: 'hls/master.m3u8',
          codec: 'h264',
          resolutions: [
            { resolution: '480p', width: 854, height: 480, codec: 'h264' },
            { resolution: '1080p', width: 1920, height: 1080, codec: 'h264' },
          ],
        },
        hevcHls: {
          key: 'hls/hevc/master.m3u8',
          codec: 'hevc',
          resolutions: [{ resolution: '1080p', width: 1920, height: 1080, codec: 'hevc' }],
        },
      },
    })

    const { mp4Proxies, hlsGroups } = getDisplayVideoProxies(file.media)
    expect(mp4Proxies.map((p) => p.key)).toEqual(['1080p-hevc.mp4', '1080p-h264.mp4', '720p.mp4'])
    expect(hlsGroups).toHaveLength(2)
    expect(hlsGroups[0].codec).toBe('h264')
    expect(hlsGroups[0].renditions.map((r) => r.resolution)).toEqual(['1080p', '480p'])
    expect(hlsGroups[1].codec).toBe('hevc')
    expect(hlsGroups[1].renditions.map((r) => r.resolution)).toEqual(['1080p'])
  })
})
