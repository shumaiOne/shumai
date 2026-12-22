import { assetService } from '@shumai/core/src/asset/asset'
import { PaginatedData, PaginationParams, paginateQuery } from '@shumai/core/src/pagination'
import { getStorageBackend, s3Service } from '@shumai/core/src/s3/s3'
import { AssetStatus, AssetType, Prisma, TaskStatus, prisma } from '@shumai/db'
import {
  DEFAULT_PROXY_PROFILE,
  AbortUploadRequest,
  AbortUploadResponse,
  CancelUploadTaskResponse,
  ConfirmFileUploadRequest,
  CreateUploadTaskRequest,
  CreateUploadTaskResponse,
  FileNode,
  PresignedUrl,
  S3SignRequest,
  S3SignResponse,
  TaskInfo,
} from '@shumai/dtos'
import { ImageTranscoder, ModelTranscoder, PdfTranscoder, VideoTranscoder } from '@shumai/transcode'
import { generateKeyBetween } from 'jittered-fractional-indexing'
import { ulid } from 'ulid'
import { gotenbergService } from '@shumai/core/src/gotenberg/gotenberg'
import { turntableService } from '@shumai/core/src/turntable/turntable'
import { sanitizeFilename } from '@shumai/core/src/utils/filename'
import { getProxyType, isHtmlDocument, isOfficeDocument } from '@shumai/core/src/utils/mime'
import { logger } from '@shumai/core/src/logger'

import { getMaxRequestBodySize } from './request-limit'

export class UploadSizeError extends Error {
  constructor(
    readonly maxSize: number,
    readonly files: { name: string; size: number }[],
  ) {
    super('Upload exceeds the request size limit')
  }
}

export class UploadService {
  constructor(private readonly prismaClient: typeof prisma = prisma) {}

  async createUploadTask(
    userId: string,
    req: CreateUploadTaskRequest,
  ): Promise<CreateUploadTaskResponse> {
    const visibleFiles = req.files.filter((f) => !f.name.startsWith('.'))
    const taskName =
      visibleFiles.length === 1 ? visibleFiles[0].name : `${visibleFiles.length} Items`

    const storageBackend = getStorageBackend()
    const maxSize = getMaxRequestBodySize()
    const oversized: { name: string; size: number }[] = []
    let total = 0
    const countTotalFiles = (nodes: FileNode[]) => {
      for (const node of nodes) {
        if (node.name.startsWith('.')) continue
        if (node.type === 'file') {
          total++
          if (storageBackend === 'local' && node.size > maxSize) {
            oversized.push({ name: node.name, size: node.size })
          }
        } else {
          countTotalFiles(node.children)
        }
      }
    }
    countTotalFiles(req.files)
    if (oversized.length) throw new UploadSizeError(maxSize, oversized)

    const task = await this.prismaClient.task.create({
      data: {
        creatorId: userId,
        type: 'upload',
        name: taskName,
        total,
        status: TaskStatus.pending,
      },
    })

    const parentAsset = await this.prismaClient.asset.findUnique({
      where: { id: req.parentId },
      include: { project: true },
    })
    if (!parentAsset) throw new Error('Parent asset not found')
    if (!parentAsset.projectId) throw new Error('Parent asset has no project')

    const presignedUrls: PresignedUrl[] = []
    const isParentFile = parentAsset.type === AssetType.file
    const targetParentId = isParentFile ? parentAsset.parentId! : parentAsset.id

    const createdAssets: { tempId: string; assetId: string; key?: string }[] = []

    await this.prismaClient.$transaction(async (tx) => {
      const ids = await this.createAssetsRecursively(
        tx,
        userId,
        task.id,
        parentAsset.projectId!,
        targetParentId,
        req.files,
        presignedUrls,
        createdAssets,
      )

      if (isParentFile && ids.length > 0) {
        for (const assetId of ids) {
          await assetService.reparentAssets(
            {
              assetIds: [assetId],
              newParentId: parentAsset.id,
              creatorId: userId,
            },
            tx,
          )
        }
      }

      return ids
    })

    return {
      taskId: task.id,
      presignedUrls: presignedUrls,
      storageBackend,
      createdAssets: createdAssets,
    }
  }

