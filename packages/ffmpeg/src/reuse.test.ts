import { describe, expect, it } from 'vitest'
import { compatibleVideo, hasReviewTiming } from './reuse'

/* eslint-disable @typescript-eslint/naming-convention -- ffprobe field names */
const avc = {
  codec_type: 'video',
  codec_name: 'h264',
  codec_tag_string: 'avc1',
  profile: 'High',
  pix_fmt: 'yuv420p',
  level: 41,
  time_base: '1/25',
  duration_ts: 250,
  nb_frames: '250',
}
const hevc = {
  ...avc,
  codec_name: 'hevc',
  codec_tag_string: 'hvc1',
  profile: 'Main 10',
  pix_fmt: 'yuv420p10le',
  level: 153,
}
const audio = { ...avc, codec_type: 'audio', codec_name: 'aac', profile: 'LC' }

describe('MP4 reuse', () => {
  it('accepts a single matching 4:2:0 video track with AAC or no audio', () => {
    expect(compatibleVideo([avc], 'h264')).toBe(avc)
    expect(compatibleVideo([hevc, audio], 'hevc')).toBe(hevc)
    expect(compatibleVideo([hevc], 'h264')).toBeUndefined()
    expect(compatibleVideo([avc], 'hevc')).toBeUndefined()
  })

  it.each([
    { name: '10-bit AVC', streams: [{ ...avc, pix_fmt: 'yuv420p10le' }] },
    { name: '4:2:2', streams: [{ ...avc, pix_fmt: 'yuv422p' }] },
    { name: '4:4:4', streams: [{ ...hevc, pix_fmt: 'yuv444p10le' }] },
    { name: 'unsupported profile', streams: [{ ...avc, profile: 'High 10' }] },
    { name: 'unsupported level', streams: [{ ...avc, level: 60 }] },
    { name: 'anamorphic', streams: [{ ...avc, sample_aspect_ratio: '4:3' }] },
    { name: 'interlaced', streams: [{ ...avc, field_order: 'tt' }] },
    { name: 'hev1', streams: [{ ...hevc, codec_tag_string: 'hev1' }] },
    { name: 'non-AAC audio', streams: [avc, { ...audio, codec_name: 'pcm_s16le' }] },
    { name: 'multiple audio tracks', streams: [avc, audio, audio] },
    { name: 'multiple video tracks', streams: [avc, avc] },
    { name: 'subtitles', streams: [avc, { ...avc, codec_type: 'subtitle' }] },
  ])('falls back for $name', ({ streams }) => {
    expect(
      compatibleVideo(streams, streams[0].codec_name === 'hevc' ? 'hevc' : 'h264'),
    ).toBeUndefined()
  })

  function packets(keys: number[], count = 250, step = 1) {
    return Array.from(
      { length: count },
      (_, i) => `${i * step},${step},${keys.includes(i) ? 'K__' : '___'}`,
    )
  }

  it.each([
    { rate: 24000, step: 1001, gop: 120 },
    { rate: 30000, step: 1001, gop: 150 },
    { rate: 60000, step: 1001, gop: 300 },
    { rate: 100, step: 1, gop: 501 },
  ])('allows up to 5.010 seconds per GOP at $rate/$step fps', ({ rate, step, gop }) => {
    const count = 2 * gop
    const video = { time_base: `1/${rate}`, nb_frames: String(count), duration_ts: count * step }
    const accepts = (secondKey: number) =>
      hasReviewTiming(packets([0, secondKey], count, step).join('\n'), video, rate / step)

    expect(accepts(gop)).toBe(true)
    expect(accepts(gop + 1)).toBe(false)
    expect(accepts(gop - 1)).toBe(false) // The final GOP is one frame too long.
  })

  it('accepts five-second keyframe intervals including reordered B-frames', () => {
    const rows = packets([0, 125])
    rows.splice(1, 3, '3,1,___', '1,1,___', '2,1,___')
    expect(hasReviewTiming(rows.join('\n'), avc, 25)).toBe(true)
  })

  it.each([
    { name: 'long GOP', rows: packets([0, 126]) },
    { name: 'long final GOP', rows: packets([0, 124]) },
    { name: 'missing initial keyframe', rows: packets([1, 125]) },
    { name: 'incomplete scan', rows: packets([0, 125]).slice(0, 249) },
    { name: 'duplicate timestamp', rows: packets([0, 125]).with(2, '1,1,___') },
    { name: 'variable duration', rows: packets([0, 125]).with(4, '4,2,___') },
    { name: 'corrupt packet', rows: packets([0, 125]).with(4, '4,1,__C') },
    { name: 'negative start', rows: packets([0, 125]).with(0, '-1,1,K__') },
  ])('rejects $name', ({ rows }) => {
    expect(hasReviewTiming(rows.join('\n'), avc, 25)).toBe(false)
  })
})
/* eslint-enable @typescript-eslint/naming-convention */
