import { logger } from '@shumai/core/src/logger'
import { getTranscriptionProviderLanguage } from '@shumai/core/src/transcript/local-transcription'
import type { WorkflowTask } from '@shumai/db'
import { ApplicationFailure, isDbosWorkflowCancelledError } from '@shumai/workflow-core'
import { deleteS3ObjectActivity } from '../activities/ai'
import {
  extractTranscriptAudioActivity,
  saveTranscriptActivity,
  transcribeAudioActivity,
  reportTranscriptionFailureActivity,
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
  const teamId = task.teamId ?? undefined
  const audioKey = `temp/transcripts/${taskId}.wav`
  try {
    await extractTranscriptAudioActivity({ assetId, taskId, audioKey, teamId })
    const providerLanguage = getTranscriptionProviderLanguage(request.language)
    const transcript = await transcribeAudioActivity({
      taskId,
      audioKey,
      teamId,
      language: providerLanguage,
      model: request.model,
    })
    if (providerLanguage && transcript.language && providerLanguage !== transcript.language) {
      throw ApplicationFailure.create({
        message: 'Transcription returned an unexpected language',
        nonRetryable: true,
      })
    }
    await saveTranscriptActivity({
      taskId,
      assetId,
      model: request.model,
      language: transcript.language === null ? null : (request.language ?? transcript.language),
      segments: transcript.segments.map((segment) => ({
        startMs: Math.round(segment.start * 1000),
        endMs: Math.round(segment.end * 1000),
        text: segment.text,
      })),
    })
  } catch (error) {
    if (!isDbosWorkflowCancelledError(error)) {
      try {
        await reportTranscriptionFailureActivity(
          taskId,
          error instanceof Error ? error.message : undefined,
        )
      } catch (commentError) {
        logger.error({ err: commentError, taskId }, 'Failed to post transcript failure comment')
      }
    }
    throw error
  } finally {
    try {
      await deleteS3ObjectActivity({ key: audioKey })
    } catch (error) {
      logger.error({ err: error, taskId, audioKey }, 'Failed to delete staged transcript audio')
    }
  }
}
