import { logger } from '@shumai/core/src/logger'
import type { WorkflowTask } from '@shumai/db'
import { ApplicationFailure } from '@shumai/workflow-core'
import { deleteS3ObjectActivity } from '../activities/ai'
import {
  extractTranscriptAudioActivity,
  saveTranscriptActivity,
  transcribeAudioActivity,
} from '../activities/transcription'

export async function transcribeVideoWorkflow(task: WorkflowTask): Promise<void> {
  const request = task.payload?.transcription
  if (!request) {
    throw ApplicationFailure.create({
      message: 'Missing transcription request',
      nonRetryable: true,
    })
  }

  const taskId = task.id
  const assetId = task.assetId
  const audioKey = `temp/transcripts/${taskId}.wav`
  try {
    await extractTranscriptAudioActivity({ assetId, taskId, audioKey })
    const transcript = await transcribeAudioActivity({ taskId, audioKey, ...request })
    if (request.language && transcript.language && request.language !== transcript.language) {
      throw ApplicationFailure.create({
        message: 'Transcription returned an unexpected language',
        nonRetryable: true,
      })
    }
    await saveTranscriptActivity({
      taskId,
      assetId,
      model: request.model,
      language: transcript.language,
      segments: transcript.segments.map((segment) => ({
        startMs: Math.round(segment.start * 1000),
        endMs: Math.round(segment.end * 1000),
        text: segment.text,
      })),
    })
  } finally {
    try {
      await deleteS3ObjectActivity({ key: audioKey })
    } catch (error) {
      logger.error({ err: error, taskId, audioKey }, 'Failed to delete staged transcript audio')
    }
  }
}
