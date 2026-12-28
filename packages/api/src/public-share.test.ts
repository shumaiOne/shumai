import { Hono } from 'hono'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { prisma } from '@shumai/db'
import { mediaFixture, setupTestDbHooks } from '@shumai/db/test'
import { assetService } from '@shumai/core/src/asset/asset'
import { watermarkService } from '@shumai/core/src/watermark/watermark'
import { shareService } from '@shumai/core/src/share/share'
import { s3Service } from '@shumai/core/src/s3/s3'
import publicShare from './public-share'

const session = vi.hoisted(() => vi.fn())
vi.mock('@shumai/core/src/auth/auth', () => ({ auth: { api: { getSession: session } } }))
vi.mock('@shumai/core/src/notification/notification', () => ({
  notificationService: { create: vi.fn() },
}))

const app = new Hono().route('/api', publicShare)
const post = (body: object) => ({
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(body),
})

async function createStackShare(latestVersionOnly = true) {
  const project = await prisma.project.create({
    data: { name: 'Review', team: { create: { name: 'Studio' } } },
  })
  const user = await prisma.user.create({ data: { name: 'Reviewer', email: 'review@example.org' } })
  session.mockResolvedValue({ user })
  vi.spyOn(s3Service, 'presign').mockImplementation(
    async (_bucket, key) => `https://storage.test/${key}`,
  )
  const share = await shareService.createShareLink(project.id, {
    name: 'Review',
    latestVersionOnly,
  })
  const stack = await prisma.asset.create({
    data: { type: 'version_stack', projectId: project.id, status: 'processed' },
  })
  const version = (name: string, sortIndex: string) =>
    prisma.asset.create({
      data: {
        project: { connect: { id: project.id } },
        type: 'file',
        parent: { connect: { id: stack.id } },
        name,
        sortIndex,
        status: 'processed',
        storageKey: { create: { key: `files/${name}/clip.mp4` } },
        media: mediaFixture({
          proxyType: 'video',
          isHls: true,
          hls: { key: `files/${name}/master.m3u8`, resolutions: [] },
        }),
      },
    })
  const old = await version('draft', 'b')
  const latest = await version('final', 'a')
  await shareService.addAssetToShare(share.id, { assetIds: [stack.id, old.id] })
  const link = (targetId: string) =>
    prisma.asset.findFirstOrThrow({ where: { parentId: share.rootFolderId, targetId } })
  const { id: alias } = await link(stack.id)
  const { id: oldAlias } = await link(old.id)
  const request = (path: string, init?: RequestInit) =>
    app.request(`/api/shares/${share.id}${path}`, init)
  return { request, share, alias, oldAlias, stack: stack.id, old: old.id, latest: latest.id }
}

