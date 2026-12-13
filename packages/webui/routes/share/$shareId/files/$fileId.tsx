import { createFileRoute } from '@tanstack/react-router'

export const Route = createFileRoute('/share/$shareId/files/$fileId')({
  validateSearch: (search: Record<string, unknown>) => {
    return {
      start: search.start ? Number(search.start) : undefined,
      version: typeof search.version === 'string' ? search.version || undefined : undefined,
      compare: search.compare === true || search.compare === 'true' || undefined,
      cmpLeft: typeof search.cmpLeft === 'string' ? search.cmpLeft || undefined : undefined,
      cmpRight: typeof search.cmpRight === 'string' ? search.cmpRight || undefined : undefined,
      cmpActive: search.cmpActive === 'right' ? 'right' : undefined,
    } as {
      start?: number
      version?: string
      compare?: boolean
      cmpLeft?: string
      cmpRight?: string
      cmpActive?: 'left' | 'right'
    }
  },
})
