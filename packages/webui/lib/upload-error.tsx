import { useState } from 'react'
import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogTitle,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogAction,
} from '@/ui/components/ui/alert-dialog'
import { toast } from 'sonner'
import { z } from 'zod'
import { m } from '@/ui/paraglide/messages.js'
import { ScrollArea } from '@/ui/components/ui/scroll-area'

const sizeError = z.object({
  code: z.literal('FILE_TOO_LARGE'),
  maxSize: z.number(),
  files: z.array(z.object({ name: z.string(), size: z.number() })),
})

class UploadLimitError extends Error {
  constructor(readonly details: z.infer<typeof sizeError>) {
    super(details.code)
  }
}

export async function checkUploadResponse(response: {
  status: number
  json(): Promise<unknown>
}): Promise<never> {
  if (response.status === 413) {
    const result = sizeError.safeParse(await response.json())
    if (result.success) throw new UploadLimitError(result.data)
  }
  throw new Error('Failed to create upload task')
}

function formatSize(bytes: number) {
  const units = ['B', 'KiB', 'MiB', 'GiB', 'TiB']
  let index = 0
  while (bytes >= 1024 && index < units.length - 1) {
    bytes /= 1024
    index++
  }
  return `${Number(bytes.toFixed(2))} ${units[index]}`
}

export function useUploadError() {
  const [details, setDetails] = useState<z.infer<typeof sizeError> | null>(null)

  function showUploadError(error: Error) {
    if (error instanceof UploadLimitError) setDetails(error.details)
    else toast.error(m.failed_upload_file())
  }

  const uploadErrorDialog = details && (
    <AlertDialog
      open
      onOpenChange={(open) => {
        if (!open) setDetails(null)
      }}
    >
      <AlertDialogContent className="max-h-[90dvh] grid-cols-1 grid-rows-[auto_minmax(0,1fr)_auto]">
        <AlertDialogTitle>{m.upload_too_large()}</AlertDialogTitle>
        <ScrollArea className="min-h-0" viewportProps={{ className: 'max-h-[50dvh]', tabIndex: 0 }}>
          <AlertDialogDescription className="wrap-anywhere">
            {m.upload_size_limit({ limit: formatSize(details.maxSize) })}
          </AlertDialogDescription>
          <ul className="mt-4 divide-y rounded-md border text-sm">
            {details.files.map(({ name, size }, index) => (
              <li key={index} className="flex items-baseline justify-between gap-3 px-3 py-2">
                <span className="wrap-anywhere">{name}</span>
                <span className="shrink-0 text-muted-foreground tabular-nums">
                  {formatSize(size)}
                </span>
              </li>
            ))}
          </ul>
        </ScrollArea>
        <AlertDialogFooter>
          <AlertDialogAction>{m.close()}</AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
  return { showUploadError, uploadErrorDialog }
}
