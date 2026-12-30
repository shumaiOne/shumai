// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { CommentTimestamp } from './comment-timestamp'

describe('CommentTimestamp', () => {
  afterEach(() => {
    cleanup()
    vi.useRealTimers()
  })

  it.each([
    ['2026-06-21T12:00:05', 'Just now'],
    ['2026-06-21T11:55:00', '5m'],
    ['2026-06-21T09:00:00', '3h'],
    ['2026-06-20T12:00:00', '1d'],
    ['2026-06-01T12:00:00', '20d'],
    ['2026-02-21T12:00:00', '4mo'],
    ['2024-06-21T12:00:00', '2y'],
  ])('shows %s as %s', (createdAt, label) => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-06-21T12:00:00'))
    render(<CommentTimestamp createdAt={createdAt} />)
    expect(screen.getByText(label).getAttribute('datetime')).toBe(createdAt)
  })

  it('updates at the next minute without reopening the panel', () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-06-21T12:00:59'))
    render(<CommentTimestamp createdAt="2026-06-21T12:00:00" />)
    expect(screen.getByText('Just now')).toBeDefined()
    act(() => {
      vi.advanceTimersByTime(1000)
    })
    expect(screen.getByText('1m')).toBeDefined()
  })

  it('reveals the exact local date and time on focus', async () => {
    const created = new Date('2025-01-21T10:15:30')
    render(<CommentTimestamp createdAt={created.toISOString()} />)
    fireEvent.focus(screen.getByRole('time'))
    expect((await screen.findByRole('tooltip')).textContent).toBe(
      created.toLocaleString('en', { dateStyle: 'medium', timeStyle: 'medium' }),
    )
  })
})
