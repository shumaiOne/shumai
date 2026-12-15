import { mockExec } from './transcode-test-mocks'
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import {
  transcodeService,
  buildSdrToneMapFilterChain,
  compareStreams,
  selectPrimaryVideoStream,
  selectPrimaryAudioStream,
} from './transcode'
import * as path from 'path'
describe('TranscodeService', () => {
  let tempDir: string

  beforeEach(() => {
    tempDir = transcodeService.createTempDir('transcode-test-')
    vi.clearAllMocks()
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    transcodeService.removeDir(tempDir)
  })

  describe('HDR detection, tone mapping, and transcoding', () => {
    it('buildSdrToneMapFilterChain constructs zscale + tonemap filter chain for PQ and HLG', () => {
      const available = new Set(['zscale', 'tonemap'])
      const pqChain = buildSdrToneMapFilterChain({
        hdrType: 'pq',
        availableFilters: available,
      })
      expect(pqChain).toContain(
        'setparams=color_primaries=bt2020:color_trc=smpte2084:colorspace=bt2020nc',
      )
      expect(pqChain).toContain('zscale=tin=smpte2084:pin=bt2020:min=bt2020nc')
      expect(pqChain).toContain('tonemap=tonemap=hable:desat=0:peak=100')
      expect(pqChain).toContain('format=yuv420p')

      const hlgChain = buildSdrToneMapFilterChain({
        hdrType: 'hlg',
        availableFilters: available,
      })
      expect(hlgChain).toContain(
        'setparams=color_primaries=bt2020:color_trc=arib-std-b67:colorspace=bt2020nc',
      )
      expect(hlgChain).toContain('zscale=tin=arib-std-b67:pin=bt2020:min=bt2020nc')
      expect(hlgChain).toContain('tonemap=tonemap=hable')
    })

    it('buildSdrToneMapFilterChain throws error if zscale or tonemap is missing for PQ/HLG', () => {
      expect(() =>
        buildSdrToneMapFilterChain({
          hdrType: 'pq',
          availableFilters: new Set(['zscale']),
        }),
      ).toThrow(/zscale and tonemap filters are required for HDR tone mapping/)

      expect(() =>
        buildSdrToneMapFilterChain({
          hdrType: 'hlg',
          availableFilters: new Set(['tonemap']),
        }),
      ).toThrow(/zscale and tonemap filters are required for HDR tone mapping/)
    })

    it('buildSdrToneMapFilterChain constructs zscale + tonemap filter chain for Dolby Vision Profile 5', () => {
      const chain = buildSdrToneMapFilterChain({
        hdrType: 'dovi_p5',
        availableFilters: new Set(['zscale', 'tonemap']),
      })
      expect(chain).toContain(
        'setparams=color_primaries=bt2020:color_trc=smpte2084:colorspace=bt2020nc',
      )
      expect(chain).toContain('tin=smpte2084')
      expect(chain).toContain('tonemap=tonemap=hable')
      expect(chain).toContain('m=bt709')
    })

    it('buildSdrToneMapFilterChain throws error if zscale or tonemap is missing for Dolby Vision Profile 5', () => {
      expect(() =>
        buildSdrToneMapFilterChain({
          hdrType: 'dovi_p5',
          availableFilters: new Set(['tonemap']),
        }),
      ).toThrow(/zscale and tonemap filters are required for HDR tone mapping/)
    })

    const mockExecFileStdout = (mockOutput: string) => {
      mockExec((_file, _args, cb) => {
        cb(null, { stdout: mockOutput, stderr: '' })
      })
    }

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

      mockExecFileStdout(mockOutput)

      const info = await transcodeService.getVideoInfo('hdr-pq.mp4')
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

      mockExecFileStdout(mockOutput)

      const info = await transcodeService.getVideoInfo('hdr-hlg.mp4')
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

      mockExecFileStdout(mockOutput)

      const info = await transcodeService.getVideoInfo('10bit-sdr.mp4')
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

      mockExecFileStdout(mockOutput)

      const info = await transcodeService.getVideoInfo('dovi-p5.mp4')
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
              },
            ],
          },
        ],
      })
      /* eslint-enable @typescript-eslint/naming-convention */

      mockExecFileStdout(mockOutput)

      const info = await transcodeService.getVideoInfo('dovi-p8-sdr.mp4')
      expect(info.isHdr).toBe(false)
      expect(info.hdrType).toBe('sdr')
      expect(info.dvProfile).toBe(8)
    })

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

      mockExecFileStdout(mockOutput)

      const info = await transcodeService.getVideoInfo('vertical-display-matrix.mp4')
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

      mockExecFileStdout(mockOutput)

      const info = await transcodeService.getVideoInfo('vertical-tag.mp4')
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

      mockExecFileStdout(mockOutput)

      const info = await transcodeService.getVideoInfo('upside-down.mp4')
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

      mockExecFileStdout(mockOutput)

      const info = await transcodeService.getVideoInfo('cover-art-first.mp4')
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

      mockExecFileStdout(mockOutput)

      await expect(transcodeService.getVideoInfo('audio-with-cover.mp4')).rejects.toThrow(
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

    it('transcodeVideo uses explicit streamIndex and audioStreamIndex in mapping', async () => {
      let executedArgs: string[] = []
      mockExec((_file, args, callback) => {
        executedArgs = args
        callback(null, { stdout: '', stderr: '' })
      })

      await transcodeService.transcodeVideo({
        inputFile: 'input.mp4',
        outputFile: 'output.mp4',
        width: 1280,
        height: 720,
        hardwareAcceleration: 'off',
        streamIndex: 2,
        audioStreamIndex: 1,
      })

      const filterIdx = executedArgs.indexOf('-filter_complex')
      expect(filterIdx).toBeGreaterThan(-1)
      expect(executedArgs[filterIdx + 1]).toContain('[0:2]scale=')

      const mapIndices = executedArgs
        .map((arg, idx) => (arg === '-map' ? executedArgs[idx + 1] : null))
        .filter(Boolean)
      expect(mapIndices).toContain('0:1')
    })

    it('generatePoster uses explicit streamIndex in mapping', async () => {
      let executedArgs: string[] = []
      mockExec((_file, args, callback) => {
        executedArgs = args
        callback(null, { stdout: '', stderr: '' })
      })

      await transcodeService.generatePoster('input.mp4', 'poster.webp', { streamIndex: 3 })

      const mapIdx = executedArgs.indexOf('-map')
      expect(mapIdx).toBeGreaterThan(-1)
      expect(executedArgs[mapIdx + 1]).toBe('0:3')
    })

    it('transcodeVideo preserves HDR parameters and tags when hdr is true', async () => {
      let executedArgs: string[] = []
      mockExec((_file, args, cb) => {
        if (args.includes('-filters')) {
          cb(null, { stdout: ' ... zscale ... \n ... tonemap ... ', stderr: '' })
          return {}
        }
        if (args.includes('-encoders')) {
          cb(null, { stdout: ' V..... libx264 ', stderr: '' })
          return {}
        }
        executedArgs = args
        cb(null, { stdout: '', stderr: '' })
        return {}
      })

      const outputFile = path.join(tempDir, 'hdr_output.mp4')
      await transcodeService.transcodeVideo({
        inputFile: 'hdr_input.mp4',
        outputFile,
        width: 1920,
        height: 1080,
        hdr: true,
        sourceIsHdr: true,
        sourceHdrType: 'pq',
        sourceColorTransfer: 'smpte2084',
      })

      expect(executedArgs).toContain('-color_primaries')
      expect(executedArgs).toContain('bt2020')
      expect(executedArgs).toContain('-color_trc')
      expect(executedArgs).toContain('smpte2084')
      expect(executedArgs).toContain('-colorspace')
      expect(executedArgs).toContain('bt2020nc')
      expect(executedArgs).toContain('-x264-params')
      expect(executedArgs).toContain('colorprim=bt2020:transfer=smpte2084:colormatrix=bt2020nc')
    })

    it('tone maps HDR video to limited-range Rec.709 in both proxy formats', async () => {
      const commands: string[][] = []
      mockExec((_file, args, callback) => {
        commands.push(args)
        callback(null, { stdout: '', stderr: '' })
      })

      const params = {
        inputFile: 'hdr.mp4',
        width: 1280,
        height: 720,
        sourceIsHdr: true,
        sourceHdrType: 'pq' as const,
        toneMapToSdr: true,
      }
      await transcodeService.transcodeVideo({
        ...params,
        outputFile: path.join(tempDir, 'sdr.mp4'),
      })
      await transcodeService.transcodeHlsRendition({ ...params, outputDir: tempDir })

      expect(commands).toHaveLength(2)
      for (const args of commands) {
        const filter = args[args.indexOf('-filter_complex') + 1]
        expect(filter).toContain('tonemap=')
        expect(filter).toContain('out_range=limited')
        expect(args[args.indexOf('-pix_fmt') + 1]).toBe('yuv420p')
        expect(args[args.indexOf('-color_primaries') + 1]).toBe('bt709')
        expect(args[args.indexOf('-color_trc') + 1]).toBe('bt709')
        expect(args[args.indexOf('-colorspace') + 1]).toBe('bt709')
        expect(args).not.toContain('smpte2084')
      }
    })

    it('transcodeVideo transcodes Dolby Vision Profile 5 to HDR proxy without libplacebo', async () => {
      let executedArgs: string[] = []
      mockExec((_file, args, cb) => {
        if (args.includes('-filters')) {
          cb(null, { stdout: ' ... zscale ... \n ... tonemap ... ', stderr: '' })
          return {}
        }
        if (args.includes('-encoders')) {
          cb(null, { stdout: ' V..... libx264 ', stderr: '' })
          return {}
        }
        executedArgs = args
        cb(null, { stdout: '', stderr: '' })
        return {}
      })

      const outputFile = path.join(tempDir, 'dovi_p5_hdr.mp4')
      await transcodeService.transcodeVideo({
        inputFile: 'dovi_p5_input.mp4',
        outputFile,
        width: 1920,
        height: 1080,
        hdr: true,
        sourceIsHdr: true,
        sourceHdrType: 'dovi_p5',
      })

      const filterIdx = executedArgs.indexOf('-filter_complex')
      expect(filterIdx).toBeGreaterThan(-1)
      const filterComplex = executedArgs[filterIdx + 1]
      expect(filterComplex).not.toContain('libplacebo')
      expect(executedArgs).toContain('-color_primaries')
      expect(executedArgs).toContain('bt2020')
      expect(executedArgs).toContain('-color_trc')
      expect(executedArgs).toContain('smpte2084')
    })
  })
})
