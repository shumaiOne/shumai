// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import React from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useTopNavStore } from '@/ui/stores/top-nav'
import { PublicShareManager } from './public-share-manager'

import { QueryClient, QueryClientProvider } from '@tanstack/react-query'

const mockNavigate = vi.fn()

vi.mock('./file-viewer-right-sidebar', () => ({ FileViewerRightSidebar: () => null }))
vi.mock('./file-viewer', () => ({
  FileViewer: ({ file }: { file: { name: string } }) => <div>Viewing {file.name}</div>,
}))
vi.mock('./compare/compare-viewer', () => ({ CompareViewer: () => <div>Comparing</div> }))

vi.mock('@tanstack/react-router', () => ({
  useNavigate: () => mockNavigate,
  useRouterState: ({
    select,
  }: { select?: (state: { location: { pathname: string } }) => unknown } = {}) => {
    const state = { location: { pathname: '/share/share-1' } }
    return select ? select(state) : state
  },
  Link: ({ children, ...props }: React.AnchorHTMLAttributes<HTMLAnchorElement>) => (
    <a {...props}>{children}</a>
  ),
}))

vi.mock('@tanstack/react-virtual', () => ({
  useVirtualizer: (options: { count: number }) => ({
    getVirtualItems: () =>
      Array.from({ length: options.count }, (_, i) => ({
        index: i,
        start: i * 50,
        size: 50,
        key: i,
      })),
    getTotalSize: () => options.count * 50,
  }),
}))

vi.mock('@dnd-kit/react', () => ({
  useDraggable: () => ({
    ref: vi.fn(),
    isDragging: false,
  }),
  useDroppable: () => ({
    ref: vi.fn(),
    isOver: false,
  }),
}))

vi.mock('@/ui/hooks/use-permissions', () => ({
  usePermissions: () => ({
    canEdit: false,
    canAdmin: false,
    canView: true,
  }),
}))

const { info, file, children, fields } = vi.hoisted(() => ({
  info: vi.fn<() => Promise<Response>>(),
  file: vi.fn<() => Promise<Response>>(),
  children: vi.fn<(request: { query: { assetType: string } }) => Promise<Response>>(),
  fields: vi.fn<() => Promise<Response>>(),
}))
vi.mock('@/ui/api/client', () => ({
  client: {
    api: {
      shares: {
        ':shareId': {
          info: {
            $get: info,
          },
          folders: {
            ':folderId': {
              children: {
                $get: children,
              },
              search: {
                $post: vi.fn(),
              },
            },
          },
          teams: {
            ':teamId': {
              upload: {
                tasks: {
                  $post: vi.fn().mockResolvedValue({ ok: true, json: async () => ({}) }),
                  ':taskId': {
                    $patch: vi.fn().mockResolvedValue({ ok: true, json: async () => ({}) }),
                  },
                },
              },
            },
          },
          files: {
            ':fileId': {
              $get: file,
            },
          },
          fields: {
            $get: fields,
          },
        },
      },
      projects: {
        ':projectId': {
          reparent: {
            $post: vi.fn().mockResolvedValue({ ok: true, json: async () => ({}) }),
          },
          shares: {
            $get: vi.fn().mockResolvedValue({ ok: true, json: async () => ({ data: [] }) }),
            $post: vi.fn().mockResolvedValue({ ok: true, json: async () => ({ id: 'share-1' }) }),
          },
          copy: {
            $post: vi.fn().mockResolvedValue({ ok: true, json: async () => ({}) }),
          },
        },
      },
      teams: {
        ':teamId': {
          upload: {
            tasks: {
              $post: vi.fn().mockResolvedValue({ ok: true, json: async () => ({}) }),
              ':taskId': {
                $patch: vi.fn().mockResolvedValue({ ok: true, json: async () => ({}) }),
              },
            },
          },
        },
      },
      files: {
        $delete: vi.fn().mockResolvedValue({ ok: true, json: async () => ({}) }),
        'download-links': {
          $post: vi.fn().mockResolvedValue({ ok: true, json: async () => ({ files: [] }) }),
        },
        restore: {
          $post: vi.fn().mockResolvedValue({ ok: true, json: async () => ({}) }),
        },
        ':fileId': {
          $get: vi.fn().mockResolvedValue({ ok: true, json: async () => ({}) }),
          $put: vi.fn().mockResolvedValue({ ok: true, json: async () => ({}) }),
        },
      },
      folders: {
        $post: vi.fn().mockResolvedValue({ ok: true, json: async () => ({ id: 'new-f' }) }),
        $delete: vi.fn().mockResolvedValue({ ok: true, json: async () => ({}) }),
        restore: {
          $post: vi.fn().mockResolvedValue({ ok: true, json: async () => ({}) }),
        },
        ':folderId': {
          $put: vi.fn().mockResolvedValue({ ok: true, json: async () => ({}) }),
        },
      },
    },
  },
}))

