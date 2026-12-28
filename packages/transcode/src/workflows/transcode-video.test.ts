import { mediaFixture } from '@shumai/db/test'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { transcodeVideoWorkflow } from './transcode-video'
import { WorkflowTask, WorkflowTaskStatus, WorkflowTaskType, AssetStatus } from '@shumai/db'
import {
  getAssetActivity,
  updateAssetStatusActivity,
  updateTaskStatusActivity,
} from '@shumai/workflow-core'
import {
  getMediaInfoActivity,
  transcodeVideoActivity,
  transcodeHlsActivity,
  transcodeAudioActivity,
  transcodeImageActivity,
  generateSpriteActivity,
  updateAssetMediaActivity,
  downloadMediaToTmpActivity,
  cleanupTmpDirActivity,
  createEmbeddingTaskIfEnabledActivity,
  createAutofillTaskIfEnabledActivity,
  extractPosterActivity,
  type VideoActivityParams,
} from '../activities/transcode'
import { triggerShareWatermarkTasksIfNeededActivity } from '../activities/watermark'

vi.mock('@shumai/workflow-core', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@shumai/workflow-core')>()
  return {
    ...actual,
    updateTaskStatusActivity: vi.fn(),
    updateAssetStatusActivity: vi.fn(),
    getAssetActivity: vi.fn(),
  }
})

vi.mock('../activities/transcode', () => ({
  getMediaInfoActivity: vi.fn(),
  transcodeVideoActivity: vi.fn(),
  transcodeHlsActivity: vi.fn(),
  transcodeAudioActivity: vi.fn(),
  transcodeImageActivity: vi.fn(),
  generateSpriteActivity: vi.fn(),
  updateAssetMediaActivity: vi.fn(),
  downloadMediaToTmpActivity: vi.fn(),
  cleanupTmpDirActivity: vi.fn(),
  createEmbeddingTaskIfEnabledActivity: vi.fn(),
  createAutofillTaskIfEnabledActivity: vi.fn(),
  extractPosterActivity: vi.fn(),
}))

vi.mock('../activities/watermark', () => ({
  triggerShareWatermarkTasksIfNeededActivity: vi.fn(),
}))

