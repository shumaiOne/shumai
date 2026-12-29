import { createHash, timingSafeEqual } from 'node:crypto'
import { HTTPException } from 'hono/http-exception'
import { prisma } from '@shumai/db'
import { AssetType, Prisma } from '@shumai/db'
import {
  ShareLinkInfo,
  CreateShareLinkRequest,
  UpdateShareLinkRequest,
  ListShareLinksRequest,
  AddAssetToShareRequest,
  WatermarkConfigSpec,
} from '@shumai/dtos'
import { PaginatedData, paginateQuery } from '@shumai/core/src/pagination'
import { getPublicShareUrl } from '../site-url'
import { getAvatarUrl } from '@shumai/core/src/user/avatar'
import { hiddenVersionEntries } from '../asset/version-visibility'
import { watermarkService } from '@shumai/core/src/watermark/watermark'
import {
  ShareLinkNotFoundError,
  ShareLinkDisabledError,
  ShareLinkExpiredError,
  ShareLinkPasswordInvalidError,
} from './errors'

/**
 * Compares a provided share password with the stored one in constant time.
 * Both values are hashed first so the comparison does not depend on their lengths.
 */
function sharePasswordMatches(stored: string, provided: string | undefined): boolean {
  if (provided === undefined) return false
  const a = createHash('sha256').update(stored).digest()
  const b = createHash('sha256').update(provided).digest()
  return timingSafeEqual(a, b)
}

export class ShareService {
  async createShareLink(
    projectId: string,
    req: CreateShareLinkRequest,
    creatorId?: string,
  ): Promise<ShareLinkInfo> {
    let project = await prisma.project.findUnique({
      where: { id: projectId },
      include: { shareRoot: true },
    })

    if (!project) throw new Error('Project not found')

    // Lazy create share root if missing (for existing projects)
    if (!project.shareRootId) {
      const shareRootFolder = await prisma.asset.create({
        data: {
          name: 'share_root',
          type: AssetType.share_root,
          status: 'processed',
          projectId: projectId,
        },
      })
      project = await prisma.project.update({
        where: { id: projectId },
        data: { shareRootId: shareRootFolder.id },
        include: { shareRoot: true },
      })
    }

    return await prisma.$transaction(async (tx) => {
      const shareFolder = await tx.asset.create({
        data: {
          name: req.name,
          type: AssetType.share,
          status: 'processed',
          projectId: projectId,
          parentId: project.shareRootId,
        },
      })

      const shareLink = await tx.shareLink.create({
        data: {
          name: req.name,
          expireAt: req.expireAt ? new Date(req.expireAt) : null,
          password: req.password,
          isDisabled: req.isDisabled ?? false,
          allowDownload: req.allowDownload ?? true,
          latestVersionOnly: req.latestVersionOnly,
          defaultSortOrder: req.defaultSortOrder,
          viewMode: req.viewMode,
          projectId: projectId,
          rootFolderId: shareFolder.id,
          creatorId,
        },
        include: { creator: true },
      })

      return await this.toShareLinkInfo(shareLink)
    })
  }

  async updateShareLink(shareLinkId: string, req: UpdateShareLinkRequest): Promise<ShareLinkInfo> {
    const shareLink = await prisma.shareLink.findUnique({
      where: { id: shareLinkId },
    })
    if (!shareLink) throw new Error('Share link not found')

    const updated = await prisma.shareLink.update({
      where: { id: shareLinkId },
      data: {
        name: req.name,
        expireAt:
          req.expireAt !== undefined ? (req.expireAt ? new Date(req.expireAt) : null) : undefined,
        password: req.password,
        isDisabled: req.isDisabled,
        allowDownload: req.allowDownload,
        latestVersionOnly: req.latestVersionOnly,
        defaultSortOrder: req.defaultSortOrder,
        viewMode: req.viewMode,
        fieldVisibility: (req.fieldVisibility as PrismaJson.ShareLinkFieldVisibility) ?? undefined,
      },
      include: { creator: true },
    })

    if (req.name) {
      await prisma.asset.update({
        where: { id: shareLink.rootFolderId },
        data: { name: req.name },
      })
    }

    return await this.toShareLinkInfo(updated)
  }

  async deleteShareLink(shareLinkId: string): Promise<void> {
    const shareLink = await prisma.shareLink.findUnique({
      where: { id: shareLinkId },
    })
    if (!shareLink) throw new Error('Share link not found')

    await prisma.$transaction(async (tx) => {
      await tx.shareLink.delete({ where: { id: shareLinkId } })
      // Delete the root folder asset, which should cascade to symlinks if set up correctly
      // But Asset relation in prisma might not cascade delete children unless configured.
      // Actually, targetId has onDelete: Cascade, but parentId doesn't necessarily.
      // Let's manually delete the asset tree or ensure it's handled.
      await tx.asset.delete({ where: { id: shareLink.rootFolderId } })
    })
  }

