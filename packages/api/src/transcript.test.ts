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

  afterEach(() => vi.restoreAllMocks())

  it('proxies the server language list', async () => {
    const list = { model: 'whisper-tiny', languages: [{ code: 'en', name: 'English' }] }
    vi.spyOn(transcriptService, 'listLanguages').mockResolvedValue(list)
    const response = await app.request('/transcription/languages')
    expect(await response.json()).toEqual(list)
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
