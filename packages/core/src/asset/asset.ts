import { availableMedia, originalUnavailable } from '@shumai/core/src/transcode/available-media'
import { cancelWorkflowTask, prisma } from '@shumai/db'
import {
  AncestorFolder,
  ArchiveAssetsResponse,
  AssetInfo,
  AttachmentInfo,
  ChildPreview,
  CommentInfo,
  CommentReactionCount,
  CommentSort,
  CommentTimelineMarker,
  CopyAssetsRequest,
  CreateAssetRequest,
  CreateCommentRequest,
  FieldValueInfo,
  GetAssetRequest,
  ListChildrenRequest,
  PreviewInfo,
  ReparentAssetsRequest,
  RestoreArchivedAssetsResponse,
  UpdateAssetNameRequest,
  UpdateAssetOrderRequest,
  AssetUserInfo,
  ListRecentsRequest,
  CommentExportFormat,
  PreviewFormat,
  TRASH_RETENTION_DAYS,
  GetStoragePathsResponse,
  StoragePathItem,
} from '@shumai/dtos'
import {
  exportCommentsToFormat,
  type ExportAssetMetadata,
  type ExportCommentItem,
  type ExportOptions,
  type ExportResult,
} from './comments-export'
import {
  type Asset,
  AssetStatus,
  AssetType,
  Prisma,
  type StorageKey,
  WorkflowTaskStatus,
  WorkflowTaskType,
} from '@shumai/db'
import { HTTPException } from 'hono/http-exception'
import { logger } from '@shumai/core/src/logger'
import { PaginatedData, paginateQuery, PaginationParams } from '@shumai/core/src/pagination'
import { s3Service, getStorageBackend } from '@shumai/core/src/s3/s3'
import {
  getArchiveStorageService,
  isArchiveStorageEnabled,
  getArchiveStoragePath,
} from '@shumai/core/src/s3/archive-storage'
import { assetArchiveService } from './asset-archive'
import {
  ensureJpegInStorage,
  getJpegKeyForWebp,
  isWebpKey,
} from '@shumai/core/src/s3/preview-converter'
import { hiddenVersionEntries } from './version-visibility'
import { dedupeSymlinksToTarget } from './symlink'
import { watermarkService } from '@shumai/core/src/watermark/watermark'
import { generateKeyBetween } from 'jittered-fractional-indexing'
import { getAvatarUrl } from '@shumai/core/src/user/avatar'
import { shareActivityService } from '@shumai/core/src/share/share-activity'
import { getAgentRequiredLevel, getRoleLevel } from '@shumai/core/src/agent/permissions'
import { resolveEffectiveRole } from '@shumai/core/src/authz/authz'
import { metadataService } from '@shumai/core/src/metadata/metadata'
import { uploadService } from '@shumai/core/src/upload/upload'
import path from 'path'
import { decodeTime } from 'ulid'
import { stemFromKey } from '@shumai/core/src/utils/filename'
import { withRelativeStorageUrls } from '@shumai/core/src/s3/storage-url-mode'
import { rewriteM3u8WithPresignedUrls } from '@shumai/core/src/transcode/transcode'

export const assetInclude = {
  creator: true,
  agent: { include: { user: true } },
  metadataValues: true,
  storageKey: true,
  target: {
    include: {
      creator: true,
      agent: { include: { user: true } },
      metadataValues: true,
      storageKey: true,
      children: {
        where: { isDeleted: false },
        include: {
          creator: true,
          agent: { include: { user: true } },
          metadataValues: true,
          storageKey: true,
        },
        take: 3,
        orderBy: { sortIndex: 'asc' },
      },
    },
  },
  children: {
    where: { isDeleted: false },
    include: {
      creator: true,
      agent: { include: { user: true } },
      metadataValues: true,
      storageKey: true,
    },
    take: 3,
    orderBy: { sortIndex: 'asc' },
  },
} as const

export type AssetWithIncludes = Prisma.AssetGetPayload<{
  include: typeof assetInclude
}>

/**
 * Same shape as {@link assetInclude}, but keeps soft-deleted children.
 *
 * The "Recently Deleted" view needs this because deleting a folder soft-deletes
 * all of its descendants by cascade, so filtering out deleted children leaves
 * the folder card with no previews of what was inside it.
 */
export const assetIncludeIncludingDeletedChildren = {
  ...assetInclude,
  target: {
    ...assetInclude.target,
    include: {
      ...assetInclude.target.include,
      children: {
        ...assetInclude.target.include.children,
        where: {},
      },
    },
  },
  children: {
    ...assetInclude.children,
    where: {},
  },
} as const

type CommentWithIncludes = Prisma.AssetCommentGetPayload<{
  include: {
    creator: true
    completionLastChangedBy: true
    attachments: { include: { asset: { include: { storageKey: true } } } }
    reactions: {
      include: {
        user: { select: { id: true; name: true } }
      }
    }
    replies: {
      include: {
        creator: true
        completionLastChangedBy: true
        attachments: { include: { asset: { include: { storageKey: true } } } }
        reactions: {
          include: {
            user: { select: { id: true; name: true } }
          }
        }
      }
    }
  }
}>

type AssetWithProjectTeam = Prisma.AssetGetPayload<{
  include: { project: { include: { team: true } } }
}>

function generateSortIndex(previous?: string | null): string {
  if (!previous) return generateKeyBetween(null, null)
  return generateKeyBetween(null, previous)
}

export class AssetService {
  constructor(private readonly prismaClient: typeof prisma = prisma) {}

  async getDescendantFolderIds(folderId: string): Promise<string[]> {
    const rows = await this.prismaClient.$queryRaw<{ id: string }[]>`
      WITH RECURSIVE descendant AS (
        SELECT id, parent_id
        FROM assets
        WHERE parent_id = ${folderId}
          AND type = 'folder'::"AssetType"
          AND is_deleted = false
        UNION ALL
        SELECT a.id, a.parent_id
        FROM assets a
        INNER JOIN descendant d ON a.parent_id = d.id
        WHERE a.type = 'folder'::"AssetType"
          AND a.is_deleted = false
      )
      SELECT id FROM descendant;
    `
    const ids = rows.map((r) => r.id)
    return [folderId, ...ids]
  }

  async listAssetsByIds(ids: string[], previewFormat?: PreviewFormat): Promise<AssetInfo[]> {
    if (ids.length === 0) return []

    const assets = await this.prismaClient.asset.findMany({
      where: { id: { in: ids } },
      include: assetInclude,
    })

    const assetMap = new Map(assets.map((a) => [a.id, a]))
    const orderedAssets = ids
      .map((id) => assetMap.get(id))
      .filter((a): a is AssetWithIncludes => !!a)
    const orderedInfos = await this.toAssetInfos(orderedAssets, previewFormat)

    return orderedInfos
  }

  async updateAncestorsSize(
    tx: Prisma.TransactionClient,
    startNodeId: string,
    sizeDelta: number | bigint,
  ) {
    if (sizeDelta === 0 || sizeDelta === 0n) return

    const rows = await tx.$queryRaw<{ id: string }[]>`
      WITH RECURSIVE ancestor AS (
        SELECT id, parent_id FROM assets WHERE id = ${startNodeId}
        UNION ALL
        SELECT a.id, a.parent_id FROM assets a
        INNER JOIN ancestor d ON a.id = d.parent_id
      )
      SELECT id FROM ancestor;
    `
    const ancestorIds = rows.map((r) => r.id)

    if (ancestorIds.length > 0) {
      await tx.asset.updateMany({
        where: { id: { in: ancestorIds } },
        data: { sizeByte: { increment: sizeDelta } },
      })
    }
  }

  async dissolveStackIfEmpty(tx: Prisma.TransactionClient, stack: Asset) {
    if (stack.type !== AssetType.version_stack) return

    const count = await tx.asset.count({ where: { parentId: stack.id } })

    if (count === 0) {
      await tx.asset.deleteMany({
        where: { targetId: stack.id, type: AssetType.symlink },
      })
      if (stack.parentId) {
        await tx.asset.update({
          where: { id: stack.parentId },
          data: { fileCount: { decrement: 1 } },
        })
      }
      await tx.asset.delete({ where: { id: stack.id } })
    } else if (count === 1) {
      const lastChild = await tx.asset.findFirst({
        where: { parentId: stack.id },
      })
      if (!lastChild) return
      if (!stack.parentId) throw new Error('Stack has no parent')

      await tx.asset.updateMany({
        where: { targetId: stack.id, type: AssetType.symlink },
        data: { targetId: lastChild.id, name: lastChild.name },
      })

      await tx.asset.update({
        where: { id: lastChild.id },
        data: { parentId: stack.parentId, sortIndex: stack.sortIndex },
      })
      await tx.asset.delete({ where: { id: stack.id } })
    }
  }

  async reparentAssets(req: ReparentAssetsRequest, tx?: Prisma.TransactionClient): Promise<void> {
    const runInTx = async (tx: Prisma.TransactionClient) => {
      const newParent = await tx.asset.findUnique({
        where: { id: req.newParentId },
        include: { project: { include: { team: true } } },
      })
      if (!newParent) throw new Error('New parent not found')
      if (!newParent.project) throw new Error('New parent folder is not associated with a project')

      if (newParent.type === AssetType.file) {
        return await this.reparentFileToFile(tx, newParent, req.assetIds, req.creatorId)
      }

      if (newParent.type === AssetType.version_stack) {
        if (req.assetIds.length !== 1) {
          throw new Error('Can only move one file at a time into a version stack')
        }
      }

      const assetsToMove = await tx.asset.findMany({
        where: { id: { in: req.assetIds } },
        include: { project: { include: { team: true } } },
      })

      if (assetsToMove.length !== req.assetIds.length) {
        throw new Error('Not all assets to be moved were found')
      }

      if (assetsToMove.length === 0) return

      // Check if newParentId is equal to or a descendant of any asset being moved
      const ancestors = await tx.$queryRaw<{ id: string }[]>`
        WITH RECURSIVE ancestor AS (
          SELECT id, parent_id FROM assets WHERE id = ${newParent.id}
          UNION ALL
          SELECT a.id, a.parent_id FROM assets a
          INNER JOIN ancestor d ON a.id = d.parent_id
        )
        SELECT id FROM ancestor WHERE id IN (${Prisma.join(req.assetIds)}) LIMIT 1;
      `
      if (ancestors.length > 0) {
        throw new Error('Cannot move an asset into itself or its own descendant')
      }

      if (newParent.type === AssetType.version_stack) {
        for (const a of assetsToMove) {
          if (a.type !== AssetType.file) {
            throw new Error(`Cannot move ${a.type} asset into a version stack`)
          }
        }
      }

      let totalSize = 0
      const oldParentId = assetsToMove[0].parentId
      if (!oldParentId) {
        throw new Error(`Asset ${assetsToMove[0].id} has no parent`)
      }

      for (const a of assetsToMove) {
        if (!a.project || !a.project.team) {
          throw new Error(`Asset ${a.id} is not associated with a team`)
        }
        if (!newParent.project.team) {
          throw new Error('New parent folder is not associated with a team')
        }
        if (a.project.team.id !== newParent.project.team.id) {
          throw new Error(`Cannot move asset ${a.id} to a different team`)
        }
        if (a.parentId !== oldParentId) {
          throw new Error('All assets must be moved from the same parent folder')
        }
        totalSize += Number(a.sizeByte)
      }

      const totalCount = assetsToMove.length

      // Sibling folder move
      if (newParent.parentId && oldParentId === newParent.parentId) {
        await tx.asset.update({
          where: { id: oldParentId },
          data: { fileCount: { decrement: totalCount } },
        })
        await tx.asset.update({
          where: { id: newParent.id },
          data: {
            fileCount: { increment: totalCount },
            sizeByte: { increment: totalSize },
          },
        })
      } else {
        await tx.asset.update({
          where: { id: oldParentId },
          data: { fileCount: { decrement: totalCount } },
        })
        await this.updateAncestorsSize(tx, oldParentId, -totalSize)

        await tx.asset.update({
          where: { id: newParent.id },
          data: { fileCount: { increment: totalCount } },
        })
        await this.updateAncestorsSize(tx, newParent.id, totalSize)
      }

      const firstFile = await tx.asset.findFirst({
        where: { parentId: newParent.id },
        orderBy: { sortIndex: 'asc' },
      })
      let firstSortIndex = firstFile?.sortIndex || null

      for (let i = req.assetIds.length - 1; i >= 0; i--) {
        const assetId = req.assetIds[i]
        const newSortIndex = generateSortIndex(firstSortIndex)
        await tx.asset.update({
          where: { id: assetId },
          data: { parentId: newParent.id, sortIndex: newSortIndex },
        })
        firstSortIndex = newSortIndex
      }

      if (newParent.type === AssetType.version_stack) {
        await dedupeSymlinksToTarget(tx, {
          targetIds: req.assetIds,
          newTargetId: newParent.id,
          name: '',
        })
      }

      const oldParent = await tx.asset.findUnique({
        where: { id: oldParentId },
      })
      if (oldParent) {
        await this.dissolveStackIfEmpty(tx, oldParent)
      }

      return newParent.type === AssetType.version_stack ? newParent.id : undefined
    }

    if (tx) {
      await runInTx(tx)
    } else {
      const syncStackId = await this.prismaClient.$transaction(runInTx)
      await watermarkService.syncWatermarksForAssetsBestEffort(
        syncStackId ? [syncStackId] : req.assetIds,
      )
    }
  }

  /** Copies assets into a folder. Returns the IDs of the copies, in the order of `assetIds`. */
  async copyAssets(req: CopyAssetsRequest): Promise<string[]> {
    const copiedIds = await this.prismaClient.$transaction(async (tx) => {
      const newParent = await tx.asset.findUnique({
        where: { id: req.newParentId },
        include: { project: { include: { team: true } } },
      })
      if (!newParent) throw new Error('New parent not found')
      if (!newParent.project) throw new Error('New parent folder is not associated with a project')

      const assetsToCopy = await tx.asset.findMany({
        where: { id: { in: req.assetIds } },
        include: { project: { include: { team: true } }, storageKey: true },
      })

      if (assetsToCopy.length !== req.assetIds.length) {
        throw new Error('Not all assets to be copied were found')
      }

      // Check if newParentId is a descendant of any asset being copied
      const ancestors = await tx.$queryRaw<{ id: string }[]>`
        WITH RECURSIVE ancestor AS (
          SELECT id, parent_id FROM assets WHERE id = ${newParent.id}
          UNION ALL
          SELECT a.id, a.parent_id FROM assets a
          INNER JOIN ancestor d ON a.id = d.parent_id
        )
        SELECT id FROM ancestor WHERE id IN (${Prisma.join(req.assetIds)}) LIMIT 1;
      `
      if (ancestors.length > 0) {
        throw new Error('Cannot copy a folder into its own descendant')
      }

      for (const a of assetsToCopy) {
        if (!a.project || !a.project.team) {
          throw new Error(`Asset ${a.id} is not associated with a team`)
        }
        if (!newParent.project.team) {
          throw new Error('New parent folder is not associated with a team')
        }
        if (a.project.team.id !== newParent.project.team.id) {
          throw new Error(`Cannot copy asset ${a.id} to a different team`)
        }
      }

      const firstFile = await tx.asset.findFirst({
        where: { parentId: newParent.id },
        orderBy: { sortIndex: 'asc' },
      })
      let firstSortIndex = firstFile?.sortIndex || null

      let totalSize = 0
      const copiedIds: string[] = new Array(req.assetIds.length)
      for (let i = req.assetIds.length - 1; i >= 0; i--) {
        const assetId = req.assetIds[i]
        const asset = assetsToCopy.find((a) => a.id === assetId)!
        const newSortIndex = generateSortIndex(firstSortIndex)
        const copiedAsset = await this.copyAssetRecursive(
          tx,
          asset,
          newParent.id,
          newParent.projectId!,
          newSortIndex,
          req.creatorId,
          req.withComments,
        )
        copiedIds[i] = copiedAsset.id
        totalSize += Number(copiedAsset.sizeByte)
        firstSortIndex = newSortIndex
      }

      await tx.asset.update({
        where: { id: newParent.id },
        data: {
          fileCount: { increment: assetsToCopy.length },
        },
      })
      await this.updateAncestorsSize(tx, newParent.id, totalSize)
      return copiedIds
    })

    await watermarkService.syncWatermarksForAssetsBestEffort(copiedIds)

    return copiedIds
  }