describe('PublicShareManager selection and card click behavior', () => {
  let queryClient: QueryClient

  const mockFiles = [
    { id: 'f1', name: 'File 1.mov', type: 'file', status: 'processed' },
    { id: 'f2', name: 'File 2.mov', type: 'file', status: 'processed' },
    { id: 'f3', name: 'File 3.mov', type: 'file', status: 'processed' },
    { id: 'f4', name: 'File 4.mov', type: 'file', status: 'processed' },
  ]

  beforeEach(() => {
    mockNavigate.mockClear()
    queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })

    info.mockResolvedValue(
      Response.json({
        id: 'share-1',
        name: 'Test Share',
        rootFolderId: 'root-folder-1',
        projectId: 'project-1',
        allowDownload: true,
        isDisabled: false,
        isExpired: false,
        hasPassword: false,
      }),
    )
    file.mockResolvedValue(Response.json({ id: 'root-folder-1', name: 'Root', type: 'folder' }))
    children.mockImplementation(async ({ query }) => {
      const data = query.assetType === 'folder' ? [] : mockFiles
      return Response.json({ data, pageInfo: { total: data.length } })
    })
    fields.mockResolvedValue(Response.json([]))
  })

  afterEach(() => {
    cleanup()
  })

  const stack = {
    ...mockFiles[0],
    type: 'version_stack',
    versionStack: {
      id: 'f1',
      versions: [
        { id: 'latest', version: 2 },
        { id: 'old', version: 1 },
      ],
    },
  }

  it.each([true, false])(
    'renders the version badge according to latestVersionOnly=%s',
    async (latestVersionOnly) => {
      info.mockResolvedValue(Response.json({ rootFolderId: 'root', latestVersionOnly }))
      children.mockImplementation(async ({ query }) =>
        Response.json({ data: query.assetType === 'file' ? [stack] : [], pageInfo: { total: 1 } }),
      )
      render(
        <QueryClientProvider client={queryClient}>
          <PublicShareManager shareId="share-1" />
        </QueryClientProvider>,
      )
      const card = await screen.findByTestId('file-card')
      expect(card.textContent?.includes('v2')).toBe(!latestVersionOnly)
    },
  )

  it('ignores version and compare deep links when only the latest version is shared', async () => {
    info.mockResolvedValue(Response.json({ rootFolderId: 'root', latestVersionOnly: true }))
    file.mockClear()
    file.mockImplementation(async () => Response.json(stack))
    render(
      <QueryClientProvider client={queryClient}>
        <PublicShareManager
          shareId="share-1"
          initialFileId="f1"
          versionId="old"
          compare
          compareLeftId="old"
          compareRightId="latest"
        />
      </QueryClientProvider>,
    )
    expect(await screen.findByText('Viewing File 1.mov')).toBeDefined()
    expect(screen.queryByText('Comparing')).toBeNull()
    expect(file).not.toHaveBeenCalledWith(
      expect.objectContaining({ param: { shareId: 'share-1', fileId: 'old' } }),
      expect.anything(),
    )
    const state = useTopNavStore.getState().projectState
    expect(state?.canCompareVersions).toBe(false)
    expect(state?.versions).toBeUndefined()
    expect(state?.currentAsset.version).toBeUndefined()
  })

  it.each([403, 404, 500] as const)(
    'does not cache failed share requests as data (HTTP %i)',
    async (status) => {
      const failure = async () => Response.json({ error: 'Unavailable' }, { status })
      fields.mockImplementation(failure)
      children.mockImplementation(failure)
      render(
        <QueryClientProvider client={queryClient}>
          <PublicShareManager shareId="share-1" />
        </QueryClientProvider>,
      )
      await waitFor(() => {
        const queries = ['public-share-fields', 'public-share-children'].flatMap((key) =>
          queryClient.getQueryCache().findAll({ queryKey: [key], type: 'active' }),
        )
        expect(queries).toHaveLength(3)
        for (const query of queries) {
          expect(query.state.status).toBe('error')
          expect(query.state.data).toBeUndefined()
        }
      })
    },
  )

  it('navigates immediately on single clicking card body even if already selected', async () => {
    render(
      <QueryClientProvider client={queryClient}>
        <PublicShareManager shareId="share-1" />
      </QueryClientProvider>,
    )

    await waitFor(() => {
      expect(screen.getByText('File 1.mov')).toBeTruthy()
    })

    const checkboxes = screen.getAllByRole('checkbox')
    // Select first card via checkbox
    fireEvent.click(checkboxes[0])
    expect(checkboxes[0].getAttribute('data-state')).toBe('checked')

    // Single click on card body must navigate
    const cards = screen.getAllByTestId('file-card')
    fireEvent.click(cards[0])

    expect(mockNavigate).toHaveBeenCalledWith({
      to: '/share/$shareId/files/$fileId',
      params: {
        shareId: 'share-1',
        fileId: 'f1',
      },
    })
  })

  it('independently toggles checkbox without deselecting other selected assets', async () => {
    render(
      <QueryClientProvider client={queryClient}>
        <PublicShareManager shareId="share-1" />
      </QueryClientProvider>,
    )

    await waitFor(() => {
      expect(screen.getByText('File 1.mov')).toBeTruthy()
    })

    const checkboxes = screen.getAllByRole('checkbox')

    // Select items 0, 1, 2
    fireEvent.click(checkboxes[0])
    fireEvent.click(checkboxes[1])
    fireEvent.click(checkboxes[2])

    expect(checkboxes[0].getAttribute('data-state')).toBe('checked')
    expect(checkboxes[1].getAttribute('data-state')).toBe('checked')
    expect(checkboxes[2].getAttribute('data-state')).toBe('checked')

    // Now click checkbox on item 1 (which is currently selected)
    fireEvent.click(checkboxes[1])

    // Item 1 should be unchecked, items 0 and 2 should remain checked
    expect(checkboxes[1].getAttribute('data-state')).toBe('unchecked')
    expect(checkboxes[0].getAttribute('data-state')).toBe('checked')
    expect(checkboxes[2].getAttribute('data-state')).toBe('checked')
  })

  it('supports shift-click range selection between cards or checkboxes', async () => {
    render(
      <QueryClientProvider client={queryClient}>
        <PublicShareManager shareId="share-1" />
      </QueryClientProvider>,
    )

    await waitFor(() => {
      expect(screen.getByText('File 1.mov')).toBeTruthy()
    })

    const checkboxes = screen.getAllByRole('checkbox')

    // Click first item checkbox to establish lastSelectedId
    fireEvent.click(checkboxes[0])
    expect(checkboxes[0].getAttribute('data-state')).toBe('checked')

    // Shift-click the 3rd item checkbox (index 2)
    fireEvent.click(checkboxes[2], { shiftKey: true })

    // Items 0, 1, and 2 must now all be checked
    expect(checkboxes[0].getAttribute('data-state')).toBe('checked')
    expect(checkboxes[1].getAttribute('data-state')).toBe('checked')
    expect(checkboxes[2].getAttribute('data-state')).toBe('checked')
    expect(checkboxes[3].getAttribute('data-state')).toBe('unchecked')
  })

  it('updates range anchor when the anchor item is deselected so it is not re-selected on next shift-click', async () => {
    render(
      <QueryClientProvider client={queryClient}>
        <PublicShareManager shareId="share-1" />
      </QueryClientProvider>,
    )

    await waitFor(() => {
      expect(screen.getByText('File 1.mov')).toBeTruthy()
    })

    const checkboxes = screen.getAllByRole('checkbox')

    // 1. Click item 0 to establish anchor at item 0
    fireEvent.click(checkboxes[0])
    expect(checkboxes[0].getAttribute('data-state')).toBe('checked')

    // 2. Shift-click item 2 -> selects 0, 1, 2
    fireEvent.click(checkboxes[2], { shiftKey: true })
    expect(checkboxes[0].getAttribute('data-state')).toBe('checked')
    expect(checkboxes[1].getAttribute('data-state')).toBe('checked')
    expect(checkboxes[2].getAttribute('data-state')).toBe('checked')

    // 3. Deselect item 0 via its checkbox
    fireEvent.click(checkboxes[0])
    expect(checkboxes[0].getAttribute('data-state')).toBe('unchecked')

    // 4. Shift-click item 3 -> should NOT re-select item 0
    fireEvent.click(checkboxes[3], { shiftKey: true })
    expect(checkboxes[0].getAttribute('data-state')).toBe('unchecked')
    expect(checkboxes[3].getAttribute('data-state')).toBe('checked')
  })
})
