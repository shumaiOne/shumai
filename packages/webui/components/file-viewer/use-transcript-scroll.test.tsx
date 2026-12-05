// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { useRef } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { useTranscriptScroll } from './use-transcript-scroll'

function setup(reducedMotion = false) {
  vi.useFakeTimers({ toFake: ['requestAnimationFrame', 'cancelAnimationFrame'] })
  vi.stubGlobal('matchMedia', () => ({ matches: reducedMotion }))
  const onManualScroll = vi.fn()

  function TranscriptViewport() {
    const row = useRef<HTMLDivElement>(null)
    const { setViewport, scrollTo, onWheel } = useTranscriptScroll(onManualScroll)

    return (
      <div ref={setViewport} onWheel={onWheel} data-testid="viewport">
        <button type="button" onClick={() => scrollTo(row.current, { followPlayback: true })}>
          Follow
        </button>
        <div ref={row} data-testid="segment" />
      </div>
    )
  }

  render(<TranscriptViewport />)
  const viewport = screen.getByTestId<HTMLDivElement>('viewport')
  Object.defineProperties(viewport, {
    clientHeight: { value: 500 },
    scrollHeight: { value: 2000 },
  })
  vi.spyOn(viewport, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 384, 500))
  vi.spyOn(screen.getByTestId('segment'), 'getBoundingClientRect').mockImplementation(
    () => new DOMRect(0, 800 - viewport.scrollTop, 384, 40),
  )

  return { viewport, onManualScroll, follow: screen.getByRole('button', { name: 'Follow' }) }
}

describe('useTranscriptScroll', () => {
  afterEach(() => {
    cleanup()
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  it('animates toward the active segment, stops on wheel input, and resumes on request', () => {
    const { viewport, onManualScroll, follow } = setup()

    fireEvent.click(follow)
    act(() => vi.advanceTimersByTime(64))
    const interruptedTop = viewport.scrollTop
    expect(interruptedTop).toBeGreaterThan(0)
    expect(interruptedTop).toBeLessThan(570)

    fireEvent.wheel(viewport, { deltaY: -120 })
    act(() => vi.advanceTimersByTime(300))
    expect(onManualScroll).toHaveBeenCalledOnce()
    expect(viewport.scrollTop).toBe(interruptedTop)

    fireEvent.click(follow)
    act(() => vi.advanceTimersByTime(300))
    expect(viewport.scrollTop).toBe(570)
  })

  it('centers the active segment immediately when reduced motion is enabled', () => {
    const { viewport, follow } = setup(true)

    fireEvent.click(follow)

    expect(viewport.scrollTop).toBe(570)
  })
})
