import {
  AssetStatus,
  AssetType,
  notifyWorkflowTaskCreated,
  Prisma,
  prisma,
  WorkflowTaskStatus,
  WorkflowTaskType,
  WatermarkStatus,
  WatermarkFileStatus,
  WatermarkConfig,
  WatermarkTemplate,
} from '@shumai/db'
import '@shumai/db/src/prisma-json-types'
import {
  WatermarkConfigSpec,
  WatermarkConfigInfo,
  WatermarkTemplateInfo,
  ShareLinkInfo,
} from '@shumai/dtos'
import { computeWatermarkConfigHash } from '@shumai/core/src/watermark/watermark-hash'
import { s3Service } from '@shumai/core/src/s3/s3'
import {
  ShareLinkNotFoundError,
  ShareLinkWatermarkProcessingError,
} from '@shumai/core/src/share/errors'
import { shareService } from '@shumai/core/src/share/share'
import { logger } from '@shumai/core/src/logger'
import { availableMedia } from '@shumai/core/src/transcode/available-media'
import { is3dModel } from '@shumai/core/src/utils/mime'

// Union of the global client and interactive-transaction client, which share the
// same delegate shapes for the models used by this service.
type WatermarkDbClient = Prisma.TransactionClient | typeof prisma

// Only assets whose primary transcoding has finished (or that already have proxies
// in main storage while archived/transitioning) can be watermark-transcoded.
const WATERMARK_READY_STATUSES = new Set<AssetStatus>([
  AssetStatus.processed,
  AssetStatus.archived,
  AssetStatus.archiving,
  AssetStatus.restoring,
])

function isWatermarkReadyMediaAsset(asset: {
  type: AssetType
  status: AssetStatus
  isDeleted: boolean
  mediaType: string | null
  media: PrismaJson.MediaInfo | null
  storageKey: { key: string; isArchived: boolean } | null
}): boolean {
  if (asset.isDeleted || asset.type !== AssetType.file) return false
  if (!WATERMARK_READY_STATUSES.has(asset.status)) return false
  // A reused original can temporarily leave only the silent preview and HLS.
  // Wait for restore before dispatching a job that needs a full video file.
  const media = availableMedia(asset)
  if (asset.media?.videoTranscodes?.length && !media?.videoTranscodes?.length) return false
  const proxyType = media?.proxyType
  return (
    proxyType === 'video' ||
    proxyType === 'image' ||
    proxyType === '3d' ||
    Boolean(asset.mediaType?.startsWith('video/')) ||
    Boolean(asset.mediaType?.startsWith('image/')) ||
    is3dModel(asset.mediaType)
  )
}

export class WatermarkService {
  constructor(private readonly prismaClient: typeof prisma = prisma) {}

  async upsertConfig(config: WatermarkConfigSpec) {
    return this.upsertConfigWithClient(this.prismaClient, config)
  }

  private async upsertConfigWithClient(client: WatermarkDbClient, config: WatermarkConfigSpec) {
    const hash = computeWatermarkConfigHash(config)
    // Upsert keyed on the unique hash so concurrent enables of the same config
    // cannot race into a unique-constraint violation.
    return client.watermarkConfig.upsert({
      where: { hash },
      update: {},
      create: {
        hash,
        config: config as PrismaJson.WatermarkConfigSpec,
      },
    })
  }

  // ----------------------------------------------------------------------
  // Watermark Template CRUD
  // ----------------------------------------------------------------------

  async createTemplate(
    teamId: string | null,
    name: string,
    config: WatermarkConfigSpec,
  ): Promise<WatermarkTemplateInfo> {
    const tpl = await this.prismaClient.watermarkTemplate.create({
      data: {
        name,
        config: config as PrismaJson.WatermarkConfigSpec,
        teamId,
      },
    })
    return await this.toWatermarkTemplateInfo(tpl)
  }

