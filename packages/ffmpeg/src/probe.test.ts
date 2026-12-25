import { describe, it, expect } from 'vitest'
import { respond, execFile, logger, mockExec } from './test-utils'
import {
  MediaProbe,
  compareStreams,
  selectPrimaryVideoStream,
  selectPrimaryAudioStream,
} from './probe'

const probe = new MediaProbe(logger)
describe('MediaProbe', () => {
  it('should parse video info correctly from ffprobe output', async () => {
    /* eslint-disable @typescript-eslint/naming-convention */
    const mockOutput = JSON.stringify({
      format: { duration: '10.5', bit_rate: '128000' },
      streams: [
        {
          codec_type: 'video',
          codec_name: 'h264',
          pix_fmt: 'yuv422p10le',
          width: 1920,
          height: 1080,
          r_frame_rate: '30/1',
          tags: {
            mime_codec_string: 'avc1.4d401e',
          },
        },
        {
          codec_type: 'audio',
          codec_name: 'aac',
          channels: 2,
          sample_rate: '48000',
          bits_per_raw_sample: '16',
          tags: {
            mime_codec_string: 'mp4a.40.2',
          },
        },
      ],
    })
    /* eslint-enable @typescript-eslint/naming-convention */

    respond(mockOutput)

    const info = await probe.getVideoInfo('test.mp4')

    expect(info.pixelFormat).toBe('yuv422p10le')
    expect(info.originalWidth).toBe(1920)
    expect(info.originalHeight).toBe(1080)
    expect(info.duration).toBe(10.5)
    expect(info.frameRate).toBe(30)
    expect(info.hasAudio).toBe(true)
    expect(info.videoCodec).toBe('Advanced Video Coding')
    expect(info.audioCodec).toBe('MPEG-4 Audio')
    expect(info.audioChannels).toBe(2)
    expect(info.audioSampleRate).toBe(48000)
    expect(info.audioBitDepth).toBe(16)

    expect(execFile).toHaveBeenCalledWith('ffprobe', expect.any(Array), expect.any(Function))
  })

  it('should parse audio info correctly from ffprobe output', async () => {
    /* eslint-disable @typescript-eslint/naming-convention */
    const mockOutput = JSON.stringify({
      format: { duration: '120.4', bit_rate: '256000' },
      streams: [
        {
          codec_type: 'audio',
          codec_name: 'flac',
          channels: 6,
          sample_rate: '44100',
          bits_per_sample: '24',
          tags: {
            mime_codec_string: 'fLaC',
          },
        },
      ],
    })
    /* eslint-enable @typescript-eslint/naming-convention */

    respond(mockOutput)

    const info = await probe.getAudioInfo('test.flac')

    expect(info.originalWidth).toBe(0)
    expect(info.originalHeight).toBe(0)
    expect(info.duration).toBe(120.4)
    expect(info.frameRate).toBe(0)
    expect(info.hasAudio).toBe(true)
    expect(info.videoCodec).toBeUndefined()
    expect(info.audioCodec).toBe('Fres Lossless Audio Codec')
    expect(info.audioChannels).toBe(6)
    expect(info.audioSampleRate).toBe(44100)
    expect(info.audioBitDepth).toBe(24)

    expect(execFile).toHaveBeenCalledWith('ffprobe', expect.any(Array), expect.any(Function))
  })

  it('getVideoInfo detects PQ HDR from smpte2084 color_transfer', async () => {
    /* eslint-disable @typescript-eslint/naming-convention */
    const mockOutput = JSON.stringify({
      format: { duration: '10.0', bit_rate: '20000000' },
      streams: [
        {
          codec_type: 'video',
          codec_name: 'hevc',
          width: 3840,
          height: 2160,
          r_frame_rate: '24/1',
          color_transfer: 'smpte2084',
          color_primaries: 'bt2020',
          color_space: 'bt2020nc',
          bits_per_raw_sample: '10',
        },
      ],
    })
    /* eslint-enable @typescript-eslint/naming-convention */

    respond(mockOutput)

    const info = await probe.getVideoInfo('hdr-pq.mp4')
    expect(info.isHdr).toBe(true)
    expect(info.hdrType).toBe('pq')
    expect(info.colorTransfer).toBe('smpte2084')
  })

  it('getVideoInfo detects HLG HDR from arib-std-b67 color_transfer', async () => {
    /* eslint-disable @typescript-eslint/naming-convention */
    const mockOutput = JSON.stringify({
      format: { duration: '10.0', bit_rate: '20000000' },
      streams: [
        {
          codec_type: 'video',
          codec_name: 'hevc',
          width: 1920,
          height: 1080,
          r_frame_rate: '30/1',
          color_transfer: 'arib-std-b67',
          color_primaries: 'bt2020',
          color_space: 'bt2020nc',
        },
      ],
    })
    /* eslint-enable @typescript-eslint/naming-convention */

    respond(mockOutput)

    const info = await probe.getVideoInfo('hdr-hlg.mp4')
    expect(info.isHdr).toBe(true)
    expect(info.hdrType).toBe('hlg')
    expect(info.colorTransfer).toBe('arib-std-b67')
  })

  it('getVideoInfo treats 10-bit Rec.709 with BT.709 transfer as SDR', async () => {
    /* eslint-disable @typescript-eslint/naming-convention */
    const mockOutput = JSON.stringify({
      format: { duration: '10.0', bit_rate: '20000000' },
      streams: [
        {
          codec_type: 'video',
          codec_name: 'h264',
          width: 1920,
          height: 1080,
          r_frame_rate: '24/1',
          color_transfer: 'bt709',
          color_primaries: 'bt709',
          color_space: 'bt709',
          bits_per_raw_sample: '10',
        },
      ],
    })
    /* eslint-enable @typescript-eslint/naming-convention */

    respond(mockOutput)

    const info = await probe.getVideoInfo('10bit-sdr.mp4')
    expect(info.isHdr).toBe(false)
    expect(info.hdrType).toBe('sdr')
  })

  it('getVideoInfo detects Dolby Vision Profile 5 via side data', async () => {
    /* eslint-disable @typescript-eslint/naming-convention */
    const mockOutput = JSON.stringify({
      format: { duration: '10.0', bit_rate: '25000000' },
      streams: [
        {
          codec_type: 'video',
          codec_name: 'hevc',
          width: 3840,
          height: 2160,
          r_frame_rate: '24/1',
          side_data_list: [
            {
              side_data_type: 'DOVI configuration record',
              dv_profile: 5,
              dv_level: 6,
            },
          ],
        },
      ],
    })
    /* eslint-enable @typescript-eslint/naming-convention */

    respond(mockOutput)

    const info = await probe.getVideoInfo('dovi-p5.mp4')
    expect(info.isHdr).toBe(true)
    expect(info.hdrType).toBe('dovi_p5')
    expect(info.dvProfile).toBe(5)
  })

  it('getVideoInfo treats Dolby Vision Profile 8 with BT.709 transfer as SDR', async () => {
    /* eslint-disable @typescript-eslint/naming-convention */
    const mockOutput = JSON.stringify({
      format: { duration: '10.0', bit_rate: '25000000' },
      streams: [
        {
          codec_type: 'video',
          codec_name: 'hevc',
          width: 1920,
          height: 1080,
          r_frame_rate: '24/1',
          color_transfer: 'bt709',
          color_primaries: 'bt709',
          color_space: 'bt709',
          side_data_list: [
            {
              side_data_type: 'DOVI configuration record',
              dv_profile: 8,
              dv_bl_signal_compatibility_id: 2,
            },
          ],
        },
      ],
    })
    /* eslint-enable @typescript-eslint/naming-convention */

    respond(mockOutput)

    const info = await probe.getVideoInfo('dovi-p8-sdr.mp4')
    expect(info.isHdr).toBe(false)
    expect(info.hdrType).toBe('sdr')
    expect(info.dvProfile).toBe(8)
    expect(info.dvCompatibilityId).toBe(2)
  })

  it.each([
    {
      name: 'Profile 8.1 with unknown transfer falls back to PQ and probes HDR10 metadata',
      compatId: 1,
      streamTransfer: 'unknown',
      /* eslint-disable @typescript-eslint/naming-convention */
      frameSideData: [
        {
          side_data_type: 'Mastering display metadata',
          green_x: '13250/50000',
          green_y: '34500/50000',
          blue_x: '7500/50000',
          blue_y: '3000/50000',
          red_x: '34000/50000',
          red_y: '16000/50000',
          white_point_x: '15635/50000',
          white_point_y: '16450/50000',
          max_luminance: '10000000/10000',
          min_luminance: '50/10000',
        },
        {
          side_data_type: 'Content light level metadata',
          max_content: 1000,
          max_average: 400,
        },
      ],
      /* eslint-enable @typescript-eslint/naming-convention */
      expectedHdrType: 'pq' as const,
      expectedTransfer: 'smpte2084',
      expectHdr10: true,
    },
    {
      name: 'Profile 8.6 with omitted transfer falls back to PQ',
      compatId: 6,
      streamTransfer: undefined,
      frameSideData: [],
      expectedHdrType: 'pq' as const,
      expectedTransfer: 'smpte2084',
      expectHdr10: false,
    },
    {
      name: 'Profile 8.4 with unknown transfer falls back to HLG',
      compatId: 4,
      streamTransfer: 'unknown',
      frameSideData: [],
      expectedHdrType: 'hlg' as const,
      expectedTransfer: 'arib-std-b67',
      expectHdr10: false,
    },
    {
      name: 'Profile 8.4 with bt2020-10 transfer and no HLG frame SEI falls back to HLG',
      compatId: 4,
      streamTransfer: 'bt2020-10',
      frameSideData: [],
      expectedHdrType: 'hlg' as const,
      expectedTransfer: 'bt2020-10',
      expectHdr10: false,
    },
  ])(
    'getVideoInfo $name',
    async ({
      compatId,
      streamTransfer,
      frameSideData,
      expectedHdrType,
      expectedTransfer,
      expectHdr10,
    }) => {
      /* eslint-disable @typescript-eslint/naming-convention */
      const streamOutput = JSON.stringify({
        format: { duration: '10.0', bit_rate: '25000000' },
        streams: [
          {
            index: 0,
            codec_type: 'video',
            codec_name: 'hevc',
            pix_fmt: 'yuv420p10le',
            width: 3840,
            height: 2160,
            r_frame_rate: '24/1',
            ...(streamTransfer !== undefined ? { color_transfer: streamTransfer } : {}),
            color_primaries: 'unknown',
            color_space: 'unknown',
            side_data_list: [
              {
                side_data_type: 'DOVI configuration record',
                dv_profile: 8,
                dv_bl_signal_compatibility_id: compatId,
              },
            ],
          },
        ],
      })
      const frameOutput = JSON.stringify({
        frames: [{ side_data_list: frameSideData }],
      })
      /* eslint-enable @typescript-eslint/naming-convention */

      mockExec((_file, args, done) => {
        done(null, {
          stdout: args.includes('frame=color_transfer:frame_side_data')
            ? frameOutput
            : streamOutput,
          stderr: '',
        })
      })

      const info = await probe.getVideoInfo('dovi-p8-fallback.mp4')
      expect(info.isHdr).toBe(true)
      expect(info.hdrType).toBe(expectedHdrType)
      expect(info.dvProfile).toBe(8)
      expect(info.dvCompatibilityId).toBe(compatId)
      expect(info.colorTransfer).toBe(expectedTransfer)
      expect(info.colorPrimaries).toBeUndefined()
      expect(info.colorSpace).toBeUndefined()
      if (expectHdr10) {
        expect(info.hdr10Metadata).toEqual({
          masterDisplay: 'G(13250,34500)B(7500,3000)R(34000,16000)WP(15635,16450)L(10000000,50)',
          maxCll: '1000,400',
        })
      }
    },
  )

  it('getVideoInfo swaps width and height when Display Matrix side data has rotation -90', async () => {
    /* eslint-disable @typescript-eslint/naming-convention */
    const mockOutput = JSON.stringify({
      format: { duration: '10.0', bit_rate: '20000000' },
      streams: [
        {
          codec_type: 'video',
          codec_name: 'hevc',
          width: 1920,
          height: 1080,
          r_frame_rate: '30/1',
          side_data_list: [
            {
              side_data_type: 'Display Matrix',
              rotation: -90,
            },
          ],
        },
      ],
    })
    /* eslint-enable @typescript-eslint/naming-convention */

    respond(mockOutput)

    const info = await probe.getVideoInfo('vertical-display-matrix.mp4')
    expect(info.originalWidth).toBe(1080)
    expect(info.originalHeight).toBe(1920)
    expect(info.rotation).toBe(-90)
  })

  it('getVideoInfo swaps width and height when tags.rotate is 90 or 270', async () => {
    /* eslint-disable @typescript-eslint/naming-convention */
    const mockOutput = JSON.stringify({
      format: { duration: '10.0', bit_rate: '20000000' },
      streams: [
        {
          codec_type: 'video',
          codec_name: 'h264',
          width: 1920,
          height: 1080,
          r_frame_rate: '30/1',
          tags: {
            rotate: '90',
          },
        },
      ],
    })
    /* eslint-enable @typescript-eslint/naming-convention */

    respond(mockOutput)

    const info = await probe.getVideoInfo('vertical-tag.mp4')
    expect(info.originalWidth).toBe(1080)
    expect(info.originalHeight).toBe(1920)
    expect(info.rotation).toBe(90)
  })

  it('getVideoInfo preserves width and height when rotation is 180 degrees', async () => {
    /* eslint-disable @typescript-eslint/naming-convention */
    const mockOutput = JSON.stringify({
      format: { duration: '10.0', bit_rate: '20000000' },
      streams: [
        {
          codec_type: 'video',
          codec_name: 'h264',
          width: 1920,
          height: 1080,
          r_frame_rate: '30/1',
          tags: {
            rotate: '180',
          },
        },
      ],
    })
    /* eslint-enable @typescript-eslint/naming-convention */

    respond(mockOutput)

    const info = await probe.getVideoInfo('upside-down.mp4')
    expect(info.originalWidth).toBe(1920)
    expect(info.originalHeight).toBe(1080)
    expect(info.rotation).toBe(180)
  })

  it('getVideoInfo ignores attached picture streams and selects the main video stream', async () => {
    /* eslint-disable @typescript-eslint/naming-convention */
    const mockOutput = JSON.stringify({
      format: { duration: '10.0', bit_rate: '20000000' },
      streams: [
        {
          index: 0,
          codec_type: 'video',
          codec_name: 'mjpeg',
          width: 320,
          height: 240,
          avg_frame_rate: '0/0',
          r_frame_rate: '90000/1',
          disposition: {
            attached_pic: 1,
          },
        },
        {
          index: 1,
          codec_type: 'video',
          codec_name: 'h264',
          width: 1920,
          height: 1080,
          avg_frame_rate: '24/1',
          r_frame_rate: '24/1',
          nb_frames: '240',
          disposition: {
            default: 1,
            attached_pic: 0,
          },
        },
      ],
    })
    /* eslint-enable @typescript-eslint/naming-convention */

    respond(mockOutput)

    const info = await probe.getVideoInfo('cover-art-first.mp4')
    expect(info.originalWidth).toBe(1920)
    expect(info.originalHeight).toBe(1080)
    expect(info.videoStreamIndex).toBe(1)
  })

  it('getVideoInfo throws error when file only contains audio and attached picture', async () => {
    /* eslint-disable @typescript-eslint/naming-convention */
    const mockOutput = JSON.stringify({
      format: { duration: '10.0', bit_rate: '320000' },
      streams: [
        {
          index: 0,
          codec_type: 'audio',
          codec_name: 'aac',
          channels: 2,
          sample_rate: '44100',
        },
        {
          index: 1,
          codec_type: 'video',
          codec_name: 'mjpeg',
          width: 320,
          height: 240,
          disposition: {
            attached_pic: 1,
          },
        },
      ],
    })
    /* eslint-enable @typescript-eslint/naming-convention */

    respond(mockOutput)

    await expect(probe.getVideoInfo('audio-with-cover.mp4')).rejects.toThrow(
      'No video stream found',
    )
  })

  it('compareStreams prioritizes default stream then highest bitrate', () => {
    /* eslint-disable @typescript-eslint/naming-convention */
    const s1 = { index: 0, bit_rate: '5000000', disposition: { default: 0 } }
    const s2 = { index: 1, bit_rate: '2000000', disposition: { default: 1 } }
    const s3 = { index: 2, bit_rate: '8000000', disposition: { default: 0 } }
    const s4 = { index: 3, disposition: {} }
    /* eslint-enable @typescript-eslint/naming-convention */

    const sorted = [s1, s2, s3, s4].sort(compareStreams)
    expect(sorted[0].index).toBe(1) // default: 1
    expect(sorted[1].index).toBe(2) // 8000000 bps
    expect(sorted[2].index).toBe(0) // 5000000 bps
    expect(sorted[3].index).toBe(3) // 0 bps
  })

  it('selectPrimaryVideoStream filters out attached picture streams', () => {
    /* eslint-disable @typescript-eslint/naming-convention */
    const streams = [
      { index: 0, codec_type: 'video', disposition: { attached_pic: 1 }, bit_rate: '9999999' },
      { index: 1, codec_type: 'audio', disposition: { default: 1 } },
      { index: 2, codec_type: 'video', disposition: { default: 0 }, bit_rate: '1500000' },
      { index: 3, codec_type: 'video', disposition: { default: 1 }, bit_rate: '1000000' },
    ]
    /* eslint-enable @typescript-eslint/naming-convention */

    const selected = selectPrimaryVideoStream(streams)
    expect(selected).toBeDefined()
    expect(selected?.index).toBe(3) // default: 1 non-attached
  })

  it('selectPrimaryAudioStream picks default then highest bitrate audio stream', () => {
    /* eslint-disable @typescript-eslint/naming-convention */
    const streams = [
      { index: 0, codec_type: 'video', bit_rate: '2000000' },
      { index: 1, codec_type: 'audio', disposition: { default: 0 }, bit_rate: '320000' },
      { index: 2, codec_type: 'audio', disposition: { default: 1 }, bit_rate: '128000' },
    ]
    /* eslint-enable @typescript-eslint/naming-convention */

    const selected = selectPrimaryAudioStream(streams)
    expect(selected).toBeDefined()
    expect(selected?.index).toBe(2) // default: 1 audio
  })

  /* eslint-disable @typescript-eslint/naming-convention -- FFprobe JSON fields */
  it.each([
    {
      name: 'stream bitrate',
      fields: { bit_rate: '1800000' },
      total: '2000000',
      expected: 1800000,
    },
    { name: 'BPS tag', fields: { tags: { BPS: '1500000' } }, total: '2000000', expected: 1500000 },
    {
      name: 'byte count divided by duration',
      fields: { tags: { NUMBER_OF_BYTES: '1000000' } },
      total: '2000000',
      expected: 800000,
    },
    { name: 'container minus audio', fields: {}, total: '1000000', expected: 872000 },
  ])('reads the video bitrate from $name', async ({ fields, total, expected }) => {
    respond(
      JSON.stringify({
        format: { duration: '10', bit_rate: total },
        streams: [
          { codec_type: 'video', width: 1920, height: 1080, ...fields },
          { codec_type: 'audio', bit_rate: '128000' },
        ],
      }),
    )
    expect((await probe.getVideoInfo('test.mp4')).videoBitRate).toBe(expected)
  })

  it('reads the codec, bitrate, bit depth, and color tags from an MP4 video stream', async () => {
    respond(
      JSON.stringify({
        streams: [
          {
            codec_tag_string: 'avc1',
            extradata: '00000000: 0164 0028  .d.(',
            width: 1280,
            height: 720,
            bit_rate: '4500000',
            pix_fmt: 'yuv420p',
            color_primaries: 'bt709',
            color_transfer: 'bt709',
            color_space: 'bt709',
            color_range: 'tv',
          },
        ],
      }),
    )
    expect(await probe.inspectMp4Proxy('review.mp4')).toEqual({
      width: 1280,
      height: 720,
      codecString: 'avc1.640028',
      bitrate: 4500000,
      bitDepth: 8,
      pixelFormat: 'yuv420p',
      colorPrimaries: 'bt709',
      colorTransfer: 'bt709',
      colorSpace: 'bt709',
      colorRange: 'tv',
    })
  })

  it('falls back to container bitrate and omits unknown color tags in inspectMp4Proxy', async () => {
    respond(
      JSON.stringify({
        format: { bit_rate: '6200000' },
        streams: [
          {
            codec_tag_string: 'avc1',
            extradata: '00000000: 0164 0028  .d.(',
            width: 1920,
            height: 1080,
            bits_per_raw_sample: '10',
            color_primaries: 'bt2020',
            color_transfer: 'smpte2084',
            pix_fmt: 'unknown',
            color_space: 'unknown',
            color_range: 'unknown',
          },
        ],
      }),
    )
    expect(await probe.inspectMp4Proxy('hdr.mp4')).toEqual({
      width: 1920,
      height: 1080,
      codecString: 'avc1.640028',
      bitrate: 6200000,
      bitDepth: 10,
      colorPrimaries: 'bt2020',
      colorTransfer: 'smpte2084',
    })
  })

  it('falls back when stream bit_rate is 0 and ignores playlist format.bit_rate for .m3u8 inputs', async () => {
    respond(
      JSON.stringify({
        format: { bit_rate: '5400000' },
        streams: [
          {
            codec_tag_string: 'avc1',
            extradata: '00000000: 0164 0028  .d.(',
            width: 1280,
            height: 720,
            bit_rate: '0',
          },
        ],
      }),
    )
    expect(await probe.inspectMp4Proxy('zero-stream-rate.mp4')).toEqual({
      width: 1280,
      height: 720,
      codecString: 'avc1.640028',
      bitrate: 5400000,
    })

    respond(
      JSON.stringify({
        format: { bit_rate: '1184' },
        streams: [
          {
            codec_tag_string: 'avc1',
            extradata: '00000000: 0164 0028  .d.(',
            width: 1280,
            height: 720,
            bit_rate: '0',
            pix_fmt: 'yuv420p',
          },
        ],
      }),
    )
    expect(await probe.inspectMp4Proxy('/tmp/hls/720p/index.m3u8')).toEqual({
      width: 1280,
      height: 720,
      codecString: 'avc1.640028',
      bitDepth: 8,
      pixelFormat: 'yuv420p',
    })
  })

  it('normalizes non-numeric format.bit_rate to 0 in getVideoInfo', async () => {
    respond(
      JSON.stringify({
        format: { duration: '10', bit_rate: 'N/A' },
        streams: [{ codec_type: 'video', width: 1280, height: 720 }],
      }),
    )
    expect((await probe.getVideoInfo('no-container-rate.mkv')).bitRate).toBe(0)
  })

  it.each([
    { raw: 'tv', expected: 'tv' },
    { raw: 'PC', expected: 'pc' },
    { raw: 'unknown', expected: undefined },
    { raw: undefined, expected: undefined },
  ])('getVideoInfo normalizes color_range=$raw to $expected', async ({ raw, expected }) => {
    respond(
      JSON.stringify({
        format: { duration: '10', bit_rate: '2000000' },
        streams: [
          {
            codec_type: 'video',
            width: 1920,
            height: 1080,
            color_primaries: 'bt709',
            color_transfer: 'bt709',
            color_space: 'bt709',
            ...(raw !== undefined ? { color_range: raw } : {}),
          },
        ],
      }),
    )
    const info = await probe.getVideoInfo('range.mp4')
    expect(info.colorRange).toBe(expected)
  })
  /* eslint-enable @typescript-eslint/naming-convention */
  it('rejects missing MP4 configuration and missing audio', async () => {
    respond('{"streams":[]}')
    await expect(probe.inspectMp4Proxy('empty.mp4')).rejects.toThrow(
      'Missing MP4 video codec configuration',
    )
    await expect(probe.getAudioInfo('empty.mp4')).rejects.toThrow('No audio stream found')
  })

  it('returns unknown rotation when the probe fails', async () => {
    mockExec((_file, _args, done) => done(new Error('unreadable')))
    expect(await probe.getVideoRotation('bad.mov')).toBeNull()
  })
})

it('getVideoRotation should read the display matrix, the rotate tag, and normalize', async () => {
  const respondWith = (json: unknown) => respond(JSON.stringify(json))
  /* eslint-disable @typescript-eslint/naming-convention */
  respondWith({
    streams: [{ side_data_list: [{ side_data_type: 'Display Matrix', rotation: -90 }] }],
  })
  /* eslint-enable @typescript-eslint/naming-convention */
  expect(await probe.getVideoRotation('a.mov')).toBe(270)

  respondWith({ streams: [{ tags: { rotate: '180' } }] })
  expect(await probe.getVideoRotation('b.mp4')).toBe(180)

  respondWith({ streams: [{}] })
  expect(await probe.getVideoRotation('c.mp4', 2)).toBe(0)
  expect(execFile.mock.calls.at(-1)?.[1]).toEqual(expect.arrayContaining(['-select_streams', '2']))

  respondWith({ streams: [] })
  expect(await probe.getVideoRotation('d.mp4')).toBeNull()
})
