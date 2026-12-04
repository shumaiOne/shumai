// @vitest-environment happy-dom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { EmbeddingServerSettingsCard } from './EmbeddingServerSettingsCard'

const getSettings = vi.fn()
const saveSettings = vi.fn()
const testConnection = vi.fn()

vi.mock('@/ui/api/client', () => ({
  client: {
    api: {
      teams: {
        ':teamId': {
          'embedding-server-settings': {
            $get: (args: unknown) => getSettings(args),
            $put: (args: unknown) => saveSettings(args),
            test: { $post: (args: unknown) => testConnection(args) },
          },
        },
      },
    },
  },
}))

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

function renderCard() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={queryClient}>
      <EmbeddingServerSettingsCard teamId="team-1" />
    </QueryClientProvider>,
  )
}

describe('Embedding server integration card', () => {
  afterEach(() => {
    cleanup()
    vi.resetAllMocks()
  })

  it('tests a draft URL and saves or clears it', async () => {
    getSettings.mockResolvedValue(Response.json({ isEnvConfigured: false }))
    const url = 'http://embedding:9379/v1'
    testConnection.mockResolvedValue(Response.json({ ok: true }))
    saveSettings
      .mockResolvedValueOnce(Response.json({ url, isEnvConfigured: false }))
      .mockResolvedValueOnce(Response.json({ isEnvConfigured: false }))
    renderCard()

    const input = (await screen.findByLabelText('Server URL')) as HTMLInputElement
    fireEvent.change(input, { target: { value: url } })
    fireEvent.click(screen.getByRole('button', { name: 'Test Connection' }))
    await screen.findByText('Connected successfully')
    const args = { param: { teamId: 'team-1' }, json: { url } }
    expect(testConnection).toHaveBeenCalledWith(args)
    expect(saveSettings).not.toHaveBeenCalled()

    const save = screen.getByRole<HTMLButtonElement>('button', { name: 'Save' })
    fireEvent.click(save)
    await waitFor(() => expect(save.disabled).toBe(true))
    expect(saveSettings).toHaveBeenCalledWith(args)
    await waitFor(() => expect(input.disabled).toBe(false))
    fireEvent.change(input, { target: { value: '' } })
    fireEvent.click(save)
    await waitFor(() =>
      expect(saveSettings).toHaveBeenLastCalledWith({
        param: { teamId: 'team-1' },
        json: { url: '' },
      }),
    )
  })

  it('shows the environment URL read-only and tests the effective server', async () => {
    const url = 'http://embedding-server:9379/v1'
    getSettings.mockResolvedValue(Response.json({ url, isEnvConfigured: true }))
    testConnection.mockResolvedValue(Response.json({ ok: true }))
    renderCard()

    const input = (await screen.findByLabelText('Server URL')) as HTMLInputElement
    expect(input.value).toBe(url)
    expect(input.readOnly).toBe(true)
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Save' }).disabled).toBe(true)
    fireEvent.click(screen.getByRole('button', { name: 'Test Connection' }))
    await screen.findByText('Connected successfully')
    expect(testConnection).toHaveBeenCalledWith({ param: { teamId: 'team-1' }, json: {} })
  })
})
