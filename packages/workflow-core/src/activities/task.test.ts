import { describe, it, expect } from 'vitest'
import { prisma } from '@shumai/db'
import { mediaFixture, setupTestDbHooks } from '@shumai/db/test'
import {
  getAssetActivity,
  updateTaskStatusActivity,
  updateAssetStatusActivity,
  updateTaskUsageActivity,
} from './task'
import { WorkflowTaskStatus, WorkflowTaskType, AssetStatus } from '@shumai/db'

describe('Task Activities', () => {
  setupTestDbHooks()

  it('excludes the archived original from workflow inputs while retaining other renditions', async () => {
    const asset = await prisma.asset.create({
      data: {
        name: 'clip.mp4',
        type: 'file',
        status: 'processed',
        storageKey: { create: { key: 'clip.mp4', isArchived: true } },
        media: mediaFixture({ videoTranscodes: [{ key: 'clip.mp4' }, { key: 'clip-480p.mp4' }] }),
      },
    })
    const input = await getAssetActivity(asset.id)
    expect(input).not.toBeNull()
    expect(input?.media?.videoTranscodes.map((t) => t.key)).toEqual(['clip-480p.mp4'])
  })

  it('should update task status', async () => {
    const task = await prisma.workflowTask.create({
      data: {
        assetId: 'asset-1',
        type: WorkflowTaskType.ai_embedding,
        status: WorkflowTaskStatus.pending,
      },
    })

    await updateTaskStatusActivity({
      taskId: task.id,
      status: WorkflowTaskStatus.processing,
    })

    const updated = await prisma.workflowTask.findUnique({ where: { id: task.id } })
    expect(updated?.status).toBe(WorkflowTaskStatus.processing)
  })

  it('should update asset status', async () => {
    const asset = await prisma.asset.create({
      data: {
        name: 'test.mp4',
        storageKey: { create: { key: 'test.mp4' } },
        status: 'uploaded',
        type: 'file',
      },
    })

    await updateAssetStatusActivity({
      assetId: asset.id,
      status: AssetStatus.processing,
    })

    const updated = await prisma.asset.findUnique({ where: { id: asset.id } })
    expect(updated?.status).toBe(AssetStatus.processing)
  })

  it('should update asset status to failed and store truncated error message in media', async () => {
    const asset = await prisma.asset.create({
      data: {
        name: 'test-fail.mp4',
        storageKey: { create: { key: 'test-fail.mp4' } },
        status: AssetStatus.processing,
        type: 'file',
        media: {
          original: null,
          videoTranscodes: [],
          imageTranscodes: [],
          duration: 10,
          filesize: 1000,
          frames: 300,
          finishedAt: '',
          metadata: null,
        },
      },
    })

    const longError = 'x'.repeat(600)
    await updateAssetStatusActivity({
      assetId: asset.id,
      status: AssetStatus.failed,
      error: longError,
    })

    const updated = await prisma.asset.findUnique({ where: { id: asset.id } })
    expect(updated?.status).toBe(AssetStatus.failed)
    const media = updated?.media as PrismaJson.MediaInfo
    expect(media?.error).toBe('x'.repeat(500))
    expect(media?.duration).toBe(10)
  })

  it('should NOT overwrite processed status or inject error when asset is already processed', async () => {
    const asset = await prisma.asset.create({
      data: {
        name: 'already-processed.mp4',
        storageKey: { create: { key: 'already-processed.mp4' } },
        status: AssetStatus.processed,
        type: 'file',
        media: {
          original: null,
          videoTranscodes: [],
          imageTranscodes: [],
          duration: 10,
          filesize: 1000,
          frames: 300,
          finishedAt: '2026-01-01T00:00:00Z',
          metadata: null,
        },
      },
    })

    await updateAssetStatusActivity({
      assetId: asset.id,
      status: AssetStatus.failed,
      error: 'Some post-transcode error',
    })

    const updated = await prisma.asset.findUnique({ where: { id: asset.id } })
    expect(updated?.status).toBe(AssetStatus.processed)
    const media = updated?.media as PrismaJson.MediaInfo
    expect(media?.error).toBeUndefined()
  })

  it('should NOT overwrite trashed status when asset is soft-deleted (isDeleted: true)', async () => {
    const asset = await prisma.asset.create({
      data: {
        name: 'trashed-video.mp4',
        storageKey: { create: { key: 'trashed-video.mp4' } },
        status: AssetStatus.trashed,
        isDeleted: true,
        type: 'file',
      },
    })

    await updateAssetStatusActivity({
      assetId: asset.id,
      status: AssetStatus.processed,
    })

    const updated = await prisma.asset.findUnique({ where: { id: asset.id } })
    expect(updated?.status).toBe(AssetStatus.trashed)
    expect(updated?.isDeleted).toBe(true)
  })

  it('should update task usage', async () => {
    const task = await prisma.workflowTask.create({
      data: {
        assetId: 'asset-1',
        type: WorkflowTaskType.ai_embedding,
        status: WorkflowTaskStatus.pending,
      },
    })

    await updateTaskUsageActivity({
      taskId: task.id,
      inputTokens: 100,
      outputTokens: 200,
      model: 'gpt-4o',
    })

    const updated = await prisma.workflowTask.findUnique({ where: { id: task.id } })
    expect(updated?.inputTokens).toBe(100)
    expect(updated?.outputTokens).toBe(200)
    expect(updated?.model).toBe('gpt-4o')
  })

  it('should not throw error when updating status of a non-existent or purged task', async () => {
    await expect(
      updateTaskStatusActivity({
        taskId: 'non-existent-task-id',
        status: WorkflowTaskStatus.failed,
      }),
    ).resolves.not.toThrow()
  })
})
