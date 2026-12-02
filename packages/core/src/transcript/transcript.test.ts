import { prisma, WorkflowTaskType } from '@shumai/db'
import { setupTestDbHooks } from '@shumai/db/test'
import { transcriptionErrors } from '@shumai/dtos'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { transcriptService } from './transcript'

describe('TranscriptService', () => {
  setupTestDbHooks()
  let assetId: string
  let projectId: string
  const model = 'whisper-tiny'
  const segments = [{ startMs: 125, endMs: 1425, text: 'Original segment' }]

  beforeEach(async () => {
    vi.stubEnv('EMBEDDING_PROVIDER', 'gemma-embedding-2-openai')
    const team = await prisma.team.create({ data: { name: 'Transcript test' } })
    const project = await prisma.project.create({
      data: { name: 'Transcript test', teamId: team.id },
    })
    projectId = project.id
    const asset = await prisma.asset.create({
      data: {
        name: 'Video',
        type: 'file',
        status: 'processed',
        mediaType: 'video/mp4',
        project: { connect: { id: projectId } },
        storageKey: { create: { key: 'files/transcript-video.mp4' } },
      },
    })
    assetId = asset.id
    vi.spyOn(globalThis, 'fetch').mockImplementation(async () =>
      Response.json({
        model,
        languages: [
          { code: 'en', name: 'English' },
          { code: 'zh', name: 'Chinese' },
        ],
      }),
    )
  })

  afterEach(() => {
    vi.restoreAllMocks()
    vi.unstubAllEnvs()
  })

  async function generateAndStart(language: string | null) {
    const result = await transcriptService.generate(assetId, language)
    if (result.kind !== 'queued') throw new Error(`Unexpected generation result ${result.kind}`)
    await prisma.workflowTask.update({
      where: { id: result.taskId },
      data: { status: 'processing' },
    })
    return result.taskId
  }

  it('validates provider capability, language and asset eligibility before queuing', async () => {
    await expect(transcriptService.listLanguages()).resolves.toMatchObject({ model })
    await expect(transcriptService.generate(assetId, 'xx')).rejects.toMatchObject({ status: 400 })
    await prisma.asset.update({ where: { id: assetId }, data: { mediaType: 'image/png' } })
    await expect(transcriptService.generate(assetId, 'en')).rejects.toMatchObject({ status: 400 })

    vi.stubEnv('EMBEDDING_PROVIDER', 'gemini-embedding-2')
    await expect(transcriptService.listLanguages()).rejects.toMatchObject({ status: 503 })
    await expect(transcriptService.generate(assetId, null)).rejects.toMatchObject({ status: 503 })
    expect(await prisma.workflowTask.count({ where: { assetId } })).toBe(0)
  })

  it('serializes requests for an asset and uses its project and workflow type', async () => {
    const results = await Promise.all([
      transcriptService.generate(assetId, 'en'),
      transcriptService.generate(assetId, 'zh'),
    ])

    expect(results.map((result) => result.kind).sort()).toEqual(['busy', 'queued'])
    const tasks = await prisma.workflowTask.findMany({ where: { assetId } })
    expect(tasks).toHaveLength(1)
    expect(tasks[0]).toMatchObject({
      projectId,
      type: WorkflowTaskType.ai_transcription,
      status: 'pending',
    })
    expect(await transcriptService.getStatus(assetId)).toEqual({
      taskId: tasks[0].id,
      status: 'pending',
    })
  })

  it('persists languages independently and preserves saved text on replay and requests for an existing language', async () => {
    const enTaskId = await generateAndStart('en')
    const first = { taskId: enTaskId, assetId, model, language: 'en', segments }
    await transcriptService.saveResult(first)
    const en = await prisma.assetTranscript.findUniqueOrThrow({
      where: { assetIdLanguage: { assetId, language: 'en' } },
    })
    await prisma.assetTranscriptSegment.update({
      where: { transcriptIdPosition: { transcriptId: en.id, position: 0 } },
      data: { text: 'Edited' },
    })
    await transcriptService.saveResult(first)
    expect(await transcriptService.generate(assetId, 'en')).toEqual({
      kind: 'existing',
      transcriptId: en.id,
      language: 'en',
    })

    const autoTaskId = await generateAndStart(null)
    await transcriptService.saveResult({ ...first, taskId: autoTaskId })
    expect(await transcriptService.generate(assetId, null)).toEqual({
      kind: 'existing',
      transcriptId: en.id,
      language: 'en',
    })
    expect(
      await prisma.assetTranscriptSegment.findMany({ where: { transcriptId: en.id } }),
    ).toMatchObject([
      {
        position: 0,
        startMs: 125,
        endMs: 1425,
        text: 'Edited',
      },
    ])

    const zhTaskId = await generateAndStart('zh')
    await transcriptService.saveResult({ ...first, taskId: zhTaskId, language: 'zh' })
    expect(await prisma.assetTranscript.count({ where: { assetId } })).toBe(2)
    expect(await prisma.workflowTask.count({ where: { assetId } })).toBe(3)
    expect(await transcriptService.getStatus(assetId)).toEqual({
      taskId: zhTaskId,
      status: 'completed',
    })

    await prisma.asset.delete({ where: { id: assetId } })
    expect(await prisma.assetTranscript.count({ where: { assetId } })).toBe(0)
    expect(await prisma.assetTranscriptSegment.count({ where: { transcriptId: en.id } })).toBe(0)
  })

  it('completes silence without creating a row for an unknown language', async () => {
    const taskId = await generateAndStart(null)
    await transcriptService.saveResult({ taskId, assetId, model, language: null, segments: [] })
    expect(await transcriptService.getStatus(assetId)).toEqual({ taskId, status: 'no_speech' })
    expect(await transcriptService.generate(assetId, null)).toEqual({ kind: 'no_speech' })
    expect(await prisma.assetTranscript.count({ where: { assetId } })).toBe(0)
  })

  it('preserves a failed job and translates known failure reasons', async () => {
    const taskId = await generateAndStart(null)
    await prisma.workflowTask.update({
      where: { id: taskId },
      data: {
        status: 'failed',
        output: { error: transcriptionErrors.tooLarge },
      },
    })
    await transcriptService.saveResult({ taskId, assetId, model, language: 'en', segments })
    expect(await transcriptService.getStatus(assetId)).toEqual({
      taskId,
      status: 'failed',
      reason: 'tooLarge',
    })
    expect(await prisma.assetTranscript.count({ where: { assetId } })).toBe(0)
  })
})
