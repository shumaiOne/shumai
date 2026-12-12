import { describe, expect, it, vi, beforeEach } from 'vitest'
import { Hono, type Context, type Next } from 'hono'
import { HTTPException } from 'hono/http-exception'
import providerRoute from './provider'
import { providerService } from '@shumai/core/src/provider/provider'
import { authzService, Permission, ResourceType } from '@shumai/core/src/authz/authz'

import { auditLogService } from '@shumai/core/src/auditLog/auditLog'

vi.mock('./middleware/auth', () => ({
  authMiddleware: async (
    c: Context<{ Variables: { user: { id: string; name: string } } }>,
    next: Next,
  ) => {
    c.set('user', { id: 'user1', name: 'Test User' })
    await next()
  },
}))

vi.mock('@shumai/core/src/authz/authz')
vi.mock('@shumai/core/src/provider/provider')
vi.mock('@shumai/core/src/auditLog/auditLog', () => ({
  auditLogService: {
    logAction: vi.fn().mockResolvedValue({}),
  },
}))

describe('provider api', () => {
  const app = new Hono<{ Variables: { user: { id: string; name: string } } }>()
    .use('*', async (c, next) => {
      c.set('user', { id: 'user1', name: 'Test User' })
      await next()
    })
    .route('/', providerRoute)

  beforeEach(() => {
    vi.restoreAllMocks()
    vi.clearAllMocks()
    vi.mocked(authzService.hasPermission).mockResolvedValue(undefined)
  })

  it('GET /teams/:teamId/providers returns providers', async () => {
    vi.mocked(providerService.listByTeam, { partial: true }).mockResolvedValue([
      {
        id: 'p1',
        name: 'openai',
        config: { api: 'openai-completions' },
        teamId: 't1',
        isBuiltin: false,
        createdAt: new Date(0),
        updatedAt: new Date(0),
        modelsCount: 0,
        configured: false,
        refreshUnavailableReason: null,
      },
    ])

    const res = await app.request('/teams/t1/providers')

    expect(res.status).toBe(200)
    const data = await res.json()
    expect(data).toHaveLength(1)
    expect(data[0].id).toBe('p1')
    expect(authzService.hasPermission).toHaveBeenCalledWith({
      user: expect.anything(),
      permission: Permission.Admin,
      type: ResourceType.Team,
      id: 't1',
    })
  })

  it('GET /providers/:id/models returns models', async () => {
    vi.mocked(providerService.getById, { partial: true }).mockResolvedValue({
      id: 'p1',
      teamId: 't1',
    })
    vi.mocked(providerService.listModelsByProvider, { partial: true }).mockResolvedValue([
      {
        modelId: 'm1',
        name: 'model1',
        id: 'm1',
        providerId: 'p1',
        createdAt: new Date(0),
        updatedAt: new Date(0),
        config: {
          reasoning: false,
          input: ['text'],
          contextWindow: 128000,
          maxTokens: 4096,
          cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
        },
      },
    ])

    const res = await app.request('/providers/p1/models')

    expect(res.status).toBe(200)
    const data = await res.json()
    expect(data).toHaveLength(1)
    expect(data[0].modelId).toBe('m1')
    expect(providerService.listModelsByProvider).toHaveBeenCalledWith('t1', 'p1')
    expect(authzService.hasPermission).toHaveBeenCalledWith({
      user: expect.anything(),
      permission: Permission.Admin,
      type: ResourceType.Provider,
      id: 'p1',
    })
  })

  it('POST /teams/:teamId/providers creates provider', async () => {
    const config = {
      baseUrl: 'https://api.openai.com/v1',
      api: 'openai-completions' as const,
    }
    const models = [
      {
        modelId: 'gpt-4',
        name: 'GPT-4',
        config: {
          api: 'openai-completions' as const,
          reasoning: false,
          input: ['text' as const],
          contextWindow: 128000,
          maxTokens: 4096,
          cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
        },
      },
    ]
    vi.mocked(providerService.create, { partial: true }).mockResolvedValue({
      id: 'p1',
      name: 'openai',
      config,
      models: models.map((m) => ({
        ...m,
        id: m.modelId,
        providerId: 'p1',
        createdAt: new Date(0),
        updatedAt: new Date(0),
      })),
    })

    const res = await app.request('/teams/t1/providers', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'openai', config, models }),
    })

    expect(res.status).toBe(200)
    const data = await res.json()
    expect(data.name).toBe('openai')
    expect(providerService.create).toHaveBeenCalledWith('t1', 'openai', config, models)
    expect(authzService.hasPermission).toHaveBeenCalledWith({
      user: expect.anything(),
      permission: Permission.Admin,
      type: ResourceType.Team,
      id: 't1',
    })
    expect(auditLogService.logAction).toHaveBeenCalledWith({
      action: 'provider_create',
      teamId: 't1',
      userId: 'user1',
      itemId: 'p1',
    })
  })

  it('PUT /providers/:id updates provider', async () => {
    const config = {
      baseUrl: 'https://new-url.com',
      api: 'openai-completions' as const,
    }
    const models = [
      {
        modelId: 'gpt-4',
        name: 'GPT-4',
        config: {
          api: 'openai-completions' as const,
          reasoning: false,
          input: ['text' as const],
          contextWindow: 128000,
          maxTokens: 4096,
          cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
        },
      },
    ]
    vi.mocked(providerService.getById, { partial: true }).mockResolvedValue({
      id: 'p1',
      teamId: 't1',
    })
    vi.mocked(providerService.update, { partial: true }).mockResolvedValue({
      id: 'p1',
      name: 'openai',
      config,
      models: models.map((m) => ({
        ...m,
        id: m.modelId,
        providerId: 'p1',
        createdAt: new Date(0),
        updatedAt: new Date(0),
      })),
    })

    const res = await app.request('/providers/p1', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'new-name', config, models }),
    })

    expect(res.status).toBe(200)
    const data = await res.json()
    expect(data.config.baseUrl).toBe('https://new-url.com')
    expect(providerService.update).toHaveBeenCalledWith('t1', 'p1', config, models, 'new-name')
    expect(authzService.hasPermission).toHaveBeenCalledWith({
      user: expect.anything(),
      permission: Permission.Admin,
      type: ResourceType.Provider,
      id: 'p1',
    })
    expect(auditLogService.logAction).toHaveBeenCalledWith({
      action: 'provider_update',
      teamId: 't1',
      userId: 'user1',
      itemId: 'p1',
    })
  })

  it('POST /providers/:id/models creates a model', async () => {
    vi.mocked(providerService.getById, { partial: true }).mockResolvedValue({
      id: 'p1',
      teamId: 't1',
    })
    const modelData = {
      modelId: 'm1',
      name: 'Model 1',
      config: {
        reasoning: true,
        input: ['text' as const],
        contextWindow: 128000,
        maxTokens: 4096,
        cost: { input: 1, output: 2, cacheRead: 0, cacheWrite: 0 },
      },
    }
    vi.mocked(providerService.createModel).mockResolvedValue({
      id: 'm-db-1',
      providerId: 'p1',
      modelId: 'm1',
      name: 'Model 1',
      config: modelData.config,
      createdAt: new Date(),
      updatedAt: new Date(),
    })

    const res = await app.request('/providers/p1/models', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(modelData),
    })

    expect(res.status).toBe(201)
    const data = await res.json()
    expect(data.id).toBe('m-db-1')
    expect(providerService.createModel).toHaveBeenCalledWith('t1', 'p1', modelData)
    expect(authzService.hasPermission).toHaveBeenCalledWith({
      user: expect.anything(),
      permission: Permission.Admin,
      type: ResourceType.Provider,
      id: 'p1',
    })
    expect(auditLogService.logAction).toHaveBeenCalledWith({
      action: 'provider_update',
      teamId: 't1',
      userId: 'user1',
      itemId: 'p1',
    })
  })

  it('PUT /providers/:id/models/:modelDbId updates a model', async () => {
    vi.mocked(providerService.getById, { partial: true }).mockResolvedValue({
      id: 'p1',
      teamId: 't1',
    })
    const updateData = {
      name: 'Updated Model',
    }
    vi.mocked(providerService.updateModel).mockResolvedValue({
      id: 'm-db-1',
      providerId: 'p1',
      modelId: 'm1',
      name: 'Updated Model',
      config: {
        reasoning: false,
        input: ['text'],
        contextWindow: 128000,
        maxTokens: 4096,
        cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
      },
      createdAt: new Date(),
      updatedAt: new Date(),
    })

    const res = await app.request('/providers/p1/models/m-db-1', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(updateData),
    })

    expect(res.status).toBe(200)
    const data = await res.json()
    expect(data.name).toBe('Updated Model')
    expect(providerService.updateModel).toHaveBeenCalledWith('t1', 'p1', 'm-db-1', updateData)
  })

  it('DELETE /providers/:id/models/:modelDbId deletes a model', async () => {
    vi.mocked(providerService.getById, { partial: true }).mockResolvedValue({
      id: 'p1',
      teamId: 't1',
    })
    vi.mocked(providerService.deleteModel, { partial: true }).mockResolvedValue({
      id: 'm-db-1',
    })

    const res = await app.request('/providers/p1/models/m-db-1', {
      method: 'DELETE',
    })

    expect(res.status).toBe(200)
    const data = await res.json()
    expect(data.success).toBe(true)
    expect(providerService.deleteModel).toHaveBeenCalledWith('t1', 'p1', 'm-db-1')
  })

  it('DELETE /providers/:id deletes provider', async () => {
    vi.mocked(providerService.getById, { partial: true }).mockResolvedValue({
      id: 'p1',
      teamId: 't1',
    })
    vi.mocked(providerService.delete, { partial: true }).mockResolvedValue({
      id: 'p1',
    })

    const res = await app.request('/providers/p1', {
      method: 'DELETE',
    })

    expect(res.status).toBe(200)
    const data = await res.json()
    expect(data.success).toBe(true)
    expect(providerService.delete).toHaveBeenCalledWith('t1', 'p1')
    expect(authzService.hasPermission).toHaveBeenCalledWith({
      user: expect.anything(),
      permission: Permission.Admin,
      type: ResourceType.Provider,
      id: 'p1',
    })
    expect(auditLogService.logAction).toHaveBeenCalledWith({
      action: 'provider_delete',
      teamId: 't1',
      userId: 'user1',
      itemId: 'p1',
    })
  })

  const modelsPath = '/teams/t1/providers/p1/models'
  const providerUpdatedAt = '2026-11-29T09:15:00.000Z'
  const selection = {
    providerUpdatedAt,
    modelIds: ['test-model'],
  }
  const importRequest = {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(selection),
  }

  it('previews refresh results for the requested provider as a team admin', async () => {
    vi.mocked(providerService.refreshModels).mockResolvedValue({
      status: 'ready',
      providerUpdatedAt,
      models: [],
    })

    const res = await app.request(modelsPath + '/refresh', { method: 'POST' })
    expect(res.status).toBe(200)
    expect(res.headers.get('Cache-Control')).toBe('no-store')
    expect(await res.json()).toEqual({ status: 'ready', providerUpdatedAt, models: [] })
    expect(providerService.refreshModels).toHaveBeenCalledWith('t1', 'p1')
    expect(authzService.hasPermission).toHaveBeenCalledWith({
      user: expect.anything(),
      permission: Permission.Admin,
      type: ResourceType.Team,
      id: 't1',
    })
    expect(auditLogService.logAction).not.toHaveBeenCalled()
  })

  it('returns the server reason for an unavailable refresh', async () => {
    vi.mocked(providerService.refreshModels).mockResolvedValue({
      status: 'unavailable',
      reason: 'catalog_unavailable',
    })

    const res = await app.request(modelsPath + '/refresh', { method: 'POST' })
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ status: 'unavailable', reason: 'catalog_unavailable' })
  })

  it('imports the selection into the scoped provider and records its audit entry', async () => {
    vi.mocked(providerService.importModels).mockResolvedValue({ addedModels: 1 })

    const res = await app.request(modelsPath + '/import', importRequest)
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ addedModels: 1 })
    expect(providerService.importModels).toHaveBeenCalledWith('t1', 'p1', selection)
    expect(authzService.hasPermission).toHaveBeenCalledWith({
      user: expect.anything(),
      permission: Permission.Admin,
      type: ResourceType.Team,
      id: 't1',
    })
    expect(auditLogService.logAction).toHaveBeenCalledWith({
      action: 'provider_update',
      teamId: 't1',
      userId: 'user1',
      itemId: 'p1',
    })
  })

  it('skips the audit entry when the selected models already exist', async () => {
    vi.mocked(providerService.importModels).mockResolvedValue({ addedModels: 0 })
    const res = await app.request(modelsPath + '/import', importRequest)
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ addedModels: 0 })
    expect(auditLogService.logAction).not.toHaveBeenCalled()
  })

  it('rejects requests without team-admin permission before looking up the provider', async () => {
    vi.mocked(authzService.hasPermission).mockRejectedValue(new HTTPException(403))
    const refresh = await app.request(modelsPath + '/refresh', { method: 'POST' })
    const apply = await app.request(modelsPath + '/import', importRequest)
    expect(refresh.status).toBe(403)
    expect(apply.status).toBe(403)
    expect(providerService.refreshModels).not.toHaveBeenCalled()
    expect(providerService.importModels).not.toHaveBeenCalled()
    expect(auditLogService.logAction).not.toHaveBeenCalled()
  })

  it('rejects an empty import selection before performing a write', async () => {
    const res = await app.request(modelsPath + '/import', {
      ...importRequest,
      body: JSON.stringify({ providerUpdatedAt, modelIds: [] }),
    })

    expect(res.status).toBe(400)
    expect(providerService.importModels).not.toHaveBeenCalled()
  })
})
