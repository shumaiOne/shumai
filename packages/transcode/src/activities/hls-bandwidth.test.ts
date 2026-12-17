import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { buildHlsMasterPlaylist } from '@shumai/core/src/transcode/transcode'
import { measureHlsBandwidth } from './hls-bandwidth'

it.each([
  { name: 'short tail', seconds: [4, 4, 1], bytes: [1000, 2000, 1000], average: 3556, peak: 4800 },
  { name: 'subsecond clip', seconds: [0.25], bytes: [500], average: 16000, peak: 16000 },
])('advertises measured muxed rates for a $name', ({ seconds, bytes, average, peak }) => {
  const dir = mkdtempSync(join(tmpdir(), 'hls-rate-'))
  try {
    const rows = seconds.map((duration, i) => {
      const name = 'segment_00' + i + '.m4s'
      writeFileSync(join(dir, name), Buffer.alloc(bytes[i]))
      return '#EXTINF:' + duration + ',\n' + name
    })
    writeFileSync(
      join(dir, 'index.m3u8'),
      ['#EXTM3U', '#EXT-X-TARGETDURATION:4', ...rows, '#EXT-X-ENDLIST'].join('\n'),
    )
    const { bitrate, peakBitrate } = measureHlsBandwidth(dir)
    expect({ bitrate, peakBitrate }).toEqual({ bitrate: average, peakBitrate: peak })
    const master = buildHlsMasterPlaylist([
      {
        resolution: '720p',
        width: 1280,
        height: 720,
        bitrateBps: bitrate,
        peakBitrate,
        hasAudio: true,
      },
    ])
    expect(master).toContain('BANDWIDTH=' + peak + ',AVERAGE-BANDWIDTH=' + average + ',')
    writeFileSync(join(dir, 'index.m3u8'), '#EXTINF:4,\n../bad.m4s')
    expect(() => measureHlsBandwidth(dir)).toThrow(
      expect.objectContaining({ message: 'Invalid HLS media segments', nonRetryable: true }),
    )
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