  async updateTemplate(
    templateId: string,
    name?: string,
    config?: WatermarkConfigSpec,
  ): Promise<WatermarkTemplateInfo> {
    const existing = await this.prismaClient.watermarkTemplate.findUnique({
      where: { id: templateId },
    })
    if (!existing) {
      throw new Error('Watermark template not found')
    }

    const tpl = await this.prismaClient.watermarkTemplate.update({
      where: { id: templateId },
      data: {
        name: name ?? undefined,
        config: config ? (config as PrismaJson.WatermarkConfigSpec) : undefined,
      },
    })
    return await this.toWatermarkTemplateInfo(tpl)
  }

  async deleteTemplate(templateId: string): Promise<void> {
    const existing = await this.prismaClient.watermarkTemplate.findUnique({
      where: { id: templateId },
    })
    if (!existing) {
      throw new Error('Watermark template not found')
    }
    await this.prismaClient.watermarkTemplate.delete({
      where: { id: templateId },
    })
  }

  async listTemplates(teamIds?: string | string[] | null): Promise<WatermarkTemplateInfo[]> {
    const where = teamIds
      ? Array.isArray(teamIds)
        ? { teamId: { in: teamIds } }
        : { teamId: teamIds }
      : undefined
    const tpls = await this.prismaClient.watermarkTemplate.findMany({
      where,
      // ULIDs are time-sortable; ordering by id desc is the project convention
      orderBy: { id: 'desc' },
    })
    return await Promise.all(tpls.map((t) => this.toWatermarkTemplateInfo(t)))
  }

  async getTemplate(templateId: string): Promise<WatermarkTemplateInfo> {
    const tpl = await this.prismaClient.watermarkTemplate.findUnique({
      where: { id: templateId },
    })
    if (!tpl) {
      throw new Error('Watermark template not found')
    }
    return await this.toWatermarkTemplateInfo(tpl)
  }

  // ----------------------------------------------------------------------
  // ShareLink Watermark Management
  // ----------------------------------------------------------------------

  async updateShareLinkWatermark(
    shareLinkId: string,
    enabled: boolean,
    config?: WatermarkConfigSpec,
  ): Promise<ShareLinkInfo> {
    return await this.prismaClient.$transaction(async (tx) => {
      // Lock the sharelink record SELECT FOR UPDATE
      const lockedRows = await tx.$queryRaw<
        {
          id: string
          rootFolderId: string
          watermarkStatus: WatermarkStatus
          watermarkConfigId: string | null
        }[]
      >`SELECT id, root_folder_id AS "rootFolderId", watermark_status AS "watermarkStatus", watermark_config_id AS "watermarkConfigId" FROM share_links WHERE id = ${shareLinkId} FOR UPDATE`

      if (lockedRows.length === 0) {
        throw new ShareLinkNotFoundError('Share link not found')
      }

      const currentStatus = lockedRows[0].watermarkStatus

      if (currentStatus === WatermarkStatus.processing) {
        throw new ShareLinkWatermarkProcessingError(
          'Watermark transcoding is currently in progress',
        )
      }

      if (!enabled) {
        await tx.shareLink.update({
          where: { id: shareLinkId },
          data: {
            watermarkConfigId: null,
            watermarkStatus: WatermarkStatus.disabled,
          },
        })
        // Read back through the transaction client: the global client runs on a
        // different pooled connection and cannot see uncommitted changes.
        return await shareService.getShareLink(shareLinkId, tx)
      }

      if (!config || !config.blocks || config.blocks.length === 0) {
        throw new Error('Watermark configuration is required when enabling watermark')
      }

      // Upsert watermark config based on hash
      const watermarkConfig = await this.upsertConfigWithClient(tx, config)

      await tx.shareLink.update({
        where: { id: shareLinkId },
        data: {
          watermarkConfigId: watermarkConfig.id,
          watermarkStatus: WatermarkStatus.processing,
        },
      })

      // Explicit save/re-save reclaims any previously failed WatermarkFiles for this
      // share's assets so initWatermarkFileActivity runs a fresh transcode attempt.
      const targetMediaAssets = await this.getMediaAssetIdsInShareLink(
        lockedRows[0].rootFolderId,
        tx,
      )
      if (targetMediaAssets.length > 0) {
        await tx.watermarkFile.deleteMany({
          where: {
            assetId: { in: targetMediaAssets },
            watermarkConfigId: watermarkConfig.id,
            status: WatermarkFileStatus.failed,
          },
        })
      }

      // Dispatch transcode tasks for all video/image assets in the sharelink
      await this.triggerWatermarkTranscodeForShareLink(shareLinkId, watermarkConfig.id, tx)

      return await shareService.getShareLink(shareLinkId, tx)
    })
  }

