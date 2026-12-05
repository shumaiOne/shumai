import { authzService, Permission, ResourceType } from '@shumai/core/src/authz/authz'
import { transcriptService } from '@shumai/core/src/transcript/transcript'
import { Hono } from 'hono'
import { HTTPException } from 'hono/http-exception'
import { afterEach, describe, expect, it, vi } from 'vitest'
import transcriptRoute from './transcript'

describe('Transcript API', () => {
  const app = new Hono().route('/', transcriptRoute)
  const submit = (body: { language?: string }) =>
    app.request('/files/file-id/transcripts', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    })
  const edit = (body: object, language = 'en') =>
    app.request(`/files/file-id/transcripts/${language}/segments/segment-id`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    })

  afterEach(() => vi.restoreAllMocks())

  it('proxies the server language list', async () => {
    const list = { model: 'whisper-tiny', languages: [{ code: 'en', name: 'English' }] }
    vi.spyOn(transcriptService, 'listLanguages').mockResolvedValue(list)
    const response = await app.request('/transcription/languages')
    expect(await response.json()).toEqual(list)
  })

  it('requires project edit access to list file IDs with active transcription', async () => {
    const request = () => app.request('/projects/project-id/transcription-status')
    const permission = vi
      .spyOn(authzService, 'hasPermission')
      .mockRejectedValue(new HTTPException(403))
    const list = vi.spyOn(transcriptService, 'listActiveAssetIds').mockResolvedValue(['file-id'])

    expect((await request()).status).toBe(403)
    expect(list).not.toHaveBeenCalled()

    permission.mockResolvedValue(undefined)
    const response = await request()
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ assetIds: ['file-id'] })
    expect(permission).toHaveBeenLastCalledWith(
      expect.objectContaining({
        type: ResourceType.Project,
        permission: Permission.Edit,
        id: 'project-id',
      }),
    )
    expect(list).toHaveBeenCalledWith('project-id')
  })

  it('returns saved languages and segments with asset read access', async () => {
    const permission = vi.spyOn(authzService, 'hasPermission').mockResolvedValue(undefined)
    const list = vi
      .spyOn(transcriptService, 'listSavedLanguages')
      .mockResolvedValue({ languages: ['en'] })
    const saved = {
      id: 'transcript-id',
      language: 'en',
      segments: [{ id: 'segment-id', startMs: 0, endMs: 1400, text: 'Hello' }],
    }
    const get = vi.spyOn(transcriptService, 'getSavedTranscript').mockResolvedValue(saved)

    const languages = await app.request('/files/file-id/transcripts')
    expect(languages.status).toBe(200)
    expect(await languages.json()).toEqual({ languages: ['en'] })
    expect(list).toHaveBeenCalledWith('file-id')
    const transcript = await app.request('/files/file-id/transcripts/en')
    expect(transcript.status).toBe(200)
    expect(await transcript.json()).toEqual(saved)
    expect(get).toHaveBeenCalledWith('file-id', 'en')
    expect(permission).toHaveBeenCalledTimes(2)
    for (const [request] of permission.mock.calls) {
      expect(request).toMatchObject({
        type: ResourceType.Asset,
        permission: Permission.Read,
        id: 'file-id',
      })
    }
  })

  it('validates the saved language path and authorizes before reading saved data', async () => {
    const permission = vi
      .spyOn(authzService, 'hasPermission')
      .mockRejectedValue(new HTTPException(403))
    const list = vi.spyOn(transcriptService, 'listSavedLanguages')
    const get = vi.spyOn(transcriptService, 'getSavedTranscript')

    expect((await app.request('/files/file-id/transcripts/auto')).status).toBe(400)
    expect((await app.request('/files/file-id/transcripts')).status).toBe(403)
    expect((await app.request('/files/file-id/transcripts/en')).status).toBe(403)
    expect(list).not.toHaveBeenCalled()
    expect(get).not.toHaveBeenCalled()

    permission.mockResolvedValue(undefined)
    get.mockRejectedValue(new HTTPException(404))
    expect((await app.request('/files/file-id/transcripts/zh')).status).toBe(404)
  })

  it('requires asset edit permission and accepts an empty segment', async () => {
    const permission = vi.spyOn(authzService, 'hasPermission').mockResolvedValue(undefined)
    const segment = { id: 'segment-id', startMs: 0, endMs: 1400, text: '' }
    const update = vi.spyOn(transcriptService, 'updateSegmentText').mockResolvedValue(segment)

    const response = await edit({ text: '' })
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual(segment)
    expect(update).toHaveBeenCalledWith('file-id', 'en', 'segment-id', '')
    expect(permission).toHaveBeenCalledWith(
      expect.objectContaining({
        type: ResourceType.Asset,
        permission: Permission.Edit,
        id: 'file-id',
      }),
    )
  })

  it('rejects invalid text and timing fields before handling segment edits', async () => {
    const permission = vi.spyOn(authzService, 'hasPermission')
    const update = vi.spyOn(transcriptService, 'updateSegmentText')
    for (const body of [
      {},
      { text: null },
      { text: 'invalid\0text' },
      { text: 'Hello', startMs: 1 },
      { text: 'Hello', endMs: 1 },
    ]) {
      expect((await edit(body)).status).toBe(400)
    }
    expect((await edit({ text: 'Hello' }, 'auto')).status).toBe(400)
    expect(permission).not.toHaveBeenCalled()
    expect(update).not.toHaveBeenCalled()
  })

  it('does not edit for a read-only user and forwards missing segment errors', async () => {
    const permission = vi
      .spyOn(authzService, 'hasPermission')
      .mockRejectedValue(new HTTPException(403))
    const update = vi
      .spyOn(transcriptService, 'updateSegmentText')
      .mockRejectedValue(new HTTPException(404))
    expect((await edit({ text: 'Hello' })).status).toBe(403)
    expect(update).not.toHaveBeenCalled()

    permission.mockResolvedValue(undefined)
    expect((await edit({ text: 'Hello' })).status).toBe(404)
  })

  it('requires asset edit permission and returns a queued Auto job', async () => {
    const permission = vi.spyOn(authzService, 'hasPermission').mockResolvedValue(undefined)
    const generate = vi
      .spyOn(transcriptService, 'generate')
      .mockResolvedValue({ kind: 'queued', taskId: 'task-id' })

    const response = await submit({})

    expect(response.status).toBe(202)
    expect(await response.json()).toEqual({ kind: 'queued', taskId: 'task-id' })
    expect(generate).toHaveBeenCalledWith('file-id', null)
    expect(permission).toHaveBeenCalledWith(
      expect.objectContaining({
        type: ResourceType.Asset,
        permission: Permission.Edit,
        id: 'file-id',
      }),
    )
  })

  it('returns a saved transcript for an explicit language', async () => {
    vi.spyOn(authzService, 'hasPermission').mockResolvedValue(undefined)
    const saved = { kind: 'existing', transcriptId: 'transcript-id', language: 'en' } as const
    vi.spyOn(transcriptService, 'generate').mockResolvedValue(saved)

    const response = await submit({ language: 'en' })

    expect(response.status).toBe(200)
    expect(await response.json()).toEqual(saved)
    expect(transcriptService.generate).toHaveBeenCalledWith('file-id', 'en')
  })

  it.each(['zh-Hans', 'zh-Hant'])(
    'generates, reads and edits a %s transcript',
    async (language) => {
      vi.spyOn(authzService, 'hasPermission').mockResolvedValue(undefined)
      const segment = { id: 'segment-id', startMs: 0, endMs: 1400, text: '你好' }
      const generate = vi
        .spyOn(transcriptService, 'generate')
        .mockResolvedValue({ kind: 'queued', taskId: 'task-id' })
      const get = vi.spyOn(transcriptService, 'getSavedTranscript').mockResolvedValue({
        id: 'transcript-id',
        language,
        segments: [segment],
      })
      const update = vi.spyOn(transcriptService, 'updateSegmentText').mockResolvedValue(segment)

      expect((await submit({ language })).status).toBe(202)
      expect((await app.request(`/files/file-id/transcripts/${language}`)).status).toBe(200)
      expect((await edit({ text: segment.text }, language)).status).toBe(200)
      expect(generate).toHaveBeenCalledWith('file-id', language)
      expect(get).toHaveBeenCalledWith('file-id', language)
      expect(update).toHaveBeenCalledWith('file-id', language, 'segment-id', segment.text)
    },
  )

  it('rejects invalid language codes and denies reads and writes without edit permission', async () => {
    vi.spyOn(authzService, 'hasPermission').mockRejectedValue(new HTTPException(403))
    const generate = vi.spyOn(transcriptService, 'generate')
    const status = vi.spyOn(transcriptService, 'getStatus')

    expect((await submit({ language: 'auto' })).status).toBe(400)
    expect((await submit({ language: 'en' })).status).toBe(403)
    expect((await app.request('/files/file-id/transcription-status')).status).toBe(403)
    expect(generate).not.toHaveBeenCalled()
    expect(status).not.toHaveBeenCalled()
  })
})
