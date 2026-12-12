import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest'
import { Hono, type Context, type Next } from 'hono'
import { HTTPException } from 'hono/http-exception'
import fileRoute from './file'
import { assetService } from '@shumai/core/src/asset/asset'
import { commentFrameService } from '@shumai/core/src/comment/comment-frame'
import { projectService } from '@shumai/core/src/project/project'
import { metadataService } from '@shumai/core/src/metadata/metadata'
import { notificationService } from '@shumai/core/src/notification/notification'
import { s3Service } from '@shumai/core/src/s3/s3'
import { transcodeService } from '@shumai/core'
import { authMiddleware } from './middleware/auth'
import { authzService, ResourceType, Permission } from '@shumai/core/src/authz/authz'
import {
  archiveAssetsOp,
  renameAssetOp,
  resolveCommentOp,
  restoreArchivedAssetsOp,
  runOperation,
  updateAssetMetadataOp,
} from '@shumai/core/src/operations'

vi.mock('fs', async (importOriginal) => {
  const actual = (await importOriginal()) as Record<string, unknown>
  const actualDefault = actual.default as Record<string, unknown>
  return {
    ...actual,
    default: {
      ...actualDefault,
      readFileSync: vi.fn().mockReturnValue(Buffer.from('transcoded content')),
      existsSync: vi.fn().mockReturnValue(true),
      unlinkSync: vi.fn().mockReturnValue(undefined),
    },
  }
})

vi.mock('@shumai/core/src/authz/authz', () => ({
  authzService: {
    hasPermission: vi.fn().mockResolvedValue(undefined),
  },
  Permission: {
    Read: 'Read',
    Edit: 'Edit',
    Admin: 'Admin',
  },
  ResourceType: {
    Asset: 'asset',
    Team: 'team',
    Project: 'project',
    Comment: 'comment',
  },
}))

import { auditLogService } from '@shumai/core/src/auditLog/auditLog'

vi.mock('@shumai/core/src/auditLog/auditLog', () => ({
  auditLogService: {
    logAction: vi.fn().mockResolvedValue({}),
  },
}))

vi.mock('./middleware/auth', () => ({
  authMiddleware: async (c: Context, next: Next) => {
    c.set('user', { id: 'user1', name: 'Test User' })
    await next()
  },
}))

vi.mock('@shumai/core/src/operations', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@shumai/core/src/operations')>()),
  runOperation: vi.fn(),
}))

