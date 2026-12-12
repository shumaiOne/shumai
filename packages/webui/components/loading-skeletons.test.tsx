// @vitest-environment happy-dom
import React from 'react'
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { FileDetailSkeleton, ProjectFolderSkeleton } from './loading-skeletons'

describe('loading-skeletons', () => {
  afterEach(() => {
    cleanup()
  })

  it('renders ProjectFolderSkeleton containing desktop and mobile layouts', () => {
    render(<ProjectFolderSkeleton />)
    expect(screen.getByTestId('mobile-file-browser-loading-skeleton')).toBeDefined()
    expect(screen.getByTestId('file-browser-loading-skeleton')).toBeDefined()
  })

  it('renders FileDetailSkeleton without top nav duplicate', () => {
    const { container } = render(<FileDetailSkeleton />)
    expect(container.querySelector('[data-slot="skeleton"]')).not.toBeNull()
    expect(screen.queryByRole('navigation')).toBeNull()
  })
})
