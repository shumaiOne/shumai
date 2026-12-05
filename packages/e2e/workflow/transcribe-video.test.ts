import { execFile } from 'node:child_process'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { promisify } from 'node:util'
import { initAgentWorkflows } from '@shumai/agent'
import { assetService } from '@shumai/core/src/asset/asset'
import {
  getArchiveStorageService,
  resetArchiveStorageServiceForTests,
} from '@shumai/core/src/s3/archive-storage'
import { s3Service } from '@shumai/core/src/s3/s3'
import { transcriptService } from '@shumai/core/src/transcript/transcript'
import { transcodeService } from '@shumai/core/src/transcode/transcode'
import { prisma, UserType } from '@shumai/db'
import { setupTestDbHooks } from '@shumai/db/test'
import { initTranscodeWorkflows } from '@shumai/transcode'
import { TaskQueueAgent, TaskQueueArchive, workflowService } from '@shumai/workflow-core'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

const execFileAsync = promisify(execFile)
const bucket = 'shumai-e2e-transcript'
const preview = { key: 'video/180p.mp4', resolution: '180p', width: 32, height: 32 }
const largerProxy = { key: 'video/720p.mp4', resolution: '720p', width: 96, height: 96 }
const languages = {
  model: 'whisper-tiny',
  languages: [
    { code: 'en', name: 'English' },
    { code: 'zh', name: 'Chinese' },
  ],
}

