import { prisma } from '@shumai/db'
import { setupTestDbHooks } from '@shumai/db/test'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { embeddingServerService } from './embedding-server'

describe('Embedding server settings', () => {
  setupTestDbHooks()
  let teamId: string

  beforeEach(async () => {
    vi.stubEnv('EMBEDDING_PROVIDER', undefined)
    vi.stubEnv('GEMMA_EMBEDDING_OPENAI_BASE_URL', undefined)
    const team = await prisma.team.create({
      data: { name: 'Embedding integration', settings: { appearance: { hideAgent: true } } },
    })
    teamId = team.id
  })

  afterEach(() => {
    vi.unstubAllEnvs()
    vi.restoreAllMocks()
  })

  it('saves and clears the local URL, preserving other settings', async () => {
    await expect(
      embeddingServerService.updateSettings(teamId, ' http://embedding:9379/ '),
    ).resolves.toEqual({
      url: 'http://embedding:9379',
      isEnvConfigured: false,
    })
    await expect(embeddingServerService.resolveRuntimeConfig(teamId)).resolves.toEqual({
      provider: 'gemma-embedding-2-openai',
      embeddingEndpoint: 'http://embedding:9379/v1/embeddings',
      transcriptionEndpoint: 'http://embedding:9379/v1/audio/transcriptions',
    })
    await expect(embeddingServerService.resolveRuntimeConfig()).resolves.toMatchObject({
      provider: 'gemma-embedding-2-openai',
    })
    await embeddingServerService.updateSettings(teamId, ' ')
    await expect(embeddingServerService.getSettings(teamId)).resolves.toMatchObject({
      url: undefined,
      isEnvConfigured: false,
    })
    await expect(embeddingServerService.resolveRuntimeConfig(teamId)).resolves.toMatchObject({
      provider: 'gemini-embedding-2',
    })
    const team = await prisma.team.findUniqueOrThrow({ where: { id: teamId } })
    expect(team.settings).toEqual({ appearance: { hideAgent: true } })
  })

  it('keeps Compose environment configuration read-only and tests its effective URL', async () => {
    await embeddingServerService.updateSettings(teamId, 'https://saved.example/v1')
    vi.stubEnv('GEMMA_EMBEDDING_OPENAI_BASE_URL', 'http://embedding-server:9379/v1/')
    vi.stubEnv('EMBEDDING_PROVIDER', 'gemma-embedding-2-openai')
    const fetch = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(Response.json({ data: [{ id: 'embeddinggemma-2' }] }))
    await expect(embeddingServerService.getSettings(teamId)).resolves.toEqual({
      url: 'http://embedding-server:9379/v1',
      isEnvConfigured: true,
    })
    await expect(embeddingServerService.resolveRuntimeConfig(teamId)).resolves.toEqual({
      provider: 'gemma-embedding-2-openai',
      embeddingEndpoint: 'http://embedding-server:9379/v1/embeddings',
      transcriptionEndpoint: 'http://embedding-server:9379/v1/audio/transcriptions',
    })
    await expect(embeddingServerService.updateSettings(teamId, '')).rejects.toMatchObject({
      status: 400,
    })
    await expect(
      embeddingServerService.testConnection(teamId, 'https://draft.example'),
    ).resolves.toEqual({ ok: true })
    expect(fetch).toHaveBeenCalledExactlyOnceWith(
      'http://embedding-server:9379/v1/models',
      expect.objectContaining({ redirect: 'error' }),
    )
    vi.stubEnv('GEMMA_EMBEDDING_OPENAI_BASE_URL', undefined)
    await expect(embeddingServerService.getSettings(teamId)).resolves.toMatchObject({
      url: 'https://saved.example/v1',
    })
  })

  it('respects explicit provider selection and accepts a full embedding endpoint', async () => {
    await embeddingServerService.updateSettings(
      teamId,
      'https://embedding.example/custom/v1/embeddings/',
    )
    vi.stubEnv('EMBEDDING_PROVIDER', 'gemini-embedding-2')
    await expect(embeddingServerService.resolveRuntimeConfig(teamId)).resolves.toEqual({
      provider: 'gemini-embedding-2',
      embeddingEndpoint: 'https://embedding.example/custom/v1/embeddings',
      transcriptionEndpoint: 'https://embedding.example/custom/v1/audio/transcriptions',
    })
  })

  it.each([
    'file:///tmp/server',
    'https://user:pass@embedding.example',
    'https://example.test?token=x',
    'embedding:9379',
  ])('rejects an invalid server URL (%s)', async (url) => {
    await expect(embeddingServerService.updateSettings(teamId, url)).rejects.toMatchObject({
      status: 400,
    })
    await expect(embeddingServerService.testConnection(teamId, url)).rejects.toMatchObject({
      status: 400,
    })
  })

  it('tests an unsaved URL without changing settings and detects an incompatible endpoint', async () => {
    const fetch = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(Response.json({ data: [{ id: 'another-model' }] }))
    await expect(
      embeddingServerService.testConnection(teamId, 'https://draft.example'),
    ).resolves.toMatchObject({ ok: false })
    expect(fetch).toHaveBeenCalledWith('https://draft.example/v1/models', expect.any(Object))
    await expect(embeddingServerService.getSettings(teamId)).resolves.toMatchObject({
      url: undefined,
    })
  })

  it('reports unreachable and HTTP failure responses', async () => {
    const fetch = vi
      .spyOn(globalThis, 'fetch')
      .mockRejectedValueOnce(new Error('socket error'))
      .mockResolvedValueOnce(new Response(null, { status: 401 }))
    await expect(embeddingServerService.testConnection(teamId)).resolves.toMatchObject({
      ok: false,
    })
    expect(fetch).not.toHaveBeenCalled()
    await expect(
      embeddingServerService.testConnection(teamId, 'https://draft.example'),
    ).resolves.toMatchObject({ ok: false })
    await expect(
      embeddingServerService.testConnection(teamId, 'https://draft.example'),
    ).resolves.toMatchObject({
      ok: false,
      error: expect.stringContaining('401'),
    })
  })
})
