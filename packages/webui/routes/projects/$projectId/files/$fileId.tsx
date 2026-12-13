import { createFileRoute } from '@tanstack/react-router'
import { FileDetailSkeleton } from '@/ui/components/loading-skeletons'

export const Route = createFileRoute('/projects/$projectId/files/$fileId')({
  pendingComponent: () => <FileDetailSkeleton />,
  validateSearch: (search: Record<string, unknown>) => {
    return {
      version: typeof search.version === 'string' ? search.version || undefined : undefined,
      start: search.start ? Number(search.start) : undefined,
      compare: search.compare === true || search.compare === 'true' || undefined,
      cmpLeft: typeof search.cmpLeft === 'string' ? search.cmpLeft || undefined : undefined,
      cmpRight: typeof search.cmpRight === 'string' ? search.cmpRight || undefined : undefined,
      cmpActive: search.cmpActive === 'right' ? 'right' : undefined,
    } as {
      version?: string
      start?: number
      compare?: boolean
      cmpLeft?: string
      cmpRight?: string
      cmpActive?: 'left' | 'right'
    }
  },
})