describe('file api', () => {
  beforeEach(() => {
    vi.mocked(authzService.hasPermission).mockClear()

    vi.spyOn(assetService, 'getAsset').mockImplementation(vi.fn())
    vi.spyOn(assetService, 'listAssetsByIds').mockImplementation(vi.fn())
    vi.spyOn(assetService, 'getAssetContext').mockResolvedValue({ teamId: 'test-team' })
    vi.spyOn(assetService, 'updateAssetName').mockImplementation(vi.fn())
    vi.spyOn(assetService, 'deleteAssets').mockImplementation(vi.fn())
    vi.spyOn(assetService, 'createComment').mockImplementation(vi.fn())
    vi.spyOn(assetService, 'updateComment').mockImplementation(vi.fn())
    vi.spyOn(assetService, 'completeComment').mockImplementation(vi.fn())
    vi.spyOn(assetService, 'deleteComment').mockImplementation(vi.fn())
    vi.spyOn(assetService, 'addCommentReaction').mockImplementation(vi.fn())
    vi.spyOn(assetService, 'removeCommentReaction').mockImplementation(vi.fn())
    vi.spyOn(assetService, 'getComment').mockResolvedValue({
      id: 'comment1',
      assetId: 'file1',
    } as unknown as Awaited<ReturnType<typeof assetService.getComment>>)
    vi.spyOn(assetService, 'listComments').mockImplementation(vi.fn())
    vi.spyOn(assetService, 'listCommentTimeline').mockResolvedValue([])
    vi.spyOn(assetService, 'getCommentThread').mockImplementation(vi.fn())
    vi.spyOn(assetService, 'listAllComments').mockImplementation(vi.fn())
    vi.spyOn(assetService, 'getProjectNameForAsset').mockResolvedValue('Demo Project')
    vi.spyOn(assetService, 'exportComments').mockImplementation(vi.fn())
    vi.spyOn(commentFrameService, 'extractFrame').mockImplementation(vi.fn())
    vi.spyOn(assetService, 'restoreAssets').mockImplementation(vi.fn())
    vi.spyOn(metadataService, 'updateAssetMetadata').mockImplementation(vi.fn())
    vi.spyOn(notificationService, 'create').mockImplementation(vi.fn())
    vi.spyOn(s3Service, 'putObject').mockImplementation(vi.fn())
    vi.spyOn(transcodeService, 'transcodeImage').mockResolvedValue(undefined)
    vi.mocked(authzService.hasPermission).mockResolvedValue(undefined)
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('GET /files/:fileId', async () => {
    vi.mocked(assetService.getAsset).mockResolvedValue({
      id: 'test-id',
      name: 'test-file',
      sizeByte: 10,
      fileCount: 1,
      type: 'file',
      status: 'active',
      proxyType: 'image',
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    })

    const app = new Hono().use('*', authMiddleware).route('/', fileRoute)
    const res = await app.request('/files/test-id')

    expect(res.status).toBe(200)
    const json = await res.json()
    expect(json.name).toBe('test-file')

    expect(authzService.hasPermission).toHaveBeenCalledWith({
      user: { id: 'user1', name: 'Test User' },
      permission: Permission.Read,
      type: ResourceType.Asset,
      id: 'test-id',
    })
  })

  describe('POST /files/batch', () => {
    it('returns empty array when ids is empty', async () => {
      const app = new Hono().use('*', authMiddleware).route('/', fileRoute)
      const res = await app.request('/files/batch', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ids: [] }),
      })

      expect(res.status).toBe(200)
      const json = await res.json()
      expect(json).toEqual([])
      expect(assetService.listAssetsByIds).not.toHaveBeenCalled()
    })

    it('returns asset list for accessible IDs', async () => {
      const assets = [
        {
          type: 'file',
          sizeByte: 0,
          fileCount: 0,
          createdAt: new Date(0).toISOString(),
          updatedAt: new Date(0).toISOString(),
          id: 'f1',
          name: 'file-1.mp4',
          status: 'processing',
        },
        {
          type: 'file',
          sizeByte: 0,
          fileCount: 0,
          createdAt: new Date(0).toISOString(),
          updatedAt: new Date(0).toISOString(),
          id: 'f2',
          name: 'file-2.mp4',
          status: 'processed',
        },
      ]
      vi.mocked(assetService.listAssetsByIds, { partial: true }).mockResolvedValue(assets)

      const app = new Hono().use('*', authMiddleware).route('/', fileRoute)
      const res = await app.request('/files/batch', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ids: ['f1', 'f2'] }),
      })

      expect(res.status).toBe(200)
      const json = await res.json()
      expect(json).toEqual(assets)
      expect(assetService.listAssetsByIds).toHaveBeenCalledWith(['f1', 'f2'])
    })

    it('gracefully omits unauthorized or missing assets without failing the batch', async () => {
      vi.mocked(authzService.hasPermission).mockImplementation(async (req) => {
        if (req.id === 'unauthorized-id') {
          throw new HTTPException(403, { message: 'Permission denied' })
        }
      })
      const accessibleAssets = [
        {
          type: 'file',
          sizeByte: 0,
          fileCount: 0,
          createdAt: new Date(0).toISOString(),
          updatedAt: new Date(0).toISOString(),
          id: 'f1',
          name: 'file-1.mp4',
          status: 'processing',
        },
      ]
      vi.mocked(assetService.listAssetsByIds, { partial: true }).mockResolvedValue(accessibleAssets)

      const app = new Hono().use('*', authMiddleware).route('/', fileRoute)
      const res = await app.request('/files/batch', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ids: ['f1', 'unauthorized-id'] }),
      })

      expect(res.status).toBe(200)
      const json = await res.json()
      expect(json).toEqual(accessibleAssets)
      expect(assetService.listAssetsByIds).toHaveBeenCalledWith(['f1'])
    })

    it('rejects with 400 when more than 100 IDs are requested', async () => {
      const tooManyIds = Array.from({ length: 101 }, (_, i) => `id-${i}`)
      const app = new Hono().use('*', authMiddleware).route('/', fileRoute)
      const res = await app.request('/files/batch', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ids: tooManyIds }),
      })

      expect(res.status).toBe(400)
    })
  })

  it('PUT /files/:fileId runs rename_asset', async () => {
    const summary = { id: 'test-id', name: 'new-name', type: 'file', size: 10, projectId: 'p1' }
    vi.mocked(runOperation).mockResolvedValue(summary)

    const app = new Hono().use('*', authMiddleware).route('/', fileRoute)
    const res = await app.request('/files/test-id', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'new-name' }),
    })

    expect(res.status).toBe(200)
    expect(await res.json()).toEqual(summary)
    expect(runOperation).toHaveBeenCalledWith(
      renameAssetOp,
      { userId: 'user1', via: 'api' },
      { assetId: 'test-id', name: 'new-name' },
    )
  })

  it('DELETE /files', async () => {
    vi.mocked(assetService.deleteAssets).mockResolvedValue(undefined)

    const app = new Hono().use('*', authMiddleware).route('/', fileRoute)
    const res = await app.request('/files', {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ids: ['test-id'] }),
    })

    expect(res.status).toBe(204)

    expect(authzService.hasPermission).toHaveBeenCalledWith({
      user: { id: 'user1', name: 'Test User' },
      permission: Permission.Edit,
      type: ResourceType.Asset,
      id: 'test-id',
    })
    expect(assetService.deleteAssets).toHaveBeenCalledWith(['test-id'])
    expect(auditLogService.logAction).toHaveBeenCalledWith({
      action: 'file_delete',
      teamId: 'test-team',
      userId: 'user1',
      projectId: undefined,
      itemId: 'test-id',
    })
  })

  it('POST /files/restore', async () => {
    vi.mocked(assetService.restoreAssets).mockResolvedValue(undefined)

    const app = new Hono().use('*', authMiddleware).route('/', fileRoute)
    const res = await app.request('/files/restore', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ids: ['test-id'] }),
    })

    expect(res.status).toBe(204)

    expect(authzService.hasPermission).toHaveBeenCalledWith({
      user: { id: 'user1', name: 'Test User' },
      permission: Permission.Edit,
      type: ResourceType.Asset,
      id: 'test-id',
    })
    expect(assetService.restoreAssets).toHaveBeenCalledWith(['test-id'])
  })

  it('POST /files/:fileId/comments', async () => {
    vi.mocked(assetService.createComment).mockResolvedValue({
      id: 'comment-id',
      assetId: 'file-id',
      message: 'hello',
      annotations: null,
      second: null,
      creator: { id: 'user-id', name: 'Test User' },
      replies: [],
      attachments: [],
      mentions: [],
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      sessionId: null,
      isCompleted: false,
      isInternal: false,
      completionLastChangedBy: null,
      reactionCounts: [],
    })

    // Mock assetService.getAsset to return teamId for notification
    vi.mocked(assetService.getAsset, { partial: true }).mockResolvedValue({
      id: 'test-id',
      projectId: 'test-project',
    })

    const app = new Hono().use('*', authMiddleware).route('/', fileRoute)
    const res = await app.request('/files/test-id/comments', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ message: 'hello', attachmentIds: [] }),
    })

    expect(res.status).toBe(201)
    const json = await res.json()
    expect(json.message).toBe('hello')

    expect(auditLogService.logAction).toHaveBeenCalledWith({
      action: 'comment_create',
      teamId: 'test-team',
      userId: 'user1',
      projectId: undefined,
      itemId: 'comment-id',
    })

    expect(authzService.hasPermission).toHaveBeenCalledWith({
      user: { id: 'user1', name: 'Test User' },
      permission: Permission.Read,
      type: ResourceType.Asset,
      id: 'test-id',
    })

    expect(notificationService.create).toHaveBeenCalledWith({
      type: 'comment_created',
      teamId: 'test-team',
      creatorId: 'user1',
      assetId: 'test-id',
      commentMessage: 'hello',
    })
  })

  it('POST /files/:fileId/comments - reply_created targets parent comment creator', async () => {
    vi.mocked(assetService.createComment).mockResolvedValue({
      id: 'comment-id',
      assetId: 'file-id',
      message: 'hello reply',
      annotations: null,
      second: null,
      creator: { id: 'user-id', name: 'Test User' },
      replies: [],
      attachments: [],
      mentions: [],
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      sessionId: null,
      isCompleted: false,
      isInternal: false,
      completionLastChangedBy: null,
      reactionCounts: [],
    })

    // Mock assetService.getAsset to return teamId for notification
    vi.mocked(assetService.getAsset, { partial: true }).mockResolvedValue({
      id: 'test-id',
      projectId: 'test-project',
    })

    vi.mocked(assetService.getComment, { partial: true }).mockResolvedValue({
      id: 'parent-comment-id',
      creator: { id: 'parent-comment-creator-id', name: 'Parent' },
    })

    const app = new Hono().use('*', authMiddleware).route('/', fileRoute)
    const res = await app.request('/files/test-id/comments', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        message: 'hello reply',
        replyToId: 'parent-comment-id',
        attachmentIds: [],
      }),
    })

    expect(res.status).toBe(201)
    const json = await res.json()
    expect(json.message).toBe('hello reply')

    expect(notificationService.create).toHaveBeenCalledWith({
      type: 'reply_created',
      teamId: 'test-team',
      creatorId: 'user1',
      assetId: 'test-id',
      userId: 'parent-comment-creator-id',
      commentMessage: 'hello reply',
    })
  })

  it('GET /files/:fileId/comments', async () => {
    vi.mocked(assetService.listComments).mockResolvedValue({
      data: [
        {
          id: 'comment-id',
          assetId: 'file-id',
          message: 'hello',
          annotations: null,
          second: null,
          creator: { id: 'user-id', name: 'Test User' },
          replies: [],
          attachments: [],
          mentions: [],
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
          sessionId: null,
          isCompleted: false,
          isInternal: false,
          completionLastChangedBy: null,
          reactionCounts: [],
        },
      ],
      pageInfo: { cursor: 'cursor', total: 1 },
    })

    const app = new Hono().use('*', authMiddleware).route('/', fileRoute)
    const res = await app.request('/files/test-id/comments')

    expect(res.status).toBe(200)
    const json = await res.json()
    expect(json.data).toHaveLength(1)
    expect(json.data[0].message).toBe('hello')

    expect(authzService.hasPermission).toHaveBeenCalledWith({
      user: { id: 'user1', name: 'Test User' },
      permission: Permission.Read,
      type: ResourceType.Asset,
      id: 'test-id',
    })
    expect(assetService.listComments).toHaveBeenCalledWith('test-id', expect.anything(), 'user1')
  })

  it('validates comment sort and forwards it together with pagination', async () => {
    vi.mocked(assetService.listComments).mockResolvedValue({ data: [], pageInfo: {} })
    const app = new Hono().use('*', authMiddleware).route('/', fileRoute)
    expect((await app.request('/files/file1/comments?sort=alpha')).status).toBe(400)
    expect(assetService.listComments).not.toHaveBeenCalled()
    const response = await app.request('/files/file1/comments?sort=timecode&first=2&after=cursor')
    expect(response.status).toBe(200)
    expect(assetService.listComments).toHaveBeenCalledWith(
      'file1',
      { sort: 'timecode', first: 2, after: 'cursor' },
      'user1',
    )
  })

  it('returns the asset timeline and a requested thread after checking read permission', async () => {
    const marker = {
      id: 'comment1',
      threadId: 'comment1',
      second: 0,
      creator: { id: 'user1', name: 'Test User' },
      preview: 'Ready to review',
    }
    vi.mocked(assetService.listCommentTimeline).mockResolvedValue([marker])
    const thread = await assetService.getComment('comment1')
    vi.mocked(assetService.getCommentThread).mockResolvedValue(thread)
    const app = new Hono().use('*', authMiddleware).route('/', fileRoute)
    const timelineResponse = await app.request('/files/file1/comments/timeline')
    const threadResponse = await app.request('/files/file1/comments/threads/comment1')
    expect(timelineResponse.status).toBe(200)
    expect(threadResponse.status).toBe(200)
    expect(await timelineResponse.json()).toEqual([marker])
    expect(await threadResponse.json()).toEqual(thread)
    expect(assetService.listCommentTimeline).toHaveBeenCalledWith('file1')
    expect(assetService.getCommentThread).toHaveBeenCalledWith('file1', 'comment1', 'user1')
    expect(authzService.hasPermission).toHaveBeenCalledTimes(2)
    expect(authzService.hasPermission).toHaveBeenCalledWith(
      expect.objectContaining({
        permission: Permission.Read,
        type: ResourceType.Asset,
        id: 'file1',
      }),
    )
  })

  it.each(['timeline', 'threads/comment1'])(
    'denies access to comments/%s before reading data',
    async (path) => {
      vi.mocked(authzService.hasPermission).mockRejectedValueOnce(new HTTPException(403))
      const app = new Hono().use('*', authMiddleware).route('/', fileRoute)
      expect((await app.request(`/files/file1/comments/${path}`)).status).toBe(403)
      expect(assetService.listCommentTimeline).not.toHaveBeenCalled()
      expect(assetService.getCommentThread).not.toHaveBeenCalled()
    },
  )

  it('POST /files/:fileId/comments/export - success', async () => {
    vi.mocked(assetService.exportComments).mockResolvedValue({
      content: 'TITLE: test\n001 ...',
      filename: 'test-video_comments.edl',
      mimeType: 'application/edl',
    })

    const app = new Hono().use('*', authMiddleware).route('/', fileRoute)
    const res = await app.request('/files/test-id/comments/export', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ format: 'resolve-edl' }),
    })

    expect(res.status).toBe(200)
    expect(res.headers.get('Content-Disposition')).toBe(
      'attachment; filename="test-video_comments.edl"; filename*=UTF-8\'\'test-video_comments.edl',
    )
    expect(res.headers.get('Content-Type')).toBe('application/edl')
    const body = await res.text()
    expect(body).toBe('TITLE: test\n001 ...')

    expect(authzService.hasPermission).toHaveBeenCalledWith({
      user: { id: 'user1', name: 'Test User' },
      permission: Permission.Read,
      type: ResourceType.Asset,
      id: 'test-id',
    })

    expect(assetService.exportComments).toHaveBeenCalledWith('test-id', 'resolve-edl', {
      timeZone: undefined,
    })
  })

  it('POST /files/:fileId/comments/export - handles CJK filename in Content-Disposition', async () => {
    vi.mocked(assetService.exportComments).mockResolvedValue({
      content: 'TITLE: 中文视频\n001 ...',
      filename: '宣传片_2026_resolve.edl',
      mimeType: 'text/plain; charset=utf-8',
    })

    const app = new Hono().use('*', authMiddleware).route('/', fileRoute)
    const res = await app.request('/files/test-id/comments/export', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ format: 'resolve-edl' }),
    })

    expect(res.status).toBe(200)
    expect(res.headers.get('Content-Disposition')).toBe(
      `attachment; filename*=UTF-8''${encodeURIComponent('宣传片_2026_resolve.edl')}`,
    )
  })

  it('POST /files/:fileId/comments/export - with timezone in body', async () => {
    vi.mocked(assetService.exportComments).mockResolvedValue({
      content: '{}',
      filename: 'test.fiojson',
      mimeType: 'application/json',
    })

    const app = new Hono().use('*', authMiddleware).route('/', fileRoute)
    const res = await app.request('/files/test-id/comments/export', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        format: 'fcp-fiojson',
        timeZone: 'America/New_York',
      }),
    })

    expect(res.status).toBe(200)
    expect(assetService.exportComments).toHaveBeenCalledWith('test-id', 'fcp-fiojson', {
      timeZone: 'America/New_York',
    })
  })

  it('POST /files/:fileId/comments/export - 400 on missing or invalid format', async () => {
    const app = new Hono().use('*', authMiddleware).route('/', fileRoute)

    const resMissing = await app.request('/files/test-id/comments/export', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    })
    expect(resMissing.status).toBe(400)

    const resInvalid = await app.request('/files/test-id/comments/export', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ format: 'invalid-format' }),
    })
    expect(resInvalid.status).toBe(400)

    const resInvalidTz = await app.request('/files/test-id/comments/export', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        format: 'resolve-edl',
        timeZone: 'Invalid/Fake_Zone',
      }),
    })
    expect(resInvalidTz.status).toBe(400)
  })

  it('POST /comments/:commentId/complete runs resolve_comment and returns the comment', async () => {
    vi.mocked(runOperation).mockResolvedValue({ commentId: 'comment-id', resolved: true })
    vi.mocked(assetService.getComment).mockResolvedValue({
      id: 'comment-id',
      assetId: 'file-id',
      message: 'hello',
      annotations: null,
      second: null,
      creator: { id: 'user-id', name: 'Test User' },
      replies: [],
      attachments: [],
      mentions: [],
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      sessionId: null,
      isCompleted: true,
      isInternal: false,
      completionLastChangedBy: { id: 'user1', name: 'Test User' },
      reactionCounts: [],
    })

    const app = new Hono().use('*', authMiddleware).route('/', fileRoute)
    const res = await app.request('/comments/comment-id/complete', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ isCompleted: true }),
    })

    expect(res.status).toBe(200)
    const json = await res.json()
    expect(json.isCompleted).toBe(true)
    expect(json.completionLastChangedBy.id).toBe('user1')

    expect(runOperation).toHaveBeenCalledWith(
      resolveCommentOp,
      { userId: 'user1', via: 'api' },
      { commentId: 'comment-id', reopen: false },
    )
    expect(assetService.getComment).toHaveBeenCalledWith('comment-id', 'user1')
  })

  it('POST /files/:fileId/comments forwards isInternal', async () => {
    vi.mocked(assetService.createComment).mockResolvedValue({
      id: 'comment-internal-id',
      assetId: 'test-id',
      message: 'internal note',
      annotations: null,
      second: null,
      creator: { id: 'user1', name: 'Test User' },
      replies: [],
      attachments: [],
      mentions: [],
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      sessionId: null,
      isCompleted: false,
      isInternal: true,
      completionLastChangedBy: null,
      reactionCounts: [],
    })

    const app = new Hono().use('*', authMiddleware).route('/', fileRoute)
    const res = await app.request('/files/test-id/comments', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ message: 'internal note', attachmentIds: [], isInternal: true }),
    })

    expect(res.status).toBe(201)
    const json = await res.json()
    expect(json.isInternal).toBe(true)
    expect(assetService.createComment).toHaveBeenCalledWith(
      expect.objectContaining({
        assetId: 'test-id',
        userId: 'user1',
        message: 'internal note',
        isInternal: true,
      }),
      expect.anything(),
    )
  })

  it('PATCH /comments/:commentId updates comment and logs comment_update audit entry', async () => {
    vi.mocked(assetService.updateComment).mockResolvedValue({
      id: 'comment-id',
      assetId: 'file-id',
      message: 'edited text',
      annotations: null,
      second: null,
      creator: { id: 'user1', name: 'Test User' },
      replies: [],
      attachments: [],
      mentions: [],
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      sessionId: null,
      isCompleted: false,
      isInternal: true,
      completionLastChangedBy: null,
      reactionCounts: [],
    })
    vi.mocked(assetService.getAssetContext).mockResolvedValue({
      teamId: 'test-team',
      projectId: 'proj-1',
    })

    const app = new Hono().use('*', authMiddleware).route('/', fileRoute)
    const res = await app.request('/comments/comment-id', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        message: 'edited text',
        isInternal: true,
        second: null,
        attachmentIds: ['att-1'],
      }),
    })

    expect(res.status).toBe(200)
    const json = await res.json()
    expect(json.message).toBe('edited text')
    expect(json.isInternal).toBe(true)
    expect(authzService.hasPermission).toHaveBeenCalledWith({
      user: { id: 'user1', name: 'Test User' },
      permission: Permission.Read,
      type: ResourceType.Comment,
      id: 'comment-id',
    })
    expect(assetService.updateComment).toHaveBeenCalledWith({
      commentId: 'comment-id',
      userId: 'user1',
      message: 'edited text',
      isInternal: true,
      second: null,
      attachmentIds: ['att-1'],
    })
    expect(auditLogService.logAction).toHaveBeenCalledWith({
      action: 'comment_update',
      teamId: 'test-team',
      userId: 'user1',
      projectId: 'proj-1',
      itemId: 'comment-id',
    })
  })

  it('POST /comments/:commentId/complete reopens with isCompleted false', async () => {
    vi.mocked(runOperation).mockResolvedValue({ commentId: 'comment-id', resolved: false })
    vi.mocked(assetService.getComment, { partial: true }).mockResolvedValue({
      id: 'comment-id',
      isCompleted: false,
    })

    const app = new Hono().use('*', authMiddleware).route('/', fileRoute)
    await app.request('/comments/comment-id/complete', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ isCompleted: false }),
    })

    expect(runOperation).toHaveBeenCalledWith(
      resolveCommentOp,
      { userId: 'user1', via: 'api' },
      { commentId: 'comment-id', reopen: true },
    )
  })

  it('DELETE /comments/:commentId', async () => {
    vi.mocked(assetService.deleteComment).mockResolvedValue(undefined)

    const app = new Hono().use('*', authMiddleware).route('/', fileRoute)
    const res = await app.request('/comments/comment-id', {
      method: 'DELETE',
    })

    expect(res.status).toBe(200)
    const json = await res.json()
    expect(json.success).toBe(true)

    expect(authzService.hasPermission).toHaveBeenCalledWith({
      user: { id: 'user1', name: 'Test User' },
      permission: Permission.Read,
      type: ResourceType.Comment,
      id: 'comment-id',
    })
    expect(assetService.deleteComment).toHaveBeenCalledWith({
      commentId: 'comment-id',
      userId: 'user1',
    })
  })

  it('POST /comments/:commentId/reactions', async () => {
    vi.mocked(assetService.addCommentReaction).mockResolvedValue(undefined)

    const app = new Hono().use('*', authMiddleware).route('/', fileRoute)
    const res = await app.request('/comments/comment-id/reactions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ code: '👍' }),
    })

    expect(res.status).toBe(200)
    const json = await res.json()
    expect(json.success).toBe(true)

    expect(authzService.hasPermission).toHaveBeenCalledWith({
      user: { id: 'user1', name: 'Test User' },
      permission: Permission.Read,
      type: ResourceType.Comment,
      id: 'comment-id',
    })
    expect(assetService.addCommentReaction).toHaveBeenCalledWith('comment-id', 'user1', '👍')
  })

  it('DELETE /comments/:commentId/reactions', async () => {
    vi.mocked(assetService.removeCommentReaction).mockResolvedValue(undefined)

    const app = new Hono().use('*', authMiddleware).route('/', fileRoute)
    const res = await app.request('/comments/comment-id/reactions', {
      method: 'DELETE',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ code: '👍' }),
    })

    expect(res.status).toBe(200)
    const json = await res.json()
    expect(json.success).toBe(true)

    expect(authzService.hasPermission).toHaveBeenCalledWith({
      user: { id: 'user1', name: 'Test User' },
      permission: Permission.Read,
      type: ResourceType.Comment,
      id: 'comment-id',
    })
    expect(assetService.removeCommentReaction).toHaveBeenCalledWith('comment-id', 'user1', '👍')
  })

  it('POST /teams/:teamId/files - image with compression', async () => {
    vi.mocked(s3Service.putObject).mockResolvedValue(undefined)

    const formData = new FormData()
    const file = new File(['test content'], 'test.jpg', { type: 'image/jpeg' })
    formData.append('file', file)

    const app = new Hono().use('*', authMiddleware).route('/', fileRoute)
    const res = await app.request('/teams/test-team/files', {
      method: 'POST',
      body: formData,
    })

    expect(res.status).toBe(200)
    const json = await res.json()
    expect(json.key).toMatch(/^files\/.*\.webp$/)

    expect(authzService.hasPermission).toHaveBeenCalledWith({
      user: { id: 'user1', name: 'Test User' },
      permission: Permission.Read,
      type: ResourceType.Team,
      id: 'test-team',
    })
    expect(transcodeService.transcodeImage).toHaveBeenCalled()
    expect(s3Service.putObject).toHaveBeenCalledWith(
      expect.any(String),
      expect.stringMatching(/\.webp$/),
      expect.any(Buffer),
      expect.any(Number),
      'image/webp',
    )
  })

  it('POST /teams/:teamId/files - non-image without compression', async () => {
    vi.mocked(s3Service.putObject).mockResolvedValue(undefined)

    const formData = new FormData()
    const file = new File(['test content'], 'test.txt', { type: 'text/plain' })
    formData.append('file', file)

    const app = new Hono().use('*', authMiddleware).route('/', fileRoute)
    const res = await app.request('/teams/test-team/files', {
      method: 'POST',
      body: formData,
    })

    expect(res.status).toBe(200)
    const json = await res.json()
    expect(json.key).toMatch(/^files\/[A-Z0-9]+$/)

    expect(transcodeService.transcodeImage).not.toHaveBeenCalled()
    expect(s3Service.putObject).toHaveBeenCalledWith(
      expect.any(String),
      expect.not.stringMatching(/\.webp$/),
      expect.any(Buffer),
      expect.any(Number),
      expect.stringContaining('text/plain'),
    )
  })

  it('PATCH /files/:fileId/metadata runs update_asset_metadata', async () => {
    vi.mocked(runOperation).mockResolvedValue({ assetId: 'test-id', updatedKeys: ['status'] })

    const app = new Hono().use('*', authMiddleware).route('/', fileRoute)
    const res = await app.request('/files/test-id/metadata', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify([
        { key: 'status', value: 'approved' },
        { key: 'rating', value: 4 },
      ]),
    })

    expect(res.status).toBe(200)
    expect(runOperation).toHaveBeenCalledWith(
      updateAssetMetadataOp,
      { userId: 'user1', via: 'api' },
      { assetId: 'test-id', values: { status: 'approved', rating: 4 } },
    )
  })

  it('PATCH /files/:fileId/metadata does nothing for an empty list', async () => {
    vi.mocked(runOperation).mockClear()
    const app = new Hono().use('*', authMiddleware).route('/', fileRoute)
    const res = await app.request('/files/test-id/metadata', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify([]),
    })

    expect(res.status).toBe(200)
    expect(runOperation).not.toHaveBeenCalled()
  })

  it('PATCH /files/:fileId/metadata rejects readonly fields with 422', async () => {
    vi.mocked(runOperation).mockRejectedValue(
      new HTTPException(422, { message: 'Field some-key is read-only' }),
    )

    const app = new Hono().use('*', authMiddleware).route('/', fileRoute)
    const res = await app.request('/files/test-id/metadata', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify([{ key: 'some-key', value: 'approved' }]),
    })

    expect(res.status).toBe(422)
    const body = await res.json()
    expect(body.error).toContain('Field some-key is read-only')
  })

  it('PATCH /files/:fileId/order', async () => {
    vi.spyOn(assetService, 'updateAssetOrder').mockResolvedValue({
      id: 'test-id',
      name: 'test-file',
      sizeByte: 10,
      fileCount: 1,
      type: 'file',
      status: 'active',
      proxyType: 'image',
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    })

    const app = new Hono().use('*', authMiddleware).route('/', fileRoute)
    const res = await app.request('/files/test-id/order', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ beforeIndex: 'index-1' }),
    })

    expect(res.status).toBe(200)

    expect(authzService.hasPermission).toHaveBeenCalledWith({
      user: { id: 'user1', name: 'Test User' },
      permission: Permission.Edit,
      type: ResourceType.Asset,
      id: 'test-id',
    })

    expect(assetService.updateAssetOrder).toHaveBeenCalledWith('test-id', {
      beforeIndex: 'index-1',
    })
  })

  it('POST /files/download-links generates links if assets belong to the same project', async () => {
    const mockGetProjectIds = vi
      .spyOn(assetService, 'getProjectIds')
      .mockResolvedValue(['project-id-1'])

    const mockGetDownloadLinks = vi.spyOn(assetService, 'getDownloadLinks').mockResolvedValue({
      files: [
        { id: 'file1', name: 'file1.txt', url: 'http://link1' },
        { id: 'file2', name: 'file2.txt', url: 'http://link2' },
      ],
      skippedArchivedCount: 0,
    })

    const app = new Hono().use('*', authMiddleware).route('/', fileRoute)
    const res = await app.request('/files/download-links', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ids: ['asset1', 'asset2'] }),
    })

    expect(res.status).toBe(200)
    const json = await res.json()
    expect(json.files).toHaveLength(2)
    expect(json.files[0].name).toBe('file1.txt')

    expect(authzService.hasPermission).toHaveBeenCalledWith({
      user: { id: 'user1', name: 'Test User' },
      permission: Permission.Read,
      type: 'project',
      id: 'project-id-1',
    })

    expect(assetService.getDownloadLinks).toHaveBeenCalledWith(['asset1', 'asset2'])

    mockGetProjectIds.mockRestore()
    mockGetDownloadLinks.mockRestore()
  })

  it('POST /files/download-links rejects if assets belong to different projects', async () => {
    const mockGetProjectIds = vi
      .spyOn(assetService, 'getProjectIds')
      .mockResolvedValue(['project-id-1', 'project-id-2'])

    const app = new Hono().use('*', authMiddleware).route('/', fileRoute)
    const res = await app.request('/files/download-links', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ids: ['asset1', 'asset2'] }),
    })

    expect(res.status).toBe(400)
    const json = await res.json()
    expect(json.error).toBe('All selected items must belong to the same project')

    mockGetProjectIds.mockRestore()
  })

  describe('POST /files/storage-paths', () => {
    it('returns empty paths if ids are empty', async () => {
      const app = new Hono().use('*', authMiddleware).route('/', fileRoute)
      const res = await app.request('/files/storage-paths', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ids: [] }),
      })

      expect(res.status).toBe(200)
      const json = await res.json()
      expect(json).toEqual({ paths: [] })
    })

    it('rejects if assets belong to multiple projects', async () => {
      const mockGetProjectIds = vi
        .spyOn(assetService, 'getProjectIds')
        .mockResolvedValue(['proj-1', 'proj-2'])

      const app = new Hono().use('*', authMiddleware).route('/', fileRoute)
      const res = await app.request('/files/storage-paths', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ids: ['asset-1', 'asset-2'] }),
      })

      expect(res.status).toBe(400)
      const json = await res.json()
      expect(json.error).toBe('All selected items must belong to the same project')

      mockGetProjectIds.mockRestore()
    })

    it('denies access if user is not a team owner (admin)', async () => {
      const mockGetProjectIds = vi
        .spyOn(assetService, 'getProjectIds')
        .mockResolvedValue(['proj-1'])
      const mockGetProjectTeam = vi
        .spyOn(projectService, 'getProjectTeam')
        .mockResolvedValue('team-1')
      vi.mocked(authzService.hasPermission).mockRejectedValueOnce(
        new HTTPException(403, { message: 'Permission denied' }),
      )

      const app = new Hono().use('*', authMiddleware).route('/', fileRoute)
      const res = await app.request('/files/storage-paths', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ids: ['asset-1'] }),
      })

      expect(res.status).toBe(403)
      expect(authzService.hasPermission).toHaveBeenCalledWith({
        user: { id: 'user1', name: 'Test User' },
        permission: Permission.Admin,
        type: ResourceType.Team,
        id: 'team-1',
      })

      mockGetProjectIds.mockRestore()
      mockGetProjectTeam.mockRestore()
    })

    it('returns storage paths if user has team admin permission', async () => {
      const mockGetProjectIds = vi
        .spyOn(assetService, 'getProjectIds')
        .mockResolvedValue(['proj-1'])
      const mockGetProjectTeam = vi
        .spyOn(projectService, 'getProjectTeam')
        .mockResolvedValue('team-1')
      const mockGetStoragePaths = vi.spyOn(assetService, 'getStoragePaths').mockResolvedValue({
        paths: [
          {
            id: 'asset-1',
            name: 'clip.mp4',
            path: 's3://shumai/files/1/clip.mp4',
            backend: 's3',
            isArchived: false,
          },
        ],
      })

      const app = new Hono().use('*', authMiddleware).route('/', fileRoute)
      const res = await app.request('/files/storage-paths', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ids: ['asset-1'] }),
      })

      expect(res.status).toBe(200)
      const json = await res.json()
      expect(json.paths).toHaveLength(1)
      expect(json.paths[0].name).toBe('clip.mp4')
      expect(json.paths[0].path).toBe('s3://shumai/files/1/clip.mp4')

      expect(authzService.hasPermission).toHaveBeenCalledWith({
        user: { id: 'user1', name: 'Test User' },
        permission: Permission.Admin,
        type: ResourceType.Team,
        id: 'team-1',
      })
      expect(assetService.getStoragePaths).toHaveBeenCalledWith(['asset-1'])

      mockGetProjectIds.mockRestore()
      mockGetProjectTeam.mockRestore()
      mockGetStoragePaths.mockRestore()
    })

    it('rejects if more than 100 ids are provided', async () => {
      const app = new Hono().use('*', authMiddleware).route('/', fileRoute)
      const ids = Array.from({ length: 101 }, (_, i) => `asset-${i}`)
      const res = await app.request('/files/storage-paths', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ids }),
      })

      expect(res.status).toBe(400)
    })
  })

  describe('GET /files/:fileId/m3u8 routes', () => {
    it('returns master playlist with correct content-type', async () => {
      const mockMaster = vi
        .spyOn(assetService, 'getHlsMasterPlaylist')
        .mockResolvedValue('#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=4628000\n1080p/index.m3u8\n')

      const app = new Hono().use('*', authMiddleware).route('/', fileRoute)
      const res = await app.request('/files/asset-1/m3u8/master.m3u8')

      expect(res.status).toBe(200)
      expect(res.headers.get('content-type')).toContain('application/vnd.apple.mpegurl')
      const text = await res.text()
      expect(text).toContain('#EXTM3U')
      expect(text).toContain('1080p/index.m3u8')
      expect(mockMaster).toHaveBeenCalledWith({ assetId: 'asset-1' })
      expect(authzService.hasPermission).toHaveBeenCalledWith({
        user: { id: 'user1', name: 'Test User' },
        permission: Permission.Read,
        type: 'asset',
        id: 'asset-1',
      })
      mockMaster.mockRestore()
    })

    it('returns variant playlist with rewritten URLs', async () => {
      const mockVariant = vi
        .spyOn(assetService, 'getHlsVariantPlaylist')
        .mockResolvedValue(
          '#EXTM3U\n#EXT-X-MAP:URI="http://presigned/init.mp4"\nhttp://presigned/seg0.m4s\n',
        )

      const app = new Hono().use('*', authMiddleware).route('/', fileRoute)
      const res = await app.request('/files/asset-1/m3u8/1080p/index.m3u8')

      expect(res.status).toBe(200)
      expect(res.headers.get('content-type')).toContain('application/vnd.apple.mpegurl')
      const text = await res.text()
      expect(text).toContain('http://presigned/init.mp4')
      expect(mockVariant).toHaveBeenCalledWith({ assetId: 'asset-1', resolution: '1080p' })
      mockVariant.mockRestore()
    })
  })

  describe('POST /files/archive and POST /files/restore-archive routes', () => {
    const validUlid = '01ARZ3NDEKTSV4RRFFQ69G5FAV'

    it('archives assets via archiveAssetsOp', async () => {
      vi.mocked(runOperation).mockResolvedValueOnce({
        archivedAssetIds: [validUlid],
        taskIds: ['task-arch-1'],
        skippedCount: 0,
      })

      const app = new Hono().use('*', authMiddleware).route('/', fileRoute)
      const res = await app.request('/files/archive', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ids: [validUlid] }),
      })

      expect(res.status).toBe(200)
      const json = await res.json()
      expect(json).toEqual({
        archivedAssetIds: [validUlid],
        taskIds: ['task-arch-1'],
        skippedCount: 0,
      })
      expect(runOperation).toHaveBeenCalledWith(
        archiveAssetsOp,
        { userId: 'user1', via: 'api' },
        { assetIds: [validUlid] },
      )
    })

    it('restores archived assets via restoreArchivedAssetsOp', async () => {
      vi.mocked(runOperation).mockResolvedValueOnce({
        restoredAssetIds: [validUlid],
        taskIds: ['task-rest-1'],
        skippedCount: 0,
      })

      const app = new Hono().use('*', authMiddleware).route('/', fileRoute)
      const res = await app.request('/files/restore-archive', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ids: [validUlid] }),
      })

      expect(res.status).toBe(200)
      const json = await res.json()
      expect(json).toEqual({
        restoredAssetIds: [validUlid],
        taskIds: ['task-rest-1'],
        skippedCount: 0,
      })
      expect(runOperation).toHaveBeenCalledWith(
        restoreArchivedAssetsOp,
        { userId: 'user1', via: 'api' },
        { assetIds: [validUlid] },
      )
    })
  })

  describe('GET /files/:fileId/comments/print and /frame routes', () => {
    it('returns asset, top-down breadcrumbs, and all comments for printing', async () => {
      vi.mocked(assetService.getAsset).mockResolvedValue({
        id: 'file-1',
        name: 'demo.mp4',
        sizeByte: 100,
        fileCount: 1,
        type: 'file',
        status: 'active',
        proxyType: 'video',
        ancestorFolders: [
          { id: 'f2', name: 'Inner' },
          { id: 'f1', name: 'Outer' },
        ],
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      })
      vi.mocked(assetService.getProjectNameForAsset).mockResolvedValue('My Project')
      vi.mocked(assetService.listAllComments).mockResolvedValue([
        {
          id: 'c1',
          assetId: 'file-1',
          message: 'Looks great',
          annotations: null,
          second: 1.5,
          creator: { id: 'u1', name: 'Alice' },
          replies: [],
          attachments: [],
          mentions: [],
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
          sessionId: null,
          isCompleted: false,
          isInternal: false,
          completionLastChangedBy: null,
          reactionCounts: [],
        },
      ])

      const app = new Hono().use('*', authMiddleware).route('/', fileRoute)
      const res = await app.request('/files/file-1/comments/print')

      expect(res.status).toBe(200)
      const body = await res.json()
      expect(body.breadcrumbs).toEqual(['My Project', 'Outer', 'Inner'])
      expect(body.comments).toHaveLength(1)
      expect(body.asset.id).toBe('file-1')
      expect(authzService.hasPermission).toHaveBeenCalledWith({
        user: { id: 'user1', name: 'Test User' },
        permission: Permission.Read,
        type: ResourceType.Asset,
        id: 'file-1',
      })
    })

    it('streams extracted frame image with cache headers', async () => {
      const buf = Buffer.from('mock-webp-bytes')
      vi.mocked(commentFrameService.extractFrame).mockResolvedValue({
        buffer: buf,
        mimeType: 'image/webp',
      })

      const app = new Hono().use('*', authMiddleware).route('/', fileRoute)
      const res = await app.request('/files/file-1/comments/frame?second=2.5&width=400')

      expect(res.status).toBe(200)
      expect(res.headers.get('content-type')).toBe('image/webp')
      expect(res.headers.get('cache-control')).toBe('private, max-age=300')
      const arr = new Uint8Array(await res.arrayBuffer())
      expect(Buffer.from(arr).toString()).toBe('mock-webp-bytes')
      expect(commentFrameService.extractFrame).toHaveBeenCalledWith({
        assetId: 'file-1',
        second: 2.5,
        width: 400,
        signal: expect.any(AbortSignal),
      })
    })

    it('rejects invalid second query parameter with 400', async () => {
      const app = new Hono().use('*', authMiddleware).route('/', fileRoute)
      const res = await app.request('/files/file-1/comments/frame?second=-5')
      expect(res.status).toBe(400)
      expect(commentFrameService.extractFrame).not.toHaveBeenCalled()
    })
  })
})