  private async copyAssetRecursive(
    tx: Prisma.TransactionClient,
    asset: Asset & { storageKey?: StorageKey | null },
    newParentId: string | null,
    projectId: string | null,
    sortIndex: string | null,
    creatorId?: string,
    withComments: boolean = false,
  ): Promise<Asset> {
    if (asset.status === AssetStatus.archiving || asset.status === AssetStatus.restoring) {
      throw new HTTPException(409, {
        message: 'Cannot copy an asset while it is being archived or restored',
      })
    }

    const copiedStatus =
      asset.type === AssetType.file && asset.storageKey?.isArchived
        ? AssetStatus.archived
        : asset.status

    const newAsset = await tx.asset.create({
      data: {
        name: asset.name,
        nameNgram: asset.nameNgram,
        type: asset.type,
        mediaType: asset.mediaType,
        fileCount: asset.fileCount,
        sizeByte: asset.sizeByte,
        status: copiedStatus,
        transcodeTaskId: asset.transcodeTaskId,
        media: asset.media || undefined,
        isDeleted: asset.isDeleted,
        deletedAt: asset.deletedAt,
        sortIndex: sortIndex,
        parentId: newParentId,
        projectId: projectId,
        creatorId: creatorId || asset.creatorId,
        taskId: asset.taskId,
        targetId: asset.targetId,
        storageKeyId: asset.storageKeyId,
      },
    })

    if (withComments) {
      await this.copyComments(tx, asset.id, newAsset.id, projectId, creatorId)
    }

    if (asset.type === AssetType.folder || asset.type === AssetType.version_stack) {
      const children = await tx.asset.findMany({
        where: { parentId: asset.id },
        include: { storageKey: true },
        orderBy: { sortIndex: 'asc' },
      })
      for (const child of children) {
        await this.copyAssetRecursive(
          tx,
          child,
          newAsset.id,
          projectId,
          child.sortIndex,
          creatorId,
          withComments,
        )
      }
    }

    return newAsset
  }

  private async copyComments(
    tx: Prisma.TransactionClient,
    oldAssetId: string,
    newAssetId: string,
    projectId: string | null,
    creatorId?: string,
  ) {
    const comments = await tx.assetComment.findMany({
      where: { assetId: oldAssetId, replyToId: null },
      include: {
        attachments: { include: { asset: true } },
        replies: {
          include: {
            attachments: { include: { asset: true } },
          },
        },
      },
    })

    for (const comment of comments) {
      await this.copyCommentRecursive(tx, comment, newAssetId, null, projectId, creatorId)
    }
  }

  private async copyCommentRecursive(
    tx: Prisma.TransactionClient,
    comment: Prisma.AssetCommentGetPayload<{
      include: { attachments: { include: { asset: true } } }
    }> & {
      replies?: Prisma.AssetCommentGetPayload<{
        include: { attachments: { include: { asset: true } } }
      }>[]
    },
    newAssetId: string,
    newReplyToId: string | null,
    projectId: string | null,
    creatorId?: string,
  ) {
    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    const { id, createdAt, updatedAt, assetId, replyToId, attachments, replies, ...data } = comment
    const newComment = await tx.assetComment.create({
      data: {
        ...data,
        annotation: data.annotation ?? Prisma.DbNull,
        assetId: newAssetId,
        replyToId: newReplyToId,
        creatorId: creatorId || comment.creatorId,
      },
    })

    if (attachments) {
      for (const attachment of attachments) {
        // Deep copy attachment asset
        const copiedAttachmentAsset = await this.copyAssetRecursive(
          tx,
          attachment.asset,
          null, // attachment usually has no parent
          projectId,
          attachment.asset.sortIndex,
          creatorId,
          false,
        )
        await tx.assetCommentAttachment.create({
          data: {
            commentId: newComment.id,
            assetId: copiedAttachmentAsset.id,
          },
        })
      }
    }

    if (replies) {
      for (const reply of replies) {
        await this.copyCommentRecursive(tx, reply, newAssetId, newComment.id, projectId, creatorId)
      }
    }
  }

  private async reparentFileToFile(
    tx: Prisma.TransactionClient,
    destFile: AssetWithProjectTeam,
    assetIds: string[],
    creatorId?: string,
  ) {
    if (destFile.type !== AssetType.file) {
      throw new Error('Destination asset must be a file')
    }

    if (assetIds.length !== 1) {
      throw new Error('Can only reparent one file to another file')
    }
    const sourceId = assetIds[0]
    if (sourceId === destFile.id) {
      throw new Error('Cannot reparent a file to itself')
    }

    const sourceAsset = await tx.asset.findUnique({
      where: { id: sourceId },
      include: { project: { include: { team: true } } },
    })

    if (!sourceAsset) throw new Error('Source asset not found')

    if (sourceAsset.type !== AssetType.file) {
      throw new Error('Source asset must be a file to create a version stack')
    }

    if (!sourceAsset.project || !sourceAsset.project.team) {
      throw new Error(`Asset ${sourceAsset.id} is not associated with a team`)
    }
    if (!destFile.project || !destFile.project.team) {
      throw new Error('Destination file is not associated with a team')
    }
    if (sourceAsset.project.team.id !== destFile.project.team.id) {
      throw new Error(`Cannot move asset ${sourceAsset.id} to a different team`)
    }

    const oldParentId = sourceAsset.parentId
    if (!oldParentId) {
      throw new Error(`Asset ${sourceAsset.id} has no parent`)
    }

    const stackParentId = destFile.parentId
    if (!stackParentId) {
      throw new Error(`Destination file ${destFile.id} has no parent`)
    }

    const stack = await tx.asset.create({
      data: {
        type: AssetType.version_stack,
        status: 'uploaded',
        projectId: destFile.project.id,
        parentId: stackParentId,
        creatorId: creatorId,
        name: '',
        sortIndex: destFile.sortIndex,
      },
    })

    const isUploading = sourceAsset.status === 'uploading'

    if (!isUploading) {
      await tx.asset.update({
        where: { id: oldParentId },
        data: { fileCount: { decrement: 1 } },
      })
      await this.updateAncestorsSize(tx, oldParentId, -Number(sourceAsset.sizeByte))
      await this.updateAncestorsSize(tx, stackParentId, Number(sourceAsset.sizeByte))
    }

    const firstIndex = generateKeyBetween(null, null)
    const secondIndex = generateKeyBetween(firstIndex, null)

    await tx.asset.update({
      where: { id: destFile.id },
      data: { parentId: stack.id, sortIndex: secondIndex },
    })

    await tx.asset.update({
      where: { id: sourceAsset.id },
      data: { parentId: stack.id, sortIndex: firstIndex },
    })

    await tx.asset.update({
      where: { id: stack.id },
      data: {
        fileCount: isUploading ? 1 : 2,
        sizeByte: isUploading ? destFile.sizeByte : destFile.sizeByte + sourceAsset.sizeByte,
      },
    })

    // Update existing symlinks pointing to destFile or sourceAsset
    await dedupeSymlinksToTarget(tx, {
      targetIds: [destFile.id, sourceAsset.id],
      newTargetId: stack.id,
    })

    const oldParent = await tx.asset.findUnique({ where: { id: oldParentId } })
    if (oldParent) {
      await this.dissolveStackIfEmpty(tx, oldParent)
    }

    return stack.id
  }

  async listChildren(
    req: ListChildrenRequest,
    options?: { excludeInternalComments?: boolean; latestVersionOnly?: boolean },
  ): Promise<PaginatedData<AssetInfo[]>> {
    let typesToQuery: AssetType[]
    if (req.assetType === 'file') {
      typesToQuery = [AssetType.file, AssetType.version_stack]
    } else if (req.assetType === 'folder') {
      typesToQuery = [AssetType.folder]
    } else {
      typesToQuery = [AssetType.file, AssetType.folder, AssetType.version_stack]
    }

    let where: Prisma.AssetWhereInput = {}

    if (req.showDeleted) {
      if (!req.projectId) {
        throw new Error('ProjectID is required when ShowDeleted is true')
      }
      const thirtyDaysAgo = new Date()
      thirtyDaysAgo.setDate(thirtyDaysAgo.getDate() - TRASH_RETENTION_DAYS)

      where = {
        projectId: req.projectId,
        isDeleted: true,
        deletedAt: { gte: thirtyDaysAgo },
        type: { in: typesToQuery },
      }
    } else {
      if (!req.assetId) {
        throw new Error('AssetId is required when ShowDeleted is false')
      }
      let parentId = req.assetId
      const asset = await this.prismaClient.asset.findUnique({
        where: { id: parentId },
      })
      if (asset?.type === AssetType.symlink && asset.targetId) {
        parentId = asset.targetId
      }

      // A share can also contain a link directly to a former latest file.
      // Exclude those links before counting and paginating.
      const hidden = options?.latestVersionOnly
        ? await this.prismaClient.$queryRaw<{ id: string }[]>(hiddenVersionEntries({ parentId }))
        : []

      where = {
        parentId,
        ...(hidden.length > 0 && { id: { notIn: hidden.map(({ id }) => id) } }),
        isDeleted: false,
        OR: [
          { type: { in: typesToQuery } },
          { type: AssetType.symlink, target: { isDeleted: false, type: { in: typesToQuery } } },
        ],
      }
    }

    if (req.prefix) {
      where.name = { startsWith: req.prefix }
    }

    let orderBy: Prisma.AssetOrderByWithRelationInput = {}
    const dir = req.order === 'desc' ? 'desc' : 'asc'

    switch (req.sort) {
      case 'createdAt':
        orderBy = { id: dir }
        break
      case 'name':
        orderBy = { name: dir }
        break
      case 'size':
        orderBy = { sizeByte: dir }
        break
      case 'index':
      default:
        orderBy = { sortIndex: 'asc' }
        break
    }

    const include = req.showDeleted ? assetIncludeIncludingDeletedChildren : assetInclude

    const { data: assets, pageInfo } = await paginateQuery(
      async (skip, take) => {
        return this.prismaClient.asset.findMany({
          where,
          include,
          orderBy,
          skip,
          take,
        })
      },
      async () => this.prismaClient.asset.count({ where }),
      req,
    )

    const infos = await this.toAssetInfos(assets, undefined, {
      includeDeletedChildren: req.showDeleted,
      excludeInternalComments: options?.excludeInternalComments,
      latestVersionOnly: options?.latestVersionOnly,
    })

    return { data: infos, pageInfo }
  }

  async createAsset(
    req: CreateAssetRequest,
    txClient?: Prisma.TransactionClient,
  ): Promise<AssetInfo> {
    const db = txClient ?? this.prismaClient

    let projectId = req.projectId
    let parent: Prisma.AssetGetPayload<{ include: { project: true } }> | null = null

    if (req.parentId) {
      parent = await db.asset.findUnique({
        where: { id: req.parentId },
        include: { project: true },
      })
      if (!parent) throw new Error('Parent not found')
      projectId = parent.projectId ?? undefined
    }

    if (!projectId) throw new Error('projectId is empty')

    let sortIndex: string | null = null
    if (parent) {
      const firstFile = await db.asset.findFirst({
        where: { parentId: parent.id },
        orderBy: { sortIndex: 'asc' },
      })
      sortIndex = generateSortIndex(firstFile?.sortIndex)
    }

    const data: Prisma.AssetCreateInput = {
      name: req.name,
      type: req.type as AssetType,
      status: 'uploaded',
      project: { connect: { id: projectId } },
    }

    if (parent) data.parent = { connect: { id: parent.id } }
    if (sortIndex) data.sortIndex = sortIndex
    if (req.key) {
      data.storageKey = {
        connectOrCreate: {
          where: { key: req.key },
          create: { key: req.key },
        },
      }
    }
    if (req.sizeByte) data.sizeByte = req.sizeByte
    if (req.contentType) data.mediaType = req.contentType
    if (req.creatorId) data.creator = { connect: { id: req.creatorId } }
    if (req.agentId) data.agent = { connect: { id: req.agentId } }

    const executeInTx = async (tx: Prisma.TransactionClient) => {
      const createdAsset = await tx.asset.create({
        data,
        include: {
          creator: true,
          agent: { include: { user: true } },
          metadataValues: true,
          storageKey: true,
          target: {
            include: {
              creator: true,
              agent: { include: { user: true } },
              metadataValues: true,
              storageKey: true,
              children: {
                where: { isDeleted: false },
                include: {
                  creator: true,
                  agent: { include: { user: true } },
                  metadataValues: true,
                  storageKey: true,
                },
                take: 3,
                orderBy: { sortIndex: 'asc' },
              },
            },
          },
          children: {
            where: { isDeleted: false },
            include: {
              creator: true,
              agent: { include: { user: true } },
              metadataValues: true,
              storageKey: true,
            },
            take: 3,
            orderBy: { sortIndex: 'asc' },
          },
        },
      })

      if (parent) {
        await tx.asset.update({
          where: { id: parent.id },
          data: { fileCount: { increment: 1 } },
        })
      }

      return createdAsset
    }

    const asset = txClient
      ? await executeInTx(txClient)
      : await this.prismaClient.$transaction(executeInTx)

    const infos = await this.toAssetInfos([asset])
    return infos[0]
  }

  async createFile(params: {
    parentId: string
    name: string
    key: string
    sizeByte: number
    contentType: string
    creatorId: string
    agentId?: string
    metadata?: Record<string, unknown>
  }): Promise<AssetInfo> {
    const { parentId, name, key, sizeByte, contentType, creatorId, agentId, metadata } = params

    const parentAsset = await this.prismaClient.asset.findUnique({
      where: { id: parentId },
      include: { project: true },
    })
    if (!parentAsset || !parentAsset.projectId || !parentAsset.project?.teamId) {
      throw new Error(`Parent folder ${parentId} is invalid or has no project associated`)
    }

    if (metadata) {
      await metadataService.validateCreationContextMetadata(
        creatorId,
        parentAsset.projectId,
        metadata,
      )
    }

    let newFileId = ''
    await this.prismaClient.$transaction(async (tx) => {
      const newFile = await this.createAsset(
        {
          name,
          type: 'file',
          parentId,
          key,
          sizeByte,
          contentType,
          creatorId,
          agentId,
        },
        tx,
      )
      newFileId = newFile.id

      await this.updateAncestorsSize(tx, parentId, sizeByte)
      if (metadata) {
        const metadataUpdates = Object.entries(metadata)
          .filter(([, value]) => value !== null)
          .map(([k, v]) => ({ key: k, value: v }))
        if (metadataUpdates.length > 0) {
          await metadataService.updateAssetMetadataInTx(tx, newFile.id, metadataUpdates)
        }
      }
      await uploadService.triggerPostUploadWorkflows(
        tx,
        newFile.id,
        parentAsset.project!.teamId,
        parentAsset.projectId!,
      )
    })

    return this.getAsset({ assetId: newFileId })
  }

