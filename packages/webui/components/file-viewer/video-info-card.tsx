import { useState } from 'react'
import { ChevronRight, Film } from 'lucide-react'
import type { AssetInfo } from '@shumai/dtos'
import { Badge } from '@/ui/components/ui/badge'
import { formatSize } from '@/ui/lib/format'
import {
  formatBitrate,
  formatResolution,
  formatVideoCodec,
  getHdrBadgeLabel,
} from '@/ui/lib/media-info'
import { m } from '@/ui/paraglide/messages.js'
import { VideoInfoDialog } from './video-info-dialog'

const EMPTY_VALUE = '—'

interface VideoInfoCardProps {
  file: AssetInfo
}

export function VideoInfoCard({ file }: VideoInfoCardProps) {
  const [open, setOpen] = useState(false)

  const meta = file.media?.metadata
  const originalSize = file.media?.original?.filesizeInBytes || file.sizeByte
  const sizeLabel = originalSize > 0 ? formatSize(originalSize) : EMPTY_VALUE
  const codecLabel =
    formatVideoCodec(meta?.videoCodec || file.media?.original?.codec) ?? EMPTY_VALUE
  const resolutionLabel = formatResolution(meta?.originalWidth, meta?.originalHeight) ?? EMPTY_VALUE
  const bitrateLabel =
    formatBitrate(meta?.bitRate) ?? formatBitrate(meta?.videoBitRate) ?? EMPTY_VALUE
  const hdrBadge = getHdrBadgeLabel({
    isHdr: meta?.isHdr,
    hdrType: meta?.hdrType,
    dvProfile: meta?.dvProfile,
  })

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="w-full rounded-lg border border-border/70 bg-muted/35 p-3 text-left transition-colors hover:bg-muted/65 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring cursor-pointer"
        aria-haspopup="dialog"
        aria-expanded={open}
      >
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 min-w-0">
            <Film className="size-3.5 shrink-0 text-muted-foreground" />
            <span className="text-xs font-semibold text-foreground truncate">{m.video_info()}</span>
            {hdrBadge && (
              <Badge variant="secondary" className="h-4 px-1.5 text-[10px] font-medium">
                {hdrBadge}
              </Badge>
            )}
          </div>
          <ChevronRight className="size-3.5 shrink-0 text-muted-foreground" />
        </div>

        <dl className="mt-2.5 grid grid-cols-2 gap-x-3 gap-y-2">
          <div className="min-w-0">
            <dt className="text-[11px] text-muted-foreground">{m.video_info_size()}</dt>
            <dd className="text-xs font-medium text-foreground truncate" title={sizeLabel}>
              {sizeLabel}
            </dd>
          </div>
          <div className="min-w-0">
            <dt className="text-[11px] text-muted-foreground">{m.video_info_codec()}</dt>
            <dd className="text-xs font-medium text-foreground truncate" title={codecLabel}>
              {codecLabel}
            </dd>
          </div>
          <div className="min-w-0">
            <dt className="text-[11px] text-muted-foreground">{m.video_info_resolution()}</dt>
            <dd className="text-xs font-medium text-foreground truncate" title={resolutionLabel}>
              {resolutionLabel}
            </dd>
          </div>
          <div className="min-w-0">
            <dt className="text-[11px] text-muted-foreground">{m.video_info_bitrate()}</dt>
            <dd className="text-xs font-medium text-foreground truncate" title={bitrateLabel}>
              {bitrateLabel}
            </dd>
          </div>
        </dl>

        <p className="mt-2.5 border-t border-border/50 pt-2 text-[11px] text-muted-foreground">
          {m.video_info_click_hint()}
        </p>
      </button>

      <VideoInfoDialog open={open} onOpenChange={setOpen} file={file} />
    </>
  )
}
