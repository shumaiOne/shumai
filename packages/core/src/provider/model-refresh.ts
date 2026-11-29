import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto'
import { InMemoryCredentialStore } from '@earendil-works/pi-ai'
import { getBuiltinModels, getBuiltinProviders } from '@earendil-works/pi-ai/providers/all'
import {
  providerConfigSchema,
  providerModelConfigSchema,
  type ProviderConfigSerializable,
  type ProviderRefreshUnavailableReason,
  type RefreshedProviderModel,
} from '@shumai/dtos'
import { HTTPException } from 'hono/http-exception'

type RefreshConnection =
  | { configured: boolean; unavailableReason: ProviderRefreshUnavailableReason }
  | { configured: true; unavailableReason: null; piProviderId: string; apiKey: string }

type SelectionProvider = {
  id: string
  teamId: string
  updatedAt: Date
}

type ModelCandidate = Omit<RefreshedProviderModel, 'selectionToken'>

const PREVIEW_LIFETIME_MS = 15 * 60 * 1000
const REFRESH_TIMEOUT_MS = 30_000
const localSigningKey = randomBytes(32)
const builtinConnections = new Map<string, Set<string>>(
  getBuiltinProviders().map((id) => [
    id,
    new Set(getBuiltinModels(id).map((model) => connectionKey(model.api, model.baseUrl))),
  ]),
)

function connectionKey(api: string, baseUrl: string | undefined): string {
  return JSON.stringify([api, (baseUrl ?? '').replace(/\/+$/, '')])
}

function resolveSavedKey(value: string | undefined): string | undefined {
  const key = value?.trim()
  if (!key) return undefined
  const envValue = process.env[key]?.trim()
  if (envValue) return envValue
  if (/^[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+$/.test(key) || Object.hasOwn(process.env, key)) {
    return undefined
  }
  return key
}

export function getRefreshConnection(
  name: string,
  config: ProviderConfigSerializable,
): RefreshConnection {
  const apiKey = resolveSavedKey(config.apiKey)
  if (!apiKey) return { configured: false, unavailableReason: 'missing_credentials' }
  if (!providerConfigSchema.shape.api.safeParse(config.api).success) {
    return { configured: true, unavailableReason: 'unsupported_connection' }
  }

  const key = connectionKey(config.api, config.baseUrl)
  const providerName = name === 'azure-openai-responses' ? 'azure' : name
  const namedConnections = builtinConnections.get(providerName)
  if (namedConnections?.has(key)) {
    return { configured: true, unavailableReason: null, piProviderId: providerName, apiKey }
  }
  // A renamed provider can still be recognized when its saved connection uniquely identifies it.
  if (!namedConnections && config.baseUrl) {
    const matches = [...builtinConnections].filter(([, connections]) => connections.has(key))
    if (matches.length === 1) {
      return { configured: true, unavailableReason: null, piProviderId: matches[0][0], apiKey }
    }
  }
  return { configured: true, unavailableReason: 'unsupported_connection' }
}

export async function discoverProviderModels(
  connection: Extract<RefreshConnection, { unavailableReason: null }>,
  config: ProviderConfigSerializable,
): Promise<ModelCandidate[]> {
  const { piProviderId, apiKey } = connection
  const { ModelRuntime } = await import('@earendil-works/pi-coding-agent')
  const credentials = new InMemoryCredentialStore()
  await credentials.modify(piProviderId, async () => ({ type: 'api_key', key: apiKey }))
  const runtime = await ModelRuntime.create({
    credentials,
    modelsPath: null,
    refreshOnCreate: false,
  })
  const result = await runtime.refresh({
    providers: [piProviderId],
    allowNetwork: true,
    force: true,
    signal: AbortSignal.timeout(REFRESH_TIMEOUT_MS),
  })
  if (result.aborted || result.errors.has(piProviderId)) {
    throw new HTTPException(502, { message: 'Could not refresh provider models' })
  }

  const key = connectionKey(config.api, config.baseUrl)
  return runtime.getModels(piProviderId).flatMap((model) => {
    if (
      typeof model.id !== 'string' ||
      !model.id ||
      typeof model.baseUrl !== 'string' ||
      connectionKey(model.api, model.baseUrl) !== key
    ) {
      return []
    }
    const modelConfig = providerModelConfigSchema.safeParse({
      api: model.api,
      reasoning: model.reasoning,
      input: model.input,
      contextWindow: model.contextWindow,
      maxTokens: model.maxTokens,
      cost: model.cost,
    })
    if (!modelConfig.success) return []
    const name = typeof model.name === 'string' && model.name ? model.name : model.id
    return [{ modelId: model.id, name, config: modelConfig.data }]
  })
}

function signSelection(
  provider: SelectionProvider,
  apiKey: string,
  model: ModelCandidate,
  expiresAt: number,
): Buffer {
  const key = process.env.BETTER_AUTH_SECRET || localSigningKey
  return createHmac('sha256', key)
    .update(
      JSON.stringify([
        'shumai-provider-model-refresh:v1',
        provider.teamId,
        provider.id,
        provider.updatedAt,
        apiKey,
        expiresAt,
        model.modelId,
        model.name,
        providerModelConfigSchema.parse(model.config),
      ]),
    )
    .digest()
}

export function signModelPreview(
  provider: SelectionProvider,
  apiKey: string,
  models: ModelCandidate[],
): RefreshedProviderModel[] {
  const expiresAt = Date.now() + PREVIEW_LIFETIME_MS
  return models.map((model) => ({
    ...model,
    selectionToken: `${expiresAt}.${signSelection(provider, apiKey, model, expiresAt).toString('base64url')}`,
  }))
}

export function isCurrentModelSelection(
  provider: SelectionProvider,
  apiKey: string,
  model: RefreshedProviderModel,
): boolean {
  const match = /^(\d{13})\.([\w-]{43})$/.exec(model.selectionToken)
  if (!match) return false
  const expiresAt = Number(match[1])
  if (expiresAt <= Date.now()) return false
  const signature = Buffer.from(match[2], 'base64url')
  return timingSafeEqual(signature, signSelection(provider, apiKey, model, expiresAt))
}
