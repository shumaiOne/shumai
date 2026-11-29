import { prisma } from '@shumai/db'
import {
  CreateModelRequest,
  ImportProviderModelsRequest,
  ProviderConfigSerializable,
  ProviderModelRefreshResponse,
  providerModelSchema,
  UpdateModelRequest,
} from '@shumai/dtos'
import { getBuiltinProvidersMap } from '@shumai/core/src/provider/builtin'
import { HTTPException } from 'hono/http-exception'
import { z } from 'zod'
import {
  discoverProviderModels,
  getRefreshConnection,
  isCurrentModelSelection,
  signModelPreview,
} from './model-refresh'

type ProviderModel = z.infer<typeof providerModelSchema>

export class ProviderService {
  constructor(private readonly prismaClient: typeof prisma = prisma) {}

  async initBuiltinProviders(teamId: string) {
    const team = await this.prismaClient.team.findUnique({
      where: { id: teamId },
      include: {
        _count: {
          select: { providers: true },
        },
      },
    })

    if (team && team._count.providers === 0) {
      const builtinProviders = getBuiltinProvidersMap()
      // We insert them one by one in reverse order to ensure that the
      // popular providers (first in builtinProviders) get the highest ULIDs
      // and appear first when sorted by id DESC.
      const entries = Object.entries(builtinProviders).reverse()
      for (const [name, data] of entries) {
        await this.prismaClient.provider.create({
          data: {
            teamId: team.id,
            name,
            config: data.config,
            isBuiltin: true,
            models: {
              create: data.models.map((m) => ({
                modelId: m.modelId,
                name: m.name,
                config: m.config,
              })),
            },
          },
        })
      }
    }
  }

  async listByTeam(teamId: string) {
    const providers = await this.prismaClient.provider.findMany({
      where: { teamId },
      include: {
        _count: {
          select: { models: true },
        },
      },
      orderBy: { id: 'desc' },
    })

    return providers.map(
      ({ _count, id, teamId, name, config, isBuiltin, createdAt, updatedAt }) => {
        const connection = getRefreshConnection(name, config)
        return {
          id,
          teamId,
          name,
          config,
          isBuiltin,
          createdAt,
          updatedAt,
          modelsCount: _count.models,
          configured: connection.configured,
          refreshUnavailableReason: connection.unavailableReason,
        }
      },
    )
  }

  async getById(id: string) {
    return this.prismaClient.provider.findUnique({
      where: { id },
    })
  }

  async listModelsByProvider(teamId: string, providerId: string) {
    return this.prismaClient.model.findMany({
      where: {
        providerId,
        provider: { teamId },
      },
      orderBy: { id: 'desc' },
    })
  }

  async create(
    teamId: string,
    name: string,
    config: ProviderConfigSerializable,
    models: ProviderModel[] = [],
  ) {
    return this.prismaClient.provider.create({
      data: {
        teamId,
        name,
        config,
        models: {
          create: models.map((m) => ({
            modelId: m.modelId,
            name: m.name,
            config: m.config,
          })),
        },
      },
      include: { models: true },
    })
  }

  async update(
    teamId: string,
    id: string,
    config: ProviderConfigSerializable,
    models?: ProviderModel[],
    name?: string,
  ) {
    return this.prismaClient.$transaction(async (tx) => {
      const provider = await tx.provider.update({
        where: { id, teamId },
        data: { config, ...(name ? { name } : {}) },
      })

      if (models !== undefined) {
        const existingModels = await tx.model.findMany({
          where: { providerId: id },
        })

        const existingByModelId = new Map(existingModels.map((m) => [m.modelId, m]))
        const incomingModelIds = new Set(models.map((m) => m.modelId))

        // Delete models that are no longer in the incoming list
        const modelsToDelete = existingModels.filter((m) => !incomingModelIds.has(m.modelId))
        if (modelsToDelete.length > 0) {
          await tx.model.deleteMany({
            where: {
              id: { in: modelsToDelete.map((m) => m.id) },
            },
          })
        }

        // Update existing models or create new ones
        for (const m of models) {
          const existing = existingByModelId.get(m.modelId)
          const modelConfig = {
            ...m.config,
            api: m.config?.api || config.api,
          }
          if (existing) {
            await tx.model.update({
              where: { id: existing.id },
              data: {
                name: m.name,
                config: modelConfig,
              },
            })
          } else {
            await tx.model.create({
              data: {
                providerId: id,
                modelId: m.modelId,
                name: m.name,
                config: modelConfig,
              },
            })
          }
        }
      } else if (config.api) {
        // Propagate provider API protocol change to all existing models
        const existingModels = await tx.model.findMany({
          where: { providerId: id },
        })
        for (const m of existingModels) {
          const currentConfig = m.config
          if (currentConfig.api !== config.api) {
            await tx.model.update({
              where: { id: m.id },
              data: {
                config: {
                  ...currentConfig,
                  api: config.api,
                },
              },
            })
          }
        }
      }

      return { ...provider, models: await tx.model.findMany({ where: { providerId: id } }) }
    })
  }

