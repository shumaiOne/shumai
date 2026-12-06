// @vitest-environment happy-dom
import type { MediaController } from '@/ui/components/viewers/types'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import React, { createRef } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { TranscriptPanel } from './transcript-panel'

const mockLanguagesGet = vi.fn()
const mockGeneratePost = vi.fn()

vi.mock('@/ui/api/client', () => ({
  client: {
    api: {
      transcription: {
        languages: {
          $get: () => mockLanguagesGet(),
        },
      },
      files: {
        ':fileId': {
          transcripts: {
            $post: (...args: unknown[]) => mockGeneratePost(...args),
            ':language': {
              $get: vi.fn(),
            },
          },
        },
      },
    },
  },
}))

describe('TranscriptPanel empty and generating states', () => {
  let queryClient: QueryClient

  beforeEach(() => {
    queryClient = new QueryClient({
      defaultOptions: {
        queries: { retry: false },
      },
    })
    mockLanguagesGet.mockResolvedValue({
      ok: true,
      json: async () => ({
        model: 'whisper-tiny',
        languages: [{ code: 'en', name: 'English' }],
      }),
    })
    mockGeneratePost.mockResolvedValue({
      ok: true,
      json: async () => ({ kind: 'queued', taskId: 'task-1' }),
    })
  })

  afterEach(() => {
    cleanup()
    queryClient.clear()
    vi.clearAllMocks()
  })

  it('shows empty state with Generate Transcripts button and opens the dialog to submit', async () => {
    const onJobAccepted = vi.fn().mockResolvedValue(undefined)
    const mediaControllerRef = createRef<MediaController | null>()

    render(
      <QueryClientProvider client={queryClient}>
        <TranscriptPanel
          id="transcript-panel"
          assetId="video-1"
          assetName="demo.mp4"
          languages={[]}
          canEdit
          canGenerate
          canStartGeneration
          isTranscribing={false}
          onJobAccepted={onJobAccepted}
          mediaControllerRef={mediaControllerRef}
          onClose={vi.fn()}
        />
      </QueryClientProvider>,
    )

    expect(screen.getByText('No transcript yet')).toBeDefined()
    expect(screen.queryByRole('combobox', { name: 'Language' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Search transcript' })).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: 'Generate Transcripts' }))

    const dialog = await screen.findByRole('dialog', { name: 'Generate Transcripts' })
    expect(dialog).toBeDefined()
    const generateButton = screen.getByRole('button', { name: 'Generate' })
    await waitFor(() => expect((generateButton as HTMLButtonElement).disabled).toBe(false))

    fireEvent.click(generateButton)

    await waitFor(() => expect(onJobAccepted).toHaveBeenCalledWith('video-1'))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  })

  it('disables the Generate Transcripts button when the video proxy is not ready', () => {
    const mediaControllerRef = createRef<MediaController | null>()

    render(
      <QueryClientProvider client={queryClient}>
        <TranscriptPanel
          id="transcript-panel"
          assetId="video-1"
          assetName="demo.mp4"
          languages={[]}
          canEdit
          canGenerate
          canStartGeneration={false}
          isTranscribing={false}
          onJobAccepted={vi.fn()}
          mediaControllerRef={mediaControllerRef}
          onClose={vi.fn()}
        />
      </QueryClientProvider>,
    )

    const button = screen.getByRole('button', { name: 'Generate Transcripts' }) as HTMLButtonElement
    expect(button.disabled).toBe(true)
  })

  it('shows a spinner and transcribing status while a job is running', () => {
    const mediaControllerRef = createRef<MediaController | null>()

    render(
      <QueryClientProvider client={queryClient}>
        <TranscriptPanel
          id="transcript-panel"
          assetId="video-1"
          assetName="demo.mp4"
          languages={[]}
          canEdit
          canGenerate
          canStartGeneration
          isTranscribing
          onJobAccepted={vi.fn()}
          mediaControllerRef={mediaControllerRef}
          onClose={vi.fn()}
        />
      </QueryClientProvider>,
    )

    const status = screen.getByRole('status')
    expect(status.textContent).toContain('Transcribing…')
    expect(screen.queryByRole('button', { name: 'Generate Transcripts' })).toBeNull()
  })
})