  async getShareLinkWatermark(shareLinkId: string): Promise<{
    watermarkStatus: WatermarkStatus
    watermarkConfig: WatermarkConfigInfo | null
  }> {
    const shareLink = await this.prismaClient.shareLink.findUnique({
      where: { id: shareLinkId },
      include: { watermarkConfig: true },
    })

    if (!shareLink) {
      throw new ShareLinkNotFoundError('Share link not found')
    }

    return {
      watermarkStatus: shareLink.watermarkStatus,
      watermarkConfig: shareLink.watermarkConfig
        ? await this.toWatermarkConfigInfo(shareLink.watermarkConfig)
        : null,
    }
  }

  /**
   * Finds all media file asset IDs (videos and images) contained in the sharelink,
   * including files within symlinked folders, and enqueues transcode workflow tasks.
   */
  async triggerWatermarkTranscodeForShareLink(
    shareLinkId: string,
    watermarkConfigId: string,
    txClient?: WatermarkDbClient,
  ): Promise<number> {
    const client = txClient || this.prismaClient
    const shareLink = await client.shareLink.findUnique({
      where: { id: shareLinkId },
    })
    if (!shareLink) return 0

    const targetMediaAssets = await this.getMediaAssetIdsInShareLink(shareLink.rootFolderId, client)

    if (targetMediaAssets.length === 0) {
      // If no media assets in sharelink, mark sharelink watermark as ready immediately
      await client.shareLink.update({
        where: { id: shareLinkId },
        data: { watermarkStatus: WatermarkStatus.ready },
      })
      return 0
    }

    let dispatchedCount = 0
    for (const assetId of targetMediaAssets) {
      // Deliberately one create() per task: the @shumai/db client extension that
      // submits tasks to the workflow engine only hooks `workflowTask.create`,
      // not `createMany`.
      await client.workflowTask.create({
        data: {
          assetId,
          type: WorkflowTaskType.transcode_watermark,
          status: WorkflowTaskStatus.pending,
          projectId: shareLink.projectId,
          payload: {
            projectId: shareLink.projectId,
            watermark: {
              watermarkConfigId,
              shareLinkId,
            },
          },
        },
      })
      dispatchedCount++
    }

    return dispatchedCount
  }