  async createVersion(params: {
    parentId: string
    name: string
    key: string
    sizeByte: number
    contentType: string
    creatorId: string
    agentId?: string
    metadata?: Record<string, unknown>
  }): Promise<AssetInfo> {
    const { parentId, name, key, sizeByte, contentType, creatorId, agentId, metadata } = params

    const targetAsset = await this.prismaClient.asset.findUnique({
      where: { id: parentId },
      include: { project: true, parent: true },
    })
    if (!targetAsset || !targetAsset.projectId || !targetAsset.project?.teamId) {
      throw new Error(`Target file ${parentId} is invalid or has no project associated`)
    }

    if (metadata) {
      await metadataService.validateCreationContextMetadata(
        creatorId,
        targetAsset.projectId,
        metadata,
      )
    }

    let targetFolderId: string
    let reparentTargetId: string

    if (targetAsset.type === AssetType.version_stack) {
      targetFolderId = targetAsset.parentId!
      reparentTargetId = targetAsset.id
    } else if (targetAsset.parent?.type === AssetType.version_stack) {
      targetFolderId = targetAsset.parent.parentId!
      reparentTargetId = targetAsset.parentId!
    } else {
      targetFolderId = targetAsset.parentId!
      reparentTargetId = targetAsset.id
    }

    let newFileId = ''
    await this.prismaClient.$transaction(async (tx) => {
      const newFile = await this.createAsset(
        {
          name,
          type: 'file',
          parentId: targetFolderId,
          key,
          sizeByte,
          contentType,
          creatorId,
          agentId,
        },
        tx,
      )
      newFileId = newFile.id

      await this.reparentAssets(
        {
          assetIds: [newFile.id],
          newParentId: reparentTargetId,
          creatorId,
        },
        tx,
      )

      if (metadata) {
        const metadataUpdates = Object.entries(metadata)
          .filter(([, value]) => value !== null)
          .map(([k, v]) => ({ key: k, value: v }))
        if (metadataUpdates.length > 0) {
          await metadataService.updateAssetMetadataInTx(tx, newFile.id, metadataUpdates)
        }
      }

      await uploadService.triggerPostUploadWorkflows(
        tx,
        newFile.id,
        targetAsset.project!.teamId,
        targetAsset.projectId!,
      )
    })

    return this.getAsset({ assetId: newFileId })
  }

  async findAsset(parentId: string, name: string): Promise<AssetInfo | null> {
    const asset = await this.prismaClient.asset.findFirst({
      where: { parentId, name },
    })
    if (!asset) return null
    return this.getAsset({ assetId: asset.id })
  }

  async getAsset(
    req: GetAssetRequest,
    options?: { excludeInternalComments?: boolean; latestVersionOnly?: boolean },
  ): Promise<AssetInfo> {
    const a = await this.prismaClient.asset.findUnique({
      where: { id: req.assetId },
      include: assetInclude,
    })
    if (!a) throw new Error('Asset not found')

    const rows = await this.prismaClient.$queryRaw<{ id: string; name: string; type: string }[]>`
      WITH RECURSIVE ancestor AS (
        SELECT id, parent_id, name, type::text FROM assets WHERE id = ${a.id}
        UNION ALL
        SELECT a.id, a.parent_id, a.name, a.type::text FROM assets a
        INNER JOIN ancestor d ON d.parent_id = a.id
      )
      SELECT id, name, type FROM ancestor;
    `

    const afs: AncestorFolder[] = []
    for (const row of rows) {
      if (row.id === a.id || row.type === 'root' || row.type === 'version_stack') continue
      afs.push({ id: row.id, name: row.name })
    }

    const infos = await this.toAssetInfos([a], undefined, {
      excludeInternalComments: options?.excludeInternalComments,
      latestVersionOnly: options?.latestVersionOnly,
    })
    const info = infos[0]
    info.ancestorFolders = afs

    if (info.media) {
      if (info.media.imageTranscodes) {
        for (const t of info.media.imageTranscodes) {
          if (t.key)
            t.url = await s3Service.presign(process.env.S3_BUCKET || 'shumai', t.key, 'GET')
        }
      }
      if (info.media.videoTranscodes) {
        for (const t of info.media.videoTranscodes) {
          if (t.key)
            t.url = await s3Service.presign(process.env.S3_BUCKET || 'shumai', t.key, 'GET')
        }
      }
    }

    return info
  }

  async getAssetContext(assetId: string): Promise<{ teamId: string; projectId?: string }> {
    const asset = await this.prismaClient.asset.findUnique({
      where: { id: assetId },
      select: {
        projectId: true,
        project: { select: { teamId: true } },
        teamRootFolder: { select: { id: true } },
      },
    })

    if (!asset) {
      throw new Error(`Asset not found: ${assetId}`)
    }

    if (asset.project) {
      return { teamId: asset.project.teamId, projectId: asset.projectId ?? undefined }
    }

    if (asset.teamRootFolder) {
      return { teamId: asset.teamRootFolder.id }
    }

    throw new Error(`Asset has no team context: ${assetId}`)
  }

  /**
   * Lightweight lookup of an asset's type and team/project, without building a full AssetInfo
   * (no presigned URLs). Use it to capture context before a mutation such as a delete.
   */
  async getAssetMeta(assetId: string): Promise<{
    id: string
    name: string
    type: AssetType
    parentId: string | null
    teamId: string
    projectId?: string
  }> {
    const asset = await this.prismaClient.asset.findUnique({
      where: { id: assetId },
      select: { id: true, name: true, type: true, parentId: true },
    })
    if (!asset) {
      throw new HTTPException(404, { message: 'Asset not found' })
    }
    const { teamId, projectId } = await this.getAssetContext(assetId)
    return { ...asset, teamId, projectId }
  }

  /**
   * The asset whose file is stored under `key`, with its creator. Used to make finishing an
   * upload idempotent: the same uploaded object is never attached to two assets.
   */
  async findAssetByStorageKey(
    key: string,
  ): Promise<{ id: string; creatorId: string | null } | null> {
    return this.prismaClient.asset.findFirst({
      where: { storageKey: { key } },
      select: { id: true, creatorId: true },
      orderBy: { id: 'asc' },
    })
  }

  async resolveTargetAssetId(assetId: string): Promise<string> {
    const asset = await this.prismaClient.asset.findUnique({
      where: { id: assetId },
      select: { type: true, targetId: true },
    })

    if (asset?.type === AssetType.symlink && asset.targetId) {
      return asset.targetId
    }

    return assetId
  }

  async resolveLatestVersionId(assetId: string): Promise<string> {
    const asset = await this.prismaClient.asset.findUnique({
      where: { id: assetId },
      select: { id: true, type: true, targetId: true },
    })
    if (!asset) return assetId

    let currentId = asset.id
    let currentType = asset.type

    if (asset.type === AssetType.symlink && asset.targetId) {
      const target = await this.prismaClient.asset.findUnique({
        where: { id: asset.targetId },
        select: { id: true, type: true },
      })
      if (target) {
        currentId = target.id
        currentType = target.type
      }
    }

    if (currentType === AssetType.version_stack) {
      const latestChild = await this.prismaClient.asset.findFirst({
        where: { parentId: currentId, isDeleted: false },
        orderBy: { sortIndex: 'asc' },
        select: { id: true },
      })
      if (latestChild) {
        return latestChild.id
      }
    }

    return currentId
  }

  async resolveLatestVersionIds(assetIds: string[]): Promise<string[]> {
    if (assetIds.length === 0) return []

    const initialAssets = await this.prismaClient.asset.findMany({
      where: { id: { in: assetIds }, isDeleted: false },
      select: { id: true, type: true, targetId: true },
    })
    const assetMap = new Map(initialAssets.map((a) => [a.id, a]))

    // Find symlinks to resolve
    const symlinks = initialAssets.filter((a) => a.type === AssetType.symlink && a.targetId)
    const targetIds = Array.from(new Set(symlinks.map((s) => s.targetId!)))

    const symlinkTargetMap = new Map<string, { id: string; type: AssetType }>()
    if (targetIds.length > 0) {
      const targets = await this.prismaClient.asset.findMany({
        where: { id: { in: targetIds }, isDeleted: false },
        select: { id: true, type: true },
      })
      for (const t of targets) {
        symlinkTargetMap.set(t.id, t)
      }
    }

    // Determine current ID and type for each input ID
    const intermediate = assetIds.map((id) => {
      const asset = assetMap.get(id)
      if (!asset) return { originalId: id, currentId: id, type: null }
      if (asset.type === AssetType.symlink && asset.targetId) {
        const target = symlinkTargetMap.get(asset.targetId)
        if (target) {
          return { originalId: id, currentId: target.id, type: target.type }
        }
      }
      return { originalId: id, currentId: asset.id, type: asset.type }
    })

    // Find version stacks to resolve to their latest child
    const versionStackIds = Array.from(
      new Set(
        intermediate
          .filter((item) => item.type === AssetType.version_stack)
          .map((item) => item.currentId),
      ),
    )

    const latestChildByParent = new Map<string, string>()
    if (versionStackIds.length > 0) {
      const children = await this.prismaClient.asset.findMany({
        where: { parentId: { in: versionStackIds }, isDeleted: false },
        select: { id: true, parentId: true, sortIndex: true },
        orderBy: { sortIndex: 'asc' },
      })
      for (const child of children) {
        if (child.parentId && !latestChildByParent.has(child.parentId)) {
          latestChildByParent.set(child.parentId, child.id)
        }
      }
    }

    return intermediate.map((item) => {
      if (item.type === AssetType.version_stack) {
        const childId = latestChildByParent.get(item.currentId)
        if (childId) return childId
      }
      return item.currentId
    })
  }

  async updateAssetName(req: UpdateAssetNameRequest): Promise<AssetInfo> {
    const existing = await this.prismaClient.asset.findUnique({
      where: { id: req.id },
      include: { target: true },
    })
    if (!existing) throw new Error('Asset not found')

    let targetType = existing.type
    let targetId = existing.id

    if (existing.type === AssetType.symlink && existing.target) {
      targetType = existing.target.type
      targetId = existing.target.id
    }

    if (targetType === AssetType.version_stack) {
      const latestChild = await this.prismaClient.asset.findFirst({
        where: { parentId: targetId, isDeleted: false },
        orderBy: { sortIndex: 'asc' },
        select: { id: true },
      })
      if (!latestChild) {
        throw new Error('No active version found in stack to rename')
      }
      await this.prismaClient.asset.update({
        where: { id: latestChild.id },
        data: { name: req.name },
      })
    } else {
      await this.prismaClient.asset.update({
        where: { id: req.id },
        data: { name: req.name },
      })
    }

    const asset = await this.prismaClient.asset.findUnique({
      where: { id: req.id },
      include: assetInclude,
    })
    if (!asset) throw new Error('Asset not found')

    const infos = await this.toAssetInfos([asset])
    return infos[0]
  }

  async updateAssetOrder(id: string, req: UpdateAssetOrderRequest): Promise<AssetInfo> {
    const asset = await this.prismaClient.asset.findUnique({
      where: { id },
    })
    if (!asset) throw new Error('Asset not found')

    let afterSortIndex: string | null = null
    let beforeSortIndex: string | null = null

    if (req.beforeIndex) {
      beforeSortIndex = req.beforeIndex
      const prevAsset = await this.prismaClient.asset.findFirst({
        where: {
          parentId: asset.parentId,
          sortIndex: { lt: req.beforeIndex },
          id: { not: id },
        },
        orderBy: { sortIndex: 'desc' },
      })
      afterSortIndex = prevAsset?.sortIndex || null
    } else if (req.afterIndex) {
      afterSortIndex = req.afterIndex
      const nextAsset = await this.prismaClient.asset.findFirst({
        where: {
          parentId: asset.parentId,
          sortIndex: { gt: req.afterIndex },
          id: { not: id },
        },
        orderBy: { sortIndex: 'asc' },
      })
      beforeSortIndex = nextAsset?.sortIndex || null
    }

    const newSortIndex = generateKeyBetween(afterSortIndex, beforeSortIndex)

    await this.prismaClient.asset.update({
      where: { id },
      data: { sortIndex: newSortIndex },
    })

    return this.getAsset({ assetId: id })
  }

  async deleteAssets(ids: string[]): Promise<void> {
    for (const id of ids) {
      await this.prismaClient.$transaction(async (tx) => {
        const a = await tx.asset.findUnique({
          where: { id },
          include: { project: { include: { team: true } } },
        })
        if (!a) throw new Error('Asset not found')
        if (!a.parentId) throw new Error('Asset has no parent')

        await tx.asset.update({
          where: { id: a.parentId },
          data: { fileCount: { decrement: 1 } },
        })

        const rows = await tx.$queryRaw<{ id: string }[]>`
          WITH RECURSIVE descendant AS (
            SELECT id, parent_id FROM assets WHERE parent_id = ${a.id}
            UNION ALL
            SELECT a.id, a.parent_id FROM assets a
            INNER JOIN descendant d ON a.parent_id = d.id
          )
          SELECT id FROM descendant;
        `
        const descendantIds = rows.map((r) => r.id)

        if (descendantIds.length > 0) {
          await tx.asset.updateMany({
            where: { id: { in: descendantIds } },
            data: { isDeleted: true },
          })
        }

        const allDeletedIds = [a.id, ...descendantIds]
        const symlinks = await tx.asset.findMany({
          where: {
            targetId: { in: allDeletedIds },
            isDeleted: false,
            type: AssetType.symlink,
          },
        })

        if (symlinks.length > 0) {
          await tx.asset.updateMany({
            where: { id: { in: symlinks.map((s) => s.id) } },
            data: {
              isDeleted: true,
              status: AssetStatus.trashed,
              deletedAt: new Date(),
            },
          })

          const parentCounts = new Map<string, number>()
          for (const s of symlinks) {
            if (s.parentId) {
              parentCounts.set(s.parentId, (parentCounts.get(s.parentId) || 0) + 1)
            }
          }
          for (const [parentId, count] of parentCounts.entries()) {
            await tx.asset.update({
              where: { id: parentId },
              data: { fileCount: { decrement: count } },
            })
          }
        }

        await tx.asset.update({
          where: { id: a.id },
          data: {
            isDeleted: true,
            status: 'trashed',
            deletedAt: new Date(),
          },
        })

        await this.updateAncestorsSize(tx, a.parentId, -Number(a.sizeByte))
      })
    }
  }

