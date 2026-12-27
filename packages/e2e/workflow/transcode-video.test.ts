import { assert } from 'vitest'
import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest'
import { prisma, AssetStatus, AssetType } from '@shumai/db'
import { setupTestDbHooks } from '@shumai/db/test'
import {
  DBOS,
  defineStep,
  getLocalTaskAbortSignal,
  workflowService,
  TaskQueueTranscode,
} from '@shumai/workflow-core'
import { initTranscodeWorkflows } from '@shumai/transcode'
import { s3Service } from '@shumai/core/src/s3/s3'
import { assetService } from '@shumai/core/src/asset/asset'
import { readHdr10Metadata } from '@shumai/core/src/transcode/video-proxy'
import { fileURLToPath } from 'url'
import * as path from 'path'
import * as fs from 'fs'
import * as os from 'os'
import { execFile } from 'child_process'
import { promisify } from 'util'

const execFileAsync = promisify(execFile)

// Use a real child and DBOS timer with a short deadline. The input is paced so
// even a fast encoder cannot finish before the deadline.
const children: ReturnType<typeof execFile>[] = []
const timedEncode = defineStep(
  async () => {
    const operation = execFileAsync(
      'ffmpeg',
      [
        '-loglevel',
        'error',
        '-re',
        '-f',
        'lavfi',
        '-i',
        'testsrc2=s=64x64:r=10:d=10',
        '-f',
        'null',
        '-',
      ],
      { signal: getLocalTaskAbortSignal(), killSignal: 'SIGKILL' },
    )
    children.push(operation.child)
    await operation
  },
  { name: 'timedEncode', timeoutMs: 500, retryOnTimeout: false },
)
const timeoutWorkflow = DBOS.registerWorkflow(async () => timedEncode(), {
  name: 'testVideoTimeout',
})

const currentDir = path.dirname(fileURLToPath(import.meta.url))
const fixturesDir = path.resolve(currentDir, '../fixtures')

async function sampleFirstFrameRgb(
  buffer: Buffer,
  ext: string = 'mp4',
): Promise<{ r: number; g: number; b: number }> {
  const tmpFile = path.join(
    os.tmpdir(),
    `sample-${Date.now()}-${Math.random().toString(36).slice(2)}.${ext}`,
  )
  try {
    fs.writeFileSync(tmpFile, buffer)
    const proc = await execFileAsync(
      'ffmpeg',
      [
        '-y',
        '-i',
        tmpFile,
        '-vframes',
        '1',
        '-s',
        '1x1',
        '-f',
        'rawvideo',
        '-pix_fmt',
        'rgb24',
        'pipe:1',
      ],
      { encoding: 'buffer' },
    )
    return {
      r: proc.stdout[0],
      g: proc.stdout[1],
      b: proc.stdout[2],
    }
  } finally {
    if (fs.existsSync(tmpFile)) {
      fs.unlinkSync(tmpFile)
    }
  }
}