  /**
   * Finds all watermarked share links whose shared tree covers any of the given
   * assets (files, folders, or version stacks) and reconciles each affected share:
   * - Enqueues `transcode_watermark` tasks for every ready media asset in that share
   *   that lacks a terminal (`completed` or `failed`) WatermarkFile and an in-flight task,
   *   committing the share's `processing` status and task rows atomically per share.
   * - Updates a share to `failed` if it has no pending work but contains a `failed`
   *   WatermarkFile (preserving the no-auto-retry policy without falsely reporting `ready`).
   */
  async syncWatermarksForAssets(assetIds: string[]): Promise<number> {
    const uniqueAssetIds = Array.from(new Set(assetIds.filter(Boolean)))
    if (uniqueAssetIds.length === 0) return 0

    const mediaAssetIds = await this.resolveWatermarkMediaAssetIds(
      uniqueAssetIds,
      this.prismaClient,
    )
    if (mediaAssetIds.length === 0) return 0

    const affectedShares = await this.prismaClient.$queryRaw<
      Array<{
        shareLinkId: string
        projectId: string
        rootFolderId: string
        watermarkConfigId: string
        watermarkStatus: WatermarkStatus
      }>
    >`
      WITH RECURSIVE
      real_ancestors AS (
        SELECT id, parent_id
        FROM assets
        WHERE id IN (${Prisma.join(mediaAssetIds)}) AND is_deleted = false
        UNION ALL
        SELECT a.id, a.parent_id
        FROM assets a
        INNER JOIN real_ancestors ra ON ra.parent_id = a.id
        WHERE a.is_deleted = false
      ),
      found_symlinks AS (
        SELECT s.id, s.parent_id
        FROM assets s
        INNER JOIN real_ancestors ra ON s.target_id = ra.id
        WHERE s.type = 'symlink' AND s.is_deleted = false
      ),
      search_starts AS (
        SELECT id, parent_id FROM real_ancestors
        UNION
        SELECT id, parent_id FROM found_symlinks
      ),
      share_trace AS (
        SELECT id, parent_id FROM search_starts
        UNION ALL
        SELECT a.id, a.parent_id
        FROM assets a
        INNER JOIN share_trace st ON st.parent_id = a.id
        WHERE a.is_deleted = false
      )
      SELECT DISTINCT
        sl.id AS "shareLinkId",
        sl.project_id AS "projectId",
        sl.root_folder_id AS "rootFolderId",
        sl.watermark_config_id AS "watermarkConfigId",
        sl.watermark_status AS "watermarkStatus"
      FROM share_trace st
      INNER JOIN share_links sl ON sl.root_folder_id = st.id
      WHERE sl.watermark_config_id IS NOT NULL
    `

    if (affectedShares.length === 0) return 0

    let dispatchedCount = 0
    for (const share of affectedShares) {
      try {
        dispatchedCount += await this.reconcileShareWatermarks(share)
      } catch (err) {
        logger.error(
          { shareLinkId: share.shareLinkId, err },
          'Failed to reconcile watermarks for share link',
        )
      }
    }

    return dispatchedCount
  }

  private async reconcileShareWatermarks(share: {
    shareLinkId: string
    projectId: string
    rootFolderId: string
    watermarkConfigId: string
    watermarkStatus: WatermarkStatus
  }): Promise<number> {
    const shareMediaAssetIds = await this.getMediaAssetIdsInShareLink(share.rootFolderId)
    if (shareMediaAssetIds.length === 0) return 0

    // Skip pairs that already completed or failed (failed pairs require explicit re-save to retry).
    const existingFiles = await this.prismaClient.watermarkFile.findMany({
      where: {
        assetId: { in: shareMediaAssetIds },
        watermarkConfigId: share.watermarkConfigId,
        status: { in: [WatermarkFileStatus.completed, WatermarkFileStatus.failed] },
      },
      select: { assetId: true, status: true },
    })

    const completedIds = new Set<string>()
    const failedIds = new Set<string>()
    for (const wf of existingFiles) {
      if (wf.status === WatermarkFileStatus.completed) {
        completedIds.add(wf.assetId)
      } else if (wf.status === WatermarkFileStatus.failed) {
        failedIds.add(wf.assetId)
      }
    }

    const missingAssetIds = shareMediaAssetIds.filter(
      (id) => !completedIds.has(id) && !failedIds.has(id),
    )

    const inFlightAssetIds = new Set<string>()
    if (missingAssetIds.length > 0) {
      const inFlightTasks = await this.prismaClient.workflowTask.findMany({
        where: {
          assetId: { in: missingAssetIds },
          type: WorkflowTaskType.transcode_watermark,
          status: { in: [WorkflowTaskStatus.pending, WorkflowTaskStatus.processing] },
        },
        select: { assetId: true, payload: true },
      })
      for (const task of inFlightTasks) {
        const wm = task.payload?.watermark
        if (
          wm?.watermarkConfigId === share.watermarkConfigId &&
          wm?.shareLinkId === share.shareLinkId
        ) {
          inFlightAssetIds.add(task.assetId)
        }
      }
    }

    const toDispatchAssetIds = missingAssetIds.filter((id) => !inFlightAssetIds.has(id))

    if (toDispatchAssetIds.length === 0) {
      // No new tasks to enqueue. If nothing is in flight and the share now covers a
      // previously failed watermark file, mark the share failed instead of leaving it ready.
      if (
        failedIds.size > 0 &&
        inFlightAssetIds.size === 0 &&
        share.watermarkStatus !== WatermarkStatus.failed
      ) {
        await this.prismaClient.shareLink.updateMany({
          where: { id: share.shareLinkId, watermarkConfigId: share.watermarkConfigId },
          data: { watermarkStatus: WatermarkStatus.failed },
        })
      }
      return 0
    }

    // Commit status change and task inserts atomically so a failed insert cannot leave
    // the share stuck in `processing`, and notify DBOS only after commit.
    const createdTasks = await this.prismaClient.$transaction(async (tx) => {
      const updated = await tx.shareLink.updateMany({
        where: { id: share.shareLinkId, watermarkConfigId: share.watermarkConfigId },
        data: { watermarkStatus: WatermarkStatus.processing },
      })
      if (updated.count === 0) return []

      return await tx.workflowTask.createManyAndReturn({
        data: toDispatchAssetIds.map((assetId) => ({
          assetId,
          type: WorkflowTaskType.transcode_watermark,
          status: WorkflowTaskStatus.pending,
          projectId: share.projectId,
          payload: {
            projectId: share.projectId,
            watermark: {
              watermarkConfigId: share.watermarkConfigId,
              shareLinkId: share.shareLinkId,
            },
          },
        })),
      })
    })

    for (const task of createdTasks) {
      notifyWorkflowTaskCreated(task).catch((err) => {
        logger.error(
          { taskId: task.id, shareLinkId: share.shareLinkId, err },
          'Failed to submit watermark workflow task',
        )
      })
    }

    return createdTasks.length
  }