  private async createAssetsRecursively(
    tx: Prisma.TransactionClient,
    userId: string,
    taskId: string,
    projectId: string,
    parentId: string,
    files: FileNode[],
    presignedUrls: PresignedUrl[],
    createdAssets: { tempId: string; assetId: string; key?: string }[],
  ): Promise<string[]> {
    const firstFile = await tx.asset.findFirst({
      where: { parentId },
      orderBy: { sortIndex: 'asc' },
    })
    let currentSortIndex = firstFile?.sortIndex || undefined
    const createdIds: string[] = []

    for (const file of files) {
      if (file.name.startsWith('.')) continue

      const newSortIndex = generateKeyBetween(null, currentSortIndex || null)
      currentSortIndex = newSortIndex

      const assetType = file.type === 'folder' ? AssetType.folder : AssetType.file
      let key: string | null = null
      if (assetType === AssetType.file) {
        key = `files/${ulid()}/${sanitizeFilename(file.name)}`
      }

      let mediaType = file.mediaType
      if (mediaType && file.name.toLowerCase().endsWith('.wma') && mediaType.startsWith('video/')) {
        mediaType = mediaType.replace(/^video\//, 'audio/')
      }

      const newAsset = await tx.asset.create({
        data: {
          name: file.name,
          type: assetType,
          storageKey: key ? { create: { key } } : undefined,
          sortIndex: newSortIndex,
          mediaType: mediaType,
          status: assetType === AssetType.folder ? AssetStatus.uploaded : AssetStatus.uploading,
          sizeByte: file.size,
          creator: userId ? { connect: { id: userId } } : undefined,
          parent: parentId ? { connect: { id: parentId } } : undefined,
          project: { connect: { id: projectId } },
          task: { connect: { id: taskId } },
        },
      })
      createdIds.push(newAsset.id)
      createdAssets.push({
        tempId: file.id,
        assetId: newAsset.id,
        key: key || undefined,
      })

      if (assetType === AssetType.folder && parentId) {
        await tx.asset.update({
          where: { id: parentId },
          data: { fileCount: { increment: 1 } },
        })
      }

      if (file.children && file.children.length > 0) {
        await this.createAssetsRecursively(
          tx,
          userId,
          taskId,
          projectId,
          newAsset.id,
          file.children,
          presignedUrls,
          createdAssets,
        )
      } else if (assetType === AssetType.file && key) {
        const url = await s3Service.presign(process.env.S3_BUCKET || 'shumai', key, 'PUT')
        presignedUrls.push({
          id: file.id,
          fileId: newAsset.id,
          url,
        })
      }
    }
    return createdIds
  }

  async confirmFileUpload(
    userId: string,
    taskId: string,
    req: ConfirmFileUploadRequest,
  ): Promise<void> {
    const asset = await this.prismaClient.asset.findUnique({
      where: { id: req.fileId },
      include: {
        storageKey: true,
        project: { include: { team: true } },
      },
    })
    if (!asset) throw new Error('Asset not found')
    if (asset.taskId !== taskId) {
      throw new Error('Asset does not belong to specified task')
    }
    if (!asset.project) throw new Error('Project not found for asset')
    const key = asset.storageKey?.key
    if (!key) throw new Error('Asset has no key')

    if (req.errorMessage) {
      const discarded = await this.discardUploadingAsset(asset)
      if (discarded) {
        const t = await this.prismaClient.task.findUnique({ where: { id: taskId } })
        if (t) {
          const updatedTask = await this.prismaClient.task.update({
            where: { id: taskId },
            data: { uploaded: { increment: 1 } },
          })
          if (updatedTask.uploaded === updatedTask.total) {
            await this.prismaClient.task.update({
              where: { id: taskId },
              data: { status: TaskStatus.completed },
            })
          }
        }
      }
      return
    }

    if (asset.status !== AssetStatus.uploading) {
      throw new Error('Asset is not in uploading status')
    }

    const size = await s3Service.getObjectSize(process.env.S3_BUCKET || 'shumai', key)

    const project = asset.project

    await this.prismaClient.$transaction(async (tx) => {
      let resolvedMediaType = asset.mediaType
      if (!resolvedMediaType || resolvedMediaType === 'application/octet-stream') {
        resolvedMediaType = Bun.file(asset.name).type || 'application/octet-stream'
      }

      // Claim status transition atomically
      const claim = await tx.asset.updateMany({
        where: {
          id: asset.id,
          taskId: taskId,
          status: AssetStatus.uploading,
        },
        data: {
          status: AssetStatus.uploaded,
          sizeByte: size,
          mediaType: resolvedMediaType,
        },
      })
      if (claim.count !== 1) {
        throw new Error('Asset is not in uploading status')
      }

      // Update parent and ancestors
      if (asset.parentId) {
        await tx.asset.update({
          where: { id: asset.parentId },
          data: { fileCount: { increment: 1 } },
        })

        await assetService.updateAncestorsSize(tx, asset.parentId, size)
      }

      // Update task
      const updatedTask = await tx.task.update({
        where: { id: taskId },
        data: { uploaded: { increment: 1 } },
      })
      if (updatedTask.uploaded === (updatedTask.total || 0)) {
        await tx.task.update({
          where: { id: taskId },
          data: { status: TaskStatus.completed },
        })
      }

      const team = project.team
      if (!team) return
      if (!asset.projectId) throw new Error('Asset project ID is missing')

      await this.triggerPostUploadWorkflows(tx, asset.id, team.id, asset.projectId)
    })
  }

  async triggerPostUploadWorkflows(
    tx: Prisma.TransactionClient,
    assetId: string,
    teamId: string,
    projectId: string,
  ): Promise<void> {
    const asset = await tx.asset.findUnique({
      where: { id: assetId },
    })
    if (!asset) throw new Error('Asset not found')

    const team = await tx.team.findUnique({
      where: { id: teamId },
    })
    if (!team) throw new Error('Team not found')

    const proxyType =
      (asset.media as PrismaJson.MediaInfo | null)?.proxyType ||
      getProxyType(asset.mediaType, asset.name)

    const isVideo = proxyType === 'video'
    const isImage = proxyType === 'image'
    const isAudio = proxyType === 'audio'
    const isPdf = proxyType === 'pdf'
    const is3D = proxyType === '3d'

    if (!proxyType) {
      await tx.asset.update({
        where: { id: asset.id },
        data: { status: AssetStatus.processed },
      })
    } else {
      const settings = team.settings as PrismaJson.Settings | null
      const threads = settings?.transcode?.threads ?? 0
      if (isVideo) {
        const strategy = settings?.transcode?.videoStrategy || 'best_match'
        const videoResolutions = settings?.transcode?.videoResolutions
        const hardwareAcceleration = settings?.transcode?.hardwareAcceleration || 'off'
        const hlsEnabled = settings?.transcode?.hlsEnabled ?? false
        const hlsResolutions = settings?.transcode?.hlsResolutions
        await new VideoTranscoder(tx, asset.id, team.id, projectId)
          .setStrategy(strategy)
          .setVideoResolutions(videoResolutions)
          .setHardwareAcceleration(hardwareAcceleration)
          .setProfile(settings?.transcode?.profile ?? DEFAULT_PROXY_PROFILE)
          .setVideoProxyMode(settings?.transcode?.videoProxyMode ?? 'h264')
          .setThreads(threads)
          .setHls(hlsEnabled, hlsResolutions)
          .withSprite()
          .withPoster()
          .submit()
      } else if (isAudio) {
        await new VideoTranscoder(tx, asset.id, team.id, projectId).setThreads(threads).submit()
      } else if (isImage) {
        await new ImageTranscoder(tx, asset.id, team.id, projectId).withThumbnail().submit()
      } else if (isPdf) {
        const isOffice = isOfficeDocument(asset.mediaType, asset.name)
        const isHtml = isHtmlDocument(asset.mediaType, asset.name)

        if (isOffice || isHtml) {
          const gotenbergAvailable = await gotenbergService.isAvailable(team.id)
          if (!gotenbergAvailable) {
            await tx.asset.update({
              where: { id: asset.id },
              data: { status: AssetStatus.processed },
            })
            return
          }
        }

        await new PdfTranscoder(tx, asset.id, team.id, projectId).withSprite().withPoster().submit()
      } else if (is3D) {
        const turntableAvailable = await turntableService.isAvailable(team.id)
        if (!turntableAvailable) {
          await tx.asset.update({
            where: { id: asset.id },
            data: { status: AssetStatus.processed },
          })
          return
        }

        await new ModelTranscoder(tx, asset.id, team.id, projectId)
          .withSprite()
          .withPoster()
          .submit()
      }
    }
  }

  async listUploadTasks(
    userId: string,
    params: PaginationParams,
  ): Promise<PaginatedData<TaskInfo[]>> {
    const where: Prisma.TaskWhereInput = {
      creatorId: userId,
      type: 'upload',
    }

    const { data: tasks, pageInfo } = await paginateQuery(
      async (skip, take) => {
        return this.prismaClient.task.findMany({
          where,
          orderBy: { id: 'desc' },
          skip,
          take,
        })
      },
      async () => this.prismaClient.task.count({ where }),
      params,
    )

    const infos: TaskInfo[] = tasks.map((t) => ({
      id: t.id,
      name: t.name || '',
      total: t.total || 0,
      uploaded: t.uploaded,
      createdAt: t.createdAt.toISOString(),
      status: t.status,
    }))

    return { data: infos, pageInfo }
  }

  async signS3Upload(teamId: string, userId: string, req: S3SignRequest): Promise<S3SignResponse> {
    const bucket = process.env.S3_BUCKET || 'shumai'

    const asset = await this.prismaClient.asset.findUnique({
      where: { id: req.fileId },
      include: {
        storageKey: true,
        project: true,
      },
    })

    if (!asset) {
      throw new Error('Asset not found')
    }

    if (asset.status !== AssetStatus.uploading) {
      throw new Error('Asset is not currently uploading')
    }

    if (asset.project?.teamId !== teamId) {
      throw new Error('Asset does not belong to team')
    }

    const key = asset.storageKey?.key
    if (!key) {
      throw new Error('Asset has no storage key')
    }

    if (req.key && req.key !== key) {
      throw new Error('Requested key does not match asset storage key')
    }

    if (req.method === 'GET' || req.method === 'DELETE') {
      if (!req.uploadId) {
        throw new Error('Operation requires uploadId')
      }
    }

    if (req.uploadId) {
      if (asset.uploadId && asset.uploadId !== req.uploadId) {
        throw new Error('Upload ID does not match asset upload ID')
      }
      if (!asset.uploadId) {
        await this.prismaClient.asset.update({
          where: { id: asset.id },
          data: { uploadId: req.uploadId },
        })
      }
    }

    const result = await s3Service.presignMultipart(bucket, key, req)
    return { url: result.url }
  }

  async abortUpload(
    teamId: string,
    userId: string,
    taskId: string,
    req: AbortUploadRequest,
  ): Promise<AbortUploadResponse> {
    const asset = await this.prismaClient.asset.findUnique({
      where: { id: req.fileId },
      include: {
        storageKey: true,
        project: true,
      },
    })

    if (!asset) {
      return { success: true }
    }

    if (asset.status !== AssetStatus.uploading) {
      throw new Error('Asset is not currently uploading')
    }

    if (asset.taskId !== taskId) {
      throw new Error('Asset does not belong to specified task')
    }

    if (asset.project?.teamId !== teamId) {
      throw new Error('Asset does not belong to specified team')
    }

    const key = asset.storageKey?.key
    if (req.key && key && req.key !== key) {
      throw new Error('Provided key does not match asset storage key')
    }

    if (asset.uploadId && req.uploadId && asset.uploadId !== req.uploadId) {
      throw new Error('Provided uploadId does not match asset uploadId')
    }

    await this.discardUploadingAsset(asset, req.uploadId)

    if (taskId) {
      const remaining = await this.prismaClient.asset.count({
        where: { taskId, status: AssetStatus.uploading },
      })
      if (remaining === 0) {
        await this.prismaClient.task
          .update({
            where: { id: taskId },
            data: { status: TaskStatus.failed },
          })
          .catch(() => {})
      }
    }

    return { success: true }
  }

  private async discardUploadingAsset(
    asset: {
      id: string
      uploadId: string | null
      storageKeyId: string | null
      storageKey: { key: string } | null
    },
    requestedUploadId?: string,
  ): Promise<boolean> {
    const deleteResult = await this.prismaClient.asset.deleteMany({
      where: {
        id: asset.id,
        status: AssetStatus.uploading,
      },
    })

    if (deleteResult.count === 0) {
      return false
    }

    const bucket = process.env.S3_BUCKET || 'shumai'
    const key = asset.storageKey?.key
    const uploadId = asset.uploadId || requestedUploadId

    if (uploadId && key) {
      try {
        await s3Service.abortMultipartUpload(bucket, key, uploadId)
      } catch (err) {
        logger.warn({ err, key, uploadId }, 'Failed to abort multipart upload in S3')
      }
    } else if (key) {
      try {
        await s3Service.deleteObject(bucket, key)
      } catch (err) {
        logger.warn({ err, key }, 'Failed to delete object from storage')
      }
    }

    if (asset.storageKeyId) {
      await this.prismaClient.storageKey
        .delete({ where: { id: asset.storageKeyId } })
        .catch(() => {})
    }

    return true
  }

  async cancelUploadTask(
    teamId: string,
    userId: string,
    taskId: string,
  ): Promise<CancelUploadTaskResponse> {
    const task = await this.prismaClient.task.findUnique({
      where: { id: taskId },
      include: {
        assets: {
          include: {
            storageKey: true,
            project: true,
          },
        },
      },
    })

    if (!task) {
      throw new Error('Upload task not found')
    }

    if (task.creatorId !== userId) {
      throw new Error('Unauthorized to cancel this upload task')
    }

    if (task.status === TaskStatus.completed) {
      throw new Error('Cannot cancel a completed upload task')
    }

    const invalidTeamAsset = task.assets.find(
      (a) => a.project?.teamId && a.project.teamId !== teamId,
    )
    if (invalidTeamAsset) {
      throw new Error('Task does not belong to specified team')
    }

    const uploadingAssets = task.assets.filter((a) => a.status === AssetStatus.uploading)

    for (const asset of uploadingAssets) {
      await this.discardUploadingAsset(asset)
    }

    await this.prismaClient.task.updateMany({
      where: {
        id: taskId,
        status: { not: TaskStatus.completed },
      },
      data: { status: TaskStatus.failed },
    })

    return { success: true }
  }
}

export const uploadService = new UploadService()