describe('Workflow E2E - transcodeVideoWorkflow', () => {
  setupTestDbHooks()

  beforeAll(async () => {
    process.env.S3_BUCKET = 'shumai-e2e-test-bucket-transcode'
    initTranscodeWorkflows()
    await workflowService.startWorkers(TaskQueueTranscode)
  })

  afterAll(async () => {
    await workflowService.shutdownWorkers()
    workflowService.close()
    vi.restoreAllMocks()
    try {
      console.log('Cleaning up local E2E storage files...')
      await s3Service.deletePrefix('shumai-e2e-test-bucket-transcode', '')
    } catch (err) {
      console.error('Failed to clean up E2E storage folder:', err)
    }
  })

  it('terminates FFmpeg on the first DBOS timeout without retrying', async () => {
    try {
      await expect(timeoutWorkflow()).rejects.toThrow(/timed out/)
      expect(children).toHaveLength(1)
      await expect.poll(() => children[0].signalCode).toBe('SIGKILL')
    } finally {
      for (const child of children.splice(0)) {
        if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL')
      }
    }
  })

  it.each([
    { name: 'avc', hevc: false, fast: true, enabled: true, reuse: true },
    { name: 'dual', hevc: true, fast: true, enabled: true, reuse: true },
    { name: 'no-fast-start', hevc: false, fast: false, enabled: true, reuse: false },
    { name: 'disabled', hevc: false, fast: true, enabled: false, reuse: false },
  ])('handles original MP4 reuse for $name', async ({ name, hevc, fast, enabled, reuse }) => {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'e2e-reuse-'))
    const bucket = process.env.S3_BUCKET!
    const key = `reuse/${name}/source.mp4`
    const file = path.join(directory, 'source.mp4')
    try {
      await execFileAsync('ffmpeg', [
        '-v',
        'error',
        '-f',
        'lavfi',
        '-i',
        'testsrc2=s=1280x720:r=25:d=1',
        '-f',
        'lavfi',
        '-i',
        'sine=d=1',
        '-c:a',
        'aac',
        '-preset',
        'ultrafast',
        ...(hevc
          ? [
              '-c:v',
              'libx265',
              '-pix_fmt',
              'yuv420p10le',
              '-tag:v',
              'hvc1',
              '-x265-params',
              'pools=1:log-level=error',
            ]
          : ['-c:v', 'libx264', '-bf', '2']),
        '-color_primaries',
        'bt709',
        '-color_trc',
        'bt709',
        '-colorspace',
        'bt709',
        '-timecode',
        '01:00:00:00',
        ...(fast ? ['-movflags', '+faststart'] : []),
        file,
      ])
      const bytes = fs.readFileSync(file)
      await s3Service.putObject(bucket, key, bytes, bytes.length, 'video/mp4')
      const team = await prisma.team.create({ data: { name: 'Reuse' } })
      const project = await prisma.project.create({ data: { name: 'MP4', teamId: team.id } })
      const asset = await prisma.asset.create({
        data: {
          name: 'source.mp4',
          type: 'file',
          status: 'uploaded',
          mediaType: 'video/mp4',
          project: { connect: { id: project.id } },
          storageKey: { create: { key } },
        },
      })
      const task = await prisma.workflowTask.create({
        data: {
          type: 'transcode_video',
          status: 'pending',
          assetId: asset.id,
          projectId: project.id,
          teamId: team.id,
          payload: {
            projectId: project.id,
            transcode: {
              reuseOriginalVideo: enabled,
              videoStrategy: 'multi',
              videoResolutions: ['480p', '720p'],
              videoProxyMode: hevc ? 'h264_hevc' : 'h264',
              poster: true,
              sprite: true,
              hlsEnabled: name === 'avc',
              hlsResolutions: ['720p'],
            },
          },
        },
      })
      await workflowService.executeWait(task, 45000)
      const { media, status } = await prisma.asset.findUniqueOrThrow({ where: { id: asset.id } })
      expect(status).toBe('processed')
      assert(media)
      expect(media.poster?.key).toBeTruthy()
      expect(media.sprite?.key).toBeTruthy()
      expect(media.videoPreview?.key).toContain('-180p.mp4')
      expect(media.metadata?.startTimecode).toBe('01:00:00:00')
      expect(media.videoTranscodes).toHaveLength(hevc ? 4 : 2)
      if (name === 'avc') expect(media.hls?.key).toBeTruthy()
      const target = media.videoTranscodes.find(
        (t) => t.resolution === '720p' && t.codec === (hevc ? 'hevc' : 'h264'),
      )
      assert(target)
      const proxyKey = key.replace('.mp4', hevc ? '-720p-hevc.mp4' : '-720p.mp4')
      expect(target.key).toBe(reuse ? key : proxyKey)
      expect(target.codecString).toMatch(hevc ? /^hvc1\./ : /^avc1\./)
      if (reuse) {
        expect(target.size).toBe(bytes.length)
        await expect(s3Service.headObject(bucket, proxyKey)).rejects.toThrow('NoSuchKey')
      }
      for (const other of media.videoTranscodes.filter((t) => t !== target)) {
        expect(other.key).toBeTruthy()
        expect(other.key).not.toBe(key)
      }
      expect((await s3Service.getObject(bucket, key)).buffer.equals(bytes)).toBe(true)
    } finally {
      fs.rmSync(directory, { recursive: true, force: true })
    }
  })

  it.each([
    {
      source: 'sdr8',
      mode: 'hevc',
      hls: true,
      hardwareAcceleration: undefined,
      expected: ['h264'],
    },
    {
      source: 'sdr10',
      mode: 'h264_hevc',
      hls: false,
      hardwareAcceleration: undefined,
      expected: ['h264', 'hevc'],
    },
    { source: 'pq', mode: 'h264', hls: true, hardwareAcceleration: undefined, expected: ['h264'] },
    {
      source: 'pq',
      mode: 'h264_hevc',
      hls: true,
      hardwareAcceleration: undefined,
      expected: ['h264', 'hevc'],
    },
    { source: 'hlg', mode: 'hevc', hls: true, hardwareAcceleration: undefined, expected: ['hevc'] },
    {
      source: 'pq',
      mode: 'hevc',
      hls: true,
      hardwareAcceleration: 'auto' as const,
      expected: ['hevc'],
    },
  ] as const)(
    'encodes $source with proxy mode $mode, HLS $hls, hwaccel $hardwareAcceleration',
    async ({ source, mode, hls, hardwareAcceleration, expected }) => {
      const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'e2e-main10-'))
      const bucket = process.env.S3_BUCKET!
      const key = `proxy-modes/${source}-${mode}${hardwareAcceleration ? `-${hardwareAcceleration}` : ''}/source.mp4`
      const hdr = source === 'pq' || source === 'hlg'
      const transfer = source === 'pq' ? 'smpte2084' : source === 'hlg' ? 'bt2020-10' : 'bt709'
      const colors = [
        '-color_primaries',
        hdr ? 'bt2020' : 'bt709',
        '-color_trc',
        transfer,
        '-colorspace',
        hdr ? 'bt2020nc' : 'bt709',
      ]
      const sourceFile = path.join(directory, 'source.mp4')

      try {
        await execFileAsync('ffmpeg', [
          '-hide_banner',
          '-loglevel',
          'error',
          '-f',
          'lavfi',
          '-i',
          'testsrc2=s=320x180:r=25:d=1',
          '-vf',
          [
            'setparams=range=limited',
            `color_primaries=${hdr ? 'bt2020' : 'bt709'}`,
            `color_trc=${transfer}`,
            `colorspace=${hdr ? 'bt2020nc' : 'bt709'}`,
          ].join(':'),
          '-pix_fmt',
          source === 'sdr8' ? 'yuv420p' : 'yuv420p10le',
          '-c:v',
          source === 'sdr8' ? 'libx264' : 'libx265',
          ...(source === 'sdr8'
            ? []
            : [
                '-tag:v',
                'hvc1',
                '-x265-params',
                [
                  'pools=1',
                  'log-level=error',
                  ...(source === 'pq'
                    ? [
                        'master-display=G(13250,34500)B(7500,3000)R(34000,16000)WP(15635,16450)L(10000000,50)',
                        'max-cll=1000,400',
                      ]
                    : []),
                  ...(source === 'hlg' ? ['atc-sei=18'] : []),
                ].join(':'),
              ]),
          ...colors,
          '-movflags',
          '+write_colr',
          sourceFile,
        ])
        const sourceBuffer = fs.readFileSync(sourceFile)
        await s3Service.putObject(bucket, key, sourceBuffer, sourceBuffer.length, 'video/mp4')

        const team = await prisma.team.create({ data: { name: 'Proxy Mode Test' } })
        const project = await prisma.project.create({
          data: { name: 'Proxy Modes', teamId: team.id },
        })
        const storageKey = await prisma.storageKey.create({ data: { key } })
        const asset = await prisma.asset.create({
          data: {
            name: 'source.mp4',
            type: 'file',
            status: 'uploaded',
            mediaType: 'video/mp4',
            projectId: project.id,
            storageKeyId: storageKey.id,
          },
        })
        const createTask = (videoProxyMode: typeof mode = mode, hlsEnabled: boolean = hls) =>
          prisma.workflowTask.create({
            data: {
              type: 'transcode_video',
              status: 'pending',
              assetId: asset.id,
              projectId: project.id,
              teamId: team.id,
              payload: {
                projectId: project.id,
                transcode: {
                  videoProxyMode,
                  hlsEnabled,
                  hlsResolutions: ['480p'],
                  h264HardwareAcceleration: 'off',
                  hevcHardwareAcceleration: hardwareAcceleration ?? 'off',
                },
              },
            },
          })
        let completedKey: string | undefined
        let completedTag: string | undefined
        if (source === 'sdr10') {
          // Start with a completed HLS stream, then lose a segment before the retry.
          await workflowService.executeWait(await createTask('h264', true), 45000)
          const segment = path.posix.join(path.posix.dirname(key), 'hls/480p/segment_000.m4s')
          expect(await s3Service.deleteObject(bucket, segment)).toBe(1)
          // A corrupt HEVC object forces a real ffprobe failure after H.264 succeeds.
          const broken = key.replace('source.mp4', 'source-480p-hevc.mp4')
          await s3Service.putObject(bucket, broken, Buffer.from('bad'), 3, 'video/mp4')
          const first = await createTask(mode, true)
          await expect(workflowService.executeWait(first, 45000)).rejects.toThrow(
            /ffprobe|transcoding failed/i,
          )
          // The task fails before the workflow finishes updating the asset.
          await expect
            .poll(async () => (await DBOS.getWorkflowStatus(first.id))?.status)
            .toBe('ERROR')
          const failed = await prisma.asset.findUniqueOrThrow({ where: { id: asset.id } })
          expect(failed.status).toBe('failed')
          expect(failed.media?.isHls).toBeFalsy()
          expect(failed.media?.hls).toBeUndefined()
          expect(failed.media?.videoTranscodes.map((item) => item.codec)).toEqual(['h264'])
          completedKey = failed.media?.videoTranscodes[0].key
          assert(completedKey)
          completedTag = (await s3Service.headObject(bucket, completedKey)).eTag
          const info = await s3Service.getObject(
            bucket,
            path.posix.join(path.posix.dirname(key), 'info.json'),
          )
          const manifest = JSON.parse(info.buffer.toString())
          expect(manifest.videoTranscodes).toEqual(failed.media?.videoTranscodes)
          expect(manifest.hls).toBeUndefined()
          await s3Service.deleteObject(bucket, broken)

          // Replay from the failed encode with the original workflow ID and checkpoints.
          const steps = await DBOS.listWorkflowSteps(first.id)
          const encode = steps?.find((step) => step.name === 'transcodeVideoActivity' && step.error)
          assert(encode)
          const saved = steps?.findLast(
            (step) =>
              step.name === 'updateAssetMediaActivity' && step.functionID < encode.functionID,
          )
          assert(saved?.completedAtEpochMs)
          const replay = await DBOS.rewindWorkflow(first.id, {
            startStep: encode.functionID,
            queueName: TaskQueueTranscode,
          })
          await replay.getResult()
          const replayed = await DBOS.listWorkflowSteps(first.id)
          expect(
            replayed?.find((step) => step.functionID === saved.functionID)?.completedAtEpochMs,
          ).toBe(saved.completedAtEpochMs)
          const recovered = await prisma.asset.findUniqueOrThrow({ where: { id: asset.id } })
          expect(recovered.media?.videoTranscodes.map((item) => item.codec)).toEqual(expected)
          expect(recovered.status).toBe('processed')
        }
        expect((await workflowService.executeWait(await createTask(), 45000)).status).toBe(
          'completed',
        )
        if (completedKey)
          expect((await s3Service.headObject(bucket, completedKey)).eTag).toBe(completedTag)
        if (source === 'sdr8') {
          const segment = path.posix.join(path.posix.dirname(key), 'hls/480p/segment_000.m4s')
          const tag = (await s3Service.headObject(bucket, segment)).eTag
          expect((await workflowService.executeWait(await createTask(), 45000)).status).toBe(
            'completed',
          )
          expect((await s3Service.headObject(bucket, segment)).eTag).toBe(tag)
          await s3Service.deleteObject(bucket, segment)
          expect((await workflowService.executeWait(await createTask(), 45000)).status).toBe(
            'completed',
          )
          expect((await s3Service.headObject(bucket, segment)).size).toBeGreaterThan(0)
        }
        const media = (await prisma.asset.findUniqueOrThrow({ where: { id: asset.id } })).media!
        expect(media.videoTranscodes.map(({ codec }) => codec)).toEqual(expected)
        expect(media.videoPreview?.codec).toBe(expected[0])
        expect(media.metadata?.pixelFormat).toBe(source === 'sdr8' ? 'yuv420p' : 'yuv420p10le')

        const expectedPqHdr10 = {
          masterDisplay: 'G(13250,34500)B(7500,3000)R(34000,16000)WP(15635,16450)L(10000000,50)',
          maxCll: '1000,400',
        }
        const probeVideoStream = async (file: string) => {
          const { stdout } = await execFileAsync('ffprobe', [
            '-v',
            'error',
            '-select_streams',
            'v:0',
            '-show_streams',
            '-of',
            'json',
            file,
          ])
          return JSON.parse(stdout).streams[0] as Record<string, unknown>
        }

        for (const proxy of media.videoTranscodes) {
          expect(proxy.key).toBeDefined()
          const output = path.join(directory, `${proxy.codec}.mp4`)
          await s3Service.downloadToFile(bucket, proxy.key!, output)
          const stream = await probeVideoStream(output)
          const main10 = proxy.codec === 'hevc'
          const expectedPrimaries = main10 && hdr ? 'bt2020' : 'bt709'
          const expectedTransfer =
            main10 && hdr ? (source === 'hlg' ? 'arib-std-b67' : 'smpte2084') : 'bt709'
          const expectedSpace = main10 && hdr ? 'bt2020nc' : 'bt709'
          /* eslint-disable @typescript-eslint/naming-convention -- FFprobe JSON field names. */
          expect(stream).toMatchObject({
            codec_name: proxy.codec,
            codec_tag_string: main10 ? 'hvc1' : 'avc1',
            pix_fmt: main10 ? 'yuv420p10le' : 'yuv420p',
            color_primaries: expectedPrimaries,
            color_transfer: expectedTransfer,
            color_space: expectedSpace,
          })
          /* eslint-enable @typescript-eslint/naming-convention */
          expect(proxy.size).toBe(fs.statSync(output).size)
          expect(proxy.bitrate).toBeGreaterThan(0)
          expect(proxy.codecString).toMatch(main10 ? /^hvc1\./ : /^avc1\./)
          expect(proxy.bitDepth).toBe(main10 ? 10 : 8)
          expect(proxy.pixelFormat).toBe(stream.pix_fmt)
          expect(proxy.colorPrimaries).toBe(expectedPrimaries)
          expect(proxy.colorTransfer).toBe(expectedTransfer)
          expect(proxy.colorSpace).toBe(expectedSpace)
          if (typeof stream.color_range === 'string' && stream.color_range !== 'unknown') {
            expect(proxy.colorRange).toBe(stream.color_range.toLowerCase())
          }
          if (!main10 && hdr) expect(stream.color_range).toBe('tv')
          if (main10 && source === 'pq') {
            const sideData = Array.isArray(stream.side_data_list)
              ? (stream.side_data_list as Record<string, unknown>[])
              : []
            expect(readHdr10Metadata(sideData)).toEqual(expectedPqHdr10)
          }
        }

        if (hls) {
          const defaultPlaylist = await assetService.getHlsMasterPlaylist({ assetId: asset.id })
          expect(defaultPlaylist).toContain(
            expected[0] === 'hevc' ? 'CODECS="hvc1.' : 'CODECS="avc1.',
          )
          if (source === 'hlg') expect(defaultPlaylist).toContain('VIDEO-RANGE=HLG')
          if (source === 'pq' && expected[0] === 'hevc') {
            expect(defaultPlaylist).toContain('VIDEO-RANGE=PQ')
            const hlsBaseDir = path.posix.dirname(media.hls!.key)
            const [initObj, segObj] = await Promise.all([
              s3Service.getObject(bucket, path.posix.join(hlsBaseDir, '480p', 'init.mp4')),
              s3Service.getObject(bucket, path.posix.join(hlsBaseDir, '480p', 'segment_000.m4s')),
            ])
            const hlsMediaFile = path.join(directory, 'hls-480p.mp4')
            fs.writeFileSync(hlsMediaFile, Buffer.concat([initObj.buffer, segObj.buffer]))
            const hlsStream = await probeVideoStream(hlsMediaFile)
            /* eslint-disable @typescript-eslint/naming-convention -- FFprobe JSON field names. */
            expect(hlsStream).toMatchObject({
              codec_name: 'hevc',
              codec_tag_string: 'hvc1',
              pix_fmt: 'yuv420p10le',
              color_primaries: 'bt2020',
              color_transfer: 'smpte2084',
              color_space: 'bt2020nc',
            })
            /* eslint-enable @typescript-eslint/naming-convention */
            const hlsSideData = Array.isArray(hlsStream.side_data_list)
              ? (hlsStream.side_data_list as Record<string, unknown>[])
              : []
            expect(readHdr10Metadata(hlsSideData)).toEqual(expectedPqHdr10)
            expect(media.hls?.resolutions[0]).toMatchObject({
              resolution: '480p',
              codec: 'hevc',
              bitDepth: 10,
              pixelFormat: hlsStream.pix_fmt,
              colorPrimaries: 'bt2020',
              colorTransfer: 'smpte2084',
              colorSpace: 'bt2020nc',
            })
            expect(media.hls?.resolutions[0]?.size).toBeGreaterThan(0)
          }
          if (source === 'pq' && mode === 'h264_hevc') {
            const playlist = await assetService.getHlsMasterPlaylist({
              assetId: asset.id,
              codec: 'hevc',
            })
            expect(playlist).toContain('VIDEO-RANGE=PQ')
            expect(playlist).toContain('480p/index.m3u8?codec=hevc')
            const alternate = media.hevcHls!
            const key = path.posix.join(path.posix.dirname(alternate.key), '480p', 'init.mp4')
            const init = (await s3Service.getObject(bucket, key)).buffer
            const offset = init.indexOf('hvcC')
            expect(offset).toBeGreaterThan(4)
            const configuration = init.subarray(
              offset + 4,
              offset - 4 + init.readUInt32BE(offset - 4),
            )
            expect(configuration.includes(Buffer.from('900403e80190', 'hex'))).toBe(true)
            expect(configuration.includes(Buffer.from('891833c286c4', 'hex'))).toBe(true)

            const config = await prisma.watermarkConfig.create({
              data: {
                hash: `hevc-watermark-${asset.id}`,
                config: {
                  blocks: [
                    {
                      id: 'review',
                      type: 'text',
                      x: 0.5,
                      y: 0.5,
                      opacity: 0.5,
                      rotation: 0,
                      text: 'Review copy',
                      size: 0.2,
                      color: '#ffffff',
                    },
                  ],
                },
              },
            })
            const watermarkTask = await prisma.workflowTask.create({
              data: {
                type: 'transcode_watermark',
                status: 'pending',
                assetId: asset.id,
                projectId: project.id,
                teamId: team.id,
                payload: { projectId: project.id, watermark: { watermarkConfigId: config.id } },
              },
            })
            expect((await workflowService.executeWait(watermarkTask, 15000)).status).toBe(
              'completed',
            )
            const watermarked = await prisma.watermarkFile.findFirstOrThrow({
              where: { assetId: asset.id, watermarkConfigId: config.id },
            })
            expect(watermarked.media?.videoTranscodes.map(({ codec }) => codec)).toEqual(expected)
            const watermarkedMaster = await assetService.getHlsMasterPlaylist({
              assetId: asset.id,
              watermarkConfigId: config.id,
              codec: 'hevc',
            })
            expect(watermarkedMaster).toContain('CODECS="hvc1.')
            expect(watermarkedMaster).toContain('VIDEO-RANGE=PQ')
            expect(watermarked.media?.hevcHls?.key).toContain('hls-watermark-')
          }
        } else {
          expect(media.hls).toBeUndefined()
          expect(media.hevcHls).toBeUndefined()
        }
      } finally {
        fs.rmSync(directory, { recursive: true, force: true })
      }
    },
    55000,
  )

  it.each([
    {
      name: 'Dolby Vision Profile 8.1 (PQ) with missing VUI transfer',
      dvProfile: 8,
      compatId: 1,
      omitTransferTag: true,
      expectedHdrType: 'pq' as const,
      expectedCodecs: ['h264', 'hevc'] as const,
      expectedHevcTransfer: 'smpte2084',
      expectedVideoRange: 'PQ',
    },
    {
      name: 'Dolby Vision Profile 8.4 (HLG)',
      dvProfile: 8,
      compatId: 4,
      omitTransferTag: false,
      expectedHdrType: 'hlg' as const,
      expectedCodecs: ['h264', 'hevc'] as const,
      expectedHevcTransfer: 'arib-std-b67',
      expectedVideoRange: 'HLG',
    },
    {
      name: 'Dolby Vision Profile 5 (IPTPQc2)',
      dvProfile: 5,
      compatId: 0,
      omitTransferTag: false,
      expectedHdrType: 'dovi_p5' as const,
      expectedCodecs: ['h264'] as const,
      expectedHevcTransfer: undefined,
      expectedVideoRange: undefined,
    },
  ])(
    'transcodes synthetic $name end-to-end with real FFmpeg',
    async ({
      dvProfile,
      compatId,
      omitTransferTag,
      expectedHdrType,
      expectedCodecs,
      expectedHevcTransfer,
      expectedVideoRange,
    }) => {
      const buildDvvcBox = (profile: number, blCompatId: number): Buffer => {
        const buf = Buffer.alloc(32)
        buf.writeUInt32BE(32, 0)
        buf.write('dvvC', 4, 'ascii')
        buf[8] = 1
        buf[9] = 0
        const packed = ((profile & 0x7f) << 9) | ((3 & 0x3f) << 3) | (1 << 2) | (0 << 1) | 1
        buf.writeUInt16BE(packed, 10)
        buf[12] = (blCompatId & 0x0f) << 4
        return buf
      }

      const injectBoxIntoHvc1 = (mp4: Buffer, child: Buffer): Buffer => {
        const containers = new Set(['moov', 'trak', 'mdia', 'minf', 'stbl'])
        const walk = (start: number, end: number): Buffer => {
          const chunks: Buffer[] = []
          let pos = start
          while (pos + 8 <= end) {
            const size = mp4.readUInt32BE(pos)
            const type = mp4.toString('ascii', pos + 4, pos + 8)
            const boxEnd = pos + size
            if (containers.has(type)) {
              const inner = walk(pos + 8, boxEnd)
              const hdr = Buffer.alloc(8)
              hdr.writeUInt32BE(8 + inner.length, 0)
              hdr.write(type, 4, 'ascii')
              chunks.push(hdr, inner)
            } else if (type === 'stsd') {
              const inner = walk(pos + 16, boxEnd)
              const hdr = Buffer.from(mp4.subarray(pos, pos + 16))
              hdr.writeUInt32BE(16 + inner.length, 0)
              chunks.push(hdr, inner)
            } else if (type === 'hvc1') {
              const updated = Buffer.concat([mp4.subarray(pos, boxEnd), child])
              updated.writeUInt32BE(updated.length, 0)
              chunks.push(updated)
            } else {
              chunks.push(mp4.subarray(pos, boxEnd))
            }
            pos = boxEnd
          }
          return Buffer.concat(chunks)
        }
        return walk(0, mp4.length)
      }

      const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'e2e-dovi-'))
      const bucket = process.env.S3_BUCKET!
      const key = `proxy-modes/dovi-p${dvProfile}-c${compatId}/source.mp4`
      const baseFile = path.join(directory, 'base.mp4')
      const sourceFile = path.join(directory, 'source.mp4')

      try {
        const isHlg = expectedHdrType === 'hlg'
        const x265Params = [
          'pools=1',
          'log-level=error',
          ...(expectedHdrType === 'pq'
            ? [
                'master-display=G(13250,34500)B(7500,3000)R(34000,16000)WP(15635,16450)L(10000000,50)',
                'max-cll=1000,400',
              ]
            : []),
          ...(isHlg ? ['atc-sei=18'] : []),
        ].join(':')

        await execFileAsync('ffmpeg', [
          '-hide_banner',
          '-loglevel',
          'error',
          '-f',
          'lavfi',
          '-i',
          'testsrc2=s=320x180:r=25:d=0.5',
          ...(omitTransferTag
            ? []
            : [
                '-vf',
                `setparams=range=limited:color_primaries=bt2020:color_trc=${isHlg ? 'bt2020-10' : 'smpte2084'}:colorspace=bt2020nc`,
                '-color_primaries',
                'bt2020',
                '-color_trc',
                isHlg ? 'bt2020-10' : 'smpte2084',
                '-colorspace',
                'bt2020nc',
              ]),
          '-pix_fmt',
          'yuv420p10le',
          '-c:v',
          'libx265',
          '-tag:v',
          'hvc1',
          '-x265-params',
          x265Params,
          ...(omitTransferTag ? [] : ['-movflags', '+write_colr']),
          baseFile,
        ])

        const doviBuffer = injectBoxIntoHvc1(
          fs.readFileSync(baseFile),
          buildDvvcBox(dvProfile, compatId),
        )
        fs.writeFileSync(sourceFile, doviBuffer)
        await s3Service.putObject(bucket, key, doviBuffer, doviBuffer.length, 'video/mp4')

        const team = await prisma.team.create({ data: { name: 'DOVI Proxy Test' } })
        const project = await prisma.project.create({
          data: { name: 'DOVI Proxies', teamId: team.id },
        })
        const storageKey = await prisma.storageKey.create({ data: { key } })
        const asset = await prisma.asset.create({
          data: {
            name: 'source.mp4',
            type: 'file',
            status: 'uploaded',
            mediaType: 'video/mp4',
            projectId: project.id,
            storageKeyId: storageKey.id,
          },
        })

        const task = await prisma.workflowTask.create({
          data: {
            type: 'transcode_video',
            status: 'pending',
            assetId: asset.id,
            projectId: project.id,
            teamId: team.id,
            payload: {
              projectId: project.id,
              transcode: {
                videoProxyMode: 'h264_hevc',
                hlsEnabled: true,
                hlsResolutions: ['480p'],
                h264HardwareAcceleration: 'off',
                hevcHardwareAcceleration: 'off',
              },
            },
          },
        })

        expect((await workflowService.executeWait(task, 45000)).status).toBe('completed')

        const media = (await prisma.asset.findUniqueOrThrow({ where: { id: asset.id } })).media!
        expect(media.metadata?.dvProfile).toBe(dvProfile)
        expect(media.metadata?.dvCompatibilityId).toBe(compatId)
        expect(media.metadata?.hdrType).toBe(expectedHdrType)
        expect(media.videoTranscodes.map(({ codec }) => codec)).toEqual(expectedCodecs)

        const probeVideoStream = async (file: string) => {
          const { stdout } = await execFileAsync('ffprobe', [
            '-v',
            'error',
            '-select_streams',
            'v:0',
            '-show_streams',
            '-of',
            'json',
            file,
          ])
          return JSON.parse(stdout).streams[0] as Record<string, unknown>
        }

        const hasDoviSideData = (stream: Record<string, unknown>) =>
          Array.isArray(stream.side_data_list) &&
          (stream.side_data_list as Record<string, unknown>[]).some((entry) =>
            String(entry.side_data_type ?? '')
              .toLowerCase()
              .includes('dovi'),
          )

        if (expectedHevcTransfer && expectedVideoRange) {
          const hevcProxy = media.videoTranscodes.find(({ codec }) => codec === 'hevc')
          assert(hevcProxy?.key)
          const hevcFile = path.join(directory, 'out-hevc.mp4')
          await s3Service.downloadToFile(bucket, hevcProxy.key, hevcFile)
          const hevcStream = await probeVideoStream(hevcFile)
          /* eslint-disable @typescript-eslint/naming-convention -- FFprobe JSON field names. */
          expect(hevcStream).toMatchObject({
            codec_name: 'hevc',
            codec_tag_string: 'hvc1',
            pix_fmt: 'yuv420p10le',
            color_primaries: 'bt2020',
            color_transfer: expectedHevcTransfer,
            color_space: 'bt2020nc',
          })
          /* eslint-enable @typescript-eslint/naming-convention */
          expect(hasDoviSideData(hevcStream)).toBe(false)

          expect(media.hevcHls?.key).toBeDefined()
          const hevcPlaylist = await assetService.getHlsMasterPlaylist({
            assetId: asset.id,
            codec: 'hevc',
          })
          expect(hevcPlaylist).toContain('CODECS="hvc1.')
          expect(hevcPlaylist).toContain(`VIDEO-RANGE=${expectedVideoRange}`)

          const hlsBaseDir = path.posix.dirname(media.hevcHls!.key)
          const [initObj, segObj] = await Promise.all([
            s3Service.getObject(bucket, path.posix.join(hlsBaseDir, '480p', 'init.mp4')),
            s3Service.getObject(bucket, path.posix.join(hlsBaseDir, '480p', 'segment_000.m4s')),
          ])
          const hlsFile = path.join(directory, 'out-hevc-hls.mp4')
          fs.writeFileSync(hlsFile, Buffer.concat([initObj.buffer, segObj.buffer]))
          const hlsStream = await probeVideoStream(hlsFile)
          /* eslint-disable @typescript-eslint/naming-convention -- FFprobe JSON field names. */
          expect(hlsStream).toMatchObject({
            codec_name: 'hevc',
            codec_tag_string: 'hvc1',
            pix_fmt: 'yuv420p10le',
            color_primaries: 'bt2020',
            color_transfer: expectedHevcTransfer,
            color_space: 'bt2020nc',
          })
          /* eslint-enable @typescript-eslint/naming-convention */
          expect(hasDoviSideData(hlsStream)).toBe(false)
        } else {
          expect(media.hevcHls).toBeUndefined()
        }
      } finally {
        fs.rmSync(directory, { recursive: true, force: true })
      }
    },
    55000,
  )

  it('should run transcodeMedia workflow for a video asset successfully', async () => {
    // 1. Seed Database
    const team = await prisma.team.create({
      data: { name: 'E2E Video Transcode Team' },
    })

    const project = await prisma.project.create({
      data: { name: 'E2E Video Transcode Project', teamId: team.id },
    })

    const storageKey = await prisma.storageKey.create({
      data: {
        key: 'projects/e2e/video-trans.mp4',
      },
    })

    const asset = await prisma.asset.create({
      data: {
        name: 'video-trans.mp4',
        type: 'file',
        status: 'uploaded',
        mediaType: 'video/mp4',
        projectId: project.id,
        storageKeyId: storageKey.id,
      },
    })

    // 2. Seed S3 Storage from Fixture
    const mp4Path = path.join(fixturesDir, 'small.mp4')
    const mp4Buffer = fs.readFileSync(mp4Path)
    await s3Service.putObject(
      'shumai-e2e-test-bucket-transcode',
      'projects/e2e/video-trans.mp4',
      mp4Buffer,
      mp4Buffer.length,
      'video/mp4',
    )

    // 3. Create Workflow Task
    const task = await prisma.workflowTask.create({
      data: {
        type: 'transcode_video',
        status: 'pending',
        assetId: asset.id,
        projectId: project.id,
        teamId: team.id,
        payload: {
          projectId: project.id,
          transcode: {
            videoStrategy: 'best_match',
            thumbnail: false,
            poster: true,
            sprite: true,
          },
        },
      },
    })

    // 4. Wait for workflow to complete
    console.log(
      `Submitted E2E Video Transcode Workflow Task. ID: ${task.id}. Awaiting completion...`,
    )
    const completedTask = await workflowService.executeWait(task, 45000)

    // 5. Verification
    expect(completedTask.status).toBe('completed')

    // Verify Asset status is updated to processed
    const updatedAsset = await prisma.asset.findUnique({
      where: { id: asset.id },
    })
    expect(updatedAsset?.status).toBe(AssetStatus.processed)

    // Verify media info contains videoTranscodes, poster, sprite, and duration details
    const mediaInfo = updatedAsset?.media
    assert.isDefined(mediaInfo)
    assert.isNotNull(mediaInfo)
    expect(mediaInfo).toBeDefined()
    expect(mediaInfo.proxyType).toBe('video')
    expect(mediaInfo.duration).toBeCloseTo(1.0, 1)
    expect(mediaInfo.videoTranscodes).toBeDefined()
    expect(mediaInfo.videoTranscodes.length).toBeGreaterThan(0)
    assert.isDefined(mediaInfo.videoTranscodes[0].key)
    assert.isDefined(mediaInfo.poster)
    assert.isDefined(mediaInfo.sprite)
  }, 50000)

  it('should run transcodeMedia workflow for an audio asset successfully', async () => {
    // 1. Seed Database
    const team = await prisma.team.create({
      data: { name: 'E2E Audio Transcode Team' },
    })

    const project = await prisma.project.create({
      data: { name: 'E2E Audio Transcode Project', teamId: team.id },
    })

    const storageKey = await prisma.storageKey.create({
      data: {
        key: 'projects/e2e/audio-trans.wav',
      },
    })

    const asset = await prisma.asset.create({
      data: {
        name: 'audio-trans.wav',
        type: 'file',
        status: 'uploaded',
        mediaType: 'audio/wav',
        projectId: project.id,
        storageKeyId: storageKey.id,
      },
    })

    // 2. Seed S3 Storage from Fixture
    const wavPath = path.join(fixturesDir, 'small.wav')
    const wavBuffer = fs.readFileSync(wavPath)
    await s3Service.putObject(
      'shumai-e2e-test-bucket-transcode',
      'projects/e2e/audio-trans.wav',
      wavBuffer,
      wavBuffer.length,
      'audio/wav',
    )

    // 3. Create Workflow Task
    const task = await prisma.workflowTask.create({
      data: {
        type: 'transcode_video',
        status: 'pending',
        assetId: asset.id,
        projectId: project.id,
        teamId: team.id,
        payload: {
          projectId: project.id,
          transcode: {},
        },
      },
    })

    // 4. Wait for workflow to complete
    console.log(
      `Submitted E2E Audio Transcode Workflow Task. ID: ${task.id}. Awaiting completion...`,
    )
    const completedTask = await workflowService.executeWait(task, 45000)

    // 5. Verification
    expect(completedTask.status).toBe('completed')

    const updatedAsset = await prisma.asset.findUnique({
      where: { id: asset.id },
    })
    expect(updatedAsset?.status).toBe(AssetStatus.processed)

    const mediaInfo = updatedAsset?.media
    assert.isDefined(mediaInfo)
    assert.isNotNull(mediaInfo)
    expect(mediaInfo).toBeDefined()
    expect(mediaInfo.proxyType).toBe('audio')
    expect(mediaInfo.videoTranscodes).toBeDefined()
    expect(mediaInfo.videoTranscodes.length).toBeGreaterThan(0)
    assert.isDefined(mediaInfo.videoTranscodes[0].key)
    // Audio proxy key should end with -audio-proxy.mp4
    expect(mediaInfo.videoTranscodes[0].key).toContain('-audio-proxy.mp4')
  }, 50000)

  it('should run transcodeMedia workflow with HLS enabled and serve playlists for version stacks and symlinks', async () => {
    // 1. Seed Database
    const team = await prisma.team.create({
      data: {
        name: 'E2E HLS Video Transcode Team',
        settings: {
          transcode: {
            videoStrategy: 'best_match',
            hlsEnabled: true,
            hlsResolutions: ['480p'],
          },
        },
      },
    })

    const project = await prisma.project.create({
      data: { name: 'E2E HLS Video Transcode Project', teamId: team.id },
    })

    const storageKey = await prisma.storageKey.create({
      data: {
        key: 'projects/e2e/video-hls.mp4',
      },
    })

    const asset = await prisma.asset.create({
      data: {
        name: 'video-hls.mp4',
        type: 'file',
        status: 'uploaded',
        mediaType: 'video/mp4',
        projectId: project.id,
        storageKeyId: storageKey.id,
      },
    })

    // 2. Seed S3 Storage from Fixture (small-480p.mp4)
    const mp4Path = path.join(fixturesDir, 'small-480p.mp4')
    const mp4Buffer = fs.readFileSync(mp4Path)
    await s3Service.putObject(
      'shumai-e2e-test-bucket-transcode',
      'projects/e2e/video-hls.mp4',
      mp4Buffer,
      mp4Buffer.length,
      'video/mp4',
    )

    // 3. Create Workflow Task
    const task = await prisma.workflowTask.create({
      data: {
        type: 'transcode_video',
        status: 'pending',
        assetId: asset.id,
        projectId: project.id,
        teamId: team.id,
        payload: {
          projectId: project.id,
          transcode: {
            videoStrategy: 'best_match',
            profile: { quality: 'compact' },
            hlsEnabled: true,
            hlsResolutions: ['480p'],
          },
        },
      },
    })

    // 4. Wait for workflow to complete
    console.log(`Submitted E2E HLS Transcode Workflow Task. ID: ${task.id}. Awaiting completion...`)
    const completedTask = await workflowService.executeWait(task, 45000)
    expect(completedTask.status).toBe('completed')

    // 5. Verification of HLS generation
    const updatedAsset = await prisma.asset.findUnique({
      where: { id: asset.id },
    })
    expect(updatedAsset?.status).toBe(AssetStatus.processed)

    const mediaInfo = updatedAsset?.media as PrismaJson.MediaInfo
    expect(mediaInfo.isHls).toBe(true)
    assert.isDefined(mediaInfo.hls)
    expect(mediaInfo.hls?.key).toBe('projects/e2e/p1-compact-off/hls/master.m3u8')
    expect(mediaInfo.hls?.resolutions).toBeDefined()
    expect(mediaInfo.hls?.resolutions?.length).toBeGreaterThan(0)
    expect(mediaInfo.hls?.resolutions?.[0]?.resolution).toBe('480p')

    // Verify master playlist in S3
    const masterObj = await s3Service.getObject(
      'shumai-e2e-test-bucket-transcode',
      'projects/e2e/p1-compact-off/hls/master.m3u8',
    )
    const masterPlaylist = masterObj.buffer.toString('utf-8')
    expect(masterPlaylist).toContain('#EXTM3U')
    const rendition = mediaInfo.hls.resolutions[0]
    expect(rendition.peakBitrate).toBeGreaterThan(0)
    expect(rendition.bitrate).toBeGreaterThan(0)
    expect(rendition.size).toBeGreaterThan(0)
    expect(rendition.bitDepth).toBe(8)
    expect(rendition.pixelFormat).toBe('yuv420p')
    expect(rendition.codecString).toMatch(/^avc1\./)
    expect(masterPlaylist).toContain(
      `BANDWIDTH=${rendition.peakBitrate},AVERAGE-BANDWIDTH=${rendition.bitrate},`,
    )
    expect(masterPlaylist).toContain('480p/index.m3u8')

    // Verify variant playlist in S3
    const variantObj = await s3Service.getObject(
      'shumai-e2e-test-bucket-transcode',
      'projects/e2e/p1-compact-off/hls/480p/index.m3u8',
    )
    expect(variantObj.buffer.toString('utf-8')).toContain('#EXTM3U')

    // 6. Test Version Stack & Symlink Resolution
    const stack = await prisma.asset.create({
      data: {
        name: 'video-hls-stack',
        type: AssetType.version_stack,
        status: AssetStatus.processed,
        projectId: project.id,
      },
    })

    await prisma.asset.update({
      where: { id: asset.id },
      data: {
        parentId: stack.id,
        sortIndex: 'a',
      },
    })

    const symlink = await prisma.asset.create({
      data: {
        name: 'video-hls-symlink',
        type: AssetType.symlink,
        status: AssetStatus.processed,
        projectId: project.id,
        targetId: stack.id,
      },
    })

    // Calling getHlsMasterPlaylist with stack ID
    const stackMaster = await assetService.getHlsMasterPlaylist({ assetId: stack.id })
    expect(stackMaster).toContain('#EXTM3U')
    expect(stackMaster).toContain('480p/index.m3u8')

    // Calling getHlsMasterPlaylist with symlink ID
    const symlinkMaster = await assetService.getHlsMasterPlaylist({ assetId: symlink.id })
    expect(symlinkMaster).toContain('#EXTM3U')
    expect(symlinkMaster).toContain('480p/index.m3u8')

    // Calling getHlsVariantPlaylist with symlink ID
    const symlinkVariant = await assetService.getHlsVariantPlaylist({
      assetId: symlink.id,
      resolution: '480p',
    })
    expect(symlinkVariant).toContain('#EXTM3U')
  }, 60000)

  it('Case 1: should ignore attached picture cover art (Red) and select primary video stream (Green)', async () => {
    const team = await prisma.team.create({
      data: { name: 'E2E Cover Art Video Team' },
    })
    const project = await prisma.project.create({
      data: { name: 'E2E Cover Art Video Project', teamId: team.id },
    })
    const storageKey = await prisma.storageKey.create({
      data: { key: 'projects/e2e/case1/video.mp4' },
    })
    const asset = await prisma.asset.create({
      data: {
        name: 'video.mp4',
        type: 'file',
        status: 'uploaded',
        mediaType: 'video/mp4',
        projectId: project.id,
        storageKeyId: storageKey.id,
      },
    })

    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'e2e-case1-'))
    const videoPath = path.join(tmpDir, 'case1.mp4')
    try {
      await execFileAsync('ffmpeg', [
        '-y',
        '-f',
        'lavfi',
        '-i',
        'color=c=green:s=320x240:d=2',
        '-f',
        'lavfi',
        '-i',
        'color=c=red:s=320x240:d=2',
        '-f',
        'lavfi',
        '-i',
        'sine=f=1000:d=2',
        '-map',
        '0:v',
        '-map',
        '1:v',
        '-map',
        '2:a',
        '-c:v:0',
        'libx264',
        '-pix_fmt:v:0',
        'yuv420p',
        '-c:v:1',
        'mjpeg',
        '-pix_fmt:v:1',
        'yuvj420p',
        '-c:a',
        'aac',
        '-disposition:v:1',
        'attached_pic',
        videoPath,
      ])
      const mp4Buffer = fs.readFileSync(videoPath)
      await s3Service.putObject(
        'shumai-e2e-test-bucket-transcode',
        'projects/e2e/case1/video.mp4',
        mp4Buffer,
        mp4Buffer.length,
        'video/mp4',
      )
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true })
    }

    const task = await prisma.workflowTask.create({
      data: {
        type: 'transcode_video',
        status: 'pending',
        assetId: asset.id,
        projectId: project.id,
        teamId: team.id,
        payload: {
          projectId: project.id,
          transcode: {
            videoStrategy: 'best_match',
            poster: true,
            sprite: true,
          },
        },
      },
    })

    const completedTask = await workflowService.executeWait(task, 45000)
    expect(completedTask.status).toBe('completed')

    const updatedAsset = await prisma.asset.findUnique({
      where: { id: asset.id },
    })
    expect(updatedAsset?.status).toBe(AssetStatus.processed)

    const mediaInfo = updatedAsset?.media
    assert.isDefined(mediaInfo)
    assert.isNotNull(mediaInfo)
    expect(mediaInfo.proxyType).toBe('video')
    expect(mediaInfo.metadata?.videoStreamIndex).toBe(0)

    // Verify poster is Green (not Red attached pic)
    assert.isDefined(mediaInfo.poster)
    const posterObj = await s3Service.getObject(
      'shumai-e2e-test-bucket-transcode',
      mediaInfo.poster.key,
    )
    const posterColor = await sampleFirstFrameRgb(posterObj.buffer, 'webp')
    expect(posterColor.g).toBeGreaterThan(100)
    expect(posterColor.r).toBeLessThan(50)
    expect(posterColor.b).toBeLessThan(50)

    // Verify MP4 proxy is Green
    expect(mediaInfo.videoTranscodes.length).toBeGreaterThan(0)
    assert.isDefined(mediaInfo.videoTranscodes[0].key)
    const videoObj = await s3Service.getObject(
      'shumai-e2e-test-bucket-transcode',
      mediaInfo.videoTranscodes[0].key,
    )
    const videoColor = await sampleFirstFrameRgb(videoObj.buffer, 'mp4')
    expect(videoColor.g).toBeGreaterThan(100)
    expect(videoColor.r).toBeLessThan(50)
    expect(videoColor.b).toBeLessThan(50)

    // Verify sprite sheet exists
    assert.isDefined(mediaInfo.sprite)
    await s3Service.headObject('shumai-e2e-test-bucket-transcode', mediaInfo.sprite.key)
  }, 60000)

  it('Case 2: should select higher bitrate stream (Blue) when both streams have default flag', async () => {
    const team = await prisma.team.create({
      data: { name: 'E2E Bitrate Comparison Team' },
    })
    const project = await prisma.project.create({
      data: { name: 'E2E Bitrate Comparison Project', teamId: team.id },
    })
    const storageKey = await prisma.storageKey.create({
      data: { key: 'projects/e2e/case2/video.mp4' },
    })
    const asset = await prisma.asset.create({
      data: {
        name: 'video.mp4',
        type: 'file',
        status: 'uploaded',
        mediaType: 'video/mp4',
        projectId: project.id,
        storageKeyId: storageKey.id,
      },
    })

    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'e2e-case2-'))
    const videoPath = path.join(tmpDir, 'case2.mp4')
    try {
      await execFileAsync('ffmpeg', [
        '-y',
        '-f',
        'lavfi',
        '-i',
        'color=c=red:s=320x240:d=2',
        '-f',
        'lavfi',
        '-i',
        'color=c=blue:s=320x240:d=2',
        '-f',
        'lavfi',
        '-i',
        'sine=f=1000:d=2',
        '-map',
        '0:v',
        '-map',
        '1:v',
        '-map',
        '2:a',
        '-c:v:0',
        'libx264',
        '-b:v:0',
        '200k',
        '-minrate:v:0',
        '200k',
        '-maxrate:v:0',
        '200k',
        '-bufsize:v:0',
        '200k',
        '-nal-hrd',
        'cbr',
        '-disposition:v:0',
        'default',
        '-c:v:1',
        'libx264',
        '-b:v:1',
        '2000k',
        '-minrate:v:1',
        '2000k',
        '-maxrate:v:1',
        '2000k',
        '-bufsize:v:1',
        '2000k',
        '-nal-hrd',
        'cbr',
        '-disposition:v:1',
        'default',
        '-c:a',
        'aac',
        videoPath,
      ])
      const mp4Buffer = fs.readFileSync(videoPath)
      await s3Service.putObject(
        'shumai-e2e-test-bucket-transcode',
        'projects/e2e/case2/video.mp4',
        mp4Buffer,
        mp4Buffer.length,
        'video/mp4',
      )
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true })
    }

    const task = await prisma.workflowTask.create({
      data: {
        type: 'transcode_video',
        status: 'pending',
        assetId: asset.id,
        projectId: project.id,
        teamId: team.id,
        payload: {
          projectId: project.id,
          transcode: {
            videoStrategy: 'best_match',
            poster: true,
          },
        },
      },
    })

    const completedTask = await workflowService.executeWait(task, 45000)
    expect(completedTask.status).toBe('completed')

    const updatedAsset = await prisma.asset.findUnique({
      where: { id: asset.id },
    })
    expect(updatedAsset?.status).toBe(AssetStatus.processed)

    const mediaInfo = updatedAsset?.media
    assert.isDefined(mediaInfo)
    assert.isNotNull(mediaInfo)
    expect(mediaInfo.proxyType).toBe('video')
    // Stream 1 (Blue, 2000k) should be selected over Stream 0 (Red, 200k)
    expect(mediaInfo.metadata?.videoStreamIndex).toBe(1)

    assert.isDefined(mediaInfo.poster)
    const posterObj = await s3Service.getObject(
      'shumai-e2e-test-bucket-transcode',
      mediaInfo.poster.key,
    )
    const posterColor = await sampleFirstFrameRgb(posterObj.buffer, 'webp')
    expect(posterColor.b).toBeGreaterThan(100)
    expect(posterColor.r).toBeLessThan(50)
    expect(posterColor.g).toBeLessThan(50)

    assert.isDefined(mediaInfo.videoTranscodes[0].key)
    const videoObj = await s3Service.getObject(
      'shumai-e2e-test-bucket-transcode',
      mediaInfo.videoTranscodes[0].key,
    )
    const videoColor = await sampleFirstFrameRgb(videoObj.buffer, 'mp4')
    expect(videoColor.b).toBeGreaterThan(100)
    expect(videoColor.r).toBeLessThan(50)
    expect(videoColor.g).toBeLessThan(50)
  }, 60000)

  it('Case 3: should select stream with default flag (Yellow) over higher bitrate stream without default flag (Blue)', async () => {
    const team = await prisma.team.create({
      data: { name: 'E2E Default Flag Team' },
    })
    const project = await prisma.project.create({
      data: { name: 'E2E Default Flag Project', teamId: team.id },
    })
    const storageKey = await prisma.storageKey.create({
      data: { key: 'projects/e2e/case3/video.mp4' },
    })
    const asset = await prisma.asset.create({
      data: {
        name: 'video.mp4',
        type: 'file',
        status: 'uploaded',
        mediaType: 'video/mp4',
        projectId: project.id,
        storageKeyId: storageKey.id,
      },
    })

    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'e2e-case3-'))
    const videoPath = path.join(tmpDir, 'case3.mp4')
    try {
      await execFileAsync('ffmpeg', [
        '-y',
        '-f',
        'lavfi',
        '-i',
        'color=c=yellow:s=320x240:d=2',
        '-f',
        'lavfi',
        '-i',
        'color=c=blue:s=320x240:d=2',
        '-f',
        'lavfi',
        '-i',
        'sine=f=1000:d=2',
        '-map',
        '0:v',
        '-map',
        '1:v',
        '-map',
        '2:a',
        '-c:v:0',
        'libx264',
        '-b:v:0',
        '200k',
        '-minrate:v:0',
        '200k',
        '-maxrate:v:0',
        '200k',
        '-bufsize:v:0',
        '200k',
        '-nal-hrd',
        'cbr',
        '-disposition:v:0',
        'default',
        '-c:v:1',
        'libx264',
        '-b:v:1',
        '2000k',
        '-minrate:v:1',
        '2000k',
        '-maxrate:v:1',
        '2000k',
        '-bufsize:v:1',
        '2000k',
        '-nal-hrd',
        'cbr',
        '-disposition:v:1',
        '0',
        '-c:a',
        'aac',
        videoPath,
      ])
      const mp4Buffer = fs.readFileSync(videoPath)
      await s3Service.putObject(
        'shumai-e2e-test-bucket-transcode',
        'projects/e2e/case3/video.mp4',
        mp4Buffer,
        mp4Buffer.length,
        'video/mp4',
      )
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true })
    }

    const task = await prisma.workflowTask.create({
      data: {
        type: 'transcode_video',
        status: 'pending',
        assetId: asset.id,
        projectId: project.id,
        teamId: team.id,
        payload: {
          projectId: project.id,
          transcode: {
            videoStrategy: 'best_match',
            poster: true,
          },
        },
      },
    })

    const completedTask = await workflowService.executeWait(task, 45000)
    expect(completedTask.status).toBe('completed')

    const updatedAsset = await prisma.asset.findUnique({
      where: { id: asset.id },
    })
    expect(updatedAsset?.status).toBe(AssetStatus.processed)

    const mediaInfo = updatedAsset?.media
    assert.isDefined(mediaInfo)
    assert.isNotNull(mediaInfo)
    expect(mediaInfo.proxyType).toBe('video')
    // Stream 0 (Yellow, default: 1) should win over Stream 1 (Blue, 10x higher bitrate but default: 0)
    expect(mediaInfo.metadata?.videoStreamIndex).toBe(0)

    assert.isDefined(mediaInfo.poster)
    const posterObj = await s3Service.getObject(
      'shumai-e2e-test-bucket-transcode',
      mediaInfo.poster.key,
    )
    const posterColor = await sampleFirstFrameRgb(posterObj.buffer, 'webp')
    expect(posterColor.r).toBeGreaterThan(100)
    expect(posterColor.g).toBeGreaterThan(100)
    expect(posterColor.b).toBeLessThan(50)

    assert.isDefined(mediaInfo.videoTranscodes[0].key)
    const videoObj = await s3Service.getObject(
      'shumai-e2e-test-bucket-transcode',
      mediaInfo.videoTranscodes[0].key,
    )
    const videoColor = await sampleFirstFrameRgb(videoObj.buffer, 'mp4')
    expect(videoColor.r).toBeGreaterThan(100)
    expect(videoColor.g).toBeGreaterThan(100)
    expect(videoColor.b).toBeLessThan(50)
  }, 60000)

  it('Case 4: should handle audio-only MP4 with cover art by downgrading to audio proxy (catches audio bug)', async () => {
    const team = await prisma.team.create({
      data: { name: 'E2E Audio Cover Art Team' },
    })
    const project = await prisma.project.create({
      data: { name: 'E2E Audio Cover Art Project', teamId: team.id },
    })
    const storageKey = await prisma.storageKey.create({
      data: { key: 'projects/e2e/case4/audio-cover.mp4' },
    })
    // Uploaded as video/mp4 because of .mp4 container, even though it only has audio + cover art
    const asset = await prisma.asset.create({
      data: {
        name: 'audio-cover.mp4',
        type: 'file',
        status: 'uploaded',
        mediaType: 'video/mp4',
        projectId: project.id,
        storageKeyId: storageKey.id,
      },
    })

    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'e2e-case4-'))
    const videoPath = path.join(tmpDir, 'case4.mp4')
    try {
      await execFileAsync('ffmpeg', [
        '-y',
        '-f',
        'lavfi',
        '-i',
        'sine=f=1000:d=2',
        '-f',
        'lavfi',
        '-i',
        'color=c=magenta:s=320x240:d=2',
        '-map',
        '0:a',
        '-map',
        '1:v',
        '-c:a',
        'aac',
        '-c:v',
        'mjpeg',
        '-pix_fmt:v:0',
        'yuvj420p',
        '-disposition:v:0',
        'attached_pic',
        videoPath,
      ])
      const mp4Buffer = fs.readFileSync(videoPath)
      await s3Service.putObject(
        'shumai-e2e-test-bucket-transcode',
        'projects/e2e/case4/audio-cover.mp4',
        mp4Buffer,
        mp4Buffer.length,
        'video/mp4',
      )
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true })
    }

    // Spec requested poster, sprite, videoStrategy as video upload would
    const task = await prisma.workflowTask.create({
      data: {
        type: 'transcode_video',
        status: 'pending',
        assetId: asset.id,
        projectId: project.id,
        teamId: team.id,
        payload: {
          projectId: project.id,
          transcode: {
            videoStrategy: 'best_match',
            poster: true,
            sprite: true,
          },
        },
      },
    })

    const completedTask = await workflowService.executeWait(task, 45000)
    // Must complete without error (previously failed trying to generate poster/sprite for audio)
    expect(completedTask.status).toBe('completed')

    const updatedAsset = await prisma.asset.findUnique({
      where: { id: asset.id },
    })
    expect(updatedAsset?.status).toBe(AssetStatus.processed)

    const mediaInfo = updatedAsset?.media
    assert.isDefined(mediaInfo)
    assert.isNotNull(mediaInfo)
    expect(mediaInfo.proxyType).toBe('audio')
    expect(mediaInfo.poster).toBeUndefined()
    expect(mediaInfo.sprite).toBeUndefined()
    expect(mediaInfo.videoTranscodes.length).toBeGreaterThan(0)
    assert.isDefined(mediaInfo.videoTranscodes[0].key)
    expect(mediaInfo.videoTranscodes[0].key).toContain('-audio-proxy.mp4')
    await s3Service.headObject('shumai-e2e-test-bucket-transcode', mediaInfo.videoTranscodes[0].key)
  }, 60000)

  it('Case 5: should rank 3 video streams with HLS enabled and select highest bitrate stream (Blue)', async () => {
    const team = await prisma.team.create({
      data: {
        name: 'E2E Multi Stream HLS Team',
        settings: {
          transcode: {
            videoStrategy: 'best_match',
            hlsEnabled: true,
            hlsResolutions: ['480p'],
          },
        },
      },
    })
    const project = await prisma.project.create({
      data: { name: 'E2E Multi Stream HLS Project', teamId: team.id },
    })
    const storageKey = await prisma.storageKey.create({
      data: { key: 'projects/e2e/case5/video.mp4' },
    })
    const asset = await prisma.asset.create({
      data: {
        name: 'video.mp4',
        type: 'file',
        status: 'uploaded',
        mediaType: 'video/mp4',
        projectId: project.id,
        storageKeyId: storageKey.id,
      },
    })

    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'e2e-case5-'))
    const videoPath = path.join(tmpDir, 'case5.mp4')
    try {
      await execFileAsync('ffmpeg', [
        '-y',
        '-f',
        'lavfi',
        '-i',
        'color=c=red:s=320x240:d=2',
        '-f',
        'lavfi',
        '-i',
        'color=c=green:s=320x240:d=2',
        '-f',
        'lavfi',
        '-i',
        'color=c=blue:s=320x240:d=2',
        '-f',
        'lavfi',
        '-i',
        'sine=f=1000:d=2',
        '-map',
        '0:v',
        '-map',
        '1:v',
        '-map',
        '2:v',
        '-map',
        '3:a',
        '-c:v:0',
        'libx264',
        '-b:v:0',
        '100k',
        '-minrate:v:0',
        '100k',
        '-maxrate:v:0',
        '100k',
        '-bufsize:v:0',
        '100k',
        '-nal-hrd',
        'cbr',
        '-disposition:v:0',
        'default',
        '-c:v:1',
        'libx264',
        '-b:v:1',
        '500k',
        '-minrate:v:1',
        '500k',
        '-maxrate:v:1',
        '500k',
        '-bufsize:v:1',
        '500k',
        '-nal-hrd',
        'cbr',
        '-disposition:v:1',
        'default',
        '-c:v:2',
        'libx264',
        '-b:v:2',
        '1500k',
        '-minrate:v:2',
        '1500k',
        '-maxrate:v:2',
        '1500k',
        '-bufsize:v:2',
        '1500k',
        '-nal-hrd',
        'cbr',
        '-disposition:v:2',
        'default',
        '-c:a',
        'aac',
        videoPath,
      ])
      const mp4Buffer = fs.readFileSync(videoPath)
      await s3Service.putObject(
        'shumai-e2e-test-bucket-transcode',
        'projects/e2e/case5/video.mp4',
        mp4Buffer,
        mp4Buffer.length,
        'video/mp4',
      )
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true })
    }

    const task = await prisma.workflowTask.create({
      data: {
        type: 'transcode_video',
        status: 'pending',
        assetId: asset.id,
        projectId: project.id,
        teamId: team.id,
        payload: {
          projectId: project.id,
          transcode: {
            videoStrategy: 'best_match',
            hlsEnabled: true,
            hlsResolutions: ['480p'],
            poster: true,
          },
        },
      },
    })

    const completedTask = await workflowService.executeWait(task, 45000)
    expect(completedTask.status).toBe('completed')

    const updatedAsset = await prisma.asset.findUnique({
      where: { id: asset.id },
    })
    expect(updatedAsset?.status).toBe(AssetStatus.processed)

    const mediaInfo = updatedAsset?.media
    assert.isDefined(mediaInfo)
    assert.isNotNull(mediaInfo)
    expect(mediaInfo.proxyType).toBe('video')
    // Stream 2 (Blue, 1500k) should be selected
    expect(mediaInfo.metadata?.videoStreamIndex).toBe(2)

    assert.isDefined(mediaInfo.poster)
    const posterObj = await s3Service.getObject(
      'shumai-e2e-test-bucket-transcode',
      mediaInfo.poster.key,
    )
    const posterColor = await sampleFirstFrameRgb(posterObj.buffer, 'webp')
    expect(posterColor.b).toBeGreaterThan(100)
    expect(posterColor.r).toBeLessThan(50)
    expect(posterColor.g).toBeLessThan(50)

    expect(mediaInfo.isHls).toBe(true)
    assert.isDefined(mediaInfo.hls)
    const masterObj = await s3Service.getObject(
      'shumai-e2e-test-bucket-transcode',
      mediaInfo.hls.key,
    )
    expect(masterObj.buffer.toString('utf-8')).toContain('480p/index.m3u8')
  }, 60000)

  it('should transition both task and asset to failed status with media.error when transcoding fails', async () => {
    const team = await prisma.team.create({
      data: { name: 'E2E Failed Transcode Team' },
    })

    const project = await prisma.project.create({
      data: { name: 'E2E Failed Transcode Project', teamId: team.id },
    })

    const storageKey = await prisma.storageKey.create({
      data: { key: 'projects/e2e/corrupt-video.mp4' },
    })

    const asset = await prisma.asset.create({
      data: {
        name: 'corrupt-video.mp4',
        type: 'file',
        status: 'uploaded',
        mediaType: 'video/mp4',
        projectId: project.id,
        storageKeyId: storageKey.id,
      },
    })

    const corruptBuffer = Buffer.from('not a valid mp4 media stream at all')
    await s3Service.putObject(
      'shumai-e2e-test-bucket-transcode',
      'projects/e2e/corrupt-video.mp4',
      corruptBuffer,
      corruptBuffer.length,
      'video/mp4',
    )

    const task = await prisma.workflowTask.create({
      data: {
        type: 'transcode_video',
        status: 'pending',
        assetId: asset.id,
        projectId: project.id,
        teamId: team.id,
        payload: {
          projectId: project.id,
          transcode: {
            videoStrategy: 'best_match',
          },
        },
      },
    })

    await expect(workflowService.executeWait(task, 45000)).rejects.toThrow()

    // executeWait observes the failed task before failTask finishes updating the asset.
    await expect.poll(async () => (await DBOS.getWorkflowStatus(task.id))?.status).toBe('ERROR')
    const failedTask = await prisma.workflowTask.findUniqueOrThrow({
      where: { id: task.id },
    })
    expect(failedTask.status).toBe('failed')

    const updatedAsset = await prisma.asset.findUniqueOrThrow({
      where: { id: asset.id },
    })
    expect(updatedAsset.status).toBe(AssetStatus.failed)

    const media = updatedAsset.media
    expect(media?.error).toBeDefined()
    expect(media?.error?.length).toBeGreaterThan(0)
  }, 45000)
})