  /**
   * Non-throwing wrapper around `syncWatermarksForAssets` for post-commit hooks
   * so transient watermark dispatch errors never fail an already-committed asset mutation.
   */
  async syncWatermarksForAssetsBestEffort(assetIds: string[]): Promise<number> {
    try {
      return await this.syncWatermarksForAssets(assetIds)
    } catch (err) {
      logger.error({ assetIds, err }, 'Failed to sync share watermarks for assets')
      return 0
    }
  }

  /**
   * Recursively resolves ready watermarkable media file asset IDs (video, image, 3D)
   * under a sharelink root folder. Walks the tree level-by-level (batched queries)
   * and follows symlinks at any depth.
   */
  async getMediaAssetIdsInShareLink(
    rootFolderId: string,
    txClient?: WatermarkDbClient,
  ): Promise<string[]> {
    const client = txClient || this.prismaClient

    // Fetch symlinks directly under root folder; these point to the shared targets
    const symlinks = await client.asset.findMany({
      where: {
        parentId: rootFolderId,
        type: 'symlink',
        isDeleted: false,
      },
      select: { targetId: true },
    })

    const targets = symlinks.map((s) => s.targetId).filter((id): id is string => !!id)
    return this.resolveWatermarkMediaAssetIds(targets, client)
  }

  private async resolveWatermarkMediaAssetIds(
    rootIds: string[],
    client: WatermarkDbClient,
  ): Promise<string[]> {
    const queue = [...rootIds]
    if (queue.length === 0) return []

    const mediaAssetIds: string[] = []
    const visited = new Set<string>()

    while (queue.length > 0) {
      const frontier = queue.splice(0)
      const assets = await client.asset.findMany({
        where: { id: { in: frontier } },
        select: {
          id: true,
          type: true,
          status: true,
          mediaType: true,
          media: true,
          storageKey: { select: { key: true, isArchived: true } },
          isDeleted: true,
          targetId: true,
        },
      })

      const folderIds: string[] = []
      const next: string[] = []

      for (const asset of assets) {
        if (visited.has(asset.id)) continue
        visited.add(asset.id)
        if (asset.isDeleted) continue

        if (asset.type === AssetType.file) {
          if (isWatermarkReadyMediaAsset(asset)) {
            mediaAssetIds.push(asset.id)
          }
        } else if (asset.type === AssetType.folder || asset.type === AssetType.version_stack) {
          folderIds.push(asset.id)
        } else if (asset.type === AssetType.symlink && asset.targetId) {
          // Resolve nested symlinks (e.g. folders that contain their own symlinks)
          next.push(asset.targetId)
        }
      }

      if (folderIds.length > 0) {
        const children = await client.asset.findMany({
          where: { parentId: { in: folderIds }, isDeleted: false },
          select: { id: true },
        })
        next.push(...children.map((c) => c.id))
      }

      queue.push(...next)
    }

    return mediaAssetIds
  }

