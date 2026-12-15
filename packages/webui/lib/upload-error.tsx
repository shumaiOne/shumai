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

export function showUploadError(error: Error) {
  if (!(error instanceof UploadLimitError)) {
    toast.error(m.failed_upload_file())
    return
  }
  const { maxSize, files } = error.details
  toast.error(m.upload_too_large(), {
    duration: Infinity,
    closeButton: true,
    description: (
      <div className="wrap-anywhere">
        {m.upload_size_limit({ limit: formatSize(maxSize) })}
        <ScrollArea className="mt-2" viewportProps={{ className: 'max-h-40' }}>
          <ul>
            {files.map(({ name, size }, index) => (
              <li key={index}>
                {name} ({formatSize(size)})
              </li>
            ))}
          </ul>
        </ScrollArea>
      </div>
    ),
  })
}