  async listProjectShareLinks(req: ListShareLinksRequest): Promise<PaginatedData<ShareLinkInfo[]>> {
    const where: Prisma.ShareLinkWhereInput = {
      projectId: req.projectId,
    }

    return paginateQuery(
      async (skip, take) => {
        const links = await prisma.shareLink.findMany({
          where,
          include: { creator: true },
          skip,
          take,
          orderBy: { createdAt: 'desc' },
        })
        return await Promise.all(links.map((l) => this.toShareLinkInfo(l)))
      },
      () => prisma.shareLink.count({ where }),
      req,
    )
  }

  async getShareLink(
    shareLinkId: string,
    client: Prisma.TransactionClient | typeof prisma = prisma,
  ): Promise<ShareLinkInfo> {
    const shareLink = await client.shareLink.findUnique({
      where: { id: shareLinkId },
      include: { creator: true },
    })
    if (!shareLink) throw new ShareLinkNotFoundError('Share link not found')
    return await this.toShareLinkInfo(shareLink, client)
  }

  async addAssetToShare(shareLinkId: string, req: AddAssetToShareRequest): Promise<number> {
    const { count, watermarkConfigId } = await prisma.$transaction(async (tx) => {
      const shareLink = await tx.shareLink.findUnique({ where: { id: shareLinkId } })
      if (!shareLink) throw new Error('Share link not found')

      const assets = await this.loadShareAssets(tx, shareLink.projectId, req.assetIds)
      const { count } = await tx.asset.createMany({
        data: assets.map((asset) => ({
          name: asset.name,
          type: AssetType.symlink,
          status: 'processed',
          projectId: shareLink.projectId,
          parentId: shareLink.rootFolderId,
          targetId: asset.id,
        })),
        skipDuplicates: true,
      })
      if (count > 0) {
        await tx.asset.update({
          where: { id: shareLink.rootFolderId },
          data: { fileCount: { increment: count } },
        })
      }
      return { count, watermarkConfigId: shareLink.watermarkConfigId }
    })

    if (count > 0 && watermarkConfigId) {
      await prisma.shareLink.update({
        where: { id: shareLinkId },
        data: { watermarkStatus: 'processing' },
      })
      await watermarkService.triggerWatermarkTranscodeForShareLink(shareLinkId, watermarkConfigId)
    }

    return count
  }

  async removeAssetFromShare(shareLinkId: string, assetId: string): Promise<void> {
    // Here assetId is the id of the symlink asset
    const symlink = await prisma.asset.findUnique({
      where: { id: assetId },
    })
    if (!symlink || symlink.type !== AssetType.symlink) {
      throw new Error('Symlink not found')
    }

    const shareLink = await prisma.shareLink.findUnique({
      where: { id: shareLinkId },
    })
    if (!shareLink || symlink.parentId !== shareLink.rootFolderId) {
      throw new Error('Asset does not belong to this share link')
    }

    await prisma.$transaction(async (tx) => {
      await tx.asset.delete({ where: { id: assetId } })
      await tx.asset.update({
        where: { id: shareLink.rootFolderId },
        data: { fileCount: { decrement: 1 } },
      })
    })
  }

  async verifyPublicAccess(
    shareLinkId: string,
    assetId: string | undefined,
    providedPassword?: string,
    access: 'read' | 'listChildren' = 'read',
  ): Promise<Prisma.ShareLinkGetPayload<true>> {
    const shareLink = await prisma.shareLink.findUnique({
      where: { id: shareLinkId },
    })

    if (!shareLink) {
      throw new ShareLinkNotFoundError('Share link not found')
    }

    if (shareLink.isDisabled) {
      throw new ShareLinkDisabledError('Share link is disabled')
    }

    if (shareLink.expireAt && shareLink.expireAt < new Date()) {
      throw new ShareLinkExpiredError('Share link has expired')
    }

    if (shareLink.password && !sharePasswordMatches(shareLink.password, providedPassword)) {
      throw new ShareLinkPasswordInvalidError('Invalid password for share link')
    }

    const targetId = assetId ?? shareLink.rootFolderId

    const versionFilter = shareLink.latestVersionOnly
      ? Prisma.sql`AND NOT EXISTS (${hiddenVersionEntries({ assetId: targetId, listChildren: access === 'listChildren' })})`
      : Prisma.empty

    const rows = await prisma.$queryRaw<{ id: string }[]>`
      WITH RECURSIVE 
      -- Trace ancestors in the real asset tree
      real_ancestors AS (
        SELECT id, parent_id, type::text, target_id FROM assets WHERE id = ${targetId} AND is_deleted = false ${versionFilter}
        UNION ALL
        SELECT a.id, a.parent_id, a.type::text, a.target_id FROM assets a
        INNER JOIN real_ancestors ra ON ra.parent_id = a.id
        WHERE a.is_deleted = false
      ),
      -- Find all symlinks pointing to any of these real ancestors
      found_symlinks AS (
        SELECT s.id, s.parent_id, s.type::text FROM assets s
        INNER JOIN real_ancestors ra ON s.target_id = ra.id
        WHERE s.type = 'symlink' AND s.is_deleted = false
      ),
      -- Combine: start with either real ancestors, or symlinks that lead to them
      search_starts AS (
        SELECT id, parent_id, type FROM real_ancestors
        UNION
        SELECT id, parent_id, type FROM found_symlinks
      ),
      -- Trace UP from these search starts to find the ultimate 'share' root
      share_trace AS (
        SELECT id, parent_id, type FROM search_starts
        UNION ALL
        SELECT a.id, a.parent_id, a.type::text FROM assets a
        INNER JOIN share_trace st ON st.parent_id = a.id
        WHERE a.is_deleted = false
      )
      SELECT id FROM share_trace WHERE id = ${shareLink.rootFolderId} LIMIT 1;
    `

    if (rows.length === 0) {
      throw new ShareLinkNotFoundError('Asset is not shared')
    }

    return shareLink
  }