describe('Transcribe video workflow', () => {
  setupTestDbHooks()
  let directory: string
  let provider: ReturnType<typeof Bun.serve>
  let responseStatus = 200
  let firstRequestBusy = false
  let transcription:
    | { language: string | null; segments: Array<{ start: number; end: number; text: string }> }
    | undefined
  let uploads: Array<{
    language: FormDataEntryValue | null
    length: string | null
    hasTransferEncoding: boolean
    model: FormDataEntryValue | null
    format: FormDataEntryValue | null
    audio: Buffer
  }> = []

  beforeAll(async () => {
    directory = await mkdtemp(join(tmpdir(), 'shumai-e2e-transcripts-'))
    await execFileAsync('ffmpeg', [
      '-v',
      'error',
      '-f',
      'lavfi',
      '-i',
      'color=size=64x64:duration=2',
      '-itsoffset',
      '1',
      '-f',
      'lavfi',
      '-i',
      'sine=frequency=440:duration=1',
      '-c:v',
      'mpeg4',
      '-c:a',
      'pcm_s16le',
      join(directory, 'audio.mkv'),
    ])
    const fullProxy = { width: 64, height: 64 }
    for (const [fileName, { width, height }, disableAudio] of [
      ['audio.mp4', fullProxy, false],
      ['silent.mp4', fullProxy, true],
      ['720p.mp4', largerProxy, true],
      ['180p.mp4', preview, true],
    ] as const) {
      await transcodeService.transcodeVideo({
        inputFile: join(directory, 'audio.mkv'),
        outputFile: join(directory, fileName),
        width,
        height,
        frameRate: 25,
        disableAudio,
        hardwareAcceleration: 'off',
      })
    }
    // Replace only the inference server and inspect what the worker sends over HTTP.
    provider = Bun.serve({
      hostname: '127.0.0.1',
      port: 0,
      async fetch(request) {
        const path = new URL(request.url).pathname
        if (path === '/v1/audio/transcriptions/languages') return Response.json(languages)
        if (path !== '/v1/audio/transcriptions' || request.method !== 'POST')
          return new Response(null, { status: 404 })

        const form = await request.formData()
        const file = form.get('file')
        if (!(file instanceof File)) return new Response(null, { status: 400 })
        uploads.push({
          language: form.get('language'),
          length: request.headers.get('content-length'),
          hasTransferEncoding: request.headers.has('transfer-encoding'),
          model: form.get('model'),
          format: form.get('response_format'),
          audio: Buffer.from(await file.arrayBuffer()),
        })
        if (firstRequestBusy && uploads.length === 1) return new Response(null, { status: 429 })
        if (responseStatus !== 200) return new Response(null, { status: responseStatus })
        return Response.json(
          transcription ?? {
            language: form.get('language') ?? 'en',
            segments: [{ start: 1.012, end: 1.875, text: 'Hello' }],
          },
        )
      },
    })
    vi.stubEnv('S3_BUCKET', bucket)
    vi.stubEnv('EMBEDDING_PROVIDER', 'gemma-embedding-2-openai')
    vi.stubEnv('GEMMA_EMBEDDING_OPENAI_BASE_URL', `${provider.url}v1/embeddings/`)
    vi.stubEnv('ARCHIVE_STORAGE_BACKEND', 'local')
    vi.stubEnv('ARCHIVE_LOCAL_ROOT', join(directory, 'archive'))
    resetArchiveStorageServiceForTests()
    initAgentWorkflows()
    initTranscodeWorkflows()
    await workflowService.startWorkers([TaskQueueAgent, TaskQueueArchive])
  })

  beforeEach(() => {
    uploads = []
    responseStatus = 200
    firstRequestBusy = false
    transcription = undefined
  })

  afterAll(async () => {
    await workflowService.shutdownWorkers()
    workflowService.close()
    await provider?.stop(true)
    await s3Service.deletePrefix(bucket, '')
    if (directory) await rm(directory, { recursive: true, force: true })
    resetArchiveStorageServiceForTests()
    vi.unstubAllEnvs()
  })

  async function createVideo(name: string, originalKey = 'video/unavailable-original.mkv') {
    const team = await prisma.team.create({ data: { name: 'Transcription E2E' } })
    await prisma.agent.create({
      data: {
        type: 'transcription',
        config: { provider: '', model: '' },
        team: { connect: { id: team.id } },
        user: {
          create: {
            name: 'Transcript Agent',
            email: `${team.id}@transcripts.test`,
            type: UserType.agent,
          },
        },
      },
    })
    const project = await prisma.project.create({ data: { name: 'Videos', teamId: team.id } })
    const fullProxy = { key: `video/${name}`, resolution: '480p', width: 64, height: 64 }
    await Promise.all(
      [preview, largerProxy, fullProxy].map(({ key }) =>
        s3Service.uploadFileToKey(join(directory, basename(key)), key, 'video/mp4'),
      ),
    )
    return await prisma.asset.create({
      data: {
        name,
        type: 'file',
        status: 'processed',
        project: { connect: { id: project.id } },
        mediaType: 'video/x-matroska',
        storageKey: { create: { key: originalKey } },
        media: {
          proxyType: 'video',
          videoTranscodes: [largerProxy, preview, fullProxy],
          videoPreview: preview,
          imageTranscodes: [],
          duration: 2,
          filesize: 0,
          frames: 50,
          finishedAt: new Date().toISOString(),
          metadata: null,
          original: null,
        },
      },
    })
  }

  async function startTranscript(assetId: string, language: string | null) {
    const result = await transcriptService.generate(assetId, language)
    if (result.kind !== 'queued') throw new Error(`Unexpected generation result ${result.kind}`)
    return {
      assetId,
      task: await prisma.workflowTask.findUniqueOrThrow({ where: { id: result.taskId } }),
    }
  }

  async function submitVideo(name: string, language: string | null) {
    const asset = await createVideo(name)
    return await startTranscript(asset.id, language)
  }

  it('generates and saves a transcript after the archive workflow moves the original', async () => {
    const originalKey = 'video/archive-original.mkv'
    await s3Service.uploadFileToKey(join(directory, 'audio.mkv'), originalKey, 'video/x-matroska')
    const asset = await createVideo('audio.mp4', originalKey)
    const { taskIds } = await assetService.archiveAssets([asset.id])
    expect(taskIds).toHaveLength(1)
    const archiveTask = await prisma.workflowTask.findUniqueOrThrow({ where: { id: taskIds[0] } })
    await workflowService.executeWait(archiveTask, 20_000)
    await expect(prisma.asset.findUnique({ where: { id: asset.id } })).resolves.toMatchObject({
      status: 'archived',
    })
    await expect(s3Service.headObject(bucket, originalKey)).rejects.toThrow('NoSuchKey')
    await expect(getArchiveStorageService().headObject(originalKey)).resolves.toMatchObject({
      size: expect.any(Number),
    })

    const { task } = await startTranscript(asset.id, 'en')
    await workflowService.executeWait(task, 20_000)

    expect(uploads).toHaveLength(1)
    await expect(transcriptService.getSavedTranscript(asset.id, 'en')).resolves.toMatchObject({
      segments: [{ startMs: 1012, endMs: 1875, text: 'Hello' }],
    })
  }, 45_000)

  it('uses the smallest full proxy to send a timeline-aligned WAV and saves the detected language and segments after retrying a busy server', async () => {
    firstRequestBusy = true
    const { task, assetId } = await submitVideo('audio.mp4', null)
    await workflowService.executeWait(task, 20_000)

    expect(uploads).toHaveLength(2)
    const upload = uploads[1]
    expect(upload).toMatchObject({
      language: null,
      hasTransferEncoding: false,
      model: 'whisper-tiny',
      format: 'verbose_json',
    })
    expect(Number(upload.length)).toBeGreaterThan(upload.audio.length)
    expect(upload.audio.toString('ascii', 0, 4)).toBe('RIFF')
    expect(upload.audio.readUInt16LE(22)).toBe(1)
    expect(upload.audio.readUInt32LE(24)).toBe(16_000)
    expect(upload.audio.readUInt16LE(34)).toBe(16)
    const pcm = upload.audio.indexOf('data', 36) + 8
    expect(upload.audio.subarray(pcm, pcm + 30_000).every((sample) => sample === 0)).toBe(true)
    expect(upload.audio.subarray(pcm + 34_000).some((sample) => sample !== 0)).toBe(true)

    const transcript = await prisma.assetTranscript.findUniqueOrThrow({
      where: { assetIdLanguage: { assetId, language: 'en' } },
      include: { segments: true },
    })
    expect(transcript).toMatchObject({
      model: 'whisper-tiny',
      workflowTaskId: task.id,
      segments: [{ position: 0, startMs: 1012, endMs: 1875, text: 'Hello' }],
    })
    await vi.waitFor(async () =>
      expect(await s3Service.listObjects(bucket, 'temp/transcripts/')).toEqual([]),
    )
  }, 24_000)

  it('passes an explicit language and treats an upload limit error as permanent', async () => {
    responseStatus = 413
    const { task, assetId } = await submitVideo('audio.mp4', 'zh')
    await expect(workflowService.executeWait(task, 20_000)).rejects.toThrow(
      'Audio exceeds the embedding server upload limit',
    )
    expect(uploads).toHaveLength(1)
    expect(uploads[0].language).toBe('zh')
    expect(await transcriptService.getStatus(assetId)).toEqual({
      taskId: task.id,
      status: 'failed',
      reason: 'tooLarge',
    })
    expect(await prisma.assetTranscript.count({ where: { assetId } })).toBe(0)
    const comments = await prisma.assetComment.findMany({
      where: { assetId },
      include: { creator: true },
    })
    expect(comments).toHaveLength(1)
    expect(comments[0]).toMatchObject({
      transcriptionTaskId: task.id,
      isInternal: true,
      message: 'Transcription failed. Audio exceeds the embedding server upload limit.',
      creator: { name: 'Transcript Agent' },
    })
    await vi.waitFor(async () =>
      expect(await s3Service.listObjects(bucket, 'temp/transcripts/')).toEqual([]),
    )
  }, 24_000)

  it('saves mixed Chinese from Auto as Simplified and lets Traditional coexist', async () => {
    const mixed = '頭髮和头发，软件与軟體，Hello'
    transcription = {
      language: 'zh',
      segments: [
        { start: 1.012, end: 1.875, text: mixed },
        { start: 1.875, end: 2, text: 'Bye' },
      ],
    }
    const { task, assetId } = await submitVideo('audio.mp4', null)
    await workflowService.executeWait(task, 20_000)

    const simplified = await transcriptService.getSavedTranscript(assetId, 'zh-Hans')
    expect(simplified).toMatchObject({
      language: 'zh-Hans',
      segments: [
        { startMs: 1012, endMs: 1875, text: '头发和头发，软件与软体，Hello' },
        { startMs: 1875, endMs: 2000, text: 'Bye' },
      ],
    })
    for (const request of [null, 'zh-Hans']) {
      await expect(transcriptService.generate(assetId, request)).resolves.toEqual({
        kind: 'existing',
        transcriptId: simplified.id,
        language: 'zh-Hans',
      })
    }

    const { task: traditionalTask } = await startTranscript(assetId, 'zh-Hant')
    expect(traditionalTask.payload?.transcription?.language).toBe('zh-Hant')
    await workflowService.executeWait(traditionalTask, 20_000)
    const traditional = await transcriptService.getSavedTranscript(assetId, 'zh-Hant')
    expect(traditional).toMatchObject({
      language: 'zh-Hant',
      segments: [
        { startMs: 1012, endMs: 1875, text: '頭髮和頭髮，軟件與軟體，Hello' },
        { startMs: 1875, endMs: 2000, text: 'Bye' },
      ],
    })
    expect(uploads.map(({ language }) => language)).toEqual([null, 'zh'])
    const { languages } = await transcriptService.listSavedLanguages(assetId)
    expect(languages.sort()).toEqual(['zh-Hans', 'zh-Hant'])

    await transcriptService.updateSegmentText(assetId, 'zh-Hans', simplified.segments[0].id, '你好')
    await expect(transcriptService.getSavedTranscript(assetId, 'zh-Hant')).resolves.toEqual(
      traditional,
    )
  }, 45_000)

  it.each([
    { selection: 'Auto', request: null, text: '这是转录。', language: 'zh-Hans' },
    { selection: 'Auto', request: null, text: '了解台灣的這段轉錄。', language: 'zh-Hant' },
    { selection: 'Auto', request: null, text: '你好。', language: 'zh-Hans' },
    { selection: 'Chinese', request: 'zh', text: '這是轉錄。', language: 'zh-Hant' },
  ])(
    'saves $text as $language when requested through $selection',
    async ({ request, text, language }) => {
      transcription = { language: 'zh', segments: [{ start: 1.012, end: 1.875, text }] }
      const { task, assetId } = await submitVideo('audio.mp4', request)
      await workflowService.executeWait(task, 20_000)

      expect(uploads.map((upload) => upload.language)).toEqual([request])
      await expect(transcriptService.listSavedLanguages(assetId)).resolves.toEqual({
        languages: [language],
      })
      const saved = await transcriptService.getSavedTranscript(assetId, language)
      expect(saved).toMatchObject({ language, segments: [{ startMs: 1012, endMs: 1875, text }] })
      await expect(transcriptService.generate(assetId, request)).resolves.toEqual({
        kind: 'existing',
        transcriptId: saved.id,
        language,
      })
    },
    24_000,
  )

  it('reuses an edited explicit transcript when Auto produces the same script', async () => {
    transcription = { language: 'zh', segments: [{ start: 1.012, end: 1.875, text: '這是轉錄。' }] }
    const { task, assetId } = await submitVideo('audio.mp4', 'zh-Hans')
    await workflowService.executeWait(task, 20_000)
    const explicit = await transcriptService.getSavedTranscript(assetId, 'zh-Hans')
    expect(explicit.segments[0].text).toBe('这是转录。')
    await transcriptService.updateSegmentText(
      assetId,
      'zh-Hans',
      explicit.segments[0].id,
      '这是修改。',
    )

    transcription = { language: 'zh', segments: [{ start: 1.012, end: 1.875, text: '这是转录。' }] }
    const { task: autoTask } = await startTranscript(assetId, null)
    await workflowService.executeWait(autoTask, 20_000)

    await expect(transcriptService.listSavedLanguages(assetId)).resolves.toEqual({
      languages: ['zh-Hans'],
    })
    await expect(transcriptService.generate(assetId, null)).resolves.toEqual({
      kind: 'existing',
      transcriptId: explicit.id,
      language: 'zh-Hans',
    })
    await expect(transcriptService.getSavedTranscript(assetId, 'zh-Hans')).resolves.toMatchObject({
      segments: [{ text: '这是修改。' }],
    })
  }, 45_000)

  it('reports no speech for a Chinese script request with no detected language', async () => {
    transcription = { language: null, segments: [] }
    const { task, assetId } = await submitVideo('audio.mp4', 'zh-Hans')
    await workflowService.executeWait(task, 20_000)

    expect(await transcriptService.getStatus(assetId)).toEqual({
      taskId: task.id,
      status: 'no_speech',
    })
    expect(await transcriptService.listSavedLanguages(assetId)).toEqual({ languages: [] })
  }, 24_000)

  it('reports no speech for empty Chinese Auto output even when Simplified already exists', async () => {
    const asset = await createVideo('audio.mp4')
    await prisma.assetTranscript.create({
      data: {
        assetId: asset.id,
        language: 'zh-Hans',
        model: 'whisper-tiny',
        workflowTaskId: 'old',
      },
    })
    transcription = { language: 'zh', segments: [] }
    const { task } = await startTranscript(asset.id, null)
    await workflowService.executeWait(task, 20_000)

    expect(await transcriptService.getStatus(asset.id)).toEqual({
      taskId: task.id,
      status: 'no_speech',
    })
    await expect(transcriptService.generate(asset.id, null)).resolves.toEqual({ kind: 'no_speech' })
  }, 24_000)

  it.each([
    ['en', 'Transcription returned an unexpected language'],
    ['zh-Hant', 'Invalid transcription response'],
  ])(
    'rejects a provider language of %s for a Chinese script request',
    async (language, error) => {
      transcription = { language, segments: [{ start: 1.012, end: 1.875, text: 'Hello' }] }
      const { task, assetId } = await submitVideo('audio.mp4', 'zh-Hans')

      await expect(workflowService.executeWait(task, 20_000)).rejects.toThrow(error)
      expect(await transcriptService.listSavedLanguages(assetId)).toEqual({ languages: [] })
    },
    24_000,
  )

  it('fails with a clear message when the video has no audio track', async () => {
    const { task, assetId } = await submitVideo('silent.mp4', null)
    await expect(workflowService.executeWait(task, 20_000)).rejects.toThrow(
      'The video does not contain an audio track',
    )
    expect(uploads).toHaveLength(0)
    expect(await transcriptService.getStatus(assetId)).toEqual({
      taskId: task.id,
      status: 'failed',
      reason: 'noAudio',
    })
  }, 24_000)
})
