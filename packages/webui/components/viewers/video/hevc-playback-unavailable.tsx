import { Button } from '@/ui/components/ui/button'
import { m } from '@/ui/paraglide/messages.js'
import { Download } from 'lucide-react'

export function HevcPlaybackUnavailable({ onDownload }: { onDownload?: () => void }) {
  return (
    <div
      className="absolute inset-0 z-30 flex items-center justify-center bg-black/50 p-4"
      onClick={(event) => event.stopPropagation()}
    >
      <div
        role="status"
        className="max-w-md rounded-lg bg-background p-4 text-center text-sm text-foreground shadow-sm"
      >
        <p>{m.hevc_playback_unavailable()}</p>
        {onDownload && (
          <>
            <p className="mt-2 text-muted-foreground">{m.hevc_download_description()}</p>
            <Button className="mt-3" variant="secondary" onClick={onDownload}>
              <Download className="size-4" />
              {m.hevc_download_video()}
            </Button>
          </>
        )}
      </div>
    </div>
  )
}
