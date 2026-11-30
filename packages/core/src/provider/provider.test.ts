import { prisma } from '@shumai/db'
import { setupTestDbHooks } from '@shumai/db/test'
import { teamService } from '@shumai/core/src/team/team'
import { agentService } from '@shumai/core/src/agent/agent'
import { providerService } from './provider'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ProviderConfigSerializable, providerModelSchema } from '@shumai/dtos'
import { getBuiltinProvidersMap } from '@shumai/core/src/provider/builtin'
import { z } from 'zod'

const openaiConfig = {
  api: 'openai-responses',
  baseUrl: 'https://api.openai.com/v1',
  apiKey: 'saved-test-key',
} satisfies ProviderConfigSerializable

const candidateConfig = {
  api: openaiConfig.api,
  reasoning: true,
  input: ['text'],
  contextWindow: 256000,
  maxTokens: 16000,
  cost: { input: 1, output: 2, cacheRead: 0, cacheWrite: 0 },
} satisfies ProviderModel['config']

function catalogModel(id: string, options?: Record<string, unknown>) {
  return {
    ...candidateConfig,
    provider: 'openai',
    baseUrl: openaiConfig.baseUrl,
    id,
    name: id,
    ...options,
  }
}

function mockCatalog(models: ReturnType<typeof catalogModel>[]) {
  const requests: Request[] = []
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
    const request = new Request(input, init)
    requests.push(request)
    if (new URL(request.url).origin !== 'https://pi.dev') {
      throw new Error('Unexpected catalog host')
    }
    return Response.json(Object.fromEntries(models.map((model) => [model.id, model])))
  })
  return requests
}

function readyPreview(result: Awaited<ReturnType<typeof providerService.refreshModels>>) {
  if (result.status !== 'ready') throw new Error('Expected refreshed models')
  return result
}

type ProviderModel = z.infer<typeof providerModelSchema>