  private async loadShareAssets(
    tx: Prisma.TransactionClient,
    projectId: string,
    assetIds: string[],
  ) {
    const loadProjectAssets = async (ids: Set<string>) => {
      const assets = await tx.asset.findMany({
        where: { id: { in: [...ids] }, projectId },
        select: { id: true, name: true, type: true, targetId: true },
      })
      const assetsById = new Map(assets.map((asset) => [asset.id, asset]))
      return Array.from(ids, (id) => {
        const asset = assetsById.get(id)
        if (!asset) {
          throw new HTTPException(400, {
            message: 'Share links can only include assets from their own project',
          })
        }
        return asset
      })
    }

    const assets = await loadProjectAssets(new Set(assetIds))
    const checkedIds = new Set(assets.map((asset) => asset.id))
    let assetsToCheck = assets

    while (assetsToCheck.length > 0) {
      const targetIds = new Set<string>()
      for (const asset of assetsToCheck) {
        if (asset.type === AssetType.symlink && asset.targetId && !checkedIds.has(asset.targetId)) {
          targetIds.add(asset.targetId)
        }
      }
      if (targetIds.size === 0) break

      assetsToCheck = await loadProjectAssets(targetIds)
      for (const target of assetsToCheck) checkedIds.add(target.id)
    }

    return assets
  }

  private async toShareLinkInfo(
    l: Prisma.ShareLinkGetPayload<{ include: { creator: true } }>,
    client: Prisma.TransactionClient | typeof prisma = prisma,
  ): Promise<ShareLinkInfo> {
    const isExpired = l.expireAt ? new Date(l.expireAt) < new Date() : false
    const avatarUrl = l.creator ? await getAvatarUrl(l.creator.image) : undefined
    let watermarkConfig: Prisma.WatermarkConfigGetPayload<Record<string, never>> | null = null
    if (l.watermarkConfigId) {
      watermarkConfig = await client.watermarkConfig.findUnique({
        where: { id: l.watermarkConfigId },
      })
    }
    return {
      id: l.id,
      publicUrl: getPublicShareUrl(l.id),
      name: l.name,
      expireAt: l.expireAt?.toISOString(),
      isDisabled: l.isDisabled,
      allowDownload: l.allowDownload,
      latestVersionOnly: l.latestVersionOnly,
      hasPassword: !!l.password,
      password: l.password,
      defaultSortOrder: l.defaultSortOrder ?? undefined,
      viewMode: l.viewMode ?? undefined,
      fieldVisibility: l.fieldVisibility as Record<string, boolean> | undefined,
      rootFolderId: l.rootFolderId,
      projectId: l.projectId,
      isExpired,
      views: l.views,
      lastViewedAt: l.lastViewedAt?.toISOString() ?? null,
      watermarkConfigId: l.watermarkConfigId,
      watermarkStatus: l.watermarkStatus || 'disabled',
      watermarkConfig: watermarkConfig
        ? {
            id: watermarkConfig.id,
            config: await watermarkService.enrichWatermarkConfigWithPresignedUrls(
              watermarkConfig.config as WatermarkConfigSpec,
            ),
            hash: watermarkConfig.hash,
          }
        : null,
      createdAt: l.createdAt.toISOString(),
      updatedAt: l.updatedAt.toISOString(),
      creator: l.creator ? { id: l.creator.id, name: l.creator.name, image: avatarUrl } : null,
    }
  }
}

export const shareService = new ShareService()