  /**
   * Checks if all required media assets in a sharelink have completed watermark transcodes.
   * If all are completed, sets ShareLink.watermarkStatus to 'ready'.
   * If any failed, sets ShareLink.watermarkStatus to 'failed'.
   */
  async checkAndUpdateShareLinkStatus(shareLinkId: string): Promise<WatermarkStatus> {
    const shareLink = await this.prismaClient.shareLink.findUnique({
      where: { id: shareLinkId },
    })
    if (!shareLink || !shareLink.watermarkConfigId) {
      return WatermarkStatus.disabled
    }

    const watermarkConfigId = shareLink.watermarkConfigId
    const mediaAssetIds = await this.getMediaAssetIdsInShareLink(shareLink.rootFolderId)

    if (mediaAssetIds.length === 0) {
      await this.prismaClient.shareLink.update({
        where: { id: shareLinkId },
        data: { watermarkStatus: WatermarkStatus.ready },
      })
      return WatermarkStatus.ready
    }

    const watermarkFiles = await this.prismaClient.watermarkFile.findMany({
      where: {
        assetId: { in: mediaAssetIds },
        watermarkConfigId,
      },
    })

    const statusMap = new Map(watermarkFiles.map((wf) => [wf.assetId, wf.status]))

    let allCompleted = true
    let anyFailed = false

    for (const assetId of mediaAssetIds) {
      const status = statusMap.get(assetId)
      if (status === WatermarkFileStatus.failed) {
        anyFailed = true
        allCompleted = false
        break
      }
      if (status !== WatermarkFileStatus.completed) {
        allCompleted = false
      }
    }

    let newStatus: WatermarkStatus
    if (anyFailed) {
      newStatus = WatermarkStatus.failed
    } else if (allCompleted) {
      newStatus = WatermarkStatus.ready
    } else {
      newStatus = WatermarkStatus.processing
    }

    if (newStatus !== shareLink.watermarkStatus) {
      await this.prismaClient.shareLink.update({
        where: { id: shareLinkId },
        data: { watermarkStatus: newStatus },
      })
    }

    return newStatus
  }

  // ----------------------------------------------------------------------
  // Background Async Garbage Collection
  // ----------------------------------------------------------------------

  /**
   * Background task to prune orphan WatermarkConfig records and delete their storage files.
   * Runs as part of background cleanup.
   */
  async purgeOrphanWatermarkConfigs(): Promise<number> {
    const bucket = process.env.S3_BUCKET || 'shumai'

    // 1. Find orphan configs with 0 sharelinks attached and no in-flight watermark
    //    tasks, using FOR UPDATE SKIP LOCKED. Configs with pending/processing tasks
    //    must not be purged, or the running activities would fail with FK violations.
    const orphanConfigs = await this.prismaClient.$queryRaw<{ id: string }[]>`
      SELECT wc.id FROM watermark_configs wc
      WHERE NOT EXISTS (SELECT 1 FROM share_links sl WHERE sl.watermark_config_id = wc.id)
        AND NOT EXISTS (
          SELECT 1 FROM workflow_tasks wt
          WHERE wt.type = 'transcode_watermark'
            AND wt.status IN ('pending', 'processing')
            AND wt.payload->'watermark'->>'watermarkConfigId' = wc.id
        )
      LIMIT 20
      FOR UPDATE SKIP LOCKED
    `

    if (orphanConfigs.length === 0) return 0

    let purgedCount = 0

    for (const config of orphanConfigs) {
      try {
        // Fetch all watermark files for this config
        const watermarkFiles = await this.prismaClient.watermarkFile.findMany({
          where: { watermarkConfigId: config.id },
        })

        // Delete proxy files from S3
        for (const wf of watermarkFiles) {
          const media = wf.media
          if (media) {
            const keysToDelete: string[] = []
            if (Array.isArray(media.videoTranscodes)) {
              for (const vt of media.videoTranscodes) {
                if (vt.key) keysToDelete.push(vt.key)
              }
            }
            if (Array.isArray(media.imageTranscodes)) {
              for (const it of media.imageTranscodes) {
                if (it.key) keysToDelete.push(it.key)
              }
            }
            if (media.videoPreview?.key) keysToDelete.push(media.videoPreview.key)
            if (media.thumbnail?.key) keysToDelete.push(media.thumbnail.key)

            for (const key of keysToDelete) {
              try {
                await s3Service.deleteObject(bucket, key)
              } catch (s3Err) {
                logger.warn({ key, err: s3Err }, 'Failed to delete watermark proxy file from S3')
              }
            }
          }
        }

        // Delete WatermarkFiles and WatermarkConfig in DB
        await this.prismaClient.$transaction(async (tx) => {
          await tx.watermarkFile.deleteMany({
            where: { watermarkConfigId: config.id },
          })
          await tx.watermarkConfig.delete({
            where: { id: config.id },
          })
        })

        purgedCount++
        logger.info({ configId: config.id }, 'Purged orphan watermark config and proxy files')
      } catch (err) {
        logger.error({ configId: config.id, err }, 'Failed to purge orphan watermark config')
      }
    }

    return purgedCount
  }

