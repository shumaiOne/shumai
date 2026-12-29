import { describe, it, expect, beforeEach, vi } from 'vitest'
import { prisma } from '@shumai/db'
import { setupTestDbHooks } from '@shumai/db/test'
import { shareService } from './share'
import { assetService } from '@shumai/core/src/asset/asset'
import { projectService } from '@shumai/core/src/project/project'
import { AssetType } from '@shumai/db'
import { s3Service } from '@shumai/core/src/s3/s3'
import { watermarkService } from '@shumai/core/src/watermark/watermark'
import { timingSafeEqual } from 'node:crypto'

vi.mock('node:crypto', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:crypto')>()
  return { ...actual, timingSafeEqual: vi.fn(actual.timingSafeEqual) }
})

vi.mock('@shumai/core/src/s3/s3', () => ({
  s3Service: {
    presign: vi.fn(),
  },
}))

describe('ShareService', () => {
  setupTestDbHooks()

  beforeEach(() => {
    vi.mocked(s3Service.presign).mockResolvedValue('http://s3/mock-avatar')
  })

  let teamId: string
  let projectId: string
  let userId: string

  beforeEach(async () => {
    const user = await prisma.user.create({
      data: { name: 'Test User', email: `test-${Date.now()}@example.com` },
    })
    userId = user.id

    const team = await prisma.team.create({ data: { name: 'Test Team' } })
    teamId = team.id

    await prisma.teamMember.create({
      data: { teamId, userId, role: 'owner' },
    })

    const project = await projectService.createProject(
      { id: userId },
      {
        name: 'Test Project',
        teamId,
      },
    )
    projectId = project.id
  })

  it('uses the explicit site for new and existing links without storing the host', async () => {
    try {
      vi.stubEnv('SITE_URL', '  https://review.example.com/team/// ')
      const share = await shareService.createShareLink(projectId, { name: 'Review' })
      expect(share.publicUrl).toBe(`https://review.example.com/team/share/${share.id}`)

      vi.stubEnv('SITE_URL', 'http://localhost:3011')
      const expected = `http://localhost:3011/share/${share.id}`
      const updated = await shareService.updateShareLink(share.id, { name: 'Updated' })
      expect(updated.publicUrl).toBe(expected)
      expect((await shareService.getShareLink(share.id)).publicUrl).toBe(expected)
      const list = await shareService.listProjectShareLinks({ projectId })
      expect(list.data).toContainEqual(
        expect.objectContaining({ id: share.id, publicUrl: expected }),
      )
    } finally {
      vi.unstubAllEnvs()
    }
  })

  it.each([
    { name: 'unset', site: undefined },
    { name: 'blank', site: '   ' },
    { name: 'invalid', site: 'invalid' },
    { name: 'non-web scheme', site: 'javascript:alert(1)' },
    { name: 'credentials', site: 'https://user:password@example.com' },
    { name: 'query', site: 'https://example.com/?key=value' },
    { name: 'fragment', site: 'https://example.com/#fragment' },
  ])('leaves the share address to the browser for a $name site', async ({ site }) => {
    try {
      vi.stubEnv('SITE_URL', site)
      vi.stubEnv('BETTER_AUTH_URL', 'https://auth.example.com')
      vi.stubEnv('APP_URL', 'https://legacy.example.com')
      vi.stubEnv('EMAIL_LINK_BASE_URL', 'https://team.example.com')
      const share = await shareService.createShareLink(projectId, { name: 'Review' })
      expect(share.publicUrl).toBeUndefined()
    } finally {
      vi.unstubAllEnvs()
    }
  })

  it('creates a share link and its root folder', async () => {
    const shareLink = await shareService.createShareLink(projectId, {
      name: 'Public Share',
    })

    expect(shareLink.name).toBe('Public Share')
    expect(shareLink.allowDownload).toBe(true)
    expect(shareLink.latestVersionOnly).toBe(false)
    expect(shareLink.rootFolderId).toBeDefined()

    const asset = await prisma.asset.findUnique({
      where: { id: shareLink.rootFolderId },
    })
    expect(asset?.type).toBe(AssetType.share)
    expect(asset?.projectId).toBe(projectId)
  })

  it('creates a share link with allowDownload disabled', async () => {
    const shareLink = await shareService.createShareLink(projectId, {
      name: 'No Download Share',
      allowDownload: false,
    })

    expect(shareLink.allowDownload).toBe(false)

    const fetched = await shareService.getShareLink(shareLink.id)
    expect(fetched.allowDownload).toBe(false)
  })

  it('adds multiple assets to share and handles duplicates', async () => {
    // Create real assets
    const file1 = await prisma.asset.create({
      data: {
        name: 'file1.txt',
        type: AssetType.file,
        status: 'processed',
        projectId,
      },
    })
    const file2 = await prisma.asset.create({
      data: {
        name: 'file2.txt',
        type: AssetType.file,
        status: 'processed',
        projectId,
      },
    })

    const shareLink = await shareService.createShareLink(projectId, {
      name: 'Batch Share',
    })

    // Add first asset
    const count1 = await shareService.addAssetToShare(shareLink.id, {
      assetIds: [file1.id],
    })
    expect(count1).toBe(1)

    // Add both assets (one is duplicate)
    const count2 = await shareService.addAssetToShare(shareLink.id, {
      assetIds: [file1.id, file2.id, file2.id],
    })
    expect(count2).toBe(1) // Only file2 added

    // Add both again (all duplicates)
    const count3 = await shareService.addAssetToShare(shareLink.id, {
      assetIds: [file1.id, file2.id],
    })
    expect(count3).toBe(0)

    // List children of the share root folder
    const children = await assetService.listChildren({
      assetId: shareLink.rootFolderId,
      assetType: 'file',
    })

    expect(children.data).toHaveLength(2)
  })

  it.each([
    { batch: 'only foreign assets', includeLocalAsset: false },
    { batch: 'local and foreign assets', includeLocalAsset: true },
  ])('rejects a batch with $batch before changing the share', async ({ includeLocalAsset }) => {
    const otherProject = await prisma.project.create({
      data: { name: 'Other Project', teamId },
    })
    const localAsset = await prisma.asset.create({
      data: { name: 'Local Folder', type: AssetType.folder, status: 'processed', projectId },
    })
    const foreignAsset = await prisma.asset.create({
      data: {
        name: 'Other Folder',
        type: AssetType.folder,
        status: 'processed',
        projectId: otherProject.id,
      },
    })
    const shareLink = await shareService.createShareLink(projectId, { name: 'Project Share' })
    const watermarkConfig = await prisma.watermarkConfig.create({
      data: { hash: 'project-share-watermark', config: { blocks: [] } },
    })
    await prisma.shareLink.update({
      where: { id: shareLink.id },
      data: { watermarkConfigId: watermarkConfig.id, watermarkStatus: 'ready' },
    })
    const enqueueWatermark = vi
      .spyOn(watermarkService, 'triggerWatermarkTranscodeForShareLink')
      .mockResolvedValue(0)

    try {
      const assetIds = includeLocalAsset ? [localAsset.id, foreignAsset.id] : [foreignAsset.id]
      await expect(shareService.addAssetToShare(shareLink.id, { assetIds })).rejects.toMatchObject({
        status: 400,
      })
      expect(await prisma.asset.count({ where: { parentId: shareLink.rootFolderId } })).toBe(0)
      expect(
        await prisma.asset.findUnique({ where: { id: shareLink.rootFolderId } }),
      ).toMatchObject({
        fileCount: 0,
      })
      expect(await prisma.shareLink.findUnique({ where: { id: shareLink.id } })).toMatchObject({
        watermarkStatus: 'ready',
      })
      expect(enqueueWatermark).not.toHaveBeenCalled()
    } finally {
      enqueueWatermark.mockRestore()
    }
  })

  it.each([true, false])(
    'validates nested symlink targets (same project: %s)',
    async (sameProject) => {
      const targetProject = sameProject
        ? projectId
        : (await prisma.project.create({ data: { name: 'Other Project', teamId } })).id
      const file = await prisma.asset.create({
        data: { name: 'File', type: AssetType.file, status: 'processed', projectId: targetProject },
      })
      const alias = await prisma.asset.create({
        data: {
          name: 'Alias',
          type: AssetType.symlink,
          status: 'processed',
          projectId,
          targetId: file.id,
        },
      })
      const nestedAlias = await prisma.asset.create({
        data: {
          name: 'Nested Alias',
          type: AssetType.symlink,
          status: 'processed',
          projectId,
          targetId: alias.id,
        },
      })
      const shareLink = await shareService.createShareLink(projectId, { name: 'Project Share' })
      const add = shareService.addAssetToShare(shareLink.id, { assetIds: [nestedAlias.id] })

      if (sameProject) {
        await expect(add).resolves.toBe(1)
      } else {
        await expect(add).rejects.toMatchObject({ status: 400 })
      }
    },
  )

  it('verifies public access correctly', async () => {
    const file = await prisma.asset.create({
      data: {
        name: 'data.png',
        type: AssetType.file,
        status: 'processed',
        projectId,
      },
    })

    const shareLink = await shareService.createShareLink(projectId, {
      name: 'Protected Share',
      password: 'secret-password',
    })

    await shareService.addAssetToShare(shareLink.id, {
      assetIds: [file.id],
    })

    const symlink = await prisma.asset.findFirst({
      where: { targetId: file.id, parentId: shareLink.rootFolderId },
    })
    expect(symlink).toBeDefined()

    // Test password check
    await expect(
      shareService.verifyPublicAccess(shareLink.id, symlink!.id, 'wrong'),
    ).rejects.toThrow('Invalid password')
    await expect(
      shareService.verifyPublicAccess(shareLink.id, symlink!.id, 'secret-password'),
    ).resolves.toBeDefined()

    // Test expiration
    await prisma.shareLink.update({
      where: { id: shareLink.id },
      data: { expireAt: new Date(Date.now() - 1000) },
    })
    await expect(
      shareService.verifyPublicAccess(shareLink.id, symlink!.id, 'secret-password'),
    ).rejects.toThrow('expired')
  })

  it('includes the saved password in share link settings', async () => {
    const created = await shareService.createShareLink(projectId, {
      name: 'Protected Share',
      password: 'secret-password',
    })
    expect(created.hasPassword).toBe(true)
    expect(created.password).toBe('secret-password')

    const fetched = await shareService.getShareLink(created.id)
    expect(fetched.hasPassword).toBe(true)
    expect(fetched.password).toBe('secret-password')

    const updated = await shareService.updateShareLink(created.id, { password: 'other' })
    expect(updated.hasPassword).toBe(true)
    expect(updated.password).toBe('other')

    const list = await shareService.listProjectShareLinks({ projectId })
    expect(list.data).toContainEqual(expect.objectContaining({ id: created.id, password: 'other' }))

    const cleared = await shareService.updateShareLink(created.id, { password: null })
    expect(cleared.hasPassword).toBe(false)
    expect(cleared.password).toBeNull()
  })

  it('rejects missing or different-length share passwords', async () => {
    const shareLink = await shareService.createShareLink(projectId, {
      name: 'Protected Share',
      password: 'secret-password',
    })

    await expect(
      shareService.verifyPublicAccess(shareLink.id, shareLink.rootFolderId),
    ).rejects.toThrow('Invalid password')
    await expect(
      shareService.verifyPublicAccess(shareLink.id, shareLink.rootFolderId, ''),
    ).rejects.toThrow('Invalid password')
    await expect(
      shareService.verifyPublicAccess(shareLink.id, shareLink.rootFolderId, 'secret'),
    ).rejects.toThrow('Invalid password')
    await expect(
      shareService.verifyPublicAccess(
        shareLink.id,
        shareLink.rootFolderId,
        'secret-password-and-more',
      ),
    ).rejects.toThrow('Invalid password')
    await expect(
      shareService.verifyPublicAccess(shareLink.id, shareLink.rootFolderId, 'secret-password'),
    ).resolves.toBeDefined()
  })

  it('compares share passwords in constant time', async () => {
    const shareLink = await shareService.createShareLink(projectId, {
      name: 'Protected Share',
      password: 'secret-password',
    })

    await expect(
      shareService.verifyPublicAccess(shareLink.id, shareLink.rootFolderId, 'wrong'),
    ).rejects.toThrow('Invalid password')
    expect(timingSafeEqual).toHaveBeenCalled()
  })

  it('traces deep ancestors for public access', async () => {
    const shareLink = await shareService.createShareLink(projectId, {
      name: 'Deep Share',
    })

    const subfolder = await prisma.asset.create({
      data: {
        name: 'subfolder',
        type: AssetType.folder,
        status: 'processed',
        projectId,
        parentId: shareLink.rootFolderId,
      },
    })

    const deepFile = await prisma.asset.create({
      data: {
        name: 'deep.txt',
        type: AssetType.file,
        status: 'processed',
        projectId,
        parentId: subfolder.id,
      },
    })

    await expect(shareService.verifyPublicAccess(shareLink.id, deepFile.id)).resolves.toBeDefined()
  })

  it('verifies public access via symlink to a folder', async () => {
    // 1. Create a real folder with a file
    const realFolder = await prisma.asset.create({
      data: {
        name: 'Real Folder',
        type: AssetType.folder,
        status: 'processed',
        projectId,
      },
    })
    const realFile = await prisma.asset.create({
      data: {
        name: 'Real File',
        type: AssetType.file,
        status: 'processed',
        projectId,
        parentId: realFolder.id,
      },
    })

    // 2. Share the folder via symlink
    const shareLink = await shareService.createShareLink(projectId, { name: 'Folder Share' })
    await shareService.addAssetToShare(shareLink.id, { assetIds: [realFolder.id] })

    // 3. Verify access to the file inside the real folder (which is reached via the symlinked folder)
    await expect(shareService.verifyPublicAccess(shareLink.id, realFile.id)).resolves.toBeDefined()
  })

  it('fails public access for non-shared assets', async () => {
    const shareLink = await shareService.createShareLink(projectId, { name: 'Empty Share' })
    const privateFile = await prisma.asset.create({
      data: {
        name: 'private.txt',
        type: AssetType.file,
        status: 'processed',
        projectId,
      },
    })
    await expect(shareService.verifyPublicAccess(shareLink.id, privateFile.id)).rejects.toThrow(
      'Asset is not shared',
    )
  })

  it('updates a share link including fieldVisibility, viewMode, and defaultSortOrder', async () => {
    const shareLink = await shareService.createShareLink(projectId, { name: 'Old Name' })
    const updated = await shareService.updateShareLink(shareLink.id, {
      name: 'New Name',
      password: 'new-password',
      fieldVisibility: { field1: true, field2: false },
      viewMode: 'list',
      defaultSortOrder: 'name:desc',
    })

    expect(updated.name).toBe('New Name')
    expect(updated.hasPassword).toBe(true)
    expect(updated.fieldVisibility).toEqual({ field1: true, field2: false })
    expect(updated.viewMode).toBe('list')
    expect(updated.defaultSortOrder).toBe('name:desc')

    const rootAsset = await prisma.asset.findUnique({ where: { id: shareLink.rootFolderId } })
    expect(rootAsset?.name).toBe('New Name')
  })

  it('updates allowDownload on a share link', async () => {
    const shareLink = await shareService.createShareLink(projectId, { name: 'Toggle Share' })
    expect(shareLink.allowDownload).toBe(true)

    const disabled = await shareService.updateShareLink(shareLink.id, { allowDownload: false })
    expect(disabled.allowDownload).toBe(false)

    const reEnabled = await shareService.updateShareLink(shareLink.id, { allowDownload: true })
    expect(reEnabled.allowDownload).toBe(true)
  })

  it('deletes a share link', async () => {
    const shareLink = await shareService.createShareLink(projectId, { name: 'To Delete' })
    await shareService.deleteShareLink(shareLink.id)

    const link = await prisma.shareLink.findUnique({ where: { id: shareLink.id } })
    expect(link).toBeNull()

    const asset = await prisma.asset.findUnique({ where: { id: shareLink.rootFolderId } })
    expect(asset).toBeNull()
  })

  it('lists share links for a project', async () => {
    await shareService.createShareLink(projectId, { name: 'Share 1' })
    await shareService.createShareLink(projectId, { name: 'Share 2' })

    const list = await shareService.listProjectShareLinks({ projectId })
    expect(list.data).toHaveLength(2)
  })

  it('gets a single share link', async () => {
    const shareLink = await shareService.createShareLink(projectId, { name: 'Target' })
    const fetched = await shareService.getShareLink(shareLink.id)
    expect(fetched.name).toBe('Target')
  })

  it('removes an asset from share', async () => {
    const file = await prisma.asset.create({
      data: { name: 'f', type: AssetType.file, status: 'processed', projectId },
    })
    const shareLink = await shareService.createShareLink(projectId, { name: 'S' })
    await shareService.addAssetToShare(shareLink.id, { assetIds: [file.id] })

    const symlink = await prisma.asset.findFirst({ where: { targetId: file.id } })
    expect(symlink).toBeDefined()

    await shareService.removeAssetFromShare(shareLink.id, symlink!.id)
    const symlinkAfter = await prisma.asset.findUnique({ where: { id: symlink!.id } })
    expect(symlinkAfter).toBeNull()
  })

  it('resolves the creator avatar image to a presigned URL', async () => {
    const userWithAvatar = await prisma.user.create({
      data: {
        name: 'User With Avatar',
        email: `avatar-test-${Date.now()}@example.com`,
        image: 'avatars/user123.png',
      },
    })

    vi.mocked(s3Service.presign).mockResolvedValue('http://s3/avatars/user123-presigned.png')

    const shareLink = await shareService.createShareLink(
      projectId,
      { name: 'Avatar Share' },
      userWithAvatar.id,
    )

    expect(shareLink.creator).toBeDefined()
    expect(shareLink.creator?.image).toBe('http://s3/avatars/user123-presigned.png')

    const fetched = await shareService.getShareLink(shareLink.id)
    expect(fetched.creator?.image).toBe('http://s3/avatars/user123-presigned.png')

    const list = await shareService.listProjectShareLinks({ projectId })
    const item = list.data.find((l) => l.id === shareLink.id)
    expect(item?.creator?.image).toBe('http://s3/avatars/user123-presigned.png')
  })

  it('hides soft-deleted files from share link and restores them upon file restoration', async () => {
    const project = await prisma.project.findUniqueOrThrow({ where: { id: projectId } })
    const file = await prisma.asset.create({
      data: {
        name: 'shared-doc.pdf',
        type: AssetType.file,
        status: 'processed',
        projectId,
        parentId: project.rootFolderId,
      },
    })

    const shareLink = await shareService.createShareLink(projectId, {
      name: 'Doc Share',
    })

    await shareService.addAssetToShare(shareLink.id, {
      assetIds: [file.id],
    })

    // Verify initial state: 1 file in share link
    const initialChildren = await assetService.listChildren({
      assetId: shareLink.rootFolderId,
      assetType: 'file',
    })
    expect(initialChildren.data).toHaveLength(1)
    expect(initialChildren.data[0].name).toBe('shared-doc.pdf')

    const initialShareRoot = await prisma.asset.findUnique({
      where: { id: shareLink.rootFolderId },
    })
    expect(initialShareRoot?.fileCount).toBe(1)

    const symlink = await prisma.asset.findFirst({
      where: { targetId: file.id, parentId: shareLink.rootFolderId },
    })
    expect(symlink).toBeDefined()
    await expect(shareService.verifyPublicAccess(shareLink.id, file.id)).resolves.toBeDefined()
    await expect(shareService.verifyPublicAccess(shareLink.id, symlink!.id)).resolves.toBeDefined()

    // 1. Soft-delete the file (move to trash)
    await assetService.deleteAssets([file.id])

    // Verify: file should disappear from share link children
    const afterDeleteChildren = await assetService.listChildren({
      assetId: shareLink.rootFolderId,
      assetType: 'file',
    })
    expect(afterDeleteChildren.data).toHaveLength(0)

    // Verify: share root fileCount should be decremented to 0
    const afterDeleteShareRoot = await prisma.asset.findUnique({
      where: { id: shareLink.rootFolderId },
    })
    expect(afterDeleteShareRoot?.fileCount).toBe(0)

    // Verify: public access is rejected
    await expect(shareService.verifyPublicAccess(shareLink.id, file.id)).rejects.toThrow()
    await expect(shareService.verifyPublicAccess(shareLink.id, symlink!.id)).rejects.toThrow()

    // Verify: project's recently-deleted view does NOT list symlinks
    const recentlyDeleted = await assetService.listChildren({
      projectId,
      showDeleted: true,
      assetType: 'file',
    })
    expect(recentlyDeleted.data).toHaveLength(1)
    expect(recentlyDeleted.data[0].id).toBe(file.id)

    // 2. Restore the file from trash
    await assetService.restoreAssets([file.id])

    // Verify: file reappears in share link children
    const afterRestoreChildren = await assetService.listChildren({
      assetId: shareLink.rootFolderId,
      assetType: 'file',
    })
    expect(afterRestoreChildren.data).toHaveLength(1)
    expect(afterRestoreChildren.data[0].name).toBe('shared-doc.pdf')

    // Verify: share root fileCount is restored to 1
    const afterRestoreShareRoot = await prisma.asset.findUnique({
      where: { id: shareLink.rootFolderId },
    })
    expect(afterRestoreShareRoot?.fileCount).toBe(1)

    // Verify: public access works again
    await expect(shareService.verifyPublicAccess(shareLink.id, file.id)).resolves.toBeDefined()
    await expect(shareService.verifyPublicAccess(shareLink.id, symlink!.id)).resolves.toBeDefined()
  })

  it('hides soft-deleted folders from share link and restores them upon folder restoration', async () => {
    const project = await prisma.project.findUniqueOrThrow({ where: { id: projectId } })
    const folder = await prisma.asset.create({
      data: {
        name: 'Shared Folder',
        type: AssetType.folder,
        status: 'processed',
        projectId,
        parentId: project.rootFolderId,
      },
    })
    const childFile = await prisma.asset.create({
      data: {
        name: 'inner-file.txt',
        type: AssetType.file,
        status: 'processed',
        projectId,
        parentId: folder.id,
      },
    })

    const shareLink = await shareService.createShareLink(projectId, {
      name: 'Folder Share',
    })

    await shareService.addAssetToShare(shareLink.id, {
      assetIds: [folder.id],
    })

    // Initial check: folder is in share link
    const initialChildren = await assetService.listChildren({
      assetId: shareLink.rootFolderId,
      assetType: 'folder',
    })
    expect(initialChildren.data).toHaveLength(1)
    expect(initialChildren.data[0].name).toBe('Shared Folder')
    await expect(shareService.verifyPublicAccess(shareLink.id, childFile.id)).resolves.toBeDefined()

    // 1. Soft-delete the folder
    await assetService.deleteAssets([folder.id])

    // Verify: folder disappears from share link
    const afterDeleteChildren = await assetService.listChildren({
      assetId: shareLink.rootFolderId,
      assetType: 'folder',
    })
    expect(afterDeleteChildren.data).toHaveLength(0)

    // Verify: access to child file inside folder is rejected
    await expect(shareService.verifyPublicAccess(shareLink.id, childFile.id)).rejects.toThrow()

    // 2. Restore the folder
    await assetService.restoreAssets([folder.id])

    // Verify: folder reappears in share link
    const afterRestoreChildren = await assetService.listChildren({
      assetId: shareLink.rootFolderId,
      assetType: 'folder',
    })
    expect(afterRestoreChildren.data).toHaveLength(1)
    expect(afterRestoreChildren.data[0].name).toBe('Shared Folder')

    // Verify: access to child file inside folder is restored
    await expect(shareService.verifyPublicAccess(shareLink.id, childFile.id)).resolves.toBeDefined()
  })

  it('binds public access strictly to the requested shareId', async () => {
    const fileA = await prisma.asset.create({
      data: { name: 'fileA.txt', type: AssetType.file, status: 'processed', projectId },
    })
    const fileB = await prisma.asset.create({
      data: { name: 'fileB.txt', type: AssetType.file, status: 'processed', projectId },
    })

    const shareOpen = await shareService.createShareLink(projectId, { name: 'Open Share' })
    const shareProtected = await shareService.createShareLink(projectId, {
      name: 'Protected Share',
      password: 'password123',
    })

    await shareService.addAssetToShare(shareOpen.id, { assetIds: [fileA.id, fileB.id] })
    await shareService.addAssetToShare(shareProtected.id, { assetIds: [fileA.id] })

    // fileA in protected share requires password
    await expect(
      shareService.verifyPublicAccess(shareProtected.id, fileA.id, 'wrong'),
    ).rejects.toThrow('Invalid password')
    await expect(
      shareService.verifyPublicAccess(shareProtected.id, fileA.id, 'password123'),
    ).resolves.toBeDefined()

    // fileB is only in shareOpen, accessing it via shareProtected must fail even with password
    await expect(
      shareService.verifyPublicAccess(shareProtected.id, fileB.id, 'password123'),
    ).rejects.toThrow('Asset is not shared')

    // Disabled share must reject access even if file sits in another active share
    await prisma.shareLink.update({
      where: { id: shareProtected.id },
      data: { isDisabled: true },
    })
    await expect(
      shareService.verifyPublicAccess(shareProtected.id, fileA.id, 'password123'),
    ).rejects.toThrow('disabled')
  })
})
