import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest'
import { prisma, WatermarkFileStatus, WorkflowTaskStatus, WorkflowTaskType } from '@shumai/db'
import { setupTestDbHooks } from '@shumai/db/test'
import { workflowService, TaskQueueTranscode } from '@shumai/workflow-core'
import { initTranscodeWorkflows } from '@shumai/transcode'
import { assetService } from '@shumai/core/src/asset/asset'
import { watermarkService } from '@shumai/core/src/watermark/watermark'
import { shareService } from '@shumai/core/src/share/share'
import { s3Service } from '@shumai/core/src/s3/s3'
import { fileURLToPath } from 'url'
import * as path from 'path'
import * as fs from 'fs'
import type { WatermarkConfigSpec } from '@shumai/dtos'

const currentDir = path.dirname(fileURLToPath(import.meta.url))
const fixturesDir = path.resolve(currentDir, '../fixtures')

describe('Workflow E2E - transcodeWatermarkWorkflow', () => {
  setupTestDbHooks()

  beforeAll(async () => {
    process.env.S3_BUCKET = 'shumai-e2e-test-bucket-watermark'

    initTranscodeWorkflows()
    await workflowService.startWorkers(TaskQueueTranscode)
  })

  afterAll(async () => {
    await workflowService.shutdownWorkers()
    workflowService.close()
    vi.restoreAllMocks()
    try {
      await s3Service.deletePrefix('shumai-e2e-test-bucket-watermark', '')
    } catch (err) {
      console.error('Failed to clean up E2E storage folder:', err)
    }
  })

  it('should generate watermark proxy for an image asset and update sharelink status to ready', async () => {
    // 1. Seed Database
    const team = await prisma.team.create({
      data: { name: 'E2E Watermark Team' },
    })
    const projectFolder = await prisma.asset.create({
      data: { name: 'root', type: 'root', status: 'processed' },
    })
    const project = await prisma.project.create({
      data: { name: 'E2E Watermark Project', teamId: team.id, rootFolderId: projectFolder.id },
    })

    const storageKey = await prisma.storageKey.create({
      data: { key: 'files/e2e-watermark-asset/original.png' },
    })

    const sampleImagePath = path.join(fixturesDir, 'sample.png')
    let sampleBuffer: Buffer
    if (fs.existsSync(sampleImagePath)) {
      sampleBuffer = fs.readFileSync(sampleImagePath)
    } else {
      // Minimal 1x1 PNG fallback if fixture is missing
      sampleBuffer = Buffer.from(
        'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
        'base64',
      )
    }

    await s3Service.putObject(
      'shumai-e2e-test-bucket-watermark',
      storageKey.key,
      sampleBuffer,
      sampleBuffer.length,
      'image/png',
    )

    const asset = await prisma.asset.create({
      data: {
        name: 'sample.png',
        type: 'file',
        mediaType: 'image/png',
        status: 'processed',
        projectId: project.id,
        storageKeyId: storageKey.id,
        media: {
          duration: 0,
          filesize: sampleBuffer.length,
          frames: 0,
          proxyType: 'image',
          imageTranscodes: [
            { key: storageKey.key, width: 100, height: 100, quality: 90, format: 'webp' },
          ],
          videoTranscodes: [],
          videoPreview: { width: 100, height: 100 },
          finishedAt: new Date().toISOString(),
          metadata: {
            originalWidth: 100,
            originalHeight: 100,
            duration: 0,
            bitRate: 0,
            frameRate: 0,
            totalFrames: 0,
            startTimecode: '00:00:00:00',
            hasAudio: false,
            format: {},
          },
          original: {
            key: storageKey.key,
            filesizeInBytes: sampleBuffer.length,
            codec: '',
          },
        },
      },
    })

    const shareLink = await shareService.createShareLink(project.id, {
      name: 'Public Watermarked Share',
    })
    await shareService.addAssetToShare(shareLink.id, { assetIds: [asset.id] })

    const watermarkConfig: WatermarkConfigSpec = {
      blocks: [
        {
          id: 'b1',
          type: 'text',
          x: 0.5,
          y: 0.5,
          opacity: 0.5,
          rotation: 0,
          text: 'CONFIDENTIAL E2E',
          size: 0.2,
          color: '#FF0000',
        },
      ],
    }

    // 2. Enable Watermark on Sharelink
    const updatedShare = await watermarkService.updateShareLinkWatermark(
      shareLink.id,
      true,
      watermarkConfig,
    )
    expect(updatedShare.watermarkStatus).toBe('processing')

    // 3. Poll for WorkflowTask completion & ShareLink status 'ready'
    let finalShare = await shareService.getShareLink(shareLink.id)
    const startTime = Date.now()
    while (finalShare.watermarkStatus === 'processing' && Date.now() - startTime < 15000) {
      await new Promise((resolve) => setTimeout(resolve, 500))
      finalShare = await shareService.getShareLink(shareLink.id)
    }

    expect(finalShare.watermarkStatus).toBe('ready')

    // Verify WatermarkFile record was created and completed
    const watermarkFile = await prisma.watermarkFile.findUnique({
      where: {
        // eslint-disable-next-line @typescript-eslint/naming-convention
        assetId_watermarkConfigId: {
          assetId: asset.id,
          watermarkConfigId: updatedShare.watermarkConfigId!,
        },
      },
    })

    expect(watermarkFile).toBeDefined()
    expect(watermarkFile?.status).toBe(WatermarkFileStatus.completed)
    expect(watermarkFile?.media).toBeDefined()
    expect(watermarkFile?.media?.imageTranscodes?.length).toBeGreaterThan(0)
  })

  it('should generate watermark proxy for a video asset and update sharelink status to ready', async () => {
    // 1. Seed Database
    const team = await prisma.team.create({
      data: { name: 'E2E Watermark Video Team' },
    })
    const projectFolder = await prisma.asset.create({
      data: { name: 'root', type: 'root', status: 'processed' },
    })
    const project = await prisma.project.create({
      data: {
        name: 'E2E Watermark Video Project',
        teamId: team.id,
        rootFolderId: projectFolder.id,
      },
    })

    const storageKey = await prisma.storageKey.create({
      data: { key: 'files/e2e-watermark-video/original.mp4' },
    })

    const videoPath = path.join(fixturesDir, 'small.mp4')
    const videoBuffer = fs.readFileSync(videoPath)
    await s3Service.putObject(
      'shumai-e2e-test-bucket-watermark',
      storageKey.key,
      videoBuffer,
      videoBuffer.length,
      'video/mp4',
    )

    const asset = await prisma.asset.create({
      data: {
        name: 'small.mp4',
        type: 'file',
        mediaType: 'video/mp4',
        status: 'processed',
        projectId: project.id,
        storageKeyId: storageKey.id,
        media: {
          duration: 1,
          filesize: videoBuffer.length,
          frames: 30,
          proxyType: 'video',
          imageTranscodes: [],
          videoTranscodes: [{ key: storageKey.key, width: 640, height: 360, resolution: '360p' }],
          videoPreview: { width: 640, height: 360 },
          finishedAt: new Date().toISOString(),
          metadata: {
            originalWidth: 640,
            originalHeight: 360,
            duration: 1,
            bitRate: 0,
            frameRate: 30,
            totalFrames: 30,
            startTimecode: '00:00:00:00',
            hasAudio: false,
            format: {},
          },
          original: {
            key: storageKey.key,
            filesizeInBytes: videoBuffer.length,
            codec: '',
          },
        },
      },
    })

    const shareLink = await shareService.createShareLink(project.id, {
      name: 'Public Watermarked Video Share',
    })
    await shareService.addAssetToShare(shareLink.id, { assetIds: [asset.id] })

    const watermarkConfig: WatermarkConfigSpec = {
      blocks: [
        {
          id: 'b1',
          type: 'text',
          x: 0.5,
          y: 0.5,
          opacity: 0.5,
          rotation: 0,
          text: 'CONFIDENTIAL VIDEO',
          size: 0.2,
          color: '#FF0000',
        },
      ],
    }

    // 2. Enable Watermark on Sharelink
    const updatedShare = await watermarkService.updateShareLinkWatermark(
      shareLink.id,
      true,
      watermarkConfig,
    )
    expect(updatedShare.watermarkStatus).toBe('processing')

    // 3. Poll for WorkflowTask completion & ShareLink status 'ready'
    let finalShare = await shareService.getShareLink(shareLink.id)
    const startTime = Date.now()
    while (finalShare.watermarkStatus === 'processing' && Date.now() - startTime < 30000) {
      await new Promise((resolve) => setTimeout(resolve, 500))
      finalShare = await shareService.getShareLink(shareLink.id)
    }

    expect(finalShare.watermarkStatus).toBe('ready')

    const watermarkFile = await prisma.watermarkFile.findUnique({
      where: {
        // eslint-disable-next-line @typescript-eslint/naming-convention
        assetId_watermarkConfigId: {
          assetId: asset.id,
          watermarkConfigId: updatedShare.watermarkConfigId!,
        },
      },
    })

    expect(watermarkFile).toBeDefined()
    expect(watermarkFile?.status).toBe(WatermarkFileStatus.completed)
    expect(watermarkFile?.media).toBeDefined()
    // The transcoded proxy should be watermarked, producing exactly one proxy.
    const mediaInfo = watermarkFile?.media as PrismaJson.MediaInfo | null
    expect(mediaInfo?.videoTranscodes?.length).toBe(1)
    expect(mediaInfo?.videoTranscodes?.[0].resolution).toBe('360p')
  })

  it('should generate watermark proxy for a 3d asset from turntable video and update sharelink status to ready', async () => {
    // 1. Seed Database
    const team = await prisma.team.create({
      data: { name: 'E2E Watermark 3D Team' },
    })
    const projectFolder = await prisma.asset.create({
      data: { name: 'root', type: 'root', status: 'processed' },
    })
    const project = await prisma.project.create({
      data: {
        name: 'E2E Watermark 3D Project',
        teamId: team.id,
        rootFolderId: projectFolder.id,
      },
    })

    const storageKey = await prisma.storageKey.create({
      data: { key: 'files/e2e-watermark-3d/model.glb' },
    })

    const turntableKey = 'files/e2e-watermark-3d/turntable.mp4'
    const videoPath = path.join(fixturesDir, 'small.mp4')
    const videoBuffer = fs.readFileSync(videoPath)
    await s3Service.putObject(
      'shumai-e2e-test-bucket-watermark',
      turntableKey,
      videoBuffer,
      videoBuffer.length,
      'video/mp4',
    )

    const asset = await prisma.asset.create({
      data: {
        name: 'model.glb',
        type: 'file',
        mediaType: 'model/gltf-binary',
        status: 'processed',
        projectId: project.id,
        storageKeyId: storageKey.id,
        media: {
          duration: 1,
          filesize: videoBuffer.length,
          frames: 30,
          proxyType: '3d',
          imageTranscodes: [],
          videoTranscodes: [{ key: turntableKey, width: 640, height: 360, resolution: '360p' }],
          videoPreview: { key: turntableKey, width: 640, height: 360, resolution: '360p' },
          poster: { key: 'files/e2e-watermark-3d/poster.webp' },
          finishedAt: new Date().toISOString(),
          metadata: {
            originalWidth: 640,
            originalHeight: 360,
            duration: 1,
            bitRate: 0,
            frameRate: 30,
            totalFrames: 30,
            startTimecode: '00:00:00:00',
            hasAudio: false,
            format: {},
          },
          original: {
            key: storageKey.key,
            filesizeInBytes: 100,
            codec: '',
          },
        },
      },
    })

    const shareLink = await shareService.createShareLink(project.id, {
      name: 'Public Watermarked 3D Share',
    })
    await shareService.addAssetToShare(shareLink.id, { assetIds: [asset.id] })

    const watermarkConfig: WatermarkConfigSpec = {
      blocks: [
        {
          id: 'b1',
          type: 'text',
          x: 0.5,
          y: 0.5,
          opacity: 0.5,
          rotation: 0,
          text: 'CONFIDENTIAL 3D',
          size: 0.2,
          color: '#FF0000',
        },
      ],
    }

    const updatedShare = await watermarkService.updateShareLinkWatermark(
      shareLink.id,
      true,
      watermarkConfig,
    )
    expect(updatedShare.watermarkStatus).toBe('processing')

    let share = await shareService.getShareLink(shareLink.id)
    const startTime = Date.now()
    while (share.watermarkStatus === 'processing' && Date.now() - startTime < 60000) {
      await new Promise((resolve) => setTimeout(resolve, 500))
      share = await shareService.getShareLink(shareLink.id)
    }
    expect(share.watermarkStatus).toBe('ready')

    const wf = await prisma.watermarkFile.findUnique({
      where: {
        // eslint-disable-next-line @typescript-eslint/naming-convention
        assetId_watermarkConfigId: {
          assetId: asset.id,
          watermarkConfigId: updatedShare.watermarkConfigId!,
        },
      },
    })
    expect(wf).toBeDefined()
    expect(wf?.status).toBe(WatermarkFileStatus.completed)
    const media = wf?.media as PrismaJson.MediaInfo
    expect(media.proxyType).toBe('3d')
    expect(media.videoTranscodes?.length).toBeGreaterThan(0)
    expect(media.videoPreview?.key).toBe(media.videoTranscodes?.[0]?.key)
  })

  it('should watermark a newly added asset after the sharelink is already ready', async () => {
    // 1. Seed Database
    const team = await prisma.team.create({
      data: { name: 'E2E Watermark Team' },
    })
    const projectFolder = await prisma.asset.create({
      data: { name: 'root', type: 'root', status: 'processed' },
    })
    const project = await prisma.project.create({
      data: { name: 'E2E Watermark Project', teamId: team.id, rootFolderId: projectFolder.id },
    })

    const readSampleImage = (): Buffer => {
      const sampleImagePath = path.join(fixturesDir, 'sample.png')
      if (fs.existsSync(sampleImagePath)) {
        return fs.readFileSync(sampleImagePath)
      }
      // Minimal 1x1 PNG fallback if fixture is missing
      return Buffer.from(
        'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
        'base64',
      )
    }

    const createImageAsset = async (key: string, name: string) => {
      const buffer = readSampleImage()
      const storageKey = await prisma.storageKey.create({ data: { key } })
      await s3Service.putObject(
        'shumai-e2e-test-bucket-watermark',
        key,
        buffer,
        buffer.length,
        'image/png',
      )
      return await prisma.asset.create({
        data: {
          name,
          type: 'file',
          mediaType: 'image/png',
          status: 'processed',
          projectId: project.id,
          storageKeyId: storageKey.id,
          media: {
            duration: 0,
            filesize: buffer.length,
            frames: 0,
            proxyType: 'image',
            imageTranscodes: [{ key, width: 100, height: 100, quality: 90, format: 'webp' }],
            videoTranscodes: [],
            videoPreview: { width: 100, height: 100 },
            finishedAt: new Date().toISOString(),
            metadata: {
              originalWidth: 100,
              originalHeight: 100,
              duration: 0,
              bitRate: 0,
              frameRate: 0,
              totalFrames: 0,
              startTimecode: '00:00:00:00',
              hasAudio: false,
              format: {},
            },
            original: {
              key,
              filesizeInBytes: buffer.length,
              codec: '',
            },
          },
        },
      })
    }

    const assetA = await createImageAsset('files/e2e-add-after-ready/a.png', 'a.png')
    const shareLink = await shareService.createShareLink(project.id, {
      name: 'Public Watermarked Share',
    })
    await shareService.addAssetToShare(shareLink.id, { assetIds: [assetA.id] })

    const watermarkConfig: WatermarkConfigSpec = {
      blocks: [
        {
          id: 'b1',
          type: 'text',
          x: 0.5,
          y: 0.5,
          opacity: 0.5,
          rotation: 0,
          text: 'CONFIDENTIAL E2E',
          size: 0.2,
          color: '#FF0000',
        },
      ],
    }

    // 2. Enable Watermark on Sharelink and wait for initial 'ready'
    const updatedShare = await watermarkService.updateShareLinkWatermark(
      shareLink.id,
      true,
      watermarkConfig,
    )
    expect(updatedShare.watermarkStatus).toBe('processing')

    let share = await shareService.getShareLink(shareLink.id)
    let startTime = Date.now()
    while (share.watermarkStatus === 'processing' && Date.now() - startTime < 30000) {
      await new Promise((resolve) => setTimeout(resolve, 500))
      share = await shareService.getShareLink(shareLink.id)
    }
    expect(share.watermarkStatus).toBe('ready')
    expect(share.watermarkConfigId).toBe(updatedShare.watermarkConfigId)

    // 3. Add a NEW asset to the ready sharelink
    const assetB = await createImageAsset('files/e2e-add-after-ready/b.png', 'b.png')
    await shareService.addAssetToShare(shareLink.id, { assetIds: [assetB.id] })

    // 4. Status flips back to 'processing' while the new asset is transcoded
    share = await shareService.getShareLink(shareLink.id)
    expect(share.watermarkStatus).toBe('processing')

    // 5. Poll until the sharelink is 'ready' again
    startTime = Date.now()
    while (share.watermarkStatus === 'processing' && Date.now() - startTime < 30000) {
      await new Promise((resolve) => setTimeout(resolve, 500))
      share = await shareService.getShareLink(shareLink.id)
    }
    expect(share.watermarkStatus).toBe('ready')

    // 6. Both assets now have completed watermark files
    for (const asset of [assetA, assetB]) {
      const wf = await prisma.watermarkFile.findUnique({
        where: {
          // eslint-disable-next-line @typescript-eslint/naming-convention
          assetId_watermarkConfigId: {
            assetId: asset.id,
            watermarkConfigId: updatedShare.watermarkConfigId!,
          },
        },
      })
      expect(wf).toBeDefined()
      expect(wf?.status).toBe(WatermarkFileStatus.completed)
    }
  })

  it('should automatically watermark new versions added or uploaded to a stack across multiple watermarked shares', async () => {
    const team = await prisma.team.create({
      data: { name: 'E2E Multi-Share Stack Team' },
    })
    const projectFolder = await prisma.asset.create({
      data: { name: 'root', type: 'root', status: 'processed' },
    })
    const project = await prisma.project.create({
      data: {
        name: 'E2E Multi-Share Stack Project',
        teamId: team.id,
        rootFolderId: projectFolder.id,
      },
    })
    const user = await prisma.user.create({
      data: { name: 'Owner', email: `e2e-wm-stack-${Date.now()}@test.com` },
    })

    const sampleImagePath = path.join(fixturesDir, 'sample.png')
    const sampleBuffer = fs.existsSync(sampleImagePath)
      ? fs.readFileSync(sampleImagePath)
      : Buffer.from(
          'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
          'base64',
        )

    const createProcessedImage = async (key: string, name: string, parentId: string) => {
      const storageKey = await prisma.storageKey.create({ data: { key } })
      await s3Service.putObject(
        'shumai-e2e-test-bucket-watermark',
        key,
        sampleBuffer,
        sampleBuffer.length,
        'image/png',
      )
      return await prisma.asset.create({
        data: {
          name,
          type: 'file',
          mediaType: 'image/png',
          status: 'processed',
          projectId: project.id,
          parentId,
          storageKeyId: storageKey.id,
          media: {
            duration: 0,
            filesize: sampleBuffer.length,
            frames: 0,
            proxyType: 'image',
            imageTranscodes: [{ key, width: 100, height: 100, quality: 90, format: 'webp' }],
            videoTranscodes: [],
            videoPreview: { width: 100, height: 100 },
            finishedAt: new Date().toISOString(),
            metadata: {
              originalWidth: 100,
              originalHeight: 100,
              duration: 0,
              bitRate: 0,
              frameRate: 0,
              totalFrames: 0,
              startTimecode: '00:00:00:00',
              hasAudio: false,
              format: {},
            },
            original: { key, filesizeInBytes: sampleBuffer.length, codec: '' },
          },
        },
      })
    }

    const waitShareReady = async (shareId: string) => {
      let share = await shareService.getShareLink(shareId)
      const startTime = Date.now()
      while (share.watermarkStatus === 'processing' && Date.now() - startTime < 30000) {
        await new Promise((resolve) => setTimeout(resolve, 300))
        share = await shareService.getShareLink(shareId)
      }
      return share
    }

    const stack = await prisma.asset.create({
      data: {
        name: '',
        type: 'version_stack',
        status: 'uploaded',
        projectId: project.id,
        parentId: projectFolder.id,
        fileCount: 1,
      },
    })
    const v1 = await createProcessedImage('files/e2e-stack-sync/v1.png', 'v1.png', stack.id)

    const shareA = await shareService.createShareLink(project.id, { name: 'Share A' })
    const shareB = await shareService.createShareLink(project.id, { name: 'Share B' })
    await shareService.addAssetToShare(shareA.id, { assetIds: [stack.id] })
    await shareService.addAssetToShare(shareB.id, { assetIds: [stack.id] })

    const wmA = await watermarkService.updateShareLinkWatermark(shareA.id, true, {
      blocks: [
        {
          id: 'a1',
          type: 'text',
          x: 0.5,
          y: 0.5,
          opacity: 0.5,
          rotation: 0,
          text: 'WATERMARK A',
          size: 0.2,
          color: '#FF0000',
        },
      ],
    })
    const wmB = await watermarkService.updateShareLinkWatermark(shareB.id, true, {
      blocks: [
        {
          id: 'b1',
          type: 'text',
          x: 0.5,
          y: 0.5,
          opacity: 0.5,
          rotation: 0,
          text: 'WATERMARK B',
          size: 0.2,
          color: '#0000FF',
        },
      ],
    })

    expect((await waitShareReady(shareA.id)).watermarkStatus).toBe('ready')
    expect((await waitShareReady(shareB.id)).watermarkStatus).toBe('ready')

    // 1. Move an existing processed file into the shared version stack
    const v2 = await createProcessedImage('files/e2e-stack-sync/v2.png', 'v2.png', projectFolder.id)
    await assetService.reparentAssets({
      newParentId: stack.id,
      assetIds: [v2.id],
      creatorId: user.id,
    })

    expect((await waitShareReady(shareA.id)).watermarkStatus).toBe('ready')
    expect((await waitShareReady(shareB.id)).watermarkStatus).toBe('ready')

    // 2. Upload a brand-new image into the shared version stack and let primary transcode trigger watermarks
    const v3Key = 'files/e2e-stack-sync/v3.png'
    const v3StorageKey = await prisma.storageKey.create({ data: { key: v3Key } })
    await s3Service.putObject(
      'shumai-e2e-test-bucket-watermark',
      v3Key,
      sampleBuffer,
      sampleBuffer.length,
      'image/png',
    )
    const v3 = await prisma.asset.create({
      data: {
        name: 'v3.png',
        type: 'file',
        mediaType: 'image/png',
        status: 'uploaded',
        projectId: project.id,
        parentId: stack.id,
        storageKeyId: v3StorageKey.id,
      },
    })
    await prisma.workflowTask.create({
      data: {
        assetId: v3.id,
        type: WorkflowTaskType.transcode_image,
        status: WorkflowTaskStatus.pending,
        teamId: team.id,
        projectId: project.id,
        payload: {
          projectId: project.id,
          transcode: { thumbnail: true },
        },
      },
    })

    // Wait for v3's primary transcode + both share watermark transcodes to complete
    const waitWatermarkCompleted = async (assetId: string, watermarkConfigId: string) => {
      const startTime = Date.now()
      while (Date.now() - startTime < 30000) {
        const wf = await prisma.watermarkFile.findUnique({
          where: {
            // eslint-disable-next-line @typescript-eslint/naming-convention
            assetId_watermarkConfigId: { assetId, watermarkConfigId },
          },
        })
        if (wf?.status === WatermarkFileStatus.completed) return wf
        await new Promise((resolve) => setTimeout(resolve, 300))
      }
      return null
    }

    for (const asset of [v1, v2, v3]) {
      for (const configId of [wmA.watermarkConfigId!, wmB.watermarkConfigId!]) {
        const wf = await waitWatermarkCompleted(asset.id, configId)
        expect(wf).not.toBeNull()
        expect(wf?.status).toBe(WatermarkFileStatus.completed)
        expect(wf?.media?.imageTranscodes?.[0]?.key).toContain(`watermark-${configId}`)
      }
    }

    expect((await waitShareReady(shareA.id)).watermarkStatus).toBe('ready')
    expect((await waitShareReady(shareB.id)).watermarkStatus).toBe('ready')
  })
})