  async createModel(teamId: string, providerId: string, data: CreateModelRequest) {
    const provider = await this.prismaClient.provider.findUnique({
      where: { id: providerId, teamId },
    })
    if (!provider) {
      throw new Error('Provider not found')
    }

    const existing = await this.prismaClient.model.findFirst({
      where: {
        providerId,
        modelId: data.modelId,
      },
    })
    if (existing) {
      throw new Error(`Model with id "${data.modelId}" already exists for this provider`)
    }

    return this.prismaClient.model.create({
      data: {
        providerId,
        modelId: data.modelId,
        name: data.name ?? '',
        config: data.config,
      },
    })
  }

  async updateModel(
    teamId: string,
    providerId: string,
    modelDbId: string,
    data: UpdateModelRequest,
  ) {
    const provider = await this.prismaClient.provider.findUnique({
      where: { id: providerId, teamId },
    })
    if (!provider) {
      throw new Error('Provider not found')
    }

    const model = await this.prismaClient.model.findFirst({
      where: { id: modelDbId, providerId },
    })
    if (!model) {
      throw new Error('Model not found')
    }

    if (data.modelId && data.modelId !== model.modelId) {
      const existingWithNewId = await this.prismaClient.model.findFirst({
        where: {
          providerId,
          modelId: data.modelId,
        },
      })
      if (existingWithNewId) {
        throw new Error(`Model with id "${data.modelId}" already exists for this provider`)
      }
    }

    return this.prismaClient.model.update({
      where: { id: modelDbId },
      data: {
        ...(data.modelId ? { modelId: data.modelId } : {}),
        ...(data.name !== undefined ? { name: data.name } : {}),
        ...(data.config ? { config: data.config } : {}),
      },
    })
  }

  async deleteModel(teamId: string, providerId: string, modelDbId: string) {
    const provider = await this.prismaClient.provider.findUnique({
      where: { id: providerId, teamId },
    })
    if (!provider) {
      throw new Error('Provider not found')
    }

    const model = await this.prismaClient.model.findFirst({
      where: { id: modelDbId, providerId },
    })
    if (!model) {
      throw new Error('Model not found')
    }

    return this.prismaClient.model.delete({
      where: { id: modelDbId },
    })
  }

  async delete(teamId: string, id: string) {
    const provider = await this.prismaClient.provider.findUnique({
      where: { id, teamId },
    })

    if (!provider) {
      throw new Error('Provider not found')
    }

    return this.prismaClient.provider.delete({
      where: { id, teamId },
    })
  }

  async refreshModels(teamId: string, providerId: string): Promise<ProviderModelRefreshResponse> {
    const provider = await this.prismaClient.provider.findUnique({
      where: { id: providerId, teamId },
      include: { models: { select: { modelId: true } } },
    })
    if (!provider) throw new HTTPException(404, { message: 'Provider not found' })

    const connection = getRefreshConnection(provider.name, provider.config)
    if (connection.unavailableReason) {
      return { status: 'unavailable', reason: connection.unavailableReason }
    }
    const models = await discoverProviderModels(connection, provider.config)
    const existingIds = new Set(provider.models.map(({ modelId }) => modelId))
    return {
      status: 'ready',
      models: signModelPreview(
        provider,
        connection.apiKey,
        models.filter(({ modelId }) => !existingIds.has(modelId)),
      ),
    }
  }

  async importModels(teamId: string, providerId: string, { models }: ImportProviderModelsRequest) {
    return this.prismaClient.$transaction(async (tx) => {
      // Keep the connection stable until the validated selection has been inserted.
      const [locked] = await tx.$queryRaw<{ id: string }[]>`
        SELECT id FROM providers WHERE id = ${providerId} AND team_id = ${teamId} FOR NO KEY UPDATE
      `
      if (!locked) throw new HTTPException(404, { message: 'Provider not found' })
      const provider = await tx.provider.findUniqueOrThrow({ where: { id: providerId } })

      const connection = getRefreshConnection(provider.name, provider.config)
      if (
        connection.unavailableReason ||
        !models.every((model) => isCurrentModelSelection(provider, connection.apiKey, model))
      ) {
        throw new HTTPException(409, { message: 'Refresh the model list before importing' })
      }

      const { count } = await tx.model.createMany({
        data: models.map(({ modelId, name, config }) => ({ providerId, modelId, name, config })),
        skipDuplicates: true,
      })
      return { addedModels: count }
    })
  }
}

export const providerService = new ProviderService()