describe('transcodeVideoWorkflow', () => {
  const mockActivities = {
    updateTaskStatusActivity: vi.mocked(updateTaskStatusActivity, { partial: true, deep: true }),
    updateAssetStatusActivity: vi.mocked(updateAssetStatusActivity, { partial: true, deep: true }),
    getAssetActivity: vi.mocked(getAssetActivity, { partial: true, deep: true }),
    getMediaInfoActivity: vi.mocked(getMediaInfoActivity, { partial: true, deep: true }),
    transcodeVideoActivity: vi.mocked(transcodeVideoActivity, { partial: true, deep: true }),
    transcodeHlsActivity: vi.mocked(transcodeHlsActivity, { partial: true, deep: true }),
    transcodeAudioActivity: vi.mocked(transcodeAudioActivity, { partial: true, deep: true }),
    transcodeImageActivity: vi.mocked(transcodeImageActivity, { partial: true, deep: true }),
    generateSpriteActivity: vi.mocked(generateSpriteActivity, { partial: true, deep: true }),
    updateAssetMediaActivity: vi.mocked(updateAssetMediaActivity, { partial: true, deep: true }),
    downloadMediaToTmpActivity: vi.mocked(downloadMediaToTmpActivity, {
      partial: true,
      deep: true,
    }),
    cleanupTmpDirActivity: vi.mocked(cleanupTmpDirActivity, { partial: true, deep: true }),
    createEmbeddingTaskIfEnabledActivity: vi.mocked(createEmbeddingTaskIfEnabledActivity, {
      partial: true,
      deep: true,
    }),
    createAutofillTaskIfEnabledActivity: vi.mocked(createAutofillTaskIfEnabledActivity, {
      partial: true,
      deep: true,
    }),
    extractPosterActivity: vi.mocked(extractPosterActivity, { partial: true, deep: true }),
    triggerShareWatermarkTasksIfNeededActivity: vi.mocked(
      triggerShareWatermarkTasksIfNeededActivity,
    ),
  }

  beforeEach(() => {
    vi.clearAllMocks()

    mockActivities.downloadMediaToTmpActivity.mockResolvedValue({
      filePath: '/tmp/video.mp4',
      tmpDir: '/tmp',
    })
    mockActivities.extractPosterActivity.mockResolvedValue({
      poster: { key: 'files/asset-1/poster.webp' },
    })
  })

  it.each([
    { failure: 'HEVC', retry: false },
    { failure: 'HEVC', retry: true },
    { failure: 'HLS', retry: true },
  ])(
    'keeps H.264 playable on $failure failure (fresh retry: $retry)',
    async ({ retry, failure }) => {
      const key = 'files/a/source.mp4'
      const avc = {
        key: 'files/a/source-1080p.mp4',
        resolution: '1080p',
        width: 1920,
        height: 1080,
        codec: 'h264' as const,
      }
      const previous = mediaFixture({
        proxyType: 'video',
        original: { key, filesizeInBytes: 0, codec: '' },
        videoTranscodes: [avc],
        isHls: true,
        hls: { key: 'files/a/hls/master.m3u8', resolutions: [avc] },
        hevcHls: { key: 'files/a/hls/hevc/master.m3u8', codec: 'hevc', resolutions: [] },
      })
      mockActivities.getAssetActivity.mockResolvedValue({
        id: 'a',
        mediaType: 'video/mp4',
        storageKey: { key },
        media: retry ? previous : null,
      })
      mockActivities.getMediaInfoActivity.mockResolvedValue(
        mediaFixture({
          proxyType: 'video',
          metadata: { originalWidth: 1920, originalHeight: 1080, videoBitDepth: 10 },
        }),
      )
      mockActivities.transcodeVideoActivity.mockImplementation(async ({ videoSpec }) => {
        if (videoSpec.codec === 'hevc') throw new Error('HEVC timeout')
        return videoSpec.resolution === '180p' ? { ...videoSpec, key: 'preview.mp4' } : avc
      })
      if (failure === 'HLS')
        mockActivities.transcodeHlsActivity.mockRejectedValueOnce(new Error('HLS timeout'))
      const writes: PrismaJson.MediaInfo[] = []
      mockActivities.updateAssetMediaActivity.mockImplementation(async ({ mediaInfo }) => {
        writes.push(structuredClone(mediaInfo))
      })
      const task: WorkflowTask = {
        id: 't',
        assetId: 'a',
        type: 'transcode_video',
        status: 'pending',
        sessionId: null,
        output: null,
        payload: {
          projectId: 'p',
          transcode: {
            poster: true,
            hlsEnabled: true,
            videoProxyMode: failure === 'HLS' ? 'h264' : 'h264_hevc',
          },
        },
        createdAt: new Date(),
        updatedAt: new Date(),
        heartbeat: null,
        teamId: 'team',
        projectId: 'p',
        uid: 'uid',
        model: null,
        inputTokens: 0,
        outputTokens: 0,
      }
      await expect(transcodeVideoWorkflow(task)).rejects.toThrow(failure + ' timeout')
      mockActivities.updateAssetMediaActivity.mockReset()
      expect(writes.at(-1)?.videoTranscodes).toEqual([avc])
      expect(writes.at(-1)?.videoPreview?.key).toBe('preview.mp4')
      expect(writes[0].videoTranscodes).toEqual(retry ? [avc] : [])
      for (const write of writes) {
        expect(write.isHls).toBeFalsy()
        expect(write.hls).toBeUndefined()
        expect(write.hevcHls).toBeUndefined()
      }
      expect(mockActivities.updateAssetStatusActivity).toHaveBeenCalledWith(
        expect.objectContaining({ status: 'failed' }),
      )
    },
  )

  it.each([
    { name: 'compatible MP4', key: 'clip.MP4', metadata: {}, eligible: true },
    { name: 'non-inline filename', key: 'clip.m4v', metadata: {}, eligible: false },
    { name: 'rotated video', key: 'clip.mp4', metadata: { rotation: 90 }, eligible: false },
    {
      name: 'different dimensions',
      key: 'clip.mp4',
      metadata: { originalWidth: 2048 },
      eligible: false,
    },
    {
      name: 'tone mapping',
      key: 'clip.mp4',
      metadata: { isHdr: true, hdrType: 'pq' },
      eligible: false,
    },
    { name: 'Dolby Vision', key: 'clip.mp4', metadata: { dvProfile: 8 }, eligible: false },
  ] as const)(
    'checks original reuse only for matching MP4s ($name)',
    async ({ key, metadata, eligible }) => {
      mockActivities.getAssetActivity.mockResolvedValue({
        id: 'a',
        storageKey: { key },
        mediaType: 'video/mp4',
      })
      mockActivities.getMediaInfoActivity.mockResolvedValue(
        mediaFixture({
          proxyType: 'video',
          metadata: { originalWidth: 1920, originalHeight: 1080, ...metadata },
        }),
      )
      mockActivities.transcodeVideoActivity.mockImplementation(async ({ videoSpec }) => ({
        ...videoSpec,
        key: `clip-${videoSpec.resolution}.mp4`,
      }))
      await transcodeVideoWorkflow({
        id: 't',
        assetId: 'a',
        type: 'transcode_video',
        status: 'pending',
        sessionId: null,
        output: null,
        payload: { projectId: 'p', transcode: { reuseOriginalVideo: true } },
        createdAt: new Date(),
        updatedAt: new Date(),
        heartbeat: null,
        teamId: 'team',
        projectId: 'p',
        uid: 'uid',
        model: null,
        inputTokens: 0,
        outputTokens: 0,
      })
      expect(
        mockActivities.transcodeVideoActivity.mock.calls.map(([p]) => [
          p.videoSpec.resolution,
          p.reuseOriginalVideo,
        ]),
      ).toEqual([
        ['180p', false],
        ['1080p', eligible],
      ])
    },
  )

  it('should process video transcode successfully', async () => {
    const task: WorkflowTask = {
      id: 'task-1',
      assetId: 'asset-1',
      type: WorkflowTaskType.transcode_video,
      status: WorkflowTaskStatus.pending,
      sessionId: null,
      output: null,
      payload: {
        projectId: 'proj-1',
        transcode: {
          videoStrategy: 'best_match',
          thumbnail: true,
        },
      },
      createdAt: new Date(),
      updatedAt: new Date(),
      heartbeat: null,
      teamId: 'team-1',
      projectId: 'proj-1',
      uid: 'task-uid',
      model: null,
      inputTokens: 0,
      outputTokens: 0,
    }

    mockActivities.getAssetActivity.mockResolvedValue({
      id: 'asset-1',
      storageKey: { key: 'video.mp4' },
      mediaType: 'video/mp4',
    })

    mockActivities.getMediaInfoActivity.mockResolvedValue({
      proxyType: 'video',
      metadata: {
        originalWidth: 1920,
        originalHeight: 1080,
        duration: 10,
        frameRate: 30,
        totalFrames: 300,
        startTimecode: '00:00:00:00',
        bitRate: 1000,
        hasAudio: false,
        format: {},
      },
      videoTranscodes: [],
      imageTranscodes: [],
    })

    mockActivities.transcodeVideoActivity.mockResolvedValue({
      key: 'v.mp4',
      width: 1920,
      height: 1080,
    })
    mockActivities.transcodeImageActivity.mockResolvedValue({
      key: 't.webp',
      width: 300,
      height: 300,
    })

    await transcodeVideoWorkflow(task)

    expect(mockActivities.updateAssetStatusActivity).toHaveBeenCalledWith({
      assetId: 'asset-1',
      status: AssetStatus.processing,
    })

    expect(mockActivities.updateAssetMediaActivity).toHaveBeenCalledWith({
      assetId: 'asset-1',
      mediaInfo: expect.objectContaining({
        thumbnail: expect.objectContaining({
          key: 't.webp',
        }),
      }),
    })
    expect(mockActivities.getMediaInfoActivity).toHaveBeenCalledWith({
      assetKey: 'video.mp4',
      assetId: 'asset-1',
      proxyType: 'video',
      mediaType: 'video/mp4',
    })
    const getMediaInfoOrder = mockActivities.getMediaInfoActivity.mock.invocationCallOrder[0]
    const downloadOrder = mockActivities.downloadMediaToTmpActivity.mock.invocationCallOrder[0]
    expect(getMediaInfoOrder).toBeLessThan(downloadOrder)

    expect(mockActivities.updateAssetStatusActivity).toHaveBeenCalledWith({
      assetId: 'asset-1',
      status: AssetStatus.processed,
    })

    expect(mockActivities.triggerShareWatermarkTasksIfNeededActivity).toHaveBeenCalledWith({
      assetId: 'asset-1',
    })

    expect(mockActivities.createEmbeddingTaskIfEnabledActivity).toHaveBeenCalledWith({
      assetId: 'asset-1',
      teamId: 'team-1',
      projectId: 'proj-1',
    })

    expect(mockActivities.transcodeVideoActivity).toHaveBeenCalledWith(
      expect.objectContaining({
        assetKey: 'video.mp4',
        filePath: '/tmp/video.mp4',
        hardwareAcceleration: 'off',
      }),
    )

    expect(mockActivities.updateTaskStatusActivity).toHaveBeenCalledWith({
      taskId: 'task-1',
      status: WorkflowTaskStatus.completed,
    })
  })

  it.each([
    { h264: 'off', hevc: 'off', depth: 10, legacy: false },
    { h264: 'auto', hevc: 'off', depth: 10, legacy: false },
    { h264: 'off', hevc: 'auto', depth: 10, legacy: false },
    { h264: 'auto', hevc: 'auto', depth: 10, legacy: false },
    { h264: 'auto', hevc: 'auto', depth: 10, legacy: true },
    { h264: 'auto', hevc: 'off', depth: 8, legacy: false },
  ] as const)(
    'uses H.264 $h264 and HEVC $hevc for $depth-bit MP4 and HLS (legacy $legacy)',
    async ({ h264, hevc, depth, legacy }) => {
      const task: WorkflowTask = {
        id: 'task-hw',
        assetId: 'asset-hw',
        type: WorkflowTaskType.transcode_video,
        status: WorkflowTaskStatus.pending,
        sessionId: null,
        output: null,
        payload: {
          projectId: 'proj-1',
          transcode: {
            videoStrategy: 'best_match',
            profile: { quality: 'compact' },
            videoProxyMode: depth === 8 ? 'hevc' : 'h264_hevc',
            hlsEnabled: true,
            ...(legacy
              ? { hardwareAcceleration: h264 }
              : { h264HardwareAcceleration: h264, hevcHardwareAcceleration: hevc }),
            threads: 8,
          },
        },
        createdAt: new Date(),
        updatedAt: new Date(),
        heartbeat: null,
        teamId: 'team-1',
        projectId: 'proj-1',
        uid: 'task-uid-hw',
        model: null,
        inputTokens: 0,
        outputTokens: 0,
      }

      mockActivities.getAssetActivity.mockResolvedValue({
        id: 'asset-hw',
        storageKey: { key: 'video.mp4' },
        mediaType: 'video/mp4',
      })

      mockActivities.getMediaInfoActivity.mockResolvedValue({
        proxyType: 'video',
        metadata: {
          videoBitDepth: depth,
          originalWidth: 1920,
          originalHeight: 1080,
          duration: 10,
          frameRate: 30,
          totalFrames: 300,
          startTimecode: '00:00:00:00',
          bitRate: 1000,
          videoBitRate: 850000,
          hasAudio: false,
          format: {},
        },
        videoTranscodes: [],
        imageTranscodes: [],
      })

      mockActivities.transcodeVideoActivity.mockResolvedValue({
        key: 'v.mp4',
        width: 1920,
        height: 1080,
      })

      mockActivities.transcodeHlsActivity.mockResolvedValue({ key: 'master.m3u8', resolutions: [] })
      await transcodeVideoWorkflow(task)

      const outputs = depth === 8 ? { h264 } : { h264, hevc }
      expect(mockActivities.transcodeHlsActivity).toHaveBeenCalledTimes(Object.keys(outputs).length)
      for (const [codec, hardwareAcceleration] of Object.entries(outputs)) {
        expect(mockActivities.transcodeHlsActivity).toHaveBeenCalledWith(
          expect.objectContaining({ codec, hardwareAcceleration }),
        )
        expect(mockActivities.transcodeVideoActivity).toHaveBeenCalledWith(
          expect.objectContaining({
            videoSpec: expect.objectContaining({ codec, resolution: '1080p' }),
            hardwareAcceleration,
          }),
        )
      }

      expect(mockActivities.transcodeVideoActivity).toHaveBeenCalledWith(
        expect.objectContaining({
          videoSpec: expect.objectContaining({ resolution: '180p', codec: 'h264' }),
          hardwareAcceleration: h264,
          profile: undefined,
        }),
      )
      expect(mockActivities.transcodeVideoActivity).toHaveBeenCalledWith(
        expect.objectContaining({
          assetKey: 'video.mp4',
          filePath: '/tmp/video.mp4',
          profile: { quality: 'compact' },
          hardwareAcceleration: h264,
          sourceVideoBitrate: 850000,
          threads: 8,
        }),
      )
    },
  )

  it.each([
    {
      name: 'Dolby Vision Profile 8.4 (HLG)',
      metadata: {
        videoBitDepth: 10,
        isHdr: true,
        hdrType: 'hlg' as const,
        dvProfile: 8,
        dvCompatibilityId: 4,
        colorTransfer: 'arib-std-b67',
        colorPrimaries: 'bt2020',
        colorSpace: 'bt2020nc',
      },
      expectedHevc: { hdr: true, videoRange: 'hlg', masteringDisplay: false },
    },
    {
      name: 'Dolby Vision Profile 8.1 (PQ)',
      metadata: {
        videoBitDepth: 10,
        isHdr: true,
        hdrType: 'pq' as const,
        dvProfile: 8,
        dvCompatibilityId: 1,
        colorTransfer: 'smpte2084',
        colorPrimaries: 'bt2020',
        colorSpace: 'bt2020nc',
        hdr10Metadata: {
          masterDisplay: 'G(13250,34500)B(7500,3000)R(34000,16000)WP(15635,16450)L(10000000,50)',
          maxCll: '1000,400',
        },
      },
      expectedHevc: { hdr: true, videoRange: 'pq', masteringDisplay: true },
    },
    {
      name: 'Dolby Vision Profile 8.2 (SDR)',
      metadata: {
        videoBitDepth: 10,
        isHdr: false,
        hdrType: 'sdr' as const,
        dvProfile: 8,
        dvCompatibilityId: 2,
        colorTransfer: 'bt709',
        colorPrimaries: 'bt709',
        colorSpace: 'bt709',
      },
      expectedHevc: { hdr: false, videoRange: 'sdr', masteringDisplay: false },
    },
    {
      name: 'Dolby Vision Profile 5',
      metadata: {
        videoBitDepth: 10,
        isHdr: true,
        hdrType: 'dovi_p5' as const,
        dvProfile: 5,
      },
      expectedHevc: null,
    },
  ])('handles $name in H.264 + HEVC Main10 mode', async ({ metadata, expectedHevc }) => {
    const task: WorkflowTask = {
      id: 'task-dv',
      assetId: 'asset-dv',
      type: WorkflowTaskType.transcode_video,
      status: WorkflowTaskStatus.pending,
      sessionId: null,
      output: null,
      payload: {
        projectId: 'proj-1',
        transcode: {
          videoStrategy: 'best_match',
          videoProxyMode: 'h264_hevc',
          hlsEnabled: true,
        },
      },
      createdAt: new Date(),
      updatedAt: new Date(),
      heartbeat: null,
      teamId: 'team-1',
      projectId: 'proj-1',
      uid: 'task-uid-dv',
      model: null,
      inputTokens: 0,
      outputTokens: 0,
    }

    mockActivities.getAssetActivity.mockResolvedValue({
      id: 'asset-dv',
      storageKey: { key: 'dv.mov' },
      mediaType: 'video/quicktime',
    })

    mockActivities.getMediaInfoActivity.mockResolvedValue({
      proxyType: 'video',
      metadata: {
        originalWidth: 1920,
        originalHeight: 1080,
        duration: 10,
        frameRate: 30,
        totalFrames: 300,
        startTimecode: '00:00:00:00',
        bitRate: 20_000_000,
        hasAudio: false,
        format: {},
        ...metadata,
      },
      videoTranscodes: [],
      imageTranscodes: [],
    })

    mockActivities.transcodeVideoActivity.mockImplementation(
      async ({ videoSpec }: VideoActivityParams) => ({
        ...videoSpec,
        key: `dv-${videoSpec.resolution}-${videoSpec.codec}.mp4`,
      }),
    )
    mockActivities.transcodeHlsActivity.mockImplementation(async ({ codec }) => ({
      key: codec === 'hevc' ? 'hls/hevc/master.m3u8' : 'hls/master.m3u8',
      resolutions: [],
      ...(codec === 'hevc' ? { codec: 'hevc' as const } : {}),
    }))

    await transcodeVideoWorkflow(task)

    if (expectedHevc) {
      const expectH264ToneMap = expectedHevc.hdr
      expect(mockActivities.transcodeVideoActivity).toHaveBeenCalledWith(
        expect.objectContaining({
          toneMapToSdr: expectH264ToneMap,
          videoSpec: expect.objectContaining({
            resolution: '1080p',
            codec: 'h264',
            hdr: false,
            videoRange: expectH264ToneMap ? 'sdr' : undefined,
          }),
        }),
      )
      expect(mockActivities.transcodeVideoActivity).toHaveBeenCalledWith(
        expect.objectContaining({
          toneMapToSdr: false,
          videoSpec: expect.objectContaining({
            resolution: '1080p',
            codec: 'hevc',
            ...expectedHevc,
          }),
        }),
      )
      expect(mockActivities.transcodeHlsActivity).toHaveBeenCalledTimes(2)
      expect(mockActivities.transcodeHlsActivity).toHaveBeenCalledWith(
        expect.objectContaining({
          codec: 'hevc',
          toneMapToSdr: false,
          videoRange: expectedHevc.videoRange,
        }),
      )
    } else {
      expect(mockActivities.transcodeVideoActivity).not.toHaveBeenCalledWith(
        expect.objectContaining({
          videoSpec: expect.objectContaining({ codec: 'hevc' }),
        }),
      )
      expect(mockActivities.transcodeHlsActivity).toHaveBeenCalledTimes(1)
      expect(mockActivities.transcodeHlsActivity).toHaveBeenCalledWith(
        expect.objectContaining({ codec: 'h264' }),
      )
    }
  })

  it('should run audio transcoding workflow successfully', async () => {
    const task: WorkflowTask = {
      id: 'task-audio',
      assetId: 'asset-audio',
      type: WorkflowTaskType.transcode_video,
      status: WorkflowTaskStatus.pending,
      sessionId: null,
      output: null,
      payload: {
        projectId: 'proj-1',
        transcode: {
          threads: 4,
        },
      },
      createdAt: new Date(),
      updatedAt: new Date(),
      heartbeat: null,
      teamId: 'team-1',
      projectId: 'proj-1',
      uid: 'task-uid-2',
      model: null,
      inputTokens: 0,
      outputTokens: 0,
    }

    mockActivities.getAssetActivity.mockResolvedValue({
      id: 'asset-audio',
      storageKey: { key: 'audio.wav' },
      mediaType: 'audio/wav',
    })

    mockActivities.getMediaInfoActivity.mockResolvedValue({
      proxyType: 'audio',
      metadata: {
        originalWidth: 0,
        originalHeight: 0,
        duration: 30,
        bitRate: 1411200,
        frameRate: 0,
        totalFrames: 0,
        hasAudio: true,
        audioCodec: 'pcm_s16le',
        audioChannels: 2,
      },
      original: {
        key: 'audio.wav',
        filesizeInBytes: 0,
        codec: '',
      },
      videoTranscodes: [],
    })

    mockActivities.transcodeAudioActivity.mockResolvedValue({
      width: 0,
      height: 0,
      key: 'files/asset-audio/audio-audio-proxy.mp4',
    })

    await transcodeVideoWorkflow(task)

    expect(mockActivities.transcodeAudioActivity).toHaveBeenCalledWith(
      expect.objectContaining({
        assetKey: 'audio.wav',
        filePath: '/tmp/video.mp4',
        threads: 4,
      }),
    )

    expect(mockActivities.updateAssetMediaActivity).toHaveBeenCalledWith({
      assetId: 'asset-audio',
      mediaInfo: expect.objectContaining({
        proxyType: 'audio',
        videoTranscodes: [
          {
            width: 0,
            height: 0,
            key: 'files/asset-audio/audio-audio-proxy.mp4',
          },
        ],
      }),
    })

    expect(mockActivities.updateTaskStatusActivity).toHaveBeenCalledWith({
      taskId: 'task-audio',
      status: WorkflowTaskStatus.completed,
    })
  })

  it('should extract poster upfront when spec.poster is true', async () => {
    const task: WorkflowTask = {
      id: 'task-poster',
      assetId: 'asset-poster',
      type: WorkflowTaskType.transcode_video,
      status: WorkflowTaskStatus.pending,
      sessionId: null,
      output: null,
      payload: {
        projectId: 'proj-1',
        transcode: {
          poster: true,
          videoStrategy: 'best_match',
        },
      },
      createdAt: new Date(),
      updatedAt: new Date(),
      heartbeat: null,
      teamId: 'team-1',
      projectId: 'proj-1',
      uid: 'task-uid-poster',
      model: null,
      inputTokens: 0,
      outputTokens: 0,
    }

    mockActivities.getAssetActivity.mockResolvedValue({
      id: 'asset-poster',
      storageKey: { key: 'files/asset-poster/video.mp4' },
      mediaType: 'video/mp4',
    })

    mockActivities.getMediaInfoActivity.mockResolvedValue({
      proxyType: 'video',
      metadata: {
        originalWidth: 1920,
        originalHeight: 1080,
        duration: 10,
        frameRate: 30,
        totalFrames: 300,
        startTimecode: '00:00:00:00',
        bitRate: 1000,
        hasAudio: false,
        format: {},
      },
      videoTranscodes: [],
      imageTranscodes: [],
    })

    mockActivities.extractPosterActivity.mockResolvedValue({
      poster: { key: 'files/asset-poster/poster.webp' },
    })

    await transcodeVideoWorkflow(task)

    expect(mockActivities.extractPosterActivity).toHaveBeenCalledWith({
      assetKey: 'files/asset-poster/video.mp4',
      posterSpec: {
        key: 'files/asset-poster/poster.webp',
      },
      taskId: 'task-poster',
    })

    expect(mockActivities.updateAssetMediaActivity).toHaveBeenCalledWith({
      assetId: 'asset-poster',
      mediaInfo: expect.objectContaining({
        poster: { key: 'files/asset-poster/poster.webp' },
      }),
    })
  })

  it('should persist poster/sprite before transcoding proxies so previews are available early', async () => {
    const task: WorkflowTask = {
      id: 'task-sprite',
      assetId: 'asset-sprite',
      type: WorkflowTaskType.transcode_video,
      status: WorkflowTaskStatus.pending,
      sessionId: null,
      output: null,
      payload: {
        projectId: 'proj-1',
        transcode: {
          poster: true,
          sprite: true,
          videoStrategy: 'best_match',
        },
      },
      createdAt: new Date(),
      updatedAt: new Date(),
      heartbeat: null,
      teamId: 'team-1',
      projectId: 'proj-1',
      uid: 'task-uid-sprite',
      model: null,
      inputTokens: 0,
      outputTokens: 0,
    }

    mockActivities.getAssetActivity.mockResolvedValue({
      id: 'asset-sprite',
      storageKey: { key: 'files/asset-sprite/video.mp4' },
      mediaType: 'video/mp4',
    })

    mockActivities.getMediaInfoActivity.mockResolvedValue({
      proxyType: 'video',
      metadata: {
        originalWidth: 1920,
        originalHeight: 1080,
        duration: 10,
        frameRate: 30,
        totalFrames: 300,
        startTimecode: '00:00:00:00',
        bitRate: 1000,
        hasAudio: false,
        format: {},
      },
      videoTranscodes: [],
      imageTranscodes: [],
    })

    mockActivities.extractPosterActivity.mockResolvedValue({
      poster: { key: 'files/asset-sprite/poster.webp' },
    })
    mockActivities.generateSpriteActivity.mockResolvedValue({
      sprite: { key: 'files/asset-sprite/sprite.webp', frames: 100, tileX: 10, tileY: 10 },
      poster: { key: 'files/asset-sprite/poster.webp' },
    })
    mockActivities.transcodeVideoActivity.mockResolvedValue({
      key: 'files/asset-sprite/video-180p.mp4',
      width: 320,
      height: 180,
    })

    // Capture a snapshot of the media payload at each commit: the workflow mutates the same
    // `mediaInfo` object in place, so the recorded mock call args would reflect the final state.
    const commitSnapshots: Array<{ sprite?: unknown; videoTranscodes: unknown[] }> = []
    mockActivities.updateAssetMediaActivity.mockImplementation(
      (params: { mediaInfo: { sprite?: unknown; videoTranscodes?: unknown[] } }) => {
        commitSnapshots.push({
          sprite: params.mediaInfo.sprite,
          videoTranscodes: [...(params.mediaInfo.videoTranscodes ?? [])],
        })
        return Promise.resolve()
      },
    )

    await transcodeVideoWorkflow(task)

    const spriteOrder = mockActivities.generateSpriteActivity.mock.invocationCallOrder[0]
    const firstProxyOrder = mockActivities.transcodeVideoActivity.mock.invocationCallOrder[0]

    // Sprite generation must run before any proxy transcode.
    expect(spriteOrder).toBeLessThan(firstProxyOrder)

    // The media commit that carries the sprite must land before the first proxy transcode too,
    // and must not yet contain any proxy transcodes.
    const spriteCommitIndex = commitSnapshots.findIndex((snapshot) => snapshot.sprite !== undefined)
    expect(spriteCommitIndex).toBeGreaterThanOrEqual(0)
    expect(commitSnapshots[spriteCommitIndex].videoTranscodes).toEqual([])

    expect(
      mockActivities.updateAssetMediaActivity.mock.invocationCallOrder[spriteCommitIndex],
    ).toBeLessThan(firstProxyOrder)
  })

  it('tone maps HDR proxies and the 180p preview to SDR in H.264-only mode', async () => {
    const task: WorkflowTask = {
      id: 'task-hdr',
      assetId: 'asset-hdr',
      type: WorkflowTaskType.transcode_video,
      status: WorkflowTaskStatus.pending,
      sessionId: null,
      output: null,
      payload: {
        projectId: 'proj-1',
        transcode: {
          videoStrategy: 'best_match',
          poster: true,
        },
      },
      createdAt: new Date(),
      updatedAt: new Date(),
      heartbeat: null,
      teamId: 'team-1',
      projectId: 'proj-1',
      uid: 'task-uid-hdr',
      model: null,
      inputTokens: 0,
      outputTokens: 0,
    }

    mockActivities.getAssetActivity.mockResolvedValue({
      id: 'asset-hdr',
      storageKey: { key: 'hdr-video.mp4' },
      mediaType: 'video/mp4',
    })

    mockActivities.getMediaInfoActivity.mockResolvedValue({
      proxyType: 'video',
      metadata: {
        originalWidth: 1920,
        originalHeight: 1080,
        duration: 10,
        frameRate: 30,
        totalFrames: 300,
        startTimecode: '00:00:00:00',
        bitRate: 1000,
        videoBitRate: 850000,
        hasAudio: false,
        format: {},
        isHdr: true,
        hdrType: 'pq',
        colorTransfer: 'smpte2084',
        colorPrimaries: 'bt2020',
        colorSpace: 'bt2020nc',
      },
      videoTranscodes: [],
      imageTranscodes: [],
    })

    mockActivities.transcodeVideoActivity.mockImplementation(
      async (params: VideoActivityParams) => {
        return {
          key: `files/asset-hdr/video-${params.videoSpec.resolution}${params.videoSpec.hdr ? '-hdr' : ''}.mp4`,
          width: params.videoSpec.width,
          height: params.videoSpec.height,
          resolution: params.videoSpec.resolution,
          hdr: params.videoSpec.hdr,
        }
      },
    )

    await transcodeVideoWorkflow(task)

    // Poster extraction must use SDR tone mapping
    expect(mockActivities.extractPosterActivity).toHaveBeenCalledWith(
      expect.objectContaining({
        isHdr: true,
        hdrType: 'pq',
        colorTransfer: 'smpte2084',
      }),
    )

    expect(mockActivities.transcodeVideoActivity).toHaveBeenCalledWith(
      expect.objectContaining({
        toneMapToSdr: true,
        videoSpec: expect.objectContaining({
          resolution: '180p',
          hdr: false,
          videoRange: 'sdr',
        }),
      }),
    )

    expect(mockActivities.transcodeVideoActivity).toHaveBeenCalledWith(
      expect.objectContaining({
        toneMapToSdr: true,
        videoSpec: expect.objectContaining({
          resolution: '1080p',
          hdr: false,
          videoRange: 'sdr',
        }),
      }),
    )

    expect(mockActivities.transcodeVideoActivity).toHaveBeenCalledTimes(2)

    expect(mockActivities.updateTaskStatusActivity).toHaveBeenCalledWith({
      taskId: 'task-hdr',
      status: WorkflowTaskStatus.completed,
    })
  })

  it('should transcode only SDR proxy and SDR 180p preview when source is SDR', async () => {
    const task: WorkflowTask = {
      id: 'task-sdr-source',
      assetId: 'asset-sdr-source',
      type: WorkflowTaskType.transcode_video,
      status: WorkflowTaskStatus.pending,
      sessionId: null,
      output: null,
      payload: {
        projectId: 'proj-1',
        transcode: {
          videoStrategy: 'best_match',
          poster: true,
        },
      },
      createdAt: new Date(),
      updatedAt: new Date(),
      heartbeat: null,
      teamId: 'team-1',
      projectId: 'proj-1',
      uid: 'task-uid-sdr-source',
      model: null,
      inputTokens: 0,
      outputTokens: 0,
    }

    mockActivities.getAssetActivity.mockResolvedValue({
      id: 'asset-sdr-source',
      storageKey: { key: 'sdr-video.mp4' },
      mediaType: 'video/mp4',
    })

    mockActivities.getMediaInfoActivity.mockResolvedValue({
      proxyType: 'video',
      metadata: {
        originalWidth: 1920,
        originalHeight: 1080,
        duration: 10,
        frameRate: 30,
        totalFrames: 300,
        startTimecode: '00:00:00:00',
        bitRate: 1000,
        videoBitRate: 850000,
        hasAudio: false,
        format: {},
        isHdr: false,
      },
      videoTranscodes: [],
      imageTranscodes: [],
    })

    mockActivities.transcodeVideoActivity.mockImplementation(
      async (params: VideoActivityParams) => {
        return {
          key: `files/asset-sdr-source/video-${params.videoSpec.resolution}.mp4`,
          width: params.videoSpec.width,
          height: params.videoSpec.height,
          resolution: params.videoSpec.resolution,
          hdr: params.videoSpec.hdr,
        }
      },
    )

    await transcodeVideoWorkflow(task)

    // 180p preview must be generated as SDR (hdr: false)
    expect(mockActivities.transcodeVideoActivity).toHaveBeenCalledWith(
      expect.objectContaining({
        videoSpec: expect.objectContaining({
          resolution: '180p',
          hdr: false,
        }),
      }),
    )

    // Main resolution (1080p) must be generated as SDR (hdr: false)
    expect(mockActivities.transcodeVideoActivity).toHaveBeenCalledWith(
      expect.objectContaining({
        videoSpec: expect.objectContaining({
          resolution: '1080p',
          hdr: false,
        }),
      }),
    )

    // No calls should have been made with hdr: true for SDR source
    const calls = mockActivities.transcodeVideoActivity.mock.calls
    const hdrCalls = calls.filter(
      (c: unknown[]) => (c[0] as { videoSpec: { hdr?: boolean } }).videoSpec.hdr === true,
    )
    expect(hdrCalls).toHaveLength(0)

    expect(mockActivities.updateTaskStatusActivity).toHaveBeenCalledWith({
      taskId: 'task-sdr-source',
      status: WorkflowTaskStatus.completed,
    })
  })

  it('should trigger HLS transcoding when hlsEnabled is true', async () => {
    const task: WorkflowTask = {
      id: 'task-hls',
      assetId: 'asset-hls',
      type: WorkflowTaskType.transcode_video,
      status: WorkflowTaskStatus.pending,
      sessionId: null,
      output: null,
      payload: {
        projectId: 'proj-1',
        transcode: {
          videoStrategy: 'best_match',
          hlsEnabled: true,
          hlsResolutions: ['480p', '720p', '1080p'],
        },
      },
      createdAt: new Date(),
      updatedAt: new Date(),
      heartbeat: null,
      teamId: 'team-1',
      projectId: 'proj-1',
      uid: 'task-uid-hls',
      model: null,
      inputTokens: 0,
      outputTokens: 0,
    }

    mockActivities.getAssetActivity.mockResolvedValue({
      id: 'asset-hls',
      storageKey: { key: 'files/asset-hls/video.mp4' },
      mediaType: 'video/mp4',
    })

    mockActivities.getMediaInfoActivity.mockResolvedValue({
      proxyType: 'video',
      metadata: {
        originalWidth: 1920,
        originalHeight: 1080,
        duration: 10,
        frameRate: 30,
        totalFrames: 300,
        startTimecode: '00:00:00:00',
        bitRate: 1000,
        videoBitRate: 850000,
        hasAudio: false,
        format: {},
      },
      videoTranscodes: [],
      imageTranscodes: [],
    })

    mockActivities.transcodeVideoActivity.mockResolvedValue({
      key: 'files/asset-hls/video-1080p.mp4',
      width: 1920,
      height: 1080,
      resolution: '1080p',
    })

    mockActivities.transcodeHlsActivity.mockResolvedValue({
      key: 'files/asset-hls/hls/master.m3u8',
      resolutions: [
        { resolution: '1080p', width: 1920, height: 1080 },
        { resolution: '720p', width: 1280, height: 720 },
        { resolution: '480p', width: 854, height: 480 },
      ],
    })

    await transcodeVideoWorkflow(task)

    expect(mockActivities.transcodeHlsActivity).toHaveBeenCalledWith(
      expect.objectContaining({
        taskId: 'task-hls',
        assetKey: 'files/asset-hls/video.mp4',
        filePath: '/tmp/video.mp4',
        ladders: ['1080p', '720p', '480p'],
        originalWidth: 1920,
        originalHeight: 1080,
      }),
    )

    expect(mockActivities.updateAssetMediaActivity).toHaveBeenCalledWith({
      assetId: 'asset-hls',
      mediaInfo: expect.objectContaining({
        isHls: true,
        hls: {
          key: 'files/asset-hls/hls/master.m3u8',
          resolutions: [
            { resolution: '1080p', width: 1920, height: 1080 },
            { resolution: '720p', width: 1280, height: 720 },
            { resolution: '480p', width: 854, height: 480 },
          ],
        },
      }),
    })

    expect(mockActivities.updateTaskStatusActivity).toHaveBeenCalledWith({
      taskId: 'task-hls',
      status: WorkflowTaskStatus.completed,
    })
  })

  it('should transcode selected multi resolutions when videoStrategy is multi', () => {
    const task: WorkflowTask = {
      id: 'task-multi',
      assetId: 'asset-multi',
      type: WorkflowTaskType.transcode_video,
      status: WorkflowTaskStatus.pending,
      sessionId: null,
      output: null,
      payload: {
        projectId: 'proj-1',
        transcode: {
          videoStrategy: 'multi',
          videoResolutions: ['720p', '1080p', '2160p'],
        },
      },
      createdAt: new Date(),
      updatedAt: new Date(),
      heartbeat: null,
      teamId: 'team-1',
      projectId: 'proj-1',
      uid: 'task-uid',
      model: null,
      inputTokens: 0,
      outputTokens: 0,
    }

    mockActivities.getAssetActivity.mockResolvedValue({
      id: 'asset-multi',
      storageKey: { key: 'files/asset-multi/video.mp4' },
      mediaType: 'video/mp4',
    })

    mockActivities.getMediaInfoActivity.mockResolvedValue({
      proxyType: 'video',
      metadata: {
        originalWidth: 1920,
        originalHeight: 1080,
        duration: 10,
        frameRate: 30,
        totalFrames: 300,
        startTimecode: '00:00:00:00',
        bitRate: 1000,
        hasAudio: false,
        format: {},
      },
      videoTranscodes: [],
      imageTranscodes: [],
    })

    mockActivities.transcodeVideoActivity.mockImplementation(
      async (params: VideoActivityParams) => ({
        key: `files/asset-multi/${params.videoSpec.resolution}.mp4`,
        width: params.videoSpec.width,
        height: params.videoSpec.height,
        resolution: params.videoSpec.resolution,
      }),
    )

    return transcodeVideoWorkflow(task).then(() => {
      // 180p preview + 1080p + 720p (2160p is skipped since > 1920)
      expect(mockActivities.transcodeVideoActivity).toHaveBeenCalledTimes(3)

      expect(mockActivities.transcodeVideoActivity).toHaveBeenCalledWith(
        expect.objectContaining({
          videoSpec: expect.objectContaining({ resolution: '180p' }),
        }),
      )
      expect(mockActivities.transcodeVideoActivity).toHaveBeenCalledWith(
        expect.objectContaining({
          videoSpec: expect.objectContaining({ resolution: '1080p' }),
        }),
      )
      expect(mockActivities.transcodeVideoActivity).toHaveBeenCalledWith(
        expect.objectContaining({
          videoSpec: expect.objectContaining({ resolution: '720p' }),
        }),
      )
    })
  })

  it('should mark task and asset as failed when an activity fails', async () => {
    const task: WorkflowTask = {
      id: 'task-fail',
      assetId: 'asset-fail',
      type: WorkflowTaskType.transcode_video,
      status: WorkflowTaskStatus.pending,
      sessionId: null,
      output: null,
      payload: {
        projectId: 'proj-1',
        transcode: { videoStrategy: 'best_match' },
      },
      createdAt: new Date(),
      updatedAt: new Date(),
      heartbeat: null,
      teamId: 'team-1',
      projectId: 'proj-1',
      uid: 'task-uid',
      model: null,
      inputTokens: 0,
      outputTokens: 0,
    }

    mockActivities.getAssetActivity.mockResolvedValue({
      id: 'asset-fail',
      name: 'fail.mp4',
      storageKey: { key: 'files/asset-fail/fail.mp4' },
      status: AssetStatus.uploading,
    })

    mockActivities.getMediaInfoActivity.mockRejectedValue(new Error('FFprobe failed to read media'))

    await expect(transcodeVideoWorkflow(task)).rejects.toThrow('FFprobe failed to read media')

    expect(mockActivities.updateTaskStatusActivity).toHaveBeenCalledWith({
      taskId: 'task-fail',
      status: 'failed',
      output: { error: 'FFprobe failed to read media' },
    })

    expect(mockActivities.updateAssetStatusActivity).toHaveBeenCalledWith({
      assetId: 'asset-fail',
      status: 'failed',
      error: 'FFprobe failed to read media',
    })
  })

  it('should mark task as failed but keep asset as processed when post-transcode activity fails', async () => {
    const task: WorkflowTask = {
      id: 'task-post-fail',
      assetId: 'asset-post-fail',
      type: WorkflowTaskType.transcode_video,
      status: WorkflowTaskStatus.pending,
      sessionId: null,
      output: null,
      payload: {
        projectId: 'proj-1',
        transcode: { videoStrategy: 'best_match' },
      },
      createdAt: new Date(),
      updatedAt: new Date(),
      heartbeat: null,
      teamId: 'team-1',
      projectId: 'proj-1',
      uid: 'task-uid',
      model: null,
      inputTokens: 0,
      outputTokens: 0,
    }

    mockActivities.getAssetActivity.mockResolvedValue({
      id: 'asset-post-fail',
      name: 'video.mp4',
      storageKey: { key: 'files/asset-post-fail/video.mp4' },
      status: AssetStatus.uploading,
      mediaType: 'video/mp4',
    })

    mockActivities.getMediaInfoActivity.mockResolvedValue({
      proxyType: 'video',
      metadata: {
        originalWidth: 1920,
        originalHeight: 1080,
        duration: 10,
        frameRate: 30,
        totalFrames: 300,
        startTimecode: '00:00:00:00',
        bitRate: 1000,
        hasAudio: false,
        format: {},
      },
      videoTranscodes: [],
      imageTranscodes: [],
    })

    mockActivities.transcodeVideoActivity.mockResolvedValue({
      key: 'v.mp4',
      width: 1920,
      height: 1080,
    })

    mockActivities.createEmbeddingTaskIfEnabledActivity.mockRejectedValue(
      new Error('Embedding creation failed'),
    )

    await expect(transcodeVideoWorkflow(task)).rejects.toThrow('Embedding creation failed')

    expect(mockActivities.updateTaskStatusActivity).toHaveBeenCalledWith({
      taskId: 'task-post-fail',
      status: 'failed',
      output: { error: 'Embedding creation failed' },
    })

    expect(mockActivities.updateAssetStatusActivity).toHaveBeenCalledWith({
      assetId: 'asset-post-fail',
      status: 'processed',
    })

    expect(mockActivities.updateAssetStatusActivity).not.toHaveBeenCalledWith(
      expect.objectContaining({
        status: 'failed',
      }),
    )
  })
})
