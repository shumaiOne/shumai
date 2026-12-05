// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import React from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { FileBrowserContextMenu } from './context-menu'
import { ContextMenu, ContextMenuTrigger } from '@/ui/components/ui/context-menu'
import type { AssetInfo } from '@shumai/dtos'

describe('FileBrowserContextMenu', () => {
  afterEach(() => {
    cleanup()
    vi.restoreAllMocks()
  })

  const stackItem: AssetInfo = {
    id: 'stack-123',
    name: 'version_stack_test',
    type: 'version_stack',
    status: 'processed',
    fileCount: 2,
    createdAt: '2026-01-01T00:00:00Z',
    updatedAt: '2026-01-01T00:00:00Z',
  } as AssetInfo

  const fileItem: AssetInfo = {
    id: 'file-123',
    name: 'regular_file.png',
    type: 'file',
    status: 'processed',
    createdAt: '2026-01-01T00:00:00Z',
    updatedAt: '2026-01-01T00:00:00Z',
  } as AssetInfo

  const fullProxy = {
    id: 'proxy-480p',
    url: '/video-480p.mp4',
    key: 'video-480p.mp4',
    width: 854,
    height: 480,
    size: 100,
  }

  const renderWithMenu = (
    item: AssetInfo,
    props: Partial<React.ComponentProps<typeof FileBrowserContextMenu>> = {},
  ) => {
    return render(
      <ContextMenu>
        <ContextMenuTrigger data-testid="context-trigger">Trigger</ContextMenuTrigger>
        <FileBrowserContextMenu
          item={item}
          selectedIds={new Set()}
          folders={[]}
          files={[item]}
          onRename={vi.fn()}
          onDelete={vi.fn()}
          onDownload={vi.fn()}
          onRestore={vi.fn()}
          onNewFolder={vi.fn()}
          onUploadFile={vi.fn()}
          onUploadFolder={vi.fn()}
          onNewVersion={vi.fn()}
          onManageVersions={vi.fn()}
          onMoveTo={vi.fn()}
          onCopyTo={vi.fn()}
          canEdit={true}
          {...props}
        />
      </ContextMenu>,
    )
  }

  it('opens the supplied URL in a new tab for a read-only member', () => {
    const url = '/projects/project-123/files/file-123'
    const open = vi.spyOn(window, 'open').mockReturnValue(null)
    renderWithMenu(fileItem, { canEdit: false, openInNewTabHref: url })

    fireEvent.contextMenu(screen.getByTestId('context-trigger'))
    const newTabItem = screen.getByRole('menuitem', { name: 'Open in new tab' })
    fireEvent.pointerUp(newTabItem, { button: 2, pointerType: 'mouse' })
    expect(open).not.toHaveBeenCalled()

    fireEvent.click(newTabItem)
    expect(open).toHaveBeenCalledWith(url, '_blank', 'noopener,noreferrer')
  })

  it('keeps the menu open when the right button is released over Move to', () => {
    const onMoveTo = vi.fn()
    renderWithMenu(fileItem, { onMoveTo })

    fireEvent.contextMenu(screen.getByTestId('context-trigger'))
    const moveTo = screen.getByRole('menuitem', { name: 'Move to' })
    fireEvent.pointerUp(moveTo, { button: 2, pointerType: 'mouse' })
    expect(onMoveTo).not.toHaveBeenCalled()
    expect(screen.getByRole('menu')).toBeTruthy()

    fireEvent.click(moveTo)
    expect(onMoveTo).toHaveBeenCalledWith([fileItem])
  })

  it('omits the new-tab action for a multi-item selection', () => {
    renderWithMenu(fileItem, {
      files: [fileItem, stackItem],
      selectedIds: new Set([fileItem.id, stackItem.id]),
      openInNewTabHref: '/projects/project-123/files/file-123',
    })

    fireEvent.contextMenu(screen.getByTestId('context-trigger'))

    expect(screen.queryByRole('menuitem', { name: 'Open in new tab' })).toBeNull()
  })

  it('starts transcription on the displayed archived video in a stack', () => {
    const onGenerateTranscripts = vi.fn()
    renderWithMenu(
      {
        ...stackItem,
        proxyType: 'video',
        media: { videoTranscodes: [fullProxy] },
        versionStack: {
          id: stackItem.id,
          versions: [
            { id: 'old', name: 'old.mp4', version: 1, current: false },
            { id: 'current', name: 'current.mp4', version: 2, current: true, status: 'archived' },
          ],
        },
      },
      { onGenerateTranscripts },
    )

    fireEvent.contextMenu(screen.getByTestId('context-trigger'))
    fireEvent.click(screen.getByRole('menuitem', { name: 'Generate Transcripts' }))

    expect(onGenerateTranscripts).toHaveBeenCalledWith('current', 'current.mp4')
  })

  it.each(['archiving', 'archived', 'restoring'])(
    'starts transcription on a video that is %s',
    (status) => {
      const onGenerateTranscripts = vi.fn()
      renderWithMenu(
        { ...fileItem, proxyType: 'video', status, media: { videoTranscodes: [fullProxy] } },
        { onGenerateTranscripts },
      )

      fireEvent.contextMenu(screen.getByTestId('context-trigger'))
      fireEvent.click(screen.getByRole('menuitem', { name: 'Generate Transcripts' }))

      expect(onGenerateTranscripts).toHaveBeenCalledWith(fileItem.id, fileItem.name)
    },
  )

  it.each([
    { status: 'uploaded', media: undefined },
    { status: 'processing', media: { videoTranscodes: [fullProxy] } },
    { status: 'processed', media: { videoPreview: { url: '/preview.mp4', key: 'preview.mp4' } } },
    { status: 'archived', media: undefined },
  ])('disables generation for a $status video until a full proxy is ready', ({ status, media }) => {
    const onGenerateTranscripts = vi.fn()
    renderWithMenu(
      { ...fileItem, mediaType: 'video/mp4', status, media },
      { onGenerateTranscripts },
    )

    fireEvent.contextMenu(screen.getByTestId('context-trigger'))
    const action = screen.getByRole('menuitem', { name: 'Generate Transcripts' })
    expect(action.getAttribute('aria-disabled')).toBe('true')
    fireEvent.click(action)
    expect(onGenerateTranscripts).not.toHaveBeenCalled()
  })

  it.each([
    {
      label: 'a read-only member',
      item: { ...fileItem, proxyType: 'video' as const },
      canEdit: false,
    },
    { label: 'a non-video asset', item: fileItem, canEdit: true },
    {
      label: 'an audio-only upload with a video MIME type',
      item: { ...fileItem, proxyType: 'audio' as const, mediaType: 'video/mp4' },
      canEdit: true,
    },
  ])('hides the action for $label', ({ item, canEdit }) => {
    renderWithMenu(item, { canEdit, onGenerateTranscripts: vi.fn() })
    fireEvent.contextMenu(screen.getByTestId('context-trigger'))
    expect(screen.queryByRole('menuitem', { name: 'Generate Transcripts' })).toBeNull()
  })

  it('renders Manage versions for version_stack item when canEdit is true', () => {
    const onManageVersions = vi.fn()
    renderWithMenu(stackItem, { onManageVersions })

    fireEvent.contextMenu(screen.getByTestId('context-trigger'))

    const manageOption = screen.getByText(/Manage versions|管理版本/i)
    expect(manageOption).toBeTruthy()

    fireEvent.click(manageOption)
    expect(onManageVersions).toHaveBeenCalledWith(stackItem)
  })

  it('does not render Manage versions for regular file item', () => {
    renderWithMenu(fileItem)

    fireEvent.contextMenu(screen.getByTestId('context-trigger'))

    expect(screen.queryByText(/Manage versions|管理版本/i)).toBeNull()
  })

  it('renders Copy submenu trigger for regular file item with aligned gap-2 and w-52 menu width', () => {
    renderWithMenu(fileItem)

    fireEvent.contextMenu(screen.getByTestId('context-trigger'))

    const copyOption = screen.getByText(/^Copy$|^复制$/i)
    expect(copyOption).toBeTruthy()

    const trigger = copyOption.closest('[data-slot="context-menu-sub-trigger"]')
    expect(trigger?.className).toContain('gap-2')

    const menuContent = copyOption.closest('[data-slot="context-menu-content"]')
    expect(menuContent?.className).toContain('w-52')
  })
})
