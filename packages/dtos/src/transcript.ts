import { z } from 'zod'

export const transcriptLanguageCodeSchema = z.string().regex(/^[a-z]{2,3}$/)

export type SavedTranscriptLanguages = { languages: string[] }

export type TranscriptSegment = {
  id: string
  startMs: number
  endMs: number
  text: string
}

export type SavedTranscript = {
  id: string
  language: string
  segments: TranscriptSegment[]
}

export const generateTranscriptRequestSchema = z.object({
  language: transcriptLanguageCodeSchema.optional(),
})

export const transcriptLanguagesSchema = z.object({
  model: z.string().min(1),
  languages: z.array(z.object({ code: transcriptLanguageCodeSchema, name: z.string().min(1) })),
})

export const transcriptionErrors = {
  noAudio: 'The video does not contain an audio track',
  tooLarge: 'Audio exceeds the embedding server upload limit',
} as const

export type GenerateTranscriptResult =
  | { kind: 'queued' | 'busy'; taskId: string }
  | { kind: 'existing'; transcriptId: string; language: string }
  | { kind: 'no_speech' }

export type TranscriptJobStatus =
  | { status: 'pending' | 'processing' | 'completed' | 'no_speech'; taskId: string }
  | { status: 'failed'; taskId: string; reason: keyof typeof transcriptionErrors | 'unknown' }