  /**
   * Fetches completed watermark media entries for a list of asset IDs under a specific watermark config.
   * Returns a map of assetId -> PrismaJson.MediaInfo.
   */
  async getCompletedWatermarkMediaMap(
    assetIds: string[],
    watermarkConfigId: string,
  ): Promise<Map<string, PrismaJson.MediaInfo>> {
    if (assetIds.length === 0) return new Map()

    const watermarkFiles = await prisma.watermarkFile.findMany({
      where: {
        assetId: { in: assetIds },
        watermarkConfigId,
        status: 'completed',
      },
    })

    const map = new Map<string, PrismaJson.MediaInfo>()
    for (const wf of watermarkFiles) {
      if (wf.media) {
        map.set(wf.assetId, wf.media as PrismaJson.MediaInfo)
      }
    }
    return map
  }

  /**
   * Enriches image blocks in a watermark config with accessible presigned URLs for WebUI rendering.
   */
  async enrichWatermarkConfigWithPresignedUrls(
    config: WatermarkConfigSpec,
  ): Promise<WatermarkConfigSpec> {
    if (!config || !config.blocks || config.blocks.length === 0) return config
    const bucket = process.env.S3_BUCKET || 'shumai'
    const enrichedBlocks = await Promise.all(
      config.blocks.map(async (block) => {
        if (block.type === 'image' && block.imageAssetKey) {
          try {
            const url = await s3Service.presign(bucket, block.imageAssetKey, 'GET')
            return { ...block, imageAssetUrl: url }
          } catch (err) {
            logger.warn({ key: block.imageAssetKey, err }, 'Failed to presign watermark image key')
          }
        }
        return block
      }),
    )
    return { ...config, blocks: enrichedBlocks }
  }

  // ----------------------------------------------------------------------
  // DTO Mappers
  // ----------------------------------------------------------------------

  private async toWatermarkTemplateInfo(t: WatermarkTemplate): Promise<WatermarkTemplateInfo> {
    const config = await this.enrichWatermarkConfigWithPresignedUrls(
      t.config as WatermarkConfigSpec,
    )
    return {
      id: t.id,
      name: t.name,
      config,
      teamId: t.teamId,
      createdAt: t.createdAt.toISOString(),
      updatedAt: t.updatedAt.toISOString(),
    }
  }

  private async toWatermarkConfigInfo(c: WatermarkConfig): Promise<WatermarkConfigInfo> {
    const config = await this.enrichWatermarkConfigWithPresignedUrls(
      c.config as WatermarkConfigSpec,
    )
    return {
      id: c.id,
      config,
      hash: c.hash,
      createdAt: c.createdAt.toISOString(),
      updatedAt: c.updatedAt.toISOString(),
    }
  }
}

export const watermarkService = new WatermarkService()
