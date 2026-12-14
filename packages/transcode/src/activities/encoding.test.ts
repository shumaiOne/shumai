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
  it.each([
    { codec: 'hevc' as const, ladder: '480p' as const },
    { codec: 'h264' as const, ladder: '720p' as const },
  ])(
    'rejects incompatible $codec $ladder playlists before reading storage',
    async ({ codec, ladder }) => {
      const get = vi.spyOn(s3Service, 'getObject')
      try {
        const cached = await reusableHls('bucket', 'master.m3u8', {
          previous: {
            key: 'master.m3u8',
            resolutions: [
              {
                resolution: '480p',
                codec: 'h264',
                width: 854,
                height: 480,
                bitrate: 250000,
                hdr: false,
              },
            ],
          },
          taskId: 'task',
          assetKey: 'video.mp4',
          filePath: 'video.mp4',
          duration: 1,
          originalFps: 24,
          originalHeight: 480,
          originalWidth: 854,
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
})
