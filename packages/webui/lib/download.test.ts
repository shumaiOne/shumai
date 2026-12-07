// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { isStandaloneDisplay, startFileDownload } from './download'

vi.mock('sonner', () => ({
  toast: { info: vi.fn() },
}))

vi.mock('@/ui/paraglide/messages.js', () => ({
  m: {
    open_file: () => 'Open file',
    download_opens_in_new_window: () => 'The file opens in a separate window.',
  },
}))

import { toast } from 'sonner'

const setDisplayMode = (standalone: boolean) => {
  window.matchMedia = vi.fn().mockImplementation((query: string) => ({
    matches: standalone && query.includes('standalone'),
    media: query,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  })) as unknown as typeof window.matchMedia
}

describe('download', () => {
  afterEach(() => {
    vi.restoreAllMocks()
    vi.clearAllMocks()
  })

  it('detects an installed app by display mode', () => {
    setDisplayMode(true)
    expect(isStandaloneDisplay()).toBe(true)
    setDisplayMode(false)
    expect(isStandaloneDisplay()).toBe(false)
  })

  it('clicks a hidden download link in a browser tab', () => {
    setDisplayMode(false)
    const open = vi.fn()
    window.open = open as unknown as typeof window.open
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})

    startFileDownload('https://example.test/file.mp4?signed', 'clip.mp4')

    expect(click).toHaveBeenCalledTimes(1)
    expect(open).not.toHaveBeenCalled()
  })

  it('opens the file in a separate window in an installed app', () => {
    setDisplayMode(true)
    const open = vi.fn().mockReturnValue({})
    window.open = open as unknown as typeof window.open
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})

    startFileDownload('https://example.test/file.pdf?signed', 'doc.pdf')

    expect(open).toHaveBeenCalledWith(
      'https://example.test/file.pdf?signed',
      '_blank',
      'noopener,noreferrer',
    )
    expect(click).not.toHaveBeenCalled()
  })

  it('offers to open the file when the window is blocked', () => {
    setDisplayMode(true)
    const open = vi.fn().mockReturnValue(null)
    window.open = open as unknown as typeof window.open
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})

    startFileDownload('https://example.test/file.pdf?signed')

    expect(click).not.toHaveBeenCalled()
    expect(toast.info).toHaveBeenCalledTimes(1)
    const options = vi.mocked(toast.info).mock.calls[0][1] as {
      action: { label: string; onClick: () => void }
    }
    expect(options.action.label).toBe('Open file')
    options.action.onClick()
    expect(open).toHaveBeenCalledTimes(2)
  })
})
