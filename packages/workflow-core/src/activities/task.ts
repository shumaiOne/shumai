import { availableMedia } from '@shumai/core/src/transcode/available-media'
import { prisma } from '@shumai/db'
import { WorkflowTaskStatus, AssetStatus, AssetType, Prisma } from '@shumai/db'
import { defineStep } from '../workflow-utils'

export const getAssetStatusActivity = defineStep(async function getAssetStatusActivity(params: {
  assetId: string
}): Promise<AssetStatus | null> {
  const asset = await prisma.asset.findUnique({
    where: { id: params.assetId },
    select: { status: true },
  })
  return asset?.status || null
})

export const getAssetActivity = defineStep(async function getAssetActivity(assetId: string) {
  const asset = await prisma.asset.findUnique({
    where: { id: assetId },
    include: {
      storageKey: true,
      project: {
        include: {
          team: true,
        },
      },
    },
  })

  if (asset && asset.type === AssetType.version_stack) {
    const latestVersion = await prisma.asset.findFirst({
      where: { parentId: asset.id, isDeleted: false },
      orderBy: { sortIndex: 'asc' },
      include: {
        storageKey: true,
        project: {
          include: {
            team: true,
          },
        },
      },
    })

    if (latestVersion) {
      return {
        ...latestVersion,
        media: availableMedia(latestVersion),
        sizeByte: Number(latestVersion.sizeByte),
        project: latestVersion.project ?? asset.project,
      }
    }
  }

  if (!asset) return null

  return {
    ...asset,
    media: availableMedia(asset),
    sizeByte: Number(asset.sizeByte),
  }
})

export interface UpdateTaskStatusParams {
  taskId: string
  status: WorkflowTaskStatus
  output?: unknown
}

export const updateTaskStatusActivity = defineStep(
  async function updateTaskStatusActivity(params: UpdateTaskStatusParams): Promise<void> {
    await prisma.workflowTask.updateMany({
      where: { id: params.taskId },
      data: {
        status: params.status,
        output: params.output as PrismaJson.WorkflowTaskOutput,
      },
    })
  },
  { runOnCancel: true },
)

export interface UpdateAssetStatusParams {
  assetId: string
  status: AssetStatus
  error?: string
}

export const updateAssetStatusActivity = defineStep(
  async function updateAssetStatusActivity(params: UpdateAssetStatusParams): Promise<void> {
    if (params.status === AssetStatus.failed) {
      const asset = await prisma.asset.findUnique({
        where: { id: params.assetId },
        select: { media: true, status: true },
      })
      // Never overwrite an asset that has already completed media processing or is archived
      if (
        asset?.status === AssetStatus.processed ||
        asset?.status === AssetStatus.archived ||
        asset?.status === AssetStatus.archiving ||
        asset?.status === AssetStatus.restoring
      ) {
        return
      }
      const data: Prisma.AssetUpdateInput = { status: params.status }
      if (params.error !== undefined) {
        const existingMedia = (asset?.media as PrismaJson.MediaInfo | null) || {}
        data.media = {
          ...existingMedia,
          error: params.error.slice(0, 500),
        } as PrismaJson.MediaInfo
      }
      await prisma.asset.updateMany({
        where: { id: params.assetId, isDeleted: false, status: { not: AssetStatus.processed } },
        data,
      })
      return
    }

    await prisma.asset.updateMany({
      where: { id: params.assetId, isDeleted: false },
      data: { status: params.status },
    })
  },
  { runOnCancel: true },
)

export interface UpdateTaskUsageParams {
  taskId: string
  inputTokens: number
  outputTokens: number
  model: string
}

export const updateTaskUsageActivity = defineStep(async function updateTaskUsageActivity(
  params: UpdateTaskUsageParams,
): Promise<void> {
  await prisma.workflowTask.updateMany({
    where: { id: params.taskId },
    data: {
      inputTokens: params.inputTokens,
      outputTokens: params.outputTokens,
      model: params.model,
    },
  })
})

export interface UpdateWorkflowTaskParams {
  taskId: string
  status?: WorkflowTaskStatus
  heartbeat?: boolean
  output?: unknown
  inputTokens?: number
  outputTokens?: number
  model?: string | null
}

export const updateWorkflowTaskActivity = defineStep(
  async function updateWorkflowTaskActivity(params: UpdateWorkflowTaskParams): Promise<void> {
    await prisma.workflowTask.updateMany({
      where: { id: params.taskId },
      data: {
        ...(params.status !== undefined ? { status: params.status } : {}),
        ...(params.heartbeat ? { heartbeat: new Date() } : {}),
        ...(params.output !== undefined
          ? { output: params.output as PrismaJson.WorkflowTaskOutput }
          : {}),
        ...(params.inputTokens !== undefined ? { inputTokens: params.inputTokens } : {}),
        ...(params.outputTokens !== undefined ? { outputTokens: params.outputTokens } : {}),
        ...(params.model !== undefined ? { model: params.model } : {}),
      },
    })
  },
  { runOnCancel: true },
)
