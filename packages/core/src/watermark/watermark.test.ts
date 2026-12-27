import { prisma } from '@shumai/db'
import { mediaFixture, setupTestDbHooks } from '@shumai/db/test'
import { WatermarkService, watermarkService } from '@shumai/core/src/watermark/watermark'
import { generateWatermarkSvg } from '@shumai/core/src/watermark/watermark-svg'
import { shareService } from '@shumai/core/src/share/share'
import { teamService } from '@shumai/core/src/team/team'
import { s3Service } from '@shumai/core/src/s3/s3'
import { computeWatermarkConfigHash } from '@shumai/core/src/watermark/watermark-hash'
import type { WatermarkConfigSpec } from '@shumai/dtos'
import { beforeEach, describe, expect, it, vi } from 'vitest'

describe('WatermarkService', () => {
  setupTestDbHooks()

  const sampleConfig: WatermarkConfigSpec = {
    blocks: [
      {
        id: 'block-1',
        type: 'text',
        x: 0.5,
        y: 0.5,
        opacity: 0.8,
        rotation: -30,
        text: 'CONFIDENTIAL',
        size: 0.2,
        color: '#FF0000',
      },
    ],
  }

  it('should compute deterministic hash ignoring block id and block order', () => {
    const config1: WatermarkConfigSpec = {
      blocks: [
        {
          id: 'b1',
          type: 'text',
          x: 0.5,
          y: 0.5,
          opacity: 0.5,
          rotation: 0,
          text: 'A',
          size: 0.1,
          color: '#FFFFFF',
        },
        {
          id: 'b2',
          type: 'text',
          x: 0.1,
          y: 0.1,
          opacity: 0.9,
          rotation: 15,
          text: 'B',
          size: 0.2,
          color: '#000000',
        },
      ],
    }
    const config2: WatermarkConfigSpec = {
      blocks: [
        {
          id: 'other-id-2',
          type: 'text',
          x: 0.1,
          y: 0.1,
          opacity: 0.9,
          rotation: 15,
          text: 'B',
          size: 0.2,
          color: '#000000',
        },
        {
          id: 'other-id-1',
          type: 'text',
          x: 0.5,
          y: 0.5,
          opacity: 0.5,
          rotation: 0,
          text: 'A',
          size: 0.1,
          color: '#FFFFFF',
        },
      ],
    }

    const hash1 = computeWatermarkConfigHash(config1)
    const hash2 = computeWatermarkConfigHash(config2)
    expect(hash1).toBe(hash2)
  })

  it('should generate SVG overlay XML', () => {
    const svg = generateWatermarkSvg(sampleConfig, 1000, 500)
    expect(svg).toContain('<svg')
    expect(svg).toContain('CONFIDENTIAL')
    expect(svg).toContain('fill="#FF0000"')
  })

  it('should upsert watermark config by hash', async () => {
    const config1 = await watermarkService.upsertConfig(sampleConfig)
    expect(config1.id).toBeDefined()

    const config2 = await watermarkService.upsertConfig(sampleConfig)
    expect(config2.id).toBe(config1.id)
  })

  it('should not race when upserting the same config concurrently', async () => {
    const results = await Promise.all(
      Array.from({ length: 10 }, () => watermarkService.upsertConfig(sampleConfig)),
    )
    const ids = new Set(results.map((r) => r.id))
    expect(ids.size).toBe(1)
  })

  it('should manage watermark templates (CRUD)', async () => {
    const user = await prisma.user.create({
      data: { name: 'Test User', email: 'test-wm-tpl@example.com' },
    })
    const team = await teamService.createTeam(user, { name: 'Watermark Team' })

    const created = await watermarkService.createTemplate(team.id, 'Draft Preset', sampleConfig)
    expect(created.id).toBeDefined()
    expect(created.name).toBe('Draft Preset')

    const list = await watermarkService.listTemplates(team.id)
    expect(list.length).toBe(1)

    const updated = await watermarkService.updateTemplate(created.id, 'Final Preset')
    expect(updated.name).toBe('Final Preset')

    const fetched = await watermarkService.getTemplate(created.id)
    expect(fetched.name).toBe('Final Preset')

    await watermarkService.deleteTemplate(created.id)
    const emptyList = await watermarkService.listTemplates(team.id)
    expect(emptyList.length).toBe(0)
  })

  it('should update sharelink watermark and dispatch transcode tasks', async () => {
    const user = await prisma.user.create({
      data: { name: 'Share User', email: 'share-wm@example.com' },
    })
    const team = await teamService.createTeam(user, { name: 'Share Team' })

    const projectFolder = await prisma.asset.create({
      data: { name: 'root', type: 'root', status: 'processed' },
    })
    const project = await prisma.project.create({
      data: { name: 'Test Project', teamId: team.id, rootFolderId: projectFolder.id },
    })

    const shareLink = await shareService.createShareLink(project.id, { name: 'My Share' }, user.id)

    // Add a file asset to project and share link
    const asset = await prisma.asset.create({
      data: {
        name: 'sample.mp4',
        type: 'file',
        mediaType: 'video/mp4',
        status: 'processed',
        projectId: project.id,
      },
    })
    await shareService.addAssetToShare(shareLink.id, { assetIds: [asset.id] })

    // Update sharelink watermark -> enable
    const updated = await watermarkService.updateShareLinkWatermark(
      shareLink.id,
      true,
      sampleConfig,
    )
    expect(updated.watermarkStatus).toBe('processing')
    expect(updated.watermarkConfigId).toBeDefined()

    // Verify WorkflowTask was created
    const tasks = await prisma.workflowTask.findMany({
      where: { assetId: asset.id, type: 'transcode_watermark' },
    })
    expect(tasks.length).toBeGreaterThan(0)
    expect(tasks[0].payload?.watermark?.watermarkConfigId).toBe(updated.watermarkConfigId)

    // Attempting update while status is processing should throw conflict error
    await expect(
      watermarkService.updateShareLinkWatermark(shareLink.id, true, sampleConfig),
    ).rejects.toThrow('Watermark transcoding is currently in progress')

    // Simulate completion of transcoding
    await prisma.shareLink.update({
      where: { id: shareLink.id },
      data: { watermarkStatus: 'ready' },
    })

    // Disable watermark after ready
    const disabled = await watermarkService.updateShareLinkWatermark(shareLink.id, false)
    expect(disabled.watermarkStatus).toBe('disabled')
    expect(disabled.watermarkConfigId).toBeNull()
  })

  it('should resolve media assets including nested symlinks in shared folders', async () => {
    const user = await prisma.user.create({
      data: { name: 'Nested User', email: 'nested-wm@example.com' },
    })
    const team = await teamService.createTeam(user, { name: 'Nested Team' })

    const projectFolder = await prisma.asset.create({
      data: { name: 'root', type: 'root', status: 'processed' },
    })
    const project = await prisma.project.create({
      data: { name: 'Nested Project', teamId: team.id, rootFolderId: projectFolder.id },
    })

    const shareLink = await shareService.createShareLink(
      project.id,
      { name: 'Nested Share' },
      user.id,
    )

    // Shared folder -> inner folder -> symlink -> media file
    const sharedFolder = await prisma.asset.create({
      data: { name: 'shared', type: 'folder', status: 'processed', projectId: project.id },
    })
    const innerFolder = await prisma.asset.create({
      data: { name: 'inner', type: 'folder', status: 'processed', projectId: project.id },
    })
    const mediaFile = await prisma.asset.create({
      data: {
        name: 'clip.mp4',
        type: 'file',
        mediaType: 'video/mp4',
        status: 'processed',
        projectId: project.id,
        parentId: innerFolder.id,
      },
    })
    // symlink inside the shared folder points at the inner folder
    await prisma.asset.create({
      data: {
        name: 'inner-link',
        type: 'symlink',
        status: 'processed',
        projectId: project.id,
        parentId: sharedFolder.id,
        targetId: innerFolder.id,
      },
    })
    // root symlink for the share points at the shared folder
    await prisma.asset.create({
      data: {
        name: 'shared-link',
        type: 'symlink',
        status: 'processed',
        projectId: project.id,
        parentId: shareLink.rootFolderId,
        targetId: sharedFolder.id,
      },
    })

    const mediaIds = await watermarkService.getMediaAssetIdsInShareLink(shareLink.rootFolderId)
    expect(mediaIds).toContain(mediaFile.id)
  })

  it('should include 3D assets with turntable video in getMediaAssetIdsInShareLink', async () => {
    const user = await prisma.user.create({
      data: { name: '3D User', email: '3d-wm@example.com' },
    })
    const team = await teamService.createTeam(user, { name: '3D Team' })

    const projectFolder = await prisma.asset.create({
      data: { name: 'root', type: 'root', status: 'processed' },
    })
    const project = await prisma.project.create({
      data: { name: '3D Project', teamId: team.id, rootFolderId: projectFolder.id },
    })

    const shareLink = await shareService.createShareLink(project.id, { name: '3D Share' }, user.id)

    const modelAsset = await prisma.asset.create({
      data: {
        name: 'robot.glb',
        type: 'file',
        mediaType: 'model/gltf-binary',
        status: 'processed',
        projectId: project.id,
        media: {
          duration: 4,
          filesize: 100,
          frames: 24,
          proxyType: '3d',
          videoTranscodes: [
            { key: 'files/asset-3d/turntable.mp4', width: 1080, height: 1080, resolution: '1080p' },
          ],
          finishedAt: new Date().toISOString(),
          original: { key: 'files/asset-3d/robot.glb', filesizeInBytes: 100, codec: '' },
        } as PrismaJson.MediaInfo,
      },
    })

    await prisma.asset.create({
      data: {
        name: 'robot.glb',
        type: 'symlink',
        status: 'processed',
        projectId: project.id,
        parentId: shareLink.rootFolderId,
        targetId: modelAsset.id,
      },
    })

    const mediaIds = await watermarkService.getMediaAssetIdsInShareLink(shareLink.rootFolderId)
    expect(mediaIds).toContain(modelAsset.id)
  })

  describe('purgeOrphanWatermarkConfigs', () => {
    const bucket = 'shumai-gc-test-bucket'

    beforeEach(() => {
      vi.restoreAllMocks()
      process.env.S3_BUCKET = bucket
    })

    // Media with every proxy slot the GC should delete from S3 (plus an
    // `original` key that must survive).
    function proxyMedia(): PrismaJson.MediaInfo {
      return {
        duration: 0,
        filesize: 100,
        frames: 0,
        proxyType: 'video',
        videoTranscodes: [
          { key: 'files/gc/wm.mp4', width: 1920, height: 1080, resolution: '1080p' },
        ],
        imageTranscodes: [
          { key: 'files/gc/wm.webp', width: 1280, height: 720, quality: 90, format: 'webp' },
        ],
        videoPreview: { key: 'files/gc/preview.mp4', width: 1280, height: 720 },
        thumbnail: {
          key: 'files/gc/thumb.webp',
          width: 320,
          height: 180,
          quality: 90,
          format: 'webp',
        },
        finishedAt: new Date().toISOString(),
        metadata: null,
        original: { key: 'files/gc/original.mp4', filesizeInBytes: 0, codec: '' },
      }
    }

    async function seedProject() {
      const team = await prisma.team.create({ data: { name: 'GC Team' } })
      const projectFolder = await prisma.asset.create({
        data: { name: 'root', type: 'root', status: 'processed' },
      })
      return prisma.project.create({
        data: { name: 'GC Project', teamId: team.id, rootFolderId: projectFolder.id },
      })
    }

    async function seedConfigWithWatermarkFile(config: WatermarkConfigSpec = sampleConfig) {
      const asset = await prisma.asset.create({
        data: { name: 'gc-asset.mp4', type: 'file', mediaType: 'video/mp4', status: 'processed' },
      })
      const wmConfig = await watermarkService.upsertConfig(config)
      const watermarkFile = await prisma.watermarkFile.create({
        data: {
          assetId: asset.id,
          watermarkConfigId: wmConfig.id,
          status: 'completed',
          media: proxyMedia(),
        },
      })
      return { asset, config: wmConfig, watermarkFile }
    }

    async function seedWatermarkTask(
      assetId: string,
      projectId: string,
      configId: string,
      status: 'pending' | 'processing' | 'completed',
      type: 'transcode_watermark' | 'transcode_video' = 'transcode_watermark',
    ) {
      return prisma.workflowTask.create({
        data: {
          assetId,
          projectId,
          type,
          status,
          payload: {
            projectId,
            watermark: { watermarkConfigId: configId },
          },
        },
      })
    }

    it('should purge an orphan config, delete its S3 proxies and keep the original key', async () => {
      const { config, watermarkFile } = await seedConfigWithWatermarkFile()
      const deleteSpy = vi.spyOn(s3Service, 'deleteObject').mockResolvedValue(0)

      const purgedCount = await watermarkService.purgeOrphanWatermarkConfigs()

      expect(purgedCount).toBe(1)
      expect(await prisma.watermarkConfig.findUnique({ where: { id: config.id } })).toBeNull()
      expect(await prisma.watermarkFile.findUnique({ where: { id: watermarkFile.id } })).toBeNull()

      // All proxy slots deleted, but the original file is never touched
      for (const key of [
        'files/gc/wm.mp4',
        'files/gc/wm.webp',
        'files/gc/preview.mp4',
        'files/gc/thumb.webp',
      ]) {
        expect(deleteSpy).toHaveBeenCalledWith(bucket, key)
      }
      expect(deleteSpy).not.toHaveBeenCalledWith(bucket, 'files/gc/original.mp4')
      expect(deleteSpy).toHaveBeenCalledTimes(4)
    })

    it('should NOT purge a config still referenced by a share link', async () => {
      const { config } = await seedConfigWithWatermarkFile()
      const project = await seedProject()
      const shareFolder = await prisma.asset.create({
        data: { name: 'share-folder', type: 'share', status: 'processed', projectId: project.id },
      })
      await prisma.shareLink.create({
        data: {
          name: 'GC Share',
          projectId: project.id,
          rootFolderId: shareFolder.id,
          watermarkConfigId: config.id,
        },
      })
      const deleteSpy = vi.spyOn(s3Service, 'deleteObject').mockResolvedValue(0)

      const purgedCount = await watermarkService.purgeOrphanWatermarkConfigs()

      expect(purgedCount).toBe(0)
      expect(await prisma.watermarkConfig.findUnique({ where: { id: config.id } })).not.toBeNull()
      expect(deleteSpy).not.toHaveBeenCalled()
    })

    it.each(['pending', 'processing'] as const)(
      'should NOT purge a config with an in-flight %s watermark task',
      async (status) => {
        const { asset, config } = await seedConfigWithWatermarkFile()
        const project = await seedProject()
        await seedWatermarkTask(asset.id, project.id, config.id, status)
        const deleteSpy = vi.spyOn(s3Service, 'deleteObject').mockResolvedValue(0)

        const purgedCount = await watermarkService.purgeOrphanWatermarkConfigs()

        expect(purgedCount).toBe(0)
        expect(await prisma.watermarkConfig.findUnique({ where: { id: config.id } })).not.toBeNull()
        expect(deleteSpy).not.toHaveBeenCalled()
      },
    )

    it('should purge a config once its watermark tasks are all completed', async () => {
      const { asset, config } = await seedConfigWithWatermarkFile()
      const project = await seedProject()
      await seedWatermarkTask(asset.id, project.id, config.id, 'completed')
      vi.spyOn(s3Service, 'deleteObject').mockResolvedValue(0)

      const purgedCount = await watermarkService.purgeOrphanWatermarkConfigs()

      expect(purgedCount).toBe(1)
      expect(await prisma.watermarkConfig.findUnique({ where: { id: config.id } })).toBeNull()
    })

    it('should ignore pending tasks of other types when deciding to purge', async () => {
      const { asset, config } = await seedConfigWithWatermarkFile()
      const project = await seedProject()
      // A pending transcode_video task must not protect the watermark config
      await seedWatermarkTask(asset.id, project.id, config.id, 'pending', 'transcode_video')
      vi.spyOn(s3Service, 'deleteObject').mockResolvedValue(0)

      const purgedCount = await watermarkService.purgeOrphanWatermarkConfigs()

      expect(purgedCount).toBe(1)
      expect(await prisma.watermarkConfig.findUnique({ where: { id: config.id } })).toBeNull()
    })

    it('should keep purging other configs and S3 keys when one S3 delete fails', async () => {
      const { config } = await seedConfigWithWatermarkFile()
      const deleteSpy = vi
        .spyOn(s3Service, 'deleteObject')
        .mockRejectedValueOnce(new Error('s3 down'))
        .mockResolvedValue(0)

      const purgedCount = await watermarkService.purgeOrphanWatermarkConfigs()

      expect(purgedCount).toBe(1)
      expect(await prisma.watermarkConfig.findUnique({ where: { id: config.id } })).toBeNull()
      // All 4 proxy keys were attempted even though the first one failed
      expect(deleteSpy).toHaveBeenCalledTimes(4)
    })

    it('should purge only the orphan config when another config is still referenced', async () => {
      const otherConfig: WatermarkConfigSpec = {
        blocks: [
          {
            id: 'other-block',
            type: 'text',
            x: 0.3,
            y: 0.3,
            opacity: 0.4,
            rotation: 10,
            text: 'OTHER TEAM',
            size: 0.1,
            color: '#00FF00',
          },
        ],
      }

      const orphan = await seedConfigWithWatermarkFile()
      const referenced = await seedConfigWithWatermarkFile(otherConfig)

      const project = await seedProject()
      const shareFolder = await prisma.asset.create({
        data: { name: 'share-folder', type: 'share', status: 'processed', projectId: project.id },
      })
      await prisma.shareLink.create({
        data: {
          name: 'GC Share',
          projectId: project.id,
          rootFolderId: shareFolder.id,
          watermarkConfigId: referenced.config.id,
        },
      })
      vi.spyOn(s3Service, 'deleteObject').mockResolvedValue(0)

      const purgedCount = await watermarkService.purgeOrphanWatermarkConfigs()

      expect(purgedCount).toBe(1)
      expect(
        await prisma.watermarkConfig.findUnique({ where: { id: orphan.config.id } }),
      ).toBeNull()
      expect(
        await prisma.watermarkConfig.findUnique({ where: { id: referenced.config.id } }),
      ).not.toBeNull()
    })
  })

  it('should fetch completed watermark media map for asset IDs', async () => {
    const config = await watermarkService.upsertConfig(sampleConfig)
    const asset1 = await prisma.asset.create({
      data: { name: 'asset1.png', type: 'file', status: 'processed' },
    })
    const asset2 = await prisma.asset.create({
      data: { name: 'asset2.png', type: 'file', status: 'processed' },
    })

    const sampleMedia: PrismaJson.MediaInfo = {
      duration: 0,
      filesize: 100,
      frames: 0,
      proxyType: 'image',
      imageTranscodes: [
        { key: 'watermarked.webp', width: 100, height: 100, quality: 90, format: 'webp' },
      ],
      videoTranscodes: [],
      finishedAt: new Date().toISOString(),
      metadata: null,
      original: null,
    }

    await prisma.watermarkFile.create({
      data: {
        assetId: asset1.id,
        watermarkConfigId: config.id,
        status: 'completed',
        media: sampleMedia,
      },
    })

    // asset2 has pending status
    await prisma.watermarkFile.create({
      data: {
        assetId: asset2.id,
        watermarkConfigId: config.id,
        status: 'pending',
      },
    })

    const map = await watermarkService.getCompletedWatermarkMediaMap(
      [asset1.id, asset2.id],
      config.id,
    )

    expect(map.size).toBe(1)
    expect(map.get(asset1.id)).toBeDefined()
    expect(map.get(asset1.id)?.imageTranscodes[0].key).toBe('watermarked.webp')
    expect(map.get(asset2.id)).toBeUndefined()
  })

  describe('syncWatermarksForAssets', () => {
    const secondConfig: WatermarkConfigSpec = {
      blocks: [
        {
          id: 'block-2',
          type: 'text',
          x: 0.2,
          y: 0.8,
          opacity: 0.6,
          rotation: 0,
          text: 'CLIENT B',
          size: 0.1,
          color: '#00FF00',
        },
      ],
    }

    async function seedSharedTree() {
      const team = await prisma.team.create({ data: { name: 'Sync WM Team' } })
      const rootFolder = await prisma.asset.create({
        data: { name: 'root', type: 'root', status: 'processed' },
      })
      const project = await prisma.project.create({
        data: { name: 'Sync WM Project', teamId: team.id, rootFolderId: rootFolder.id },
      })
      const sharedFolder = await prisma.asset.create({
        data: {
          name: 'Shared Folder',
          type: 'folder',
          status: 'processed',
          projectId: project.id,
          parentId: rootFolder.id,
        },
      })
      const stack = await prisma.asset.create({
        data: {
          name: '',
          type: 'version_stack',
          status: 'uploaded',
          projectId: project.id,
          parentId: rootFolder.id,
        },
      })
      const cfgA = await watermarkService.upsertConfig(sampleConfig)
      const cfgB = await watermarkService.upsertConfig(secondConfig)

      const makeShare = async (opts: {
        name: string
        targetId: string
        watermarkConfigId: string | null
        isDisabled?: boolean
        expireAt?: Date | null
        latestVersionOnly?: boolean
      }) => {
        const shareFolder = await prisma.asset.create({
          data: { name: opts.name, type: 'share', status: 'processed', projectId: project.id },
        })
        const share = await prisma.shareLink.create({
          data: {
            name: opts.name,
            projectId: project.id,
            rootFolderId: shareFolder.id,
            watermarkConfigId: opts.watermarkConfigId,
            watermarkStatus: opts.watermarkConfigId ? 'ready' : 'disabled',
            isDisabled: opts.isDisabled ?? false,
            expireAt: opts.expireAt ?? null,
            latestVersionOnly: opts.latestVersionOnly ?? false,
          },
        })
        await prisma.asset.create({
          data: {
            name: opts.name,
            type: 'symlink',
            status: 'processed',
            projectId: project.id,
            parentId: shareFolder.id,
            targetId: opts.targetId,
          },
        })
        return share
      }

      return { project, rootFolder, sharedFolder, stack, cfgA, cfgB, makeShare }
    }

    it.each([
      { status: 'archiving', isArchived: false, separate: false, expected: 0 },
      { status: 'archived', isArchived: true, separate: false, expected: 0 },
      { status: 'restoring', isArchived: true, separate: false, expected: 0 },
      { status: 'processed', isArchived: true, separate: false, expected: 0 },
      { status: 'archived', isArchived: true, separate: true, expected: 1 },
    ] as const)(
      'queues $expected watermark jobs when $status with separate MP4 $separate',
      async ({ status, isArchived, separate, expected }) => {
        const { project, stack, cfgA, makeShare } = await seedSharedTree()
        await makeShare({ name: 'Video', targetId: stack.id, watermarkConfigId: cfgA.id })
        const key = 'files/original.mp4'
        const file = await prisma.asset.create({
          data: {
            name: 'original.mp4',
            type: 'file',
            mediaType: 'video/mp4',
            status,
            projectId: project.id,
            parentId: stack.id,
            storageKeyId: (await prisma.storageKey.create({ data: { key, isArchived } })).id,
            media: mediaFixture({
              proxyType: 'video',
              videoTranscodes: [{ key }, ...(separate ? [{ key: 'files/720p.mp4' }] : [])],
            }),
          },
        })
        expect(await watermarkService.syncWatermarksForAssets([file.id])).toBe(expected)
        expect(
          await prisma.workflowTask.count({
            where: { projectId: project.id, type: 'transcode_watermark' },
          }),
        ).toBe(expected)
      },
    )

    it('enqueues tasks for every watermarked share covering a stack (different configs, same config, disabled, expired, latestVersionOnly) and ignores unwatermarked shares', async () => {
      const { project, stack, cfgA, cfgB, makeShare } = await seedSharedTree()

      const shareA = await makeShare({
        name: 'Share A',
        targetId: stack.id,
        watermarkConfigId: cfgA.id,
      })
      const shareB = await makeShare({
        name: 'Share B',
        targetId: stack.id,
        watermarkConfigId: cfgB.id,
        latestVersionOnly: true,
      })
      const shareDisabled = await makeShare({
        name: 'Disabled Share',
        targetId: stack.id,
        watermarkConfigId: cfgA.id,
        isDisabled: true,
      })
      const shareExpired = await makeShare({
        name: 'Expired Share',
        targetId: stack.id,
        watermarkConfigId: cfgB.id,
        expireAt: new Date(Date.now() - 60_000),
      })
      const sharePlain = await makeShare({
        name: 'Plain Share',
        targetId: stack.id,
        watermarkConfigId: null,
      })

      const v1 = await prisma.asset.create({
        data: {
          name: 'v1.mp4',
          type: 'file',
          mediaType: 'video/mp4',
          status: 'processed',
          projectId: project.id,
          parentId: stack.id,
          sortIndex: 'b',
        },
      })
      const v2 = await prisma.asset.create({
        data: {
          name: 'v2.mp4',
          type: 'file',
          mediaType: 'video/mp4',
          status: 'processed',
          projectId: project.id,
          parentId: stack.id,
          sortIndex: 'a',
        },
      })

      // v1 is already completed for cfgA only
      await prisma.watermarkFile.create({
        data: { assetId: v1.id, watermarkConfigId: cfgA.id, status: 'completed' },
      })

      const count = await watermarkService.syncWatermarksForAssets([stack.id])

      // v1 needs cfgB (shareB, shareExpired) = 2; v2 needs cfgA (shareA, shareDisabled) + cfgB (shareB, shareExpired) = 4
      expect(count).toBe(6)

      const tasks = await prisma.workflowTask.findMany({
        where: { type: 'transcode_watermark', projectId: project.id },
      })
      expect(tasks).toHaveLength(6)
      const pairs = tasks
        .map(
          (t) =>
            `${t.assetId}:${t.payload?.watermark?.watermarkConfigId}:${t.payload?.watermark?.shareLinkId}`,
        )
        .sort()
      expect(pairs).toEqual(
        [
          `${v1.id}:${cfgB.id}:${shareB.id}`,
          `${v1.id}:${cfgB.id}:${shareExpired.id}`,
          `${v2.id}:${cfgA.id}:${shareA.id}`,
          `${v2.id}:${cfgA.id}:${shareDisabled.id}`,
          `${v2.id}:${cfgB.id}:${shareB.id}`,
          `${v2.id}:${cfgB.id}:${shareExpired.id}`,
        ].sort(),
      )

      // Calling again while tasks are in-flight must not create duplicates
      expect(await watermarkService.syncWatermarksForAssets([stack.id])).toBe(0)

      for (const share of [shareA, shareB, shareDisabled, shareExpired]) {
        const refreshed = await prisma.shareLink.findUnique({ where: { id: share.id } })
        expect(refreshed?.watermarkStatus).toBe('processing')
      }
      const plainRefreshed = await prisma.shareLink.findUnique({ where: { id: sharePlain.id } })
      expect(plainRefreshed?.watermarkStatus).toBe('disabled')
    })

    it('syncs media nested inside a shared folder', async () => {
      const { project, sharedFolder, cfgA, makeShare } = await seedSharedTree()
      const share = await makeShare({
        name: 'Folder Share',
        targetId: sharedFolder.id,
        watermarkConfigId: cfgA.id,
      })
      const subFolder = await prisma.asset.create({
        data: {
          name: 'Sub',
          type: 'folder',
          status: 'processed',
          projectId: project.id,
          parentId: sharedFolder.id,
        },
      })
      const photo = await prisma.asset.create({
        data: {
          name: 'still.png',
          type: 'file',
          mediaType: 'image/png',
          status: 'processed',
          projectId: project.id,
          parentId: subFolder.id,
        },
      })

      expect(await watermarkService.syncWatermarksForAssets([subFolder.id])).toBe(1)

      const tasks = await prisma.workflowTask.findMany({
        where: { type: 'transcode_watermark', assetId: photo.id },
      })
      expect(tasks).toHaveLength(1)
      expect(tasks[0].payload?.watermark).toEqual({
        watermarkConfigId: cfgA.id,
        shareLinkId: share.id,
      })
    })

    it.each([
      {
        label: 'uploading video',
        status: 'uploading' as const,
        mediaType: 'video/mp4',
        isDeleted: false,
      },
      {
        label: 'uploaded video',
        status: 'uploaded' as const,
        mediaType: 'video/mp4',
        isDeleted: false,
      },
      {
        label: 'processing video',
        status: 'processing' as const,
        mediaType: 'video/mp4',
        isDeleted: false,
      },
      {
        label: 'failed video',
        status: 'failed' as const,
        mediaType: 'video/mp4',
        isDeleted: false,
      },
      {
        label: 'deleted video',
        status: 'processed' as const,
        mediaType: 'video/mp4',
        isDeleted: true,
      },
      {
        label: 'PDF document',
        status: 'processed' as const,
        mediaType: 'application/pdf',
        isDeleted: false,
      },
      {
        label: 'audio file',
        status: 'processed' as const,
        mediaType: 'audio/mpeg',
        isDeleted: false,
      },
    ])('skips ineligible asset: $label', async ({ status, mediaType, isDeleted }) => {
      const { project, sharedFolder, cfgA, makeShare } = await seedSharedTree()
      const share = await makeShare({
        name: 'Folder Share',
        targetId: sharedFolder.id,
        watermarkConfigId: cfgA.id,
      })
      const asset = await prisma.asset.create({
        data: {
          name: 'item',
          type: 'file',
          mediaType,
          status,
          isDeleted,
          projectId: project.id,
          parentId: sharedFolder.id,
        },
      })

      expect(await watermarkService.syncWatermarksForAssets([asset.id])).toBe(0)
      const tasks = await prisma.workflowTask.findMany({
        where: { type: 'transcode_watermark', assetId: asset.id },
      })
      expect(tasks).toHaveLength(0)
      const refreshed = await prisma.shareLink.findUnique({ where: { id: share.id } })
      expect(refreshed?.watermarkStatus).toBe('ready')
    })

    it('skips auto-retrying failed WatermarkFile records, marks the share failed, and allows explicit re-save to reclaim and retry them', async () => {
      const { project, stack, cfgA, makeShare } = await seedSharedTree()
      const share = await makeShare({
        name: 'Stack Share',
        targetId: stack.id,
        watermarkConfigId: cfgA.id,
      })
      const goodAsset = await prisma.asset.create({
        data: {
          name: 'good.mp4',
          type: 'file',
          mediaType: 'video/mp4',
          status: 'processed',
          projectId: project.id,
          parentId: stack.id,
        },
      })
      const badAsset = await prisma.asset.create({
        data: {
          name: 'bad.mp4',
          type: 'file',
          mediaType: 'video/mp4',
          status: 'processed',
          projectId: project.id,
          parentId: stack.id,
        },
      })
      await prisma.watermarkFile.create({
        data: { assetId: goodAsset.id, watermarkConfigId: cfgA.id, status: 'completed' },
      })
      await prisma.watermarkFile.create({
        data: { assetId: badAsset.id, watermarkConfigId: cfgA.id, status: 'failed' },
      })

      expect(await watermarkService.syncWatermarksForAssets([badAsset.id])).toBe(0)
      expect(
        await prisma.workflowTask.count({
          where: { type: 'transcode_watermark', assetId: badAsset.id },
        }),
      ).toBe(0)
      const afterSync = await prisma.shareLink.findUnique({ where: { id: share.id } })
      expect(afterSync?.watermarkStatus).toBe('failed')

      // Explicit re-save of the identical watermark config reclaims only the failed record
      // while preserving completed records, allowing a fresh retry.
      const retried = await watermarkService.updateShareLinkWatermark(share.id, true, sampleConfig)
      expect(retried.watermarkStatus).toBe('processing')
      expect(
        await prisma.watermarkFile.findUnique({
          where: {
            // eslint-disable-next-line @typescript-eslint/naming-convention
            assetId_watermarkConfigId: { assetId: badAsset.id, watermarkConfigId: cfgA.id },
          },
        }),
      ).toBeNull()
      expect(
        await prisma.watermarkFile.findUnique({
          where: {
            // eslint-disable-next-line @typescript-eslint/naming-convention
            assetId_watermarkConfigId: { assetId: goodAsset.id, watermarkConfigId: cfgA.id },
          },
        }),
      ).toMatchObject({ status: 'completed' })
      expect(
        await prisma.workflowTask.count({
          where: { type: 'transcode_watermark', assetId: badAsset.id },
        }),
      ).toBe(1)
    })

    it('reconciles pre-existing missing watermarks in an affected share so the share returns to ready and stays editable', async () => {
      const { project, stack, cfgA, makeShare } = await seedSharedTree()
      const share = await makeShare({
        name: 'Stale Share',
        targetId: stack.id,
        watermarkConfigId: cfgA.id,
      })
      const olderMissing = await prisma.asset.create({
        data: {
          name: 'older-missing.mp4',
          type: 'file',
          mediaType: 'video/mp4',
          status: 'processed',
          projectId: project.id,
          parentId: stack.id,
          sortIndex: 'a1',
        },
      })
      const newlyAdded = await prisma.asset.create({
        data: {
          name: 'new-v2.mp4',
          type: 'file',
          mediaType: 'video/mp4',
          status: 'processed',
          projectId: project.id,
          parentId: stack.id,
          sortIndex: 'a0',
        },
      })

      // Only pass the newly added asset; reconciliation must also pick up olderMissing.
      const count = await watermarkService.syncWatermarksForAssets([newlyAdded.id])
      expect(count).toBe(2)

      const tasks = await prisma.workflowTask.findMany({
        where: { type: 'transcode_watermark', projectId: project.id },
      })
      expect(tasks.map((t) => t.assetId).sort()).toEqual([olderMissing.id, newlyAdded.id].sort())

      // Once all queued tasks complete, the share returns to ready and can be edited/disabled.
      for (const assetId of [olderMissing.id, newlyAdded.id]) {
        await prisma.watermarkFile.create({
          data: { assetId, watermarkConfigId: cfgA.id, status: 'completed' },
        })
      }
      expect(await watermarkService.checkAndUpdateShareLinkStatus(share.id)).toBe('ready')
      const disabled = await watermarkService.updateShareLinkWatermark(share.id, false)
      expect(disabled.watermarkStatus).toBe('disabled')
    })

    it('rolls back processing status on task insert failure and still reconciles remaining shares independently', async () => {
      const { project, stack, cfgA, cfgB, makeShare } = await seedSharedTree()
      const share1 = await makeShare({
        name: 'Share 1',
        targetId: stack.id,
        watermarkConfigId: cfgA.id,
      })
      const share2 = await makeShare({
        name: 'Share 2',
        targetId: stack.id,
        watermarkConfigId: cfgB.id,
      })
      const video = await prisma.asset.create({
        data: {
          name: 'cut.mp4',
          type: 'file',
          mediaType: 'video/mp4',
          status: 'processed',
          projectId: project.id,
          parentId: stack.id,
        },
      })

      // Simulate task insertion failure on the first share's transaction using a local
      // client wrapper so the global transactional test client is never mutated.
      let failedOnce = false
      const wrappedPrisma = new Proxy(prisma, {
        get(target, prop, receiver) {
          if (prop === '$transaction') {
            return async (fn: (tx: typeof prisma) => Promise<unknown>) =>
              target.$transaction(async (tx) => {
                if (!failedOnce) {
                  failedOnce = true
                  const failingTx = new Proxy(tx, {
                    get(txTarget, txProp, txReceiver) {
                      if (txProp === 'workflowTask') {
                        return new Proxy(txTarget.workflowTask, {
                          get(wtTarget, wtProp, wtReceiver) {
                            if (wtProp === 'createManyAndReturn') {
                              return async () => {
                                throw new Error('simulated workflowTask insert failure')
                              }
                            }
                            return Reflect.get(wtTarget, wtProp, wtReceiver)
                          },
                        })
                      }
                      return Reflect.get(txTarget, txProp, txReceiver)
                    },
                  })
                  return await fn(failingTx as unknown as typeof prisma)
                }
                return await fn(tx as unknown as typeof prisma)
              })
          }
          return Reflect.get(target, prop, receiver)
        },
      })
      const serviceWithFailure = new WatermarkService(wrappedPrisma)

      const dispatched = await serviceWithFailure.syncWatermarksForAssets([video.id])
      expect(dispatched).toBe(1)

      const refreshed1 = await prisma.shareLink.findUnique({ where: { id: share1.id } })
      const refreshed2 = await prisma.shareLink.findUnique({ where: { id: share2.id } })
      const statuses = [refreshed1?.watermarkStatus, refreshed2?.watermarkStatus].sort()
      // One share rolled back to ready (not locked in processing), the other succeeded.
      expect(statuses).toEqual(['processing', 'ready'])

      const tasks = await prisma.workflowTask.findMany({
        where: { type: 'transcode_watermark', assetId: video.id },
      })
      expect(tasks).toHaveLength(1)
      const succeededShare = refreshed1?.watermarkStatus === 'processing' ? share1 : share2
      expect(tasks[0].payload?.watermark?.shareLinkId).toBe(succeededShare.id)
    })

    it('checkAndUpdateShareLinkStatus ignores non-ready uploads so a share still reaches ready', async () => {
      const { project, sharedFolder, cfgA, makeShare } = await seedSharedTree()
      const share = await makeShare({
        name: 'Folder Share',
        targetId: sharedFolder.id,
        watermarkConfigId: cfgA.id,
      })
      await prisma.shareLink.update({
        where: { id: share.id },
        data: { watermarkStatus: 'processing' },
      })

      const readyVideo = await prisma.asset.create({
        data: {
          name: 'ready.mp4',
          type: 'file',
          mediaType: 'video/mp4',
          status: 'processed',
          projectId: project.id,
          parentId: sharedFolder.id,
        },
      })
      await prisma.asset.create({
        data: {
          name: 'broken-upload.mp4',
          type: 'file',
          mediaType: 'video/mp4',
          status: 'failed',
          projectId: project.id,
          parentId: sharedFolder.id,
        },
      })
      await prisma.watermarkFile.create({
        data: { assetId: readyVideo.id, watermarkConfigId: cfgA.id, status: 'completed' },
      })

      const status = await watermarkService.checkAndUpdateShareLinkStatus(share.id)
      expect(status).toBe('ready')
    })
  })
})