describe('Public share version visibility', () => {
  setupTestDbHooks()
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('only serves a reused original on unwatermarked shares and hides it on archive', async () => {
    const { request, alias, latest, share } = await createStackShare()
    const key = 'files/final/clip.mp4'
    await prisma.asset.update({
      where: { id: latest },
      data: {
        mediaType: 'video/mp4',
        media: mediaFixture({
          proxyType: 'video',
          videoTranscodes: [{ key, width: 1280, height: 720 }],
          videoPreview: { key: 'files/final/preview.mp4' },
          isHls: true,
          hls: { key: 'files/final/master.m3u8', resolutions: [] },
        }),
      },
    })
    await prisma.shareLink.update({ where: { id: share.id }, data: { allowDownload: false } })
    const read = async () => (await request(`/files/${alias}`)).json()
    const originalUrl = `https://storage.test/${key}`
    expect(await read()).toMatchObject({ media: { videoTranscodes: [{ url: originalUrl }] } })
    expect((await request(`/files/${alias}/download-url`, post({ key }))).status).toBe(403)
    const config = await prisma.watermarkConfig.create({
      data: { hash: 'reuse', config: { blocks: [] } },
    })
    await prisma.shareLink.update({
      where: { id: share.id },
      data: { watermarkConfigId: config.id },
    })
    const watermarks = vi.spyOn(watermarkService, 'getCompletedWatermarkMediaMap')
    watermarks.mockResolvedValue(new Map())
    for (const status of ['archived', 'restoring', 'processed'] as const) {
      await prisma.asset.update({ where: { id: latest }, data: { status } })
      const pending = await read()
      expect(pending.media).toMatchObject({ videoTranscodes: [], isHls: false })
      expect(pending.media.hls).toBeUndefined()
      expect(pending.media.videoPreview).toBeUndefined()
      expect(JSON.stringify(pending)).not.toContain(originalUrl)
    }
    watermarks.mockResolvedValue(
      new Map([[latest, mediaFixture({ videoTranscodes: [{ key: 'marked.mp4' }] })]]),
    )
    const marked = await read()
    expect(marked).toMatchObject({
      media: { videoTranscodes: [{ url: 'https://storage.test/marked.mp4' }] },
    })
    expect(JSON.stringify(marked)).not.toContain(originalUrl)
    await prisma.shareLink.update({ where: { id: share.id }, data: { watermarkConfigId: null } })
    await prisma.asset.update({ where: { id: latest }, data: { status: 'archived' } })
    expect(await read()).toMatchObject({ media: { videoTranscodes: [] } })
  })

  it('blocks stack listings and every public route to an earlier version', async () => {
    const { request, stack, alias, old, oldAlias, latest } = await createStackShare()
    for (const id of [stack, alias]) {
      expect((await request(`/folders/${id}/children`)).status).toBe(404)
    }
    const download = post({ key: 'files/draft/clip.mp4', purpose: 'prepare' })
    const routes = [
      { path: '' },
      { path: '/download-url', init: download },
      { path: '/comments' },
      { path: '/comments', init: post({ message: 'Hidden', attachmentIds: [] }) },
      { path: '/comments/print' },
      { path: '/comments/frame?second=0' },
      { path: '/m3u8' },
      { path: '/m3u8/master.m3u8' },
      { path: '/m3u8/720p.m3u8' },
      { path: '/m3u8/720p/index.m3u8' },
    ]
    for (const { path, init } of routes) {
      expect((await request(`/files/${old}${path}`, init)).status, path).toBe(404)
    }
    expect((await request(`/files/${oldAlias}`)).status).toBe(404)
    expect((await request(`/files/${latest}/download-url`, download)).status).toBe(404)
    expect((await request(`/files/${alias}/download-url`, download)).status).toBe(404)
    expect(s3Service.presign).not.toHaveBeenCalled()
    expect(await prisma.assetComment.count({ where: { assetId: old } })).toBe(0)
  })

  it('serves only current media and comments via the stack, its link and the latest file', async () => {
    const { request, share, alias, stack, old, latest } = await createStackShare()
    expect(await (await request('/info')).json()).toMatchObject({ latestVersionOnly: true })
    const listing = await (await request(`/folders/${share.rootFolderId}/children`)).json()
    expect(listing).toMatchObject({
      data: [{ id: alias, name: 'final', versionStack: null }],
      pageInfo: { total: 1 },
    })
    expect(JSON.stringify(listing)).not.toContain(old)
    const playlist = vi.spyOn(assetService, 'getHlsMasterPlaylist').mockResolvedValue('#EXTM3U')
    const comment = await request(
      `/files/${alias}/comments`,
      post({ message: 'Approved', attachmentIds: [] }),
    )
    expect(comment.status).toBe(201)
    expect(await prisma.assetComment.count({ where: { assetId: latest } })).toBe(1)
    for (const id of [stack, alias, latest]) {
      const file = `/files/${id}`
      const asset = await (await request(file)).json()
      expect(asset).toMatchObject({
        name: 'final',
        versionStack: null,
        media: {
          original: { key: 'files/final/clip.mp4' },
          hls: { url: `/api/shares/${share.id}${file}/m3u8/master.m3u8` },
        },
      })
      expect(JSON.stringify(asset)).not.toContain(old)
      expect((await request(`${file}/m3u8/master.m3u8`)).status).toBe(200)
      expect(playlist).toHaveBeenLastCalledWith(expect.objectContaining({ assetId: latest }))
      const download = await request(
        `${file}/download-url`,
        post({ key: 'files/final/clip.mp4', purpose: 'prepare' }),
      )
      expect(await download.json()).toEqual({ url: 'https://storage.test/files/final/clip.mp4' })
      expect(await (await request(`${file}/comments`)).json()).toMatchObject({
        data: [{ message: 'Approved' }],
      })
      const print = await (await request(`${file}/comments/print`)).json()
      expect(print).toMatchObject({
        asset: { versionStack: null },
        comments: [{ message: 'Approved' }],
      })
      expect(JSON.stringify(print)).not.toContain(old)
    }
  })

  it('keeps version history available until enabled and follows changes to the stack', async () => {
    const { request, share, alias, latest, old } = await createStackShare(false)
    const read = () => request(`/files/${old}`)
    expect((await read()).status).toBe(200)
    expect((await request(`/folders/${alias}/children`)).status).toBe(200)
    expect(await (await request(`/files/${alias}`)).json()).toMatchObject({
      versionStack: { versions: [{ id: latest }, { id: old }] },
    })
    const download = await request(
      `/files/${alias}/download-url`,
      post({ key: 'files/draft/clip.mp4', purpose: 'prepare' }),
    )
    expect(download.status).toBe(200)
    await shareService.updateShareLink(share.id, { latestVersionOnly: true })
    expect((await read()).status).toBe(404)
    await prisma.asset.update({ where: { id: latest }, data: { isDeleted: true } })
    expect((await read()).status).toBe(200)
    expect(await (await request(`/files/${alias}`)).json()).toMatchObject({
      name: 'draft',
      versionStack: null,
    })
  })
})