  private async cascadeStatusToPendingPurge(rootIds: string[]): Promise<void> {
    if (rootIds.length === 0) return

    const rows = await this.prismaClient.$queryRaw<{ id: string }[]>`
      WITH RECURSIVE descendant AS (
        SELECT id FROM assets WHERE id = ANY(${rootIds})
        UNION ALL
        SELECT a.id FROM assets a
        INNER JOIN descendant d ON a.parent_id = d.id
      ),
      all_purging_targets AS (
        SELECT id FROM descendant
      ),
      all_affected_symlinks AS (
        SELECT s.id FROM assets s
        WHERE s.type = 'symlink' AND s.target_id IN (SELECT id FROM all_purging_targets)
      )
      UPDATE assets SET status = 'pending_purge', updated_at = NOW()
      WHERE id IN (SELECT id FROM all_purging_targets) OR id IN (SELECT id FROM all_affected_symlinks)
      RETURNING id;
    `

    const affectedIds = rows.map((r) => r.id)
    if (affectedIds.length > 0) {
      const inFlightTasks = await this.prismaClient.workflowTask.findMany({
        where: {
          assetId: { in: affectedIds },
          status: { in: [WorkflowTaskStatus.pending, WorkflowTaskStatus.processing] },
        },
        select: { id: true },
      })

      for (const task of inFlightTasks) {
        try {
          logger.info({ taskId: task.id }, 'Cancelling in-flight workflow task for purging asset')
          await cancelWorkflowTask(task.id)
        } catch (err) {
          logger.warn({ taskId: task.id, err }, 'Failed to cancel workflow task during purge')
        }
      }

      await this.prismaClient.workflowTask.updateMany({
        where: {
          assetId: { in: affectedIds },
          status: { in: [WorkflowTaskStatus.pending, WorkflowTaskStatus.processing] },
        },
        data: {
          status: WorkflowTaskStatus.failed,
          output: { error: 'Asset was purged' },
        },
      })
    }
  }

  async emptyTrash(projectId: string): Promise<void> {
    const trashedRoots = await this.prismaClient.asset.findMany({
      where: {
        projectId,
        isDeleted: true,
      },
      select: { id: true },
    })

    const rootIds = trashedRoots.map((r) => r.id)
    await this.cascadeStatusToPendingPurge(rootIds)

    await this.purgePendingAssets()
    await this.purgeUnreferencedStorageKeys()
  }

  private cleanupJobsRunning = false

  async startCleanupJob() {
    if (this.cleanupJobsRunning) return
    this.cleanupJobsRunning = true
    let nextGeneratedCleanupAt = 0

    const runCleanup = async () => {
      if (!this.cleanupJobsRunning) return

      try {
        await this.expireTrashedAssets()
        await this.purgePendingAssets()
        await this.purgeUnreferencedStorageKeys()
        await watermarkService.purgeOrphanWatermarkConfigs()
        const now = Date.now()
        if (now >= nextGeneratedCleanupAt) {
          nextGeneratedCleanupAt = now + 60 * 60 * 1000
          await this.purgeExpiredGeneratedFiles()
        }
      } catch (e: unknown) {
        console.error('Error in asset cleanup job:', e)
      }

      if (this.cleanupJobsRunning) {
        setTimeout(runCleanup, 5000) // Run every 5 seconds after previous run completion
      }
    }

    runCleanup()
  }

  stopCleanupJob() {
    this.cleanupJobsRunning = false
  }

  /**
   * Stage 1: Find root assets that have been in the trash for > 30 days.
   * Cascade the 'pending_purge' status to all their descendants.
   */
  private async expireTrashedAssets() {
    const thirtyDaysAgo = new Date(Date.now() - TRASH_RETENTION_DAYS * 24 * 60 * 60 * 1000)

    // Find up to 100 expired roots, ordered by oldest first to avoid starvation
    const expiredRoots = await this.prismaClient.asset.findMany({
      where: {
        isDeleted: true,
        status: { not: AssetStatus.pending_purge },
        deletedAt: { lt: thirtyDaysAgo },
      },
      orderBy: { deletedAt: 'asc' },
      select: { id: true },
      take: 100,
    })

    const rootIds = expiredRoots.map((r) => r.id)
    await this.cascadeStatusToPendingPurge(rootIds)
  }

  /**
   * Stage 2: Delete DB records for assets marked as 'pending_purge'.
   */
  private async purgePendingAssets() {
    const pendingAssets = await this.prismaClient.asset.findMany({
      where: { status: AssetStatus.pending_purge },
      select: { id: true },
    })
    const pendingAssetIds = pendingAssets.map((a) => a.id)

    if (pendingAssetIds.length > 0) {
      const inFlightTasks = await this.prismaClient.workflowTask.findMany({
        where: {
          assetId: { in: pendingAssetIds },
          status: { in: [WorkflowTaskStatus.pending, WorkflowTaskStatus.processing] },
        },
        select: { id: true },
      })

      for (const task of inFlightTasks) {
        try {
          logger.info({ taskId: task.id }, 'Cancelling in-flight workflow task before purge')
          await cancelWorkflowTask(task.id)
        } catch (err) {
          logger.warn({ taskId: task.id, err }, 'Failed to cancel workflow task during purge')
        }
      }

      await this.prismaClient.workflowTask.updateMany({
        where: {
          assetId: { in: pendingAssetIds },
          status: { in: [WorkflowTaskStatus.pending, WorkflowTaskStatus.processing] },
        },
        data: {
          status: WorkflowTaskStatus.failed,
          output: { error: 'Asset was purged' },
        },
      })
    }

    const { count } = await this.prismaClient.asset.deleteMany({
      where: { status: AssetStatus.pending_purge },
    })

    if (count > 0) {
      logger.info(
        {
          purgedCount: count,
        },
        `${count} assets purged from database`,
      )
    }
  }

  /**
   * Stage 3: Garbage Collection - Physically delete files and StorageKey records
   * that have no associated logical assets.
   */
  private async purgeUnreferencedStorageKeys() {
    const bucket = process.env.S3_BUCKET || 'shumai'

    // 1. Find storage keys with no associated assets and older than 24 hours
    // using FOR UPDATE SKIP LOCKED to ensure multiple servers don't pick up the same keys.
    const lockedKeys = await this.prismaClient.$queryRaw<
      { id: string; key: string; isArchived: boolean }[]
    >`
      WITH to_purge AS (
        SELECT id FROM storage_keys sk
        WHERE NOT EXISTS (SELECT 1 FROM assets a WHERE a.storage_key_id = sk.id)
          AND sk.created_at < NOW() - INTERVAL '20 seconds'
          AND (sk.status = 'active' OR (sk.status = 'purging' AND sk.updated_at < NOW() - INTERVAL '1 hour'))
        LIMIT 100
        FOR UPDATE SKIP LOCKED
      )
      UPDATE storage_keys SET status = 'purging', updated_at = NOW()
      WHERE id IN (SELECT id FROM to_purge)
      RETURNING id, key, is_archived AS "isArchived";
    `

    if (lockedKeys.length === 0) return

    let physicalFilesDeleted = 0
    let purgedCount = 0
    const archiveEnabled = isArchiveStorageEnabled()

    for (const sk of lockedKeys) {
      try {
        if (sk.isArchived && !archiveEnabled) {
          logger.warn(
            { storageKeyId: sk.id, key: sk.key },
            'Skipping purge of archived storage key because archive storage is not configured',
          )
          await this.prismaClient.storageKey.update({
            where: { id: sk.id },
            data: { status: 'active' },
          })
          continue
        }

        // Physically delete proxies (and unarchived original) from main storage
        const parts = sk.key.split('/')
        if (parts.length > 2) {
          const prefix = parts.slice(0, parts.length - 1).join('/') + '/'
          const count = await s3Service.deletePrefix(bucket, prefix)
          physicalFilesDeleted += count
        } else {
          const count = await s3Service.deleteObject(bucket, sk.key)
          physicalFilesDeleted += count
        }

        // Also delete original raw file from archive storage when archive storage is separate
        if (archiveEnabled) {
          const archiveStorage = getArchiveStorageService()
          if (!archiveStorage.isSameS3Target) {
            const archiveDeleted = await archiveStorage.deleteObject(sk.key)
            physicalFilesDeleted += archiveDeleted
          }
        }

        // Delete from database
        await this.prismaClient.storageKey.delete({
          where: { id: sk.id },
        })
        purgedCount++
      } catch (e: unknown) {
        logger.error(
          { key: sk.key, error: e instanceof Error ? e.message : String(e) },
          'Failed to purge unreferenced storage key',
        )
      }
    }

    if (purgedCount > 0) {
      logger.info(
        { purgedCount, physicalFilesDeleted },
        `Garbage collection: purged ${purgedCount} storage keys and ${physicalFilesDeleted} physical files`,
      )
    }
  }

  private async purgeExpiredGeneratedFiles(retentionMs = 24 * 60 * 60 * 1000) {
    const bucket = process.env.S3_BUCKET || 'shumai'
    const keys = await s3Service.listObjects(bucket, 'temp/generated/')
    if (keys.length === 0) return

    const now = Date.now()
    for (const key of keys) {
      try {
        const parts = key.split('/')
        const idSegment = parts[2]
        let createdAtMs: number | null = null
        if (idSegment && /^[0-9A-HJKMNP-TV-Z]{26}$/i.test(idSegment)) {
          try {
            createdAtMs = decodeTime(idSegment.toUpperCase())
          } catch {
            createdAtMs = null
          }
        }
        if (createdAtMs === null) {
          const info = await s3Service.headObject(bucket, key)
          createdAtMs = info.lastModified.getTime()
        }
        if (now - createdAtMs > retentionMs) {
          await s3Service.deleteObject(bucket, key)
        }
      } catch (err) {
        logger.warn({ err, key }, 'Failed to purge expired generated file')
      }
    }
  }

  async restoreAssets(ids: string[]): Promise<void> {
    for (const id of ids) {
      await this.prismaClient.$transaction(async (tx) => {
        const a = await tx.asset.findUnique({
          where: { id },
          include: { project: { include: { team: true } }, storageKey: true },
        })
        if (!a) throw new Error('Asset not found')
        if (!a.parentId) throw new Error('Asset has no parent')

        await tx.asset.update({
          where: { id: a.parentId },
          data: { fileCount: { increment: 1 } },
        })

        const rows = await tx.$queryRaw<{ id: string }[]>`
          WITH RECURSIVE descendant AS (
            SELECT id, parent_id FROM assets WHERE parent_id = ${a.id}
            UNION ALL
            SELECT a.id, a.parent_id FROM assets a
            INNER JOIN descendant d ON a.parent_id = d.id
          )
          SELECT id FROM descendant;
        `
        const descendantIds = rows.map((r) => r.id)

        if (descendantIds.length > 0) {
          await tx.asset.updateMany({
            where: { id: { in: descendantIds } },
            data: { isDeleted: false, deletedAt: null },
          })
          await tx.asset.updateMany({
            where: {
              id: { in: descendantIds },
              type: AssetType.file,
              status: AssetStatus.trashed,
              storageKey: { isArchived: true },
            },
            data: { status: AssetStatus.archived },
          })
          await tx.asset.updateMany({
            where: {
              id: { in: descendantIds },
              type: AssetType.file,
              status: AssetStatus.trashed,
              storageKey: { isArchived: false },
            },
            data: { status: AssetStatus.processed },
          })
        }

        const allRestoredIds = [a.id, ...descendantIds]
        const symlinks = await tx.asset.findMany({
          where: {
            targetId: { in: allRestoredIds },
            isDeleted: true,
            type: AssetType.symlink,
          },
        })

        if (symlinks.length > 0) {
          await tx.asset.updateMany({
            where: { id: { in: symlinks.map((s) => s.id) } },
            data: {
              isDeleted: false,
              status: AssetStatus.processed,
              deletedAt: null,
            },
          })

          const parentCounts = new Map<string, number>()
          for (const s of symlinks) {
            if (s.parentId) {
              parentCounts.set(s.parentId, (parentCounts.get(s.parentId) || 0) + 1)
            }
          }
          for (const [parentId, count] of parentCounts.entries()) {
            await tx.asset.update({
              where: { id: parentId },
              data: { fileCount: { increment: count } },
            })
          }
        }

        const activeArchiveTask = await tx.workflowTask.findFirst({
          where: {
            assetId: a.id,
            status: { in: [WorkflowTaskStatus.pending, WorkflowTaskStatus.processing] },
            type: {
              in: [WorkflowTaskType.archive_asset, WorkflowTaskType.restore_asset],
            },
          },
        })

        const activeTask = await tx.workflowTask.findFirst({
          where: {
            assetId: a.id,
            status: { in: [WorkflowTaskStatus.pending, WorkflowTaskStatus.processing] },
            type: {
              in: [
                WorkflowTaskType.transcode,
                WorkflowTaskType.transcode_video,
                WorkflowTaskType.transcode_image,
                WorkflowTaskType.transcode_pdf,
                WorkflowTaskType.transcode_pdf_pages,
                WorkflowTaskType.transcode_screenshot,
                WorkflowTaskType.transcode_image_annotation,
                WorkflowTaskType.transcode_watermark,
              ],
            },
          },
        })

        let restoredStatus: AssetStatus = AssetStatus.processed
        if (activeArchiveTask?.type === WorkflowTaskType.archive_asset) {
          restoredStatus = AssetStatus.archiving
        } else if (activeArchiveTask?.type === WorkflowTaskType.restore_asset) {
          restoredStatus = AssetStatus.restoring
        } else if (activeTask) {
          restoredStatus = AssetStatus.processing
        } else if (a.type === AssetType.file && a.storageKey?.isArchived) {
          restoredStatus = AssetStatus.archived
        }

        await tx.asset.update({
          where: { id: a.id },
          data: {
            isDeleted: false,
            status: restoredStatus,
            deletedAt: null,
          },
        })

        await this.updateAncestorsSize(tx, a.parentId, Number(a.sizeByte))
      })
    }

    await watermarkService.syncWatermarksForAssetsBestEffort(ids)
  }

  private async lockCommentAttachments(
    tx: Prisma.TransactionClient,
    attachmentIds: string[],
    owner?: { projectId: string | null; userId: string },
  ): Promise<string[]> {
    if (attachmentIds.length === 0) return []

    // Lock the same rows in the same order when claiming or removing attachments.
    const ownerFilter = owner
      ? Prisma.sql`AND project_id IS NOT DISTINCT FROM ${owner.projectId} AND creator_id = ${owner.userId}`
      : Prisma.empty
    const attachments = await tx.$queryRaw<{ id: string }[]>`
      SELECT id FROM assets
      WHERE id IN (${Prisma.join(attachmentIds)}) AND type = 'attachment'
      ${ownerFilter}
      ORDER BY id
      FOR NO KEY UPDATE
    `
    return attachments.map(({ id }) => id)
  }