describe('ProviderService', () => {
  setupTestDbHooks()

  it('should initialize builtin providers', async () => {
    const team = await teamService.ensureDefaultTeam()

    // Server startup/init logic
    await providerService.initBuiltinProviders(team.id)

    const providers = await providerService.listByTeam(team.id)
    expect(providers.length).toBeGreaterThan(0)

    const anthropic = providers.find((p) => p.name === 'anthropic')
    expect(anthropic).toBeDefined()
    expect(anthropic?.isBuiltin).toBe(true)
    expect(anthropic?.modelsCount).toBeGreaterThan(0)
  })

  it('should initialize builtin providers in correct order', async () => {
    const team = await teamService.ensureDefaultTeam()
    await providerService.initBuiltinProviders(team.id)

    const providers = await providerService.listByTeam(team.id)

    // The first provider in generated file is 'openai'
    // Since we use id: 'desc', 'openai' should be first in the list
    const builtinProviders = getBuiltinProvidersMap()
    const firstInGenerated = Object.keys(builtinProviders)[0]
    expect(providers[0].name).toBe(firstInGenerated)
  })

  it('should allow deletion of builtin providers', async () => {
    const team = await teamService.ensureDefaultTeam()
    await providerService.initBuiltinProviders(team.id)

    const providers = await providerService.listByTeam(team.id)
    const builtin = providers.find((p) => p.isBuiltin)
    expect(builtin).toBeDefined()

    await providerService.delete(team.id, builtin!.id)
    const afterDelete = await providerService.listByTeam(team.id)
    expect(afterDelete.find((p) => p.id === builtin!.id)).toBeUndefined()
  })

  it('should allow editing builtin providers', async () => {
    const team = await teamService.ensureDefaultTeam()
    await providerService.initBuiltinProviders(team.id)

    const providers = await providerService.listByTeam(team.id)
    const builtin = providers.find((p) => p.name === 'openai')
    const builtinModels = await providerService.listModelsByProvider(team.id, builtin!.id)

    const newConfig: ProviderConfigSerializable = {
      ...builtin!.config,
      apiKey: 'new-key',
    }
    const updated = await providerService.update(team.id, builtin!.id, newConfig, builtinModels)

    expect(updated.config.apiKey).toBe('new-key')
    expect(updated.models.length).toBe(builtin!.modelsCount)

    const sortedUpdatedModels = [...updated.models].sort((a, b) =>
      a.modelId.localeCompare(b.modelId),
    )
    const sortedBuiltinModels = [...builtinModels].sort((a, b) =>
      a.modelId.localeCompare(b.modelId),
    )

    sortedUpdatedModels.forEach((model, i) => {
      expect(model.modelId).toBe(sortedBuiltinModels[i].modelId)
      expect(model.config).toEqual(sortedBuiltinModels[i].config)
    })
  })

  it('should create, list, update and delete custom providers', async () => {
    const team = await teamService.ensureDefaultTeam()

    // 1. Create
    const config: ProviderConfigSerializable = {
      baseUrl: 'https://api.openai.com/v1',
      api: 'openai-completions',
      apiKey: 'test-key',
    }
    const models: ProviderModel[] = [
      {
        modelId: 'gpt-4',
        name: 'GPT-4',
        config: {
          api: 'openai-completions',
          reasoning: false,
          input: ['text'],
          contextWindow: 128000,
          maxTokens: 4096,
          cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
        },
      },
    ]
    const provider = await providerService.create(team.id, 'my-openai', config, models)
    expect(provider.id).toBeDefined()
    expect(provider.name).toBe('my-openai')
    expect(provider.config).toEqual(config)
    expect(provider.models).toHaveLength(1)
    expect(provider.models[0].modelId).toBe('gpt-4')

    // 2. List
    const providers = await providerService.listByTeam(team.id)
    const myProvider = providers.find((p) => p.id === provider.id)
    expect(myProvider).toBeDefined()
    expect(myProvider!.id).toBe(provider.id)
    expect(myProvider!.modelsCount).toBe(1)

    // 3. Update
    const newConfig: ProviderConfigSerializable = {
      ...config,
      apiKey: 'new-key',
    }
    const currentModels = await providerService.listModelsByProvider(team.id, provider.id)
    const newModels: ProviderModel[] = [
      ...currentModels,
      {
        modelId: 'gpt-4-turbo',
        name: 'GPT-4 Turbo',
        config: {
          api: 'openai-completions',
          reasoning: false,
          input: ['text', 'image'],
          contextWindow: 128000,
          maxTokens: 4096,
          cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
        },
      },
    ]
    const updated = await providerService.update(team.id, provider.id, newConfig, newModels)
    expect(updated.config.apiKey).toBe('new-key')
    expect(updated.models).toHaveLength(2)

    // 4. Delete
    await providerService.delete(team.id, provider.id)
    const afterDelete = await providerService.listByTeam(team.id)
    expect(afterDelete.find((p) => p.id === provider.id)).toBeUndefined()
  })

  it('should preserve model IDs and linked agent modelId when updating provider config', async () => {
    const team = await teamService.ensureDefaultTeam()
    await providerService.initBuiltinProviders(team.id)

    const providers = await providerService.listByTeam(team.id)
    const googleProvider = providers.find((p) => p.name === 'google')
    expect(googleProvider).toBeDefined()

    const initialModels = await providerService.listModelsByProvider(team.id, googleProvider!.id)
    expect(initialModels.length).toBeGreaterThan(0)
    const initialModelId = initialModels[0].id

    // Create an agent pointing to the google provider and first model
    const agent = await agentService.createAgent({
      teamId: team.id,
      name: 'Google Agent',
      type: 'chat',
      enabled: true,
      thinkingLevel: 'off',
      providerId: googleProvider!.id,
      modelId: initialModelId,
    })
    expect(agent?.modelId).toBe(initialModelId)

    // Update provider config (e.g. API key) with the same model list
    const newConfig: ProviderConfigSerializable = {
      ...googleProvider!.config,
      apiKey: 'new-google-api-key',
    }
    await providerService.update(team.id, googleProvider!.id, newConfig, initialModels)

    // Verify model IDs were preserved
    const updatedModels = await providerService.listModelsByProvider(team.id, googleProvider!.id)
    expect(updatedModels[0].id).toBe(initialModelId)

    // Verify agent's modelId is still linked and not nulled out
    const updatedAgents = await agentService.listAgents({ teamId: team.id })
    const updatedAgent = updatedAgents.find((a) => a.id === agent!.id)
    expect(updatedAgent?.modelId).toBe(initialModelId)
  })

  it('should support granular model CRUD operations and order by id desc', async () => {
    const team = await teamService.ensureDefaultTeam()
    const provider = await providerService.create(
      team.id,
      'test-granular-provider',
      { api: 'openai-completions', apiKey: 'key1' },
      [],
    )

    // 1. createModel
    const createdModel1 = await providerService.createModel(team.id, provider.id, {
      modelId: 'custom-model-1',
      name: 'Custom Model 1',
      config: {
        reasoning: true,
        input: ['text', 'image'],
        contextWindow: 200000,
        maxTokens: 8192,
        cost: { input: 1.5, output: 5, cacheRead: 0.1, cacheWrite: 0.5 },
      },
    })
    expect(createdModel1.modelId).toBe('custom-model-1')
    expect(createdModel1.name).toBe('Custom Model 1')
    expect((createdModel1.config as { reasoning: boolean }).reasoning).toBe(true)

    // Check duplicate modelId error
    await expect(
      providerService.createModel(team.id, provider.id, {
        modelId: 'custom-model-1',
        name: 'Duplicate',
        config: {
          reasoning: false,
          input: ['text'],
          contextWindow: 100000,
          maxTokens: 4000,
          cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
        },
      }),
    ).rejects.toThrow('already exists')

    // 2. createModel 2
    const createdModel2 = await providerService.createModel(team.id, provider.id, {
      modelId: 'custom-model-2',
      name: 'Custom Model 2',
      config: {
        reasoning: false,
        input: ['text'],
        contextWindow: 100000,
        maxTokens: 4000,
        cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
      },
    })

    // 3. listModelsByProvider should return newest first (id desc)
    const models = await providerService.listModelsByProvider(team.id, provider.id)
    expect(models).toHaveLength(2)
    expect(models[0].id).toBe(createdModel2.id)
    expect(models[1].id).toBe(createdModel1.id)

    // 4. updateModel
    const updatedModel = await providerService.updateModel(team.id, provider.id, createdModel1.id, {
      name: 'Updated Model 1',
      config: {
        reasoning: false,
        input: ['text'],
        contextWindow: 64000,
        maxTokens: 2048,
        cost: { input: 2, output: 8, cacheRead: 0.2, cacheWrite: 0.8 },
      },
    })
    expect(updatedModel.name).toBe('Updated Model 1')
    expect((updatedModel.config as { reasoning: boolean }).reasoning).toBe(false)
    expect((updatedModel.config as { cost: { input: number } }).cost.input).toBe(2)

    // 5. update provider config and name without touching models
    const updatedProvider = await providerService.update(
      team.id,
      provider.id,
      { api: 'openai-completions', apiKey: 'new-key' },
      undefined,
      'renamed-provider',
    )
    expect(updatedProvider.name).toBe('renamed-provider')
    expect(updatedProvider.config.apiKey).toBe('new-key')
    const modelsAfterProviderUpdate = await providerService.listModelsByProvider(
      team.id,
      provider.id,
    )
    expect(modelsAfterProviderUpdate).toHaveLength(2)

    // 6. deleteModel
    await providerService.deleteModel(team.id, provider.id, createdModel2.id)
    const modelsAfterDelete = await providerService.listModelsByProvider(team.id, provider.id)
    expect(modelsAfterDelete).toHaveLength(1)
    expect(modelsAfterDelete[0].id).toBe(createdModel1.id)
  })

  it('should propagate provider API protocol change to existing models', async () => {
    const team = await teamService.ensureDefaultTeam()

    // 1. Create provider with openai-responses
    const provider = await providerService.create(
      team.id,
      'test-protocol-provider',
      { api: 'openai-responses', apiKey: 'key-1' },
      [
        {
          modelId: 'm1',
          name: 'Model 1',
          config: {
            api: 'openai-responses',
            reasoning: false,
            input: ['text'],
            contextWindow: 128000,
            maxTokens: 4096,
            cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
          },
        },
        {
          modelId: 'm2',
          name: 'Model 2',
          config: {
            api: 'openai-responses',
            reasoning: true,
            input: ['text'],
            contextWindow: 64000,
            maxTokens: 2048,
            cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
          },
        },
      ],
    )

    const initialModels = await providerService.listModelsByProvider(team.id, provider.id)
    expect(initialModels).toHaveLength(2)
    expect((initialModels[0].config as { api: string }).api).toBe('openai-responses')
    expect((initialModels[1].config as { api: string }).api).toBe('openai-responses')

    // 2. Update provider global API protocol to anthropic-messages without passing models
    const updatedProvider = await providerService.update(
      team.id,
      provider.id,
      { api: 'anthropic-messages', apiKey: 'key-2' },
      undefined,
      'test-protocol-provider',
    )
    expect(updatedProvider.config.api).toBe('anthropic-messages')

    // 3. Verify that all existing models under this provider were updated
    const modelsAfterUpdate = await providerService.listModelsByProvider(team.id, provider.id)
    expect(modelsAfterUpdate).toHaveLength(2)
    expect((modelsAfterUpdate[0].config as { api: string }).api).toBe('anthropic-messages')
    expect((modelsAfterUpdate[1].config as { api: string }).api).toBe('anthropic-messages')
  })

  describe('model refresh', () => {
    afterEach(() => {
      vi.restoreAllMocks()
      vi.unstubAllEnvs()
    })

    it('reports resolved credentials and eligibility separately and preserves legacy Kimi', async () => {
      vi.stubEnv('CUSTOM_OPENAI_KEY', 'a-resolved-test-key')
      vi.stubEnv('UNSET_ANTHROPIC_KEY', undefined)
      const team = await prisma.team.create({ data: { name: 'Providers' } })
      const configured = await providerService.create(team.id, 'OpenAI production', {
        ...openaiConfig,
        apiKey: 'CUSTOM_OPENAI_KEY',
      })
      const unconfigured = await providerService.create(team.id, 'anthropic', {
        api: 'anthropic-messages',
        baseUrl: 'https://api.anthropic.com',
        apiKey: 'UNSET_ANTHROPIC_KEY',
      })
      const legacyConfig = {
        api: 'anthropic-messages',
        baseUrl: 'https://api.kimi.com/coding',
        apiKey: 'literal-kimi-key',
      } satisfies ProviderConfigSerializable
      const legacy = await providerService.create(team.id, 'kimi-coding', legacyConfig)
      const local = await providerService.create(team.id, 'Local Ollama', {
        api: 'openai-completions',
        baseUrl: 'http://localhost:11434/v1',
      })
      vi.stubEnv('AWS_PROFILE', 'test-profile')
      const bedrock = await providerService.create(team.id, 'amazon-bedrock', {
        api: 'bedrock-converse-stream',
      })
      const providers = await providerService.listByTeam(team.id)
      expect(providers).toHaveLength(5)
      expect(providers).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            id: configured.id,
            configured: true,
            refreshUnavailableReason: null,
            config: { ...openaiConfig, apiKey: 'CUSTOM_OPENAI_KEY' },
          }),
          expect.objectContaining({
            id: unconfigured.id,
            configured: false,
            refreshUnavailableReason: null,
          }),
          expect.objectContaining({
            id: legacy.id,
            configured: true,
            refreshUnavailableReason: 'legacy_kimi_connection',
          }),
          expect.objectContaining({
            id: local.id,
            configured: true,
            refreshUnavailableReason: 'unsupported_connection',
          }),
          expect.objectContaining({ id: bedrock.id, configured: true }),
        ]),
      )

      const requests = mockCatalog([])
      await expect(providerService.refreshModels(team.id, unconfigured.id)).resolves.toMatchObject({
        status: 'ready',
        models: [],
      })
      await expect(providerService.refreshModels(team.id, legacy.id)).resolves.toEqual({
        status: 'unavailable',
        reason: 'legacy_kimi_connection',
      })
      expect(requests.map(({ url }) => new URL(url).pathname)).toEqual([
        '/api/models/providers/anthropic',
      ])
      expect(await providerService.getById(legacy.id)).toMatchObject({ config: legacyConfig })
    })

    it('refreshes only the requested provider and filters existing and incompatible models', async () => {
      vi.stubEnv('OPENAI_API_KEY', openaiConfig.apiKey)
      const team = await teamService.ensureDefaultTeam()
      const providers = await providerService.listByTeam(team.id)
      const openai = providers.find(({ name }) => name === 'openai')!
      const existingModels = await providerService.listModelsByProvider(team.id, openai.id)
      const requests = mockCatalog([
        catalogModel(existingModels[0].modelId),
        catalogModel('new-model', {
          compat: { supportsStrictMode: true },
          thinkingLevelMap: { low: 'low' },
        }),
        catalogModel('wrong-api', { api: 'openai-completions' }),
        catalogModel('wrong-url', { baseUrl: 'https://other.example/v1' }),
        catalogModel('wrong-provider', { provider: 'anthropic' }),
        catalogModel('not-chat', { type: 'image' }),
        catalogModel('invalid-compat', { compat: { supportsStrictMode: 'yes' } }),
      ])

      const result = await providerService.refreshModels(team.id, openai.id)
      expect(result).toMatchObject({
        status: 'ready',
        models: [
          {
            modelId: 'new-model',
            name: 'new-model',
            config: {
              ...candidateConfig,
              compat: { supportsStrictMode: true },
              thinkingLevelMap: { low: 'low' },
            },
          },
        ],
      })
      expect(requests.map(({ url }) => new URL(url).pathname)).toEqual([
        '/api/models/providers/openai',
      ])
      expect(requests[0].headers.has('Authorization')).toBe(false)
      expect(JSON.stringify(result)).not.toContain(openaiConfig.apiKey)
      expect(await providerService.listModelsByProvider(team.id, openai.id)).toEqual(existingModels)
      expect(await providerService.listByTeam(team.id)).toEqual(providers)
    })

    it('uses the versioned public OpenRouter catalog without sending saved credentials', async () => {
      const openRouterKey = 'saved-openrouter-test-key'
      vi.stubEnv('SHUMAI_TEST_OPENROUTER_KEY', openRouterKey)
      const team = await prisma.team.create({ data: { name: 'OpenRouter' } })
      const baseUrl = 'https://openrouter.ai/api/v1'
      const api = 'openai-completions' as const
      const provider = await providerService.create(team.id, 'openrouter', {
        api,
        baseUrl: baseUrl + '/',
        apiKey: 'SHUMAI_TEST_OPENROUTER_KEY',
      })
      const modelId = 'org/new-openrouter-model'
      const requests: Request[] = []
      vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
        const request = new Request(input, init)
        requests.push(request)
        return Response.json({
          [modelId]: { ...catalogModel(modelId, { api, baseUrl }), provider: 'openrouter' },
        })
      })

      const { models } = readyPreview(await providerService.refreshModels(team.id, provider.id))
      expect(models.map(({ modelId }) => modelId)).toEqual([modelId])
      expect(requests.map(({ url }) => url)).toEqual([
        'https://pi.dev/api/models/providers/openrouter?pi-version=1.7.0',
      ])
      expect(requests[0].headers.has('Authorization')).toBe(false)

      const customProvider = await providerService.update(team.id, provider.id, {
        ...provider.config,
        baseUrl: 'https://openrouter-proxy.example/api/v1',
      })
      await expect(providerService.refreshModels(team.id, customProvider.id)).resolves.toEqual({
        status: 'unavailable',
        reason: 'unsupported_connection',
      })
      expect(requests).toHaveLength(1)
    })

    it('distinguishes a successful empty preview from an upstream error', async () => {
      vi.stubEnv('OPENAI_API_KEY', openaiConfig.apiKey)
      const team = await teamService.ensureDefaultTeam()
      const provider = (await providerService.listByTeam(team.id)).find(
        ({ name }) => name === 'openai',
      )!
      mockCatalog([])
      await expect(providerService.refreshModels(team.id, provider.id)).resolves.toMatchObject({
        status: 'ready',
        models: [],
      })
      vi.restoreAllMocks()
      const fetchMock = vi.spyOn(globalThis, 'fetch')
      fetchMock.mockResolvedValueOnce(new Response(null, { status: 404 }))
      await expect(providerService.refreshModels(team.id, provider.id)).resolves.toEqual({
        status: 'unavailable',
        reason: 'catalog_unavailable',
      })
      fetchMock.mockResolvedValueOnce(Response.json({ error: 'malformed catalog' }))
      await expect(providerService.refreshModels(team.id, provider.id)).rejects.toMatchObject({
        status: 502,
      })
      fetchMock.mockRejectedValueOnce(new DOMException('Timed out', 'TimeoutError'))

      await expect(providerService.refreshModels(team.id, provider.id)).rejects.toMatchObject({
        status: 502,
      })
    })

    it('imports only the selected models once and preserves existing models and settings', async () => {
      vi.stubEnv('OPENAI_API_KEY', openaiConfig.apiKey)
      const team = await teamService.ensureDefaultTeam()
      const provider = (await providerService.listByTeam(team.id)).find(
        ({ name }) => name === 'openai',
      )!
      const original = await providerService.getById(provider.id)
      const existing = await providerService.listModelsByProvider(team.id, provider.id)
      mockCatalog([catalogModel('new-model'), catalogModel('unselected-model')])
      const preview = readyPreview(await providerService.refreshModels(team.id, provider.id))
      const selection = { providerUpdatedAt: preview.providerUpdatedAt, modelIds: ['new-model'] }

      await expect(providerService.importModels(team.id, provider.id, selection)).resolves.toEqual({
        addedModels: 1,
      })
      await expect(providerService.importModels(team.id, provider.id, selection)).resolves.toEqual({
        addedModels: 0,
      })
      expect(await providerService.listModelsByProvider(team.id, provider.id)).toEqual([
        expect.objectContaining({ modelId: 'new-model', config: candidateConfig }),
        ...existing,
      ])
      expect(await providerService.getById(provider.id)).toEqual(original)
    })

    it('rejects out-of-team, unknown, and stale selections without adding models', async () => {
      const team = await prisma.team.create({ data: { name: 'Refresh Team' } })
      const otherTeam = await prisma.team.create({ data: { name: 'Other Team' } })
      const provider = await providerService.create(team.id, 'openai', openaiConfig)
      const requests = mockCatalog([catalogModel('new-model')])
      await expect(providerService.refreshModels(otherTeam.id, provider.id)).rejects.toMatchObject({
        status: 404,
      })
      expect(requests).toHaveLength(0)

      const preview = readyPreview(await providerService.refreshModels(team.id, provider.id))
      const selection = { providerUpdatedAt: preview.providerUpdatedAt, modelIds: ['new-model'] }
      await expect(
        providerService.importModels(otherTeam.id, provider.id, selection),
      ).rejects.toMatchObject({ status: 404 })
      await expect(
        providerService.importModels(team.id, provider.id, {
          ...selection,
          modelIds: ['new-model', 'unknown'],
        }),
      ).rejects.toMatchObject({ status: 409 })

      await providerService.update(team.id, provider.id, { ...openaiConfig, apiKey: 'changed-key' })
      await expect(
        providerService.importModels(team.id, provider.id, selection),
      ).rejects.toMatchObject({ status: 409 })
      expect(await providerService.listModelsByProvider(team.id, provider.id)).toEqual([])
    })

    it('refreshes legacy Azure connections using only configured deployment mappings', async () => {
      vi.stubEnv('AZURE_OPENAI_DEPLOYMENT_NAME_MAP', undefined)
      const team = await prisma.team.create({ data: { name: 'Azure models' } })
      const provider = await providerService.create(team.id, 'azure-openai-responses', {
        api: 'azure-openai-responses',
        baseUrl: 'https://example.openai.azure.com/openai/v1',
      })
      const azure = { provider: 'azure', api: 'azure-openai-responses', baseUrl: '' }
      const requests = mockCatalog([
        catalogModel('gpt-deployed', azure),
        catalogModel('gpt-unmapped', azure),
      ])
      await expect(providerService.refreshModels(team.id, provider.id)).resolves.toEqual({
        status: 'unavailable',
        reason: 'azure_deployment_required',
      })
      vi.stubEnv('AZURE_OPENAI_DEPLOYMENT_NAME_MAP', 'gpt-deployed=team-deployment')
      const preview = readyPreview(await providerService.refreshModels(team.id, provider.id))
      expect(preview.models.map(({ modelId }) => modelId)).toEqual(['gpt-deployed'])
      expect(requests.map(({ url }) => new URL(url).pathname)).toEqual([
        '/api/models/providers/azure',
      ])
    })
  })
})
