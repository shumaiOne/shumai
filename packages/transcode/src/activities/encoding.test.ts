import { buildHlsMasterPlaylist } from '@shumai/core/src/transcode/transcode'
import type { HlsActivityParams } from './transcode'
import { describe, it, expect, vi } from 'vitest'
import { getEncodeTimeoutMs, reusableHls } from './encoding'
import { s3Service } from '@shumai/core/src/s3/s3'

describe('video encoding', () => {
  it.each([
    { value: undefined, hours: 6 },
    { value: '12', hours: 12 },
    { value: '0.5', hours: 0.5 },
    { value: '5 hours', hours: 6 },
    { value: '-1', hours: 6 },
    { value: '0', hours: 6 },
    { value: '600', hours: 6 },
  ])('uses $hours hours for TRANSCODE_TIMEOUT_HOURS=$value', ({ value, hours }) => {
    vi.stubEnv('TRANSCODE_TIMEOUT_HOURS', value)
    try {
      expect(getEncodeTimeoutMs()).toBe(hours * 3600000)
    } finally {
      vi.unstubAllEnvs()
    }
  })
  const rendition = {
    resolution: '480p',
    codec: 'h264',
    width: 854,
    height: 480,
    bitrate: 250000,
    peakBitrate: 350000,
    size: 100000,
    bitDepth: 8,
    pixelFormat: 'yuv420p',
    hdr: false,
  } as const
  const previous = { key: 'master.m3u8', resolutions: [rendition] }
  const params: HlsActivityParams = {
    previous,
    taskId: 'task',
    assetKey: 'video.mp4',
    filePath: 'video.mp4',
    duration: 8,
    originalFps: 24,
    originalHeight: 480,
    originalWidth: 854,
    ladders: ['480p'],
    codec: 'h264',
  }
  it.each([
    { name: 'complete', durations: ['4', '4'], duration: 8, reuse: true },
    { name: 'frame rounding', durations: ['4', '3.99'], duration: 8, reuse: true },
    { name: 'truncated', durations: ['4'], duration: 3600, reuse: false },
    { name: 'overlong', durations: ['4', '4'], duration: 4, reuse: false },
    { name: 'missing EXTINF', durations: ['4', null], duration: 4, reuse: false },
    { name: 'zero length', durations: ['4', '0'], duration: 4, reuse: false },
    { name: 'negative length', durations: ['4', '-1'], duration: 3, reuse: false },
    { name: 'malformed duration', durations: ['4', '4x'], duration: 8, reuse: false },
    { name: 'unknown source duration', durations: ['4'], duration: 0, reuse: false },
  ])('checks $name before reusing HLS', async ({ durations, duration, reuse }) => {
    const master = buildHlsMasterPlaylist([
      { ...rendition, bitrateBps: rendition.bitrate, hasAudio: false },
    ])
    const playlist = [
      '#EXTM3U',
      '#EXT-X-MAP:URI="init.mp4"',
      ...durations.flatMap((value, i) => {
        const segment = 'segment_00' + i + '.m4s'
        return value === null ? [segment] : ['#EXTINF:' + value + ',', segment]
      }),
      '#EXT-X-ENDLIST',
    ].join('\n')
    const get = vi.spyOn(s3Service, 'getObject').mockImplementation(async (_, key) => ({
      buffer: Buffer.from(key === previous.key ? master : playlist),
      contentType: 'application/vnd.apple.mpegurl',
    }))
    const list = vi
      .spyOn(s3Service, 'listObjects')
      .mockResolvedValue(['480p/init.mp4', '480p/segment_000.m4s', '480p/segment_001.m4s'])
    try {
      expect(await reusableHls('bucket', previous.key, { ...params, duration })).toBe(
        reuse ? previous : undefined,
      )
    } finally {
      get.mockRestore()
      list.mockRestore()
    }
  })
  it.each([
    { codec: 'hevc' as const, ladder: '480p' as const },
    { codec: 'h264' as const, ladder: '720p' as const },
  ])(
    'rejects incompatible $codec $ladder playlists before reading storage',
    async ({ codec, ladder }) => {
      const get = vi.spyOn(s3Service, 'getObject')
      try {
        const cached = await reusableHls('bucket', 'master.m3u8', {
          ...params,
          ladders: [ladder],
          codec,
        })
        expect(cached).toBeUndefined()
        expect(get).not.toHaveBeenCalled()
      } finally {
        get.mockRestore()
      }
    },
  )

  it.each([
    { name: 'pixelFormat', missing: { pixelFormat: undefined } },
    { name: 'size', missing: { size: undefined } },
    { name: 'bitDepth', missing: { bitDepth: undefined } },
  ])(
    'rejects legacy HLS rendition missing $name so re-transcode backfills metadata',
    async ({ missing }) => {
      const get = vi.spyOn(s3Service, 'getObject')
      try {
        const cached = await reusableHls('bucket', 'master.m3u8', {
          ...params,
          previous: { key: 'master.m3u8', resolutions: [{ ...rendition, ...missing }] },
        })
        expect(cached).toBeUndefined()
        expect(get).not.toHaveBeenCalled()
      } finally {
        get.mockRestore()
      }
    },
  )
})