  /**
   * Creates a comment or reply. Mentions of agents (`<@agentId>`) start a chat with them
   * unless `triggerAgents` is false, which keeps an agent's own comments from starting
   * further agent runs.
   */
  async createComment(
    req: CreateCommentRequest,
    options: { triggerAgents?: boolean; shareLinkId?: string } = {},
  ): Promise<CommentInfo> {
    const triggerAgents = options.triggerAgents ?? true
    let commentId = ''
    const resolvedAssetId = await this.resolveLatestVersionId(req.assetId)

    await this.prismaClient.$transaction(async (tx) => {
      const a = await tx.asset.findUnique({
        where: { id: resolvedAssetId },
        include: { project: { include: { team: true } } },
      })
      if (!a) throw new Error('Asset not found')

      let actualReplyToId = req.replyToId
      let parentComment = null
      let parentIsInternal = false
      if (req.replyToId) {
        parentComment = await tx.assetComment.findUnique({
          where: { id: req.replyToId },
          include: {
            creator: true,
            replyTo: { select: { id: true, isInternal: true } },
          },
        })
        if (options.shareLinkId) {
          if (
            !parentComment ||
            parentComment.assetId !== a.id ||
            parentComment.isInternal ||
            parentComment.replyTo?.isInternal
          ) {
            throw new HTTPException(404, { message: 'Comment not found' })
          }
        }
        if (parentComment?.replyToId) {
          actualReplyToId = parentComment.replyToId
          parentIsInternal = Boolean(parentComment.isInternal || parentComment.replyTo?.isInternal)
        } else if (parentComment) {
          parentIsInternal = parentComment.isInternal
        }
      }

      const isInternal = options.shareLinkId
        ? false
        : parentIsInternal
          ? true
          : Boolean(req.isInternal)

      const attachmentIds = await this.lockCommentAttachments(tx, req.attachmentIds, {
        projectId: a.projectId,
        userId: req.userId,
      })
      const comment = await tx.assetComment.create({
        data: {
          assetId: a.id,
          creatorId: req.userId,
          message: req.message,
          annotation: req.annotations,
          second: req.second,
          replyToId: actualReplyToId,
          isInternal,
        },
      })
      commentId = comment.id

      if (attachmentIds.length > 0) {
        // Read the links after acquiring the locks to see any claims that committed while waiting.
        const unclaimed = await tx.asset.findMany({
          where: { id: { in: attachmentIds }, commentAttachments: { none: {} } },
          select: { id: true },
        })
        await tx.assetCommentAttachment.createMany({
          data: unclaimed.map(({ id }) => ({ assetId: id, commentId: comment.id })),
        })
      }

      if (options.shareLinkId) {
        await shareActivityService.recordEvent(
          options.shareLinkId,
          { kind: 'comment_created', assetId: a.id, userId: req.userId },
          tx,
        )
      }

      if (!triggerAgents) return

      // Parse bot mentions
      const botMentionMatches = [...req.message.matchAll(/<@([^>]+)>/g)]
      const mentionedAgentIds = new Set(botMentionMatches.map((match) => match[1]))
      const handledAgentIds = new Set<string>()

      // Effective role for the project context (project override wins; project-
      // scoped members without project access resolve to null and are denied).
      const effectiveRole = a.project?.team
        ? await resolveEffectiveRole(a.project.team.id, a.project.id, req.userId, tx)
        : null

      const userLevel = getRoleLevel(effectiveRole)

      if (parentComment && a.project) {
        const rootSessionId = parentComment.sessionId
        const isRootAgent = !!rootSessionId || parentComment.creator?.type === 'agent'
        const rootAgentId = parentComment.creatorId

        if (isRootAgent && rootAgentId && mentionedAgentIds.has(rootAgentId)) {
          const rootAgent = await tx.agent.findUnique({ where: { id: rootAgentId } })
          const requiredLevel = getAgentRequiredLevel(rootAgent?.permission)

          if (userLevel >= requiredLevel) {
            await tx.workflowTask.create({
              data: {
                assetId: a.id,
                type: 'chat',
                status: 'pending',
                teamId: a.project.team.id,
                projectId: a.project.id,
                payload: {
                  projectId: a.project.id,
                  agent: {
                    userCommentId: comment.id,
                    agentId: rootAgentId,
                    sessionId: rootSessionId || undefined,
                    userId: req.userId,
                  },
                },
              },
            })
          }
          handledAgentIds.add(rootAgentId)
        }
      }

      // Handle any other explicitly mentioned agents
      for (const agentId of mentionedAgentIds) {
        if (handledAgentIds.has(agentId)) continue

        let foundAgent = false
        if (agentId === 'default') {
          foundAgent = true
        } else {
          const agent = await tx.agent.findUnique({ where: { id: agentId } })
          if (agent) {
            const requiredLevel = getAgentRequiredLevel(agent.permission)
            if (userLevel >= requiredLevel) {
              foundAgent = true
            }
          }
        }

        if (foundAgent && a.project) {
          await tx.workflowTask.create({
            data: {
              assetId: a.id,
              type: 'chat',
              status: 'pending',
              teamId: a.project.team.id,
              projectId: a.project.id,
              payload: {
                projectId: a.project.id,
                agent: {
                  userCommentId: comment.id,
                  agentId: agentId,
                  userId: req.userId,
                },
              },
            },
          })
          handledAgentIds.add(agentId)
        }
      }
    })

    return this.getComment(commentId, req.userId)
  }

  async getComment(commentId: string, requestingUserId?: string): Promise<CommentInfo> {
    const c = await this.prismaClient.assetComment.findUnique({
      where: { id: commentId },
      include: {
        creator: true,
        completionLastChangedBy: true,
        asset: { include: { storageKey: true } },
        attachments: { include: { asset: { include: { storageKey: true } } } },
        reactions: {
          include: {
            user: { select: { id: true, name: true } },
          },
          orderBy: { createdAt: 'asc' },
        },
        replies: {
          include: {
            creator: true,
            completionLastChangedBy: true,
            attachments: { include: { asset: { include: { storageKey: true } } } },
            reactions: {
              include: {
                user: { select: { id: true, name: true } },
              },
              orderBy: { createdAt: 'asc' },
            },
          },
          orderBy: { id: 'asc' },
        },
      },
    })
    if (!c) throw new Error('Comment not found')
    return this.toCommentInfo(c, requestingUserId)
  }

  async addCommentReaction(commentId: string, userId: string, code: string): Promise<void> {
    const comment = await this.prismaClient.assetComment.findUnique({
      where: { id: commentId },
      select: { id: true },
    })
    if (!comment) throw new Error('Comment not found')

    await this.prismaClient.assetCommentReaction.upsert({
      where: {
        // eslint-disable-next-line @typescript-eslint/naming-convention
        commentId_userId_code: {
          commentId,
          userId,
          code,
        },
      },
      create: {
        commentId,
        userId,
        code,
      },
      update: {},
    })
  }

  async removeCommentReaction(commentId: string, userId: string, code: string): Promise<void> {
    await this.prismaClient.assetCommentReaction.deleteMany({
      where: {
        commentId,
        userId,
        code,
      },
    })
  }

  async completeComment(
    commentId: string,
    isCompleted: boolean,
    userId: string,
  ): Promise<CommentInfo> {
    await this.prismaClient.assetComment.update({
      where: { id: commentId },
      data: {
        isCompleted,
        completionLastChangedById: userId,
      },
    })
    return this.getComment(commentId, userId)
  }

  async updateComment(params: {
    commentId: string
    userId: string
    message?: string
    isInternal?: boolean
    second?: number | null
    attachmentIds?: string[]
  }): Promise<CommentInfo> {
    await this.prismaClient.$transaction(async (tx) => {
      const comment = await tx.assetComment.findUnique({
        where: { id: params.commentId },
        select: {
          id: true,
          creatorId: true,
          sessionId: true,
          message: true,
          annotation: true,
          second: true,
          isInternal: true,
          attachments: { select: { assetId: true } },
          replyTo: { select: { isInternal: true } },
          asset: { select: { projectId: true } },
        },
      })

      if (!comment) {
        throw new HTTPException(404, { message: 'Comment not found' })
      }

      if (comment.sessionId !== null || comment.creatorId !== params.userId) {
        throw new HTTPException(403, { message: 'Only the comment author can edit this comment' })
      }

      if (comment.replyTo?.isInternal && params.isInternal === false) {
        throw new HTTPException(400, {
          message: 'Cannot make a reply public when its parent comment is internal',
        })
      }

      const existingAttachmentIds = comment.attachments.map(({ assetId }) => assetId)
      const existingSet = new Set(existingAttachmentIds)

      let toAdd: string[] = []
      let toRemove: string[] = []
      let keptCount = existingAttachmentIds.length

      if (params.attachmentIds !== undefined) {
        const desiredIds = Array.from(new Set(params.attachmentIds))
        const desiredSet = new Set(desiredIds)
        toAdd = desiredIds.filter((id) => !existingSet.has(id))
        toRemove = existingAttachmentIds.filter((id) => !desiredSet.has(id))
        keptCount = existingAttachmentIds.filter((id) => desiredSet.has(id)).length
      }

      const idsToLock = Array.from(new Set([...toAdd, ...toRemove]))
      let claimedToAdd: string[] = []
      let lockedToRemove: string[] = []

      if (idsToLock.length > 0) {
        const lockedRows = await tx.$queryRaw<
          { id: string; projectId: string | null; creatorId: string | null }[]
        >`
          SELECT id, project_id AS "projectId", creator_id AS "creatorId" FROM assets
          WHERE id IN (${Prisma.join(idsToLock)}) AND type = 'attachment'
          ORDER BY id
          FOR NO KEY UPDATE
        `
        const toAddSet = new Set(toAdd)
        const toRemoveSet = new Set(toRemove)
        const ownedToAdd = lockedRows
          .filter(
            (row) =>
              toAddSet.has(row.id) &&
              row.projectId === comment.asset.projectId &&
              row.creatorId === params.userId,
          )
          .map((row) => row.id)

        lockedToRemove = lockedRows.filter((row) => toRemoveSet.has(row.id)).map((row) => row.id)

        if (ownedToAdd.length > 0) {
          const unclaimed = await tx.asset.findMany({
            where: { id: { in: ownedToAdd }, commentAttachments: { none: {} } },
            select: { id: true },
          })
          claimedToAdd = unclaimed.map(({ id }) => id)
        }
      }

      const finalMessage = params.message !== undefined ? params.message : (comment.message ?? '')
      const hasAnnotations = Array.isArray(comment.annotation) && comment.annotation.length > 0
      const finalAttachmentCount = keptCount + claimedToAdd.length

      if (!finalMessage.trim() && finalAttachmentCount === 0 && !hasAnnotations) {
        throw new HTTPException(400, { message: 'Comment cannot be empty' })
      }

      if (toRemove.length > 0) {
        await tx.assetCommentAttachment.deleteMany({
          where: {
            commentId: params.commentId,
            assetId: { in: toRemove },
          },
        })
        if (lockedToRemove.length > 0) {
          await tx.asset.deleteMany({
            where: { id: { in: lockedToRemove }, commentAttachments: { none: {} } },
          })
        }
      }

      if (claimedToAdd.length > 0) {
        await tx.assetCommentAttachment.createMany({
          data: claimedToAdd.map((assetId) => ({ assetId, commentId: params.commentId })),
        })
      }

      const updateData: Prisma.AssetCommentUpdateInput = {}
      if (params.message !== undefined) {
        updateData.message = params.message
      }
      if (params.isInternal !== undefined) {
        updateData.isInternal = params.isInternal
      }
      if (params.second !== undefined) {
        updateData.second = params.second
      }

      if (Object.keys(updateData).length > 0) {
        await tx.assetComment.update({
          where: { id: params.commentId },
          data: updateData,
        })
      }
    })

    return this.getComment(params.commentId, params.userId)
  }

  async deleteComment({ commentId, userId }: { commentId: string; userId: string }): Promise<void> {
    const comment = await this.prismaClient.assetComment.findUnique({
      where: { id: commentId },
      select: {
        creatorId: true,
        attachments: { select: { assetId: true } },
        asset: {
          select: {
            project: { select: { teamId: true } },
          },
        },
      },
    })

    if (!comment) {
      throw new HTTPException(404, { message: 'Comment not found' })
    }

    const teamId = comment.asset.project?.teamId

    if (!teamId) {
      throw new HTTPException(400, {
        message: 'Data corruption: Comment asset is not associated with a project',
      })
    }

    const member = await this.prismaClient.teamMember.findUnique({
      where: {
        teamIdUserId: {
          teamId,
          userId,
        },
      },
    })

    if (!member) {
      throw new HTTPException(403, { message: 'User is not a member of the team' })
    }

    const isOwner = member.role === 'owner'
    const isCreator = comment.creatorId === userId

    if (!isOwner && !isCreator) {
      throw new HTTPException(403, { message: 'You do not have permission to delete this comment' })
    }

    await this.prismaClient.$transaction(async (tx) => {
      const attachmentIds = await this.lockCommentAttachments(
        tx,
        comment.attachments.map(({ assetId }) => assetId),
      )
      await tx.assetComment.delete({ where: { id: commentId } })

      if (attachmentIds.length > 0) {
        // The storage cleanup job removes objects once every asset using their storage key is gone.
        await tx.asset.deleteMany({
          where: { id: { in: attachmentIds }, commentAttachments: { none: {} } },
        })
      }
    })
  }

  private getCommentInclude(options?: { excludeInternal?: boolean }) {
    return {
      creator: true,
      completionLastChangedBy: true,
      asset: { include: { storageKey: true } },
      attachments: { include: { asset: { include: { storageKey: true } } } },
      reactions: {
        include: {
          user: { select: { id: true, name: true } },
        },
        orderBy: { createdAt: 'asc' as const },
      },
      replies: {
        ...(options?.excludeInternal ? { where: { isInternal: false } } : {}),
        include: {
          creator: true,
          completionLastChangedBy: true,
          attachments: { include: { asset: { include: { storageKey: true } } } },
          reactions: {
            include: {
              user: { select: { id: true, name: true } },
            },
            orderBy: { createdAt: 'asc' as const },
          },
        },
        orderBy: { id: 'asc' as const },
      },
    }
  }

  async listComments(
    assetId: string,
    params: PaginationParams & { sort?: CommentSort },
    requestingUserId?: string,
    options?: { excludeInternal?: boolean },
  ): Promise<PaginatedData<CommentInfo[]>> {
    const resolvedAssetId = await this.resolveLatestVersionId(assetId)
    const where: Prisma.AssetCommentWhereInput = {
      assetId: resolvedAssetId,
      replyToId: null,
      ...(options?.excludeInternal ? { isInternal: false } : {}),
    }

    const { data: comments, pageInfo } = await paginateQuery(
      async (skip, take) => {
        return this.prismaClient.assetComment.findMany({
          where,
          include: this.getCommentInclude(options),
          skip,
          take,
          orderBy:
            params.sort === 'timecode'
              ? [{ second: { sort: 'asc', nulls: 'last' } }, { id: 'asc' }]
              : { id: 'asc' },
        })
      },
      async () =>
        this.prismaClient.assetComment.count({
          where,
        }),
      params,
    )

    const infos = await Promise.all(comments.map((c) => this.toCommentInfo(c, requestingUserId)))

    return { data: infos, pageInfo }
  }

  async listCommentTimeline(assetId: string): Promise<CommentTimelineMarker[]> {
    const resolvedAssetId = await this.resolveLatestVersionId(assetId)
    const comments = await this.prismaClient.assetComment.findMany({
      where: {
        assetId: resolvedAssetId,
        second: { gte: 0 },
        OR: [{ replyToId: null }, { replyTo: { assetId: resolvedAssetId, replyToId: null } }],
      },
      select: {
        id: true,
        replyToId: true,
        second: true,
        message: true,
        creator: { select: { id: true, name: true, image: true } },
      },
      orderBy: { id: 'desc' },
    })

    const mentionPattern = /<@([^>]+)>/g
    const mentionedIds = new Set<string>()
    for (const { message } of comments) {
      for (const [, id] of (message ?? '').matchAll(mentionPattern)) {
        if (id) mentionedIds.add(id)
      }
    }
    const mentionedUsers = mentionedIds.size
      ? await this.prismaClient.user.findMany({
          where: { id: { in: [...mentionedIds] } },
          select: { id: true, name: true },
        })
      : []
    const mentionedNames = new Map(mentionedUsers.map(({ id, name }) => [id, name]))
    const avatars = new Map<string, ReturnType<typeof getAvatarUrl>>()
    const markers = await Promise.all(
      comments.map(async ({ id, replyToId, second, message, creator }) => {
        if (second === null || !Number.isFinite(second)) return null
        if (creator && !avatars.has(creator.id)) {
          avatars.set(creator.id, getAvatarUrl(creator.image))
        }
        return {
          id,
          threadId: replyToId ?? id,
          second,
          creator: creator
            ? { id: creator.id, name: creator.name, image: await avatars.get(creator.id) }
            : { id: '', name: '' },
          preview:
            message
              ?.replace(mentionPattern, (_token, id: string) => `@${mentionedNames.get(id) || '…'}`)
              .slice(0, 280) ?? null,
        }
      }),
    )
    return markers.filter((marker) => marker !== null)
  }

  async getCommentThread(
    assetId: string,
    threadId: string,
    requestingUserId?: string,
  ): Promise<CommentInfo> {
    const resolvedAssetId = await this.resolveLatestVersionId(assetId)
    const include = this.getCommentInclude()
    const thread = await this.prismaClient.assetComment.findUnique({
      where: { id: threadId, assetId: resolvedAssetId, replyToId: null },
      include: { ...include, replies: { ...include.replies, where: { assetId: resolvedAssetId } } },
    })
    if (!thread) throw new HTTPException(404, { message: 'Comment thread not found' })
    return this.toCommentInfo(thread, requestingUserId)
  }

  async listAllComments(
    assetId: string,
    requestingUserId?: string,
    options?: { excludeInternal?: boolean },
  ): Promise<CommentInfo[]> {
    const resolvedAssetId = await this.resolveLatestVersionId(assetId)

    const comments = await this.prismaClient.assetComment.findMany({
      where: {
        assetId: resolvedAssetId,
        replyToId: null,
        ...(options?.excludeInternal ? { isInternal: false } : {}),
      },
      include: this.getCommentInclude(options),
      orderBy: { id: 'asc' },
    })

    return Promise.all(comments.map((c) => this.toCommentInfo(c, requestingUserId)))
  }

  async getProjectNameForAsset(assetId: string): Promise<string | null> {
    const asset = await this.prismaClient.asset.findUnique({
      where: { id: assetId },
      select: {
        project: { select: { name: true } },
      },
    })
    return asset?.project?.name ?? null
  }

  async exportComments(
    assetId: string,
    format: CommentExportFormat,
    options?: ExportOptions,
  ): Promise<ExportResult> {
    const resolvedAssetId = await this.resolveLatestVersionId(assetId)

    const asset = await this.prismaClient.asset.findUnique({
      where: { id: resolvedAssetId },
      include: {
        creator: true,
      },
    })

    if (!asset) {
      throw new HTTPException(404, { message: 'Asset not found' })
    }

    const rawComments = await this.prismaClient.assetComment.findMany({
      where: { assetId: resolvedAssetId, replyToId: null },
      include: {
        creator: true,
        replies: {
          include: {
            creator: true,
          },
          orderBy: { id: 'asc' },
        },
      },
      orderBy: { id: 'asc' },
    })

    const comments: ExportCommentItem[] = await Promise.all(
      rawComments.map(async (c) => {
        const creatorImage = c.creator ? await getAvatarUrl(c.creator.image) : null
        const replies: ExportCommentItem[] = await Promise.all(
          (c.replies || []).map(async (r) => {
            const replyCreatorImage = r.creator ? await getAvatarUrl(r.creator.image) : null
            return {
              id: r.id,
              message: r.message,
              second: r.second,
              createdAt: r.createdAt,
              isCompleted: r.isCompleted,
              creator: {
                id: r.creator?.id || '',
                name: r.creator?.name || 'Anonymous',
                image: replyCreatorImage || null,
              },
              annotations: r.annotation,
            }
          }),
        )

        return {
          id: c.id,
          message: c.message,
          second: c.second,
          createdAt: c.createdAt,
          isCompleted: c.isCompleted,
          creator: {
            id: c.creator?.id || '',
            name: c.creator?.name || 'Anonymous',
            image: creatorImage || null,
          },
          annotations: c.annotation,
          replies,
        }
      }),
    )

    const media = asset.media as PrismaJson.MediaInfo | null
    const fps = media?.metadata?.frameRate || 24
    const duration = media?.metadata?.duration || 0
    const totalFrames =
      media?.metadata?.totalFrames || media?.frames || Math.round(duration * fps) || 0
    const width = media?.metadata?.originalWidth || 1920
    const height = media?.metadata?.originalHeight || 1080
    const startTimecode = media?.metadata?.startTimecode || null

    const metadata: ExportAssetMetadata = {
      id: asset.id,
      name: asset.name,
      fps,
      duration,
      totalFrames,
      width,
      height,
      startTimecode,
      rawMedia: media,
    }

    return exportCommentsToFormat(metadata, comments, format, options)
  }

  async toAssetInfos(
    assets: AssetWithIncludes[],
    previewFormat?: PreviewFormat,
    options?: {
      includeDeletedChildren?: boolean
      excludeInternalComments?: boolean
      latestVersionOnly?: boolean
    },
  ): Promise<AssetInfo[]> {
    const includeDeletedChildren = options?.includeDeletedChildren ?? false
    const excludeInternalComments = options?.excludeInternalComments ?? false
    const stackIds = new Set<string>()

    for (const a of assets) {
      if (
        a.type === AssetType.version_stack ||
        (a.type === AssetType.symlink && a.target?.type === AssetType.version_stack)
      ) {
        stackIds.add(a.type === AssetType.symlink ? a.targetId! : a.id)
      }

      const folderForPreview =
        a.type === AssetType.symlink && a.target?.type === AssetType.folder ? a.target : a
      if (
        (folderForPreview.type === AssetType.folder ||
          folderForPreview.type === AssetType.share_root ||
          folderForPreview.type === AssetType.share) &&
        'children' in folderForPreview &&
        folderForPreview.children
      ) {
        for (const child of folderForPreview.children) {
          if (child.type === AssetType.version_stack) {
            stackIds.add(child.id)
          }
        }
      }
    }

    const versionsMap = new Map<string, AssetWithIncludes['children'][0][]>()
    if (stackIds.size > 0) {
      const allVersions = await this.prismaClient.asset.findMany({
        where: {
          parentId: { in: Array.from(stackIds) },
          ...(includeDeletedChildren ? {} : { isDeleted: false }),
        },
        ...(options?.latestVersionOnly && {
          orderBy: [{ sortIndex: 'asc' as const }, { id: 'asc' as const }],
          distinct: [Prisma.AssetScalarFieldEnum.parentId],
        }),
        include: {
          creator: true,
          agent: { include: { user: true } },
          metadataValues: true,
          storageKey: true,
        },
      })
      for (const v of allVersions) {
        const list = versionsMap.get(v.parentId!) || []
        list.push(v)
        versionsMap.set(v.parentId!, list)
      }
      for (const list of versionsMap.values()) {
        list.sort((x, y) => {
          if (!x.sortIndex || !y.sortIndex) return 0
          return x.sortIndex < y.sortIndex ? -1 : x.sortIndex > y.sortIndex ? 1 : 0
        })
      }
    }

    const agentMdRecords =
      assets.length > 0
        ? await this.prismaClient.assetAgentMd.findMany({
            where: { assetId: { in: assets.map((a) => a.id) } },
            select: { assetId: true },
          })
        : []
    const hasAgentMdSet = new Set(agentMdRecords.map((r) => r.assetId))

    const commentTargetIds = new Set<string>()
    for (const a of assets) {
      if (
        a.type === AssetType.version_stack ||
        (a.type === AssetType.symlink && a.target?.type === AssetType.version_stack)
      ) {
        const stackId = a.type === AssetType.symlink ? a.targetId! : a.id
        const versions = versionsMap.get(stackId) || []
        if (versions.length > 0) {
          commentTargetIds.add(versions[0].id)
        } else {
          commentTargetIds.add(stackId)
        }
      } else if (a.type === AssetType.symlink && a.target) {
        commentTargetIds.add(a.target.id)
      } else {
        commentTargetIds.add(a.id)
      }
    }

    const commentCounts =
      commentTargetIds.size > 0
        ? await this.prismaClient.assetComment.groupBy({
            by: ['assetId'],
            where: {
              assetId: { in: Array.from(commentTargetIds) },
              ...(excludeInternalComments
                ? {
                    isInternal: false,
                    OR: [{ replyToId: null }, { replyTo: { isInternal: false } }],
                  }
                : {}),
            },
            _count: { _all: true },
          })
        : []
    const commentCountMap = new Map(commentCounts.map((c) => [c.assetId, c._count._all]))

    const result: AssetInfo[] = []
    for (const a of assets) {
      let latestVersion:
        | AssetWithIncludes
        | AssetWithIncludes['children'][0]
        | NonNullable<AssetWithIncludes['target']> = a

      let versionStack: AssetInfo['versionStack'] = null

      if (
        a.type === AssetType.version_stack ||
        (a.type === AssetType.symlink && a.target?.type === AssetType.version_stack)
      ) {
        const stackId = a.type === AssetType.symlink ? a.targetId! : a.id
        const versions = versionsMap.get(stackId) || []
        if (versions.length > 0) latestVersion = versions[0]
        if (versions.length > 0 && !options?.latestVersionOnly) {
          versionStack = {
            id: stackId,
            versions: await Promise.all(
              versions.map(async (v, i) => {
                const preview = await this.toPreviewInfo(v as Asset, previewFormat)
                return {
                  version: versions.length - i,
                  current: i === 0,
                  id: v.id,
                  name: v.name,
                  status: v.status,
                  previewUrl: preview?.thumbnailUrl || null,
                  createdAt: v.createdAt.toISOString(),
                  creator: v.creator
                    ? {
                        id: v.creator.id,
                        name: v.creator.name,
                        image: await getAvatarUrl(v.creator.image),
                      }
                    : null,
                  agent: v.agent
                    ? {
                        id: v.agent.id,
                        name: v.agent.user.name,
                      }
                    : null,
                }
              }),
            ),
          }
        }
      } else if (a.type === AssetType.symlink) {
        if (a.target) {
          latestVersion = a.target
        }
      }

      const latestChildren: ChildPreview[] = []
      const folderForPreview =
        a.type === AssetType.symlink && a.target?.type === AssetType.folder ? a.target : a
      if (
        (folderForPreview.type === AssetType.folder ||
          folderForPreview.type === AssetType.share_root ||
          folderForPreview.type === AssetType.share) &&
        'children' in folderForPreview &&
        folderForPreview.children
      ) {
        for (const child of folderForPreview.children) {
          if (!includeDeletedChildren && child.isDeleted) continue
          let previewAsset = child as Asset
          let mediaType = child.mediaType

          if (child.type === AssetType.version_stack) {
            const versions = versionsMap.get(child.id) || []
            if (versions.length > 0) {
              const latestChild = versions[0]
              previewAsset = latestChild as Asset
              mediaType = latestChild.mediaType
            }
          }

          latestChildren.push({
            type: mediaType,
            preview: await this.toPreviewInfo(previewAsset, previewFormat),
          })
        }
      }

      const preview = await this.toPreviewInfo(latestVersion as Asset, previewFormat)

      const creator = latestVersion.creator
        ? {
            id: latestVersion.creator.id,
            name: latestVersion.creator.name,
            image: await getAvatarUrl(latestVersion.creator.image),
          }
        : null

      const agent = latestVersion.agent
        ? {
            id: latestVersion.agent.id,
            name: latestVersion.agent.user.name,
          }
        : null

      const fieldValues: FieldValueInfo[] = []
      if ('metadataValues' in latestVersion && latestVersion.metadataValues) {
        for (const mv of latestVersion.metadataValues) {
          let value: unknown = null
          if (mv.jsonValue !== null) {
            value = mv.jsonValue
          } else if (mv.dateValue !== null) {
            value = mv.dateValue.toISOString()
          } else if (mv.stringValue !== null) {
            value = mv.stringValue
          } else if (mv.numberValue !== null) {
            value = mv.numberValue
          } else if (mv.booleanValue !== null) {
            value = mv.booleanValue
          }
          fieldValues.push({ fieldId: mv.fieldKey, value })
        }
      }

      const isOriginalUnavailable = originalUnavailable(latestVersion)
      let media: AssetInfo['media'] = structuredClone(availableMedia(latestVersion))
      if (media && media.videoPreview?.key) {
        media.videoPreview.url = await s3Service.presign(
          process.env.S3_BUCKET || 'shumai',
          media.videoPreview.key,
          'GET',
        )
      }
      if (media && media.pdfTranscode?.key) {
        if (isOriginalUnavailable && media.pdfTranscode.key === latestVersion.storageKey?.key) {
          delete media.pdfTranscode.url
        } else {
          media.pdfTranscode.url = await s3Service.presign(
            process.env.S3_BUCKET || 'shumai',
            media.pdfTranscode.key,
            'GET',
          )
        }
      }
      if (media && media.isHls && media.hls?.key) {
        media.hls.url = `/api/files/${latestVersion.id}/m3u8/master.m3u8`
      }
      if (media?.isHls && media.hevcHls?.key) {
        media.hevcHls.url = `/api/files/${latestVersion.id}/m3u8/master.m3u8?codec=hevc`
      }

      const key = latestVersion.storageKey?.key
      if (key) {
        if (!media) {
          media = {
            original: null,
            videoTranscodes: [],
            imageTranscodes: [],
          }
        }
        media.original = {
          key,
          filesizeInBytes: Number(latestVersion.sizeByte),
          codec: media.metadata?.videoCodec ?? '',
        }
      }

      const proxyType = media?.proxyType ?? null

      result.push({
        id: a.id,
        name:
          a.type === AssetType.version_stack ||
          (a.type === AssetType.symlink && a.target?.type === AssetType.version_stack)
            ? latestVersion.name
            : a.type === AssetType.symlink
              ? a.name || latestVersion.name || a.target?.name || ''
              : a.name,
        sizeByte: Number(latestVersion.sizeByte),
        fileCount: latestVersion.fileCount,
        type: a.type,
        targetType: a.type === AssetType.symlink ? a.target?.type : null,
        status: latestVersion.status,
        mediaType: latestVersion.mediaType,
        proxyType,
        latestChildren,
        preview,
        createdAt: latestVersion.createdAt.toISOString(),
        updatedAt: latestVersion.updatedAt.toISOString(),
        deletedAt: a.deletedAt ? a.deletedAt.toISOString() : null,
        projectId: a.projectId,
        creator,
        agentId: latestVersion.agentId ?? null,
        agent,
        fieldValues,
        sortIndex: a.sortIndex,
        hasAgentsMd: hasAgentMdSet.has(a.id),
        commentsCount: commentCountMap.get(latestVersion.id) ?? 0,
        media,
        versionStack,
      })
    }
    return result
  }

  async getStackVersions(stackId: string): Promise<
    Array<{
      id: string
      version: number
      name: string
      status: AssetStatus
      previewUrl: string | null
      createdAt: string
      creator: { id: string; name: string | null; image?: string | null } | null
      agent?: { id: string; name: string } | null
    }>
  > {
    const versions = await this.prismaClient.asset.findMany({
      where: { parentId: stackId, isDeleted: false },
      include: { creator: true, agent: { include: { user: true } } },
    })

    versions.sort((x, y) => {
      if (!x.sortIndex || !y.sortIndex) return 0
      return x.sortIndex < y.sortIndex ? -1 : x.sortIndex > y.sortIndex ? 1 : 0
    })

    return await Promise.all(
      versions.map(async (v, i) => {
        const preview = await this.toPreviewInfo(v)
        return {
          id: v.id,
          version: versions.length - i,
          name: v.name,
          status: v.status,
          previewUrl: preview?.thumbnailUrl || null,
          createdAt: v.createdAt.toISOString(),
          creator: v.creator
            ? {
                id: v.creator.id,
                name: v.creator.name,
                image: await getAvatarUrl(v.creator.image),
              }
            : null,
          agent: v.agent
            ? {
                id: v.agent.id,
                name: v.agent.user.name,
              }
            : null,
        }
      }),
    )
  }

  async getProjectIds(assetIds: string[]): Promise<string[]> {
    if (assetIds.length === 0) {
      return []
    }

    const assets = await this.prismaClient.asset.findMany({
      where: { id: { in: assetIds }, isDeleted: false },
      select: {
        id: true,
        projectId: true,
        type: true,
        target: { select: { projectId: true } },
      },
    })

    const projectIds = new Set<string>()
    for (const asset of assets) {
      let projId = asset.projectId
      if (asset.type === 'symlink' && asset.target?.projectId) {
        projId = asset.target.projectId
      }
      if (!projId) {
        try {
          const ctx = await this.getAssetContext(asset.id)
          if (ctx.projectId) {
            projId = ctx.projectId
          }
        } catch {
          // ignore if no team/project context
        }
      }
      if (projId) {
        projectIds.add(projId)
      }
    }

    return Array.from(projectIds)
  }

  async getDownloadLinks(ids: string[]): Promise<{
    files: Array<{ id: string; name: string; url: string }>
    skippedArchivedCount: number
  }> {
    if (ids.length === 0) return { files: [], skippedArchivedCount: 0 }

    // Resolve starting IDs (dereference top-level symlinks)
    const assets = await this.prismaClient.asset.findMany({
      where: { id: { in: ids }, isDeleted: false },
      select: {
        id: true,
        type: true,
        targetId: true,
      },
    })

    const startingIds = assets.map((asset) => {
      if (asset.type === 'symlink' && asset.targetId) {
        return asset.targetId
      }
      return asset.id
    })

    if (startingIds.length === 0) return { files: [], skippedArchivedCount: 0 }

    const descendants = await this.prismaClient.$queryRaw<
      Array<{
        id: string
        name: string
        type: string
        status: string
        parentId: string | null
        storageKeyId: string | null
        sortIndex: string | null
        targetId: string | null
      }>
    >`
      WITH RECURSIVE descendant AS (
        SELECT id, name, type, status::text AS status, parent_id, storage_key_id, sort_index, target_id, is_deleted
        FROM assets
        WHERE id IN (${Prisma.join(startingIds)}) AND is_deleted = false
        UNION ALL
        SELECT a.id, a.name, a.type, a.status::text AS status, a.parent_id, a.storage_key_id, a.sort_index, a.target_id, a.is_deleted
        FROM assets a
        INNER JOIN descendant d ON a.parent_id = d.id
        WHERE a.is_deleted = false
      )
      SELECT id, name, type, status, parent_id AS "parentId", storage_key_id AS "storageKeyId", sort_index AS "sortIndex", target_id AS "targetId" FROM descendant;
    `

    // Find any symlink in the descendants and resolve its target.
    const symlinks = descendants.filter((d) => d.type === 'symlink')
    let resolvedTargets: Array<{
      id: string
      name: string
      type: string
      status: string
      parentId: string | null
      storageKeyId: string | null
      sortIndex: string | null
      targetId: string | null
    }> = []

    if (symlinks.length > 0) {
      const targetIds = symlinks.map((s) => s.targetId).filter((id): id is string => !!id)
      if (targetIds.length > 0) {
        const dbTargets = await this.prismaClient.asset.findMany({
          where: { id: { in: targetIds }, isDeleted: false },
        })
        resolvedTargets = dbTargets.map((t) => ({
          id: t.id,
          name: t.name,
          type: t.type,
          status: t.status,
          parentId: t.parentId,
          storageKeyId: t.storageKeyId,
          sortIndex: t.sortIndex,
          targetId: t.targetId,
        }))
      }
    }

    const allAssets = [...descendants.filter((d) => d.type !== 'symlink'), ...resolvedTargets]

    const nonFolderAssets = allAssets.filter(
      (a) =>
        a.type !== 'folder' && a.type !== 'root' && a.type !== 'share_root' && a.type !== 'share',
    )

    // Separate version stacks and other files
    const versionStackIds = new Set(
      nonFolderAssets.filter((a) => a.type === 'version_stack').map((a) => a.id),
    )

    const versionAssetsByStack = new Map<string, typeof nonFolderAssets>()
    const otherAssets: typeof nonFolderAssets = []

    for (const asset of nonFolderAssets) {
      if (asset.type === 'version_stack') {
        continue
      }
      if (asset.parentId && versionStackIds.has(asset.parentId)) {
        const list = versionAssetsByStack.get(asset.parentId) || []
        list.push(asset)
        versionAssetsByStack.set(asset.parentId, list)
      } else {
        otherAssets.push(asset)
      }
    }

    // Pick the latest version for each version stack (ascending sortIndex: 'asc' means first version is latest)
    const latestVersions: typeof nonFolderAssets = []
    for (const versions of versionAssetsByStack.values()) {
      versions.sort((x, y) => {
        if (!x.sortIndex || !y.sortIndex) return 0
        return x.sortIndex < y.sortIndex ? -1 : x.sortIndex > y.sortIndex ? 1 : 0
      })
      if (versions.length > 0) {
        latestVersions.push(versions[0])
      }
    }

    const finalFiles = [...otherAssets, ...latestVersions]

    // Deduplicate files by id
    const uniqueFilesMap = new Map<string, (typeof finalFiles)[0]>()
    for (const file of finalFiles) {
      uniqueFilesMap.set(file.id, file)
    }
    const deduplicatedFiles = Array.from(uniqueFilesMap.values())

    // Fetch storage keys
    const storageKeyIds = deduplicatedFiles
      .map((f) => f.storageKeyId)
      .filter((id): id is string => !!id)
    const storageKeys = await this.prismaClient.storageKey.findMany({
      where: { id: { in: storageKeyIds } },
    })
    const storageKeyMap = new Map(storageKeys.map((k) => [k.id, k]))

    let skippedArchivedCount = 0

    const downloadLinks = await Promise.all(
      deduplicatedFiles.map(async (file) => {
        const sk = file.storageKeyId ? storageKeyMap.get(file.storageKeyId) : null
        if (!sk?.key) return null

        const isArchivedOrTransitioning =
          file.status === AssetStatus.archiving ||
          file.status === AssetStatus.archived ||
          file.status === AssetStatus.restoring ||
          sk.isArchived

        if (isArchivedOrTransitioning) {
          skippedArchivedCount++
          return null
        }

        const url = await s3Service.presign(
          process.env.S3_BUCKET || 'shumai',
          sk.key,
          'GET',
          true,
          file.name,
        )

        return {
          id: file.id,
          name: file.name,
          url,
        }
      }),
    )

    const filteredLinks = downloadLinks.filter(
      (link): link is { id: string; name: string; url: string } => !!link,
    )

    return {
      files: filteredLinks,
      skippedArchivedCount,
    }
  }

  async getStoragePaths(ids: string[]): Promise<GetStoragePathsResponse> {
    if (ids.length === 0) return { paths: [] }

    const targetAssetIds = await this.resolveLatestVersionIds(ids)
    const uniqueTargetIds = Array.from(new Set(targetAssetIds))

    const assets = await this.prismaClient.asset.findMany({
      where: {
        id: { in: uniqueTargetIds },
        isDeleted: false,
        type: {
          notIn: [AssetType.folder, AssetType.root, AssetType.share_root, AssetType.share],
        },
      },
      select: {
        id: true,
        name: true,
        status: true,
        storageKey: {
          select: {
            key: true,
            isArchived: true,
          },
        },
      },
    })

    const defaultBackend = getStorageBackend()
    const mainBucket = process.env.S3_BUCKET || 'shumai'
    const paths: StoragePathItem[] = []

    for (const asset of assets) {
      const sk = asset.storageKey
      if (!sk?.key) continue

      const isArchived =
        asset.status === AssetStatus.archived ||
        asset.status === AssetStatus.archiving ||
        asset.status === AssetStatus.restoring ||
        sk.isArchived

      const archivePathInfo = isArchived ? getArchiveStoragePath(sk.key) : null
      if (archivePathInfo) {
        paths.push({
          id: asset.id,
          name: asset.name,
          path: archivePathInfo.path,
          backend: archivePathInfo.backend,
          isArchived: true,
        })
      } else {
        const storagePath = s3Service.getStoragePath(mainBucket, sk.key)
        paths.push({
          id: asset.id,
          name: asset.name,
          path: storagePath,
          backend: defaultBackend,
          isArchived,
        })
      }
    }

    return { paths }
  }

  /**
   * Generate a presigned download URL for a given key, verifying it belongs to the asset's
   * storage directory. This ensures users can only download files (original, transcodes, etc.)
   * that belong to an asset they have access to.
   */
  async getDownloadUrl(assetId: string, key: string): Promise<string> {
    return (await this.getDownloadUrlWithAsset(assetId, key)).url
  }

  async getDownloadUrlWithAsset(
    assetId: string,
    key: string,
    options?: { latestVersionOnly?: boolean },
  ) {
    const targetAssetId = await this.resolveLatestVersionId(assetId)
    const asset = await this.prismaClient.asset.findUnique({
      where: { id: targetAssetId },
      select: {
        id: true,
        name: true,
        status: true,
        parentId: true,
        storageKey: { select: { key: true, isArchived: true } },
      },
    })

    if (!asset?.storageKey?.key) {
      throw new Error('Asset not found or has no storage key')
    }

    if (key.includes('..')) {
      throw new Error('Key does not belong to this asset')
    }

    let signedAssetId = asset.id
    let storageKey = asset.storageKey.key
    let assetDir = storageKey.substring(0, storageKey.lastIndexOf('/') + 1)
    let targetName = asset.name
    let targetStatus = asset.status
    let targetIsArchived = asset.storageKey.isArchived

    // A stack ID must not be usable to sign keys from an older version.
    if (options?.latestVersionOnly && !key.startsWith(assetDir)) {
      throw new HTTPException(404, { message: 'Asset is not shared' })
    }

    if (!key.startsWith(assetDir) && asset.parentId) {
      // A proxy can be nested below files/<storage ID>/ while the original is at the root.
      const root = /^files\/[^/]+\//.exec(key)?.[0]
      if (!root) throw new Error('Key does not belong to this asset')
      const sibling = await this.prismaClient.asset.findFirst({
        where: {
          parentId: asset.parentId,
          isDeleted: false,
          parent: { type: AssetType.version_stack },
          storageKey: { key: { startsWith: root } },
        },
        select: {
          id: true,
          name: true,
          status: true,
          storageKey: { select: { key: true, isArchived: true } },
        },
      })
      if (sibling?.storageKey?.key) {
        signedAssetId = sibling.id
        storageKey = sibling.storageKey.key
        assetDir = storageKey.substring(0, storageKey.lastIndexOf('/') + 1)
        targetStatus = sibling.status
        targetIsArchived = sibling.storageKey.isArchived
        if (sibling.name) {
          targetName = sibling.name
        }
      }
    }

    if (!key.startsWith(assetDir)) {
      throw new Error('Key does not belong to this asset')
    }

    if (key === storageKey) {
      if (
        targetStatus === AssetStatus.archiving ||
        targetStatus === AssetStatus.archived ||
        targetStatus === AssetStatus.restoring ||
        targetIsArchived
      ) {
        throw new HTTPException(409, {
          message: 'Original file is archived. Restore the asset to download the original file.',
        })
      }
    }

    let downloadFilename: string | undefined
    if (key === storageKey) {
      downloadFilename = targetName ?? undefined
    } else {
      const keyBasename = path.posix.basename(key)
      const originalStem = stemFromKey(storageKey)
      const assetStem = targetName ? stemFromKey(targetName) : originalStem

      if (
        originalStem &&
        assetStem &&
        originalStem !== assetStem &&
        keyBasename.startsWith(originalStem + '-')
      ) {
        downloadFilename = assetStem + keyBasename.slice(originalStem.length)
      } else if (
        originalStem &&
        assetStem &&
        originalStem !== assetStem &&
        keyBasename.startsWith('watermark-' + originalStem + '-')
      ) {
        downloadFilename =
          'watermark-' + assetStem + keyBasename.slice(('watermark-' + originalStem).length)
      } else {
        downloadFilename = keyBasename
      }
    }

    const url = await s3Service.presign(
      process.env.S3_BUCKET || 'shumai',
      key,
      'GET',
      true,
      downloadFilename,
    )
    return { url, assetId: signedAssetId }
  }

  async archiveAssets(
    assetIds: string[],
    options?: {
      suppressBusyErrors?: boolean
      autoArchivePolicy?: {
        method: 'not_updated' | 'after_created'
        cutoffDate: Date
        restoreCutoffDate: Date
      }
    },
  ): Promise<ArchiveAssetsResponse> {
    return assetArchiveService.archiveAssets(assetIds, options)
  }

  async restoreArchivedAssets(assetIds: string[]): Promise<RestoreArchivedAssetsResponse> {
    return assetArchiveService.restoreArchivedAssets(assetIds)
  }

  async toPreviewInfo(
    asset: Asset | AssetWithIncludes,
    previewFormat?: PreviewFormat,
  ): Promise<PreviewInfo | null> {
    if (!asset.media) return null

    const proxyType = (asset.media?.proxyType || null) as
      'image' | 'video' | 'audio' | 'pdf' | '3d' | null

    let rawThumbKey: string | undefined
    if (proxyType === 'image' && asset.media.thumbnail?.key) {
      rawThumbKey = asset.media.thumbnail.key
    } else if (asset.media.poster?.key) {
      rawThumbKey = asset.media.poster.key
    }

    let thumbnailUrl = undefined
    if (rawThumbKey) {
      const bucket = process.env.S3_BUCKET || 'shumai'
      let finalKey = rawThumbKey
      if (previewFormat === 'jpeg' && isWebpKey(rawThumbKey)) {
        const targetJpegKey = getJpegKeyForWebp(rawThumbKey)
        if (asset.hasJpegPreview) {
          finalKey = targetJpegKey
        } else {
          try {
            await ensureJpegInStorage(bucket, rawThumbKey, targetJpegKey)
            await this.prismaClient.asset.update({
              where: { id: asset.id },
              data: { hasJpegPreview: true },
            })
            asset.hasJpegPreview = true
            finalKey = targetJpegKey
          } catch (err) {
            logger.warn(
              { err, assetId: asset.id, rawThumbKey },
              'Failed to ensure JPEG preview for asset, falling back to WebP',
            )
            finalKey = rawThumbKey
          }
        }
      }
      thumbnailUrl = await s3Service.presign(bucket, finalKey, 'GET')
    }

    let spriteUrl = undefined
    if (asset.media.sprite?.key) {
      spriteUrl = await s3Service.presign(
        process.env.S3_BUCKET || 'shumai',
        asset.media.sprite.key,
        'GET',
      )
    }

    return {
      proxyType,
      thumbnailUrl,
      originalHeight: asset.media.metadata?.originalHeight,
      originalWidth: asset.media.metadata?.originalWidth,
      spriteUrl,
      duration: proxyType === '3d' ? undefined : asset.media.metadata?.duration,
      pageCount: asset.media.metadata?.totalFrames,
    }
  }

  private async toCommentInfo(
    c: CommentWithIncludes | CommentWithIncludes['replies'][0],
    requestingUserId?: string,
  ): Promise<CommentInfo> {
    const replies: CommentInfo[] = []
    if ('replies' in c && c.replies) {
      for (const r of c.replies) {
        replies.push(await this.toCommentInfo(r, requestingUserId))
      }
    }

    const attachments: AttachmentInfo[] = []
    if (c.attachments) {
      for (const a of c.attachments) {
        if (a.asset?.storageKey?.key) {
          const url = await s3Service.presign(
            process.env.S3_BUCKET || 'shumai',
            a.asset.storageKey.key,
            'GET',
          )
          const attachmentProxyType = (a.asset.media?.proxyType || null) as
            'image' | 'video' | 'audio' | 'pdf' | null
          attachments.push({
            id: a.id,
            assetId: a.asset.id,
            url,
            proxyType: attachmentProxyType,
          })
        }
      }
    }

    const mentions: AssetUserInfo[] = []
    const botMentionMatch = (c.message || '').match(/<@([^>]+)>/g)
    if (botMentionMatch) {
      const userIds = botMentionMatch.map((m: string) => m.replace('<@', '').replace('>', ''))
      const users = await this.prismaClient.user.findMany({
        where: { id: { in: userIds } },
      })
      for (const u of users) {
        mentions.push({
          id: u.id,
          name: u.name,
          image: await getAvatarUrl(u.image),
        })
      }
    }

    const creator: AssetUserInfo = { id: '', name: '' }
    if (c.sessionId) {
      creator.id = c.creatorId || ''
      creator.name = c.creator?.name || 'Ai Bot'
      creator.image = await getAvatarUrl(c.creator?.image)
    } else if (c.creator) {
      creator.id = c.creator.id
      creator.name = c.creator.name
      creator.image = await getAvatarUrl(c.creator.image)
    }

    const completionLastChangedBy: AssetUserInfo | null = c.completionLastChangedBy
      ? {
          id: c.completionLastChangedBy.id,
          name: c.completionLastChangedBy.name,
          image: await getAvatarUrl(c.completionLastChangedBy.image),
        }
      : null

    const reactionsMap = new Map<
      string,
      {
        count: number
        requestingUserReacted: boolean
        creatorNames: string[]
        firstCreatedAt: Date
      }
    >()

    if ('reactions' in c && c.reactions) {
      for (const reaction of c.reactions) {
        let entry = reactionsMap.get(reaction.code)
        if (!entry) {
          entry = {
            count: 0,
            requestingUserReacted: false,
            creatorNames: [],
            firstCreatedAt: reaction.createdAt,
          }
          reactionsMap.set(reaction.code, entry)
        }
        entry.count++
        if (requestingUserId && reaction.userId === requestingUserId) {
          entry.requestingUserReacted = true
        } else {
          const userName = reaction.user?.name || 'User'
          if (!entry.creatorNames.includes(userName)) {
            entry.creatorNames.push(userName)
          }
        }
      }
    }

    const reactionCounts: CommentReactionCount[] = Array.from(reactionsMap.entries())
      .sort((a, b) => a[1].firstCreatedAt.getTime() - b[1].firstCreatedAt.getTime())
      .map(([code, data]) => ({
        code,
        count: data.count,
        requestingUserReacted: data.requestingUserReacted,
        creatorNames: data.creatorNames,
      }))

    return {
      id: c.id,
      assetId: c.assetId,
      message: c.message,
      annotations: c.annotation,
      second: c.second,
      creator,
      replies,
      attachments,
      mentions,
      createdAt: c.createdAt.toISOString(),
      updatedAt: c.updatedAt.toISOString(),
      sessionId: c.sessionId,
      isCompleted: c.isCompleted,
      isInternal: c.isInternal,
      completionLastChangedBy,
      reactionCounts,
    }
  }

  async getAgentsMd(assetId: string): Promise<string | null> {
    const asset = await this.prismaClient.asset.findUnique({
      where: { id: assetId },
      select: { type: true },
    })
    if (!asset) throw new Error('Asset not found')
    if (asset.type !== AssetType.folder && asset.type !== AssetType.root) {
      throw new Error('AGENTS.md can only be stored on folders')
    }
    const record = await this.prismaClient.assetAgentMd.findUnique({
      where: { assetId },
      select: { content: true },
    })
    return record?.content ?? null
  }

  async updateAgentsMd(assetId: string, content: string): Promise<{ content: string }> {
    const asset = await this.prismaClient.asset.findUnique({
      where: { id: assetId },
      select: { id: true, type: true },
    })
    if (!asset) throw new Error('Asset not found')
    if (asset.type !== AssetType.folder && asset.type !== AssetType.root) {
      throw new Error('AGENTS.md can only be stored on folders')
    }
    const trimmed = content.trim()
    if (trimmed.length === 0) {
      await this.prismaClient.assetAgentMd.deleteMany({
        where: { assetId },
      })
      return { content: '' }
    }
    const record = await this.prismaClient.assetAgentMd.upsert({
      where: { assetId },
      create: { assetId, content },
      update: { content },
      select: { content: true },
    })
    return { content: record.content }
  }

  async getNestedAgentsMd(assetId: string): Promise<Array<{ path: string; content: string }>> {
    let currentId: string | null = assetId
    const nodes: Array<{
      id: string
      name: string
      type: AssetType
      parentId: string | null
    }> = []

    while (currentId) {
      const node: {
        id: string
        name: string
        type: AssetType
        parentId: string | null
      } | null = await this.prismaClient.asset.findUnique({
        where: { id: currentId },
        select: { id: true, name: true, type: true, parentId: true },
      })
      if (!node) break
      nodes.unshift(node)
      currentId = node.parentId
    }

    if (nodes.length === 0) return []

    const agentMds = await this.prismaClient.assetAgentMd.findMany({
      where: { assetId: { in: nodes.map((n) => n.id) } },
      select: { assetId: true, content: true },
    })
    const agentMdMap = new Map(agentMds.map((m) => [m.assetId, m.content]))

    const results: Array<{ path: string; content: string }> = []
    let currentFolderPath = ''

    for (let i = 0; i < nodes.length; i++) {
      const node = nodes[i]
      let virtualPath: string

      if (node.type === AssetType.root || i === 0) {
        currentFolderPath = ''
        virtualPath = '/AGENTS.md'
      } else {
        currentFolderPath = currentFolderPath
          ? `${currentFolderPath}/${node.name}`
          : `/${node.name}`
        virtualPath = `${currentFolderPath}/AGENTS.md`
      }

      const content = agentMdMap.get(node.id)
      if (content && content.trim().length > 0) {
        results.push({
          path: virtualPath,
          content: content.trim(),
        })
      }
    }

    return results
  }

  /**
   * Record a file view by user in project.
   * If the asset is a child file in a version stack, resolves to the version stack.
   * Enforces a maximum cap of 100 recent file items per (userId, projectId).
   */
  async recordRecentView(userId: string, projectId: string, assetId: string): Promise<void> {
    const asset = await this.prismaClient.asset.findFirst({
      where: { id: assetId, projectId },
      select: {
        id: true,
        type: true,
        parentId: true,
        isDeleted: true,
        target: { select: { type: true, projectId: true, isDeleted: true } },
      },
    })

    if (!asset || asset.isDeleted) return

    const isFileAsset =
      asset.type === AssetType.file ||
      asset.type === AssetType.version_stack ||
      (asset.type === AssetType.symlink &&
        asset.target !== null &&
        (asset.target.type === AssetType.file || asset.target.type === AssetType.version_stack) &&
        asset.target.projectId === projectId &&
        !asset.target.isDeleted)
    if (!isFileAsset) return

    let targetAssetId = asset.id

    // If it's a file inside a version stack, record the version stack instead
    if (asset.type === AssetType.file && asset.parentId) {
      const parent = await this.prismaClient.asset.findFirst({
        where: { id: asset.parentId, projectId, type: AssetType.version_stack, isDeleted: false },
        select: { id: true },
      })
      if (parent) {
        targetAssetId = parent.id
      }
    }

    const now = new Date()

    // Upsert into recent_file_items
    await this.prismaClient.recentFileItem.upsert({
      where: {
        userIdProjectIdAssetId: {
          userId,
          projectId,
          assetId: targetAssetId,
        },
      },
      update: {
        viewedAt: now,
      },
      create: {
        userId,
        projectId,
        assetId: targetAssetId,
        viewedAt: now,
      },
    })

    // Prune if more than 100 items for this (userId, projectId)
    const count = await this.prismaClient.recentFileItem.count({
      where: { userId, projectId },
    })

    if (count > 100) {
      const itemsToKeep = await this.prismaClient.recentFileItem.findMany({
        where: { userId, projectId },
        orderBy: [{ viewedAt: 'desc' }, { id: 'desc' }],
        take: 100,
        select: { id: true },
      })
      const keepIds = itemsToKeep.map((item) => item.id)

      await this.prismaClient.recentFileItem.deleteMany({
        where: {
          userId,
          projectId,
          id: { notIn: keepIds },
        },
      })
    }
  }

  /**
   * List recent files for user in project, paginated up to 100 total items.
   */
  async listRecents(
    userId: string,
    projectId: string,
    req: ListRecentsRequest,
  ): Promise<PaginatedData<AssetInfo[]>> {
    const where = {
      userId,
      projectId,
      asset: {
        isDeleted: false,
        projectId,
      },
    }

    return paginateQuery(
      async (skip, take) => {
        if (skip >= 100) return []
        const effectiveTake = Math.min(take, 100 - skip)
        if (effectiveTake <= 0) return []

        const recents = await this.prismaClient.recentFileItem.findMany({
          where,
          orderBy: [{ viewedAt: 'desc' }, { id: 'desc' }],
          skip,
          take: effectiveTake,
          include: {
            asset: {
              include: assetInclude,
            },
          },
        })

        const assets = recents.map((r) => r.asset).filter((a): a is AssetWithIncludes => !!a)

        return await this.toAssetInfos(assets)
      },
      async () => {
        const total = await this.prismaClient.recentFileItem.count({ where })
        return Math.min(total, 100)
      },
      req,
    )
  }

  private async getHlsPlaylistInfo(params: {
    assetId: string
    watermarkConfigId?: string | null
    codec?: 'hevc'
  }): Promise<PrismaJson.HlsInfo> {
    const targetAssetId = await this.resolveLatestVersionId(params.assetId)
    let media: PrismaJson.MediaInfo | null
    if (params.watermarkConfigId) {
      const wf = await this.prismaClient.watermarkFile.findUnique({
        where: {
          // eslint-disable-next-line @typescript-eslint/naming-convention
          assetId_watermarkConfigId: {
            assetId: targetAssetId,
            watermarkConfigId: params.watermarkConfigId,
          },
        },
      })
      media = wf?.media ?? null
    } else {
      const asset = await this.prismaClient.asset.findUnique({
        where: { id: targetAssetId },
      })
      if (!asset) throw new HTTPException(404, { message: 'Asset not found' })
      media = asset.media
    }

    let info = media?.hls
    if (params.codec === 'hevc' && info?.codec !== 'hevc') {
      info = media?.hevcHls
    }
    if (!media?.isHls || !info?.key) {
      throw new HTTPException(404, { message: 'HLS playlist not found' })
    }
    return info
  }

  async getHlsMasterPlaylist(params: {
    assetId: string
    watermarkConfigId?: string | null
    codec?: 'hevc'
    renditions?: string[]
  }): Promise<string> {
    const bucket = process.env.S3_BUCKET || 'shumai'
    const info = await this.getHlsPlaylistInfo(params)
    const obj = await s3Service.getObject(bucket, info.key)
    let playlist = obj.buffer.toString('utf-8')
    if (info.codec === 'hevc' && params.renditions) {
      const selected = new Set(params.renditions)
      if (!info.resolutions.some(({ resolution }) => resolution && selected.has(resolution))) {
        throw new HTTPException(404, { message: 'HLS renditions not found' })
      }
      playlist = playlist.replace(
        /^#EXT-X-STREAM-INF:[^\r\n]*\r?\n(\d+p)\/index\.m3u8(?:\r?\n|$)/gm,
        (variant, resolution: string) => (selected.has(resolution) ? variant : ''),
      )
    }
    return params.codec === 'hevc'
      ? playlist.replace(/^(\d+p\/index\.m3u8)$/gm, '$1?codec=hevc')
      : playlist
  }

  async getHlsVariantPlaylist(params: {
    assetId: string
    resolution: string
    watermarkConfigId?: string | null
    codec?: 'hevc'
  }): Promise<string> {
    const bucket = process.env.S3_BUCKET || 'shumai'
    if (!/^\d+p$/.test(params.resolution)) {
      throw new HTTPException(400, { message: 'Invalid resolution format' })
    }

    const info = await this.getHlsPlaylistInfo(params)
    const matchedRes = info.resolutions?.find((r) => r.resolution === params.resolution)
    const variantKey =
      matchedRes?.key ||
      path.posix.join(path.posix.dirname(info.key), params.resolution, 'index.m3u8')

    const obj = await s3Service.getObject(bucket, variantKey)
    const rawM3u8 = obj.buffer.toString('utf-8')
    const s3Prefix = path.posix.dirname(variantKey)

    // Native players request playlists without the Web UI's headers. With local storage, segments
    // are always relative to the playlist, so they load from whichever address served it.
    return await withRelativeStorageUrls(() =>
      rewriteM3u8WithPresignedUrls(rawM3u8, s3Prefix, bucket),
    )
  }
}

export const assetService = new AssetService()
