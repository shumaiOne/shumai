import type { AssetInfo, VideoProxyCodec } from '@shumai/dtos'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/ui/components/ui/dialog'
import { Badge } from '@/ui/components/ui/badge'
import { ScrollArea } from '@/ui/components/ui/scroll-area'
import { formatSize } from '@/ui/lib/format'
import { getVideoDownloadFormat, getVideoResolutionLabel } from '@/ui/lib/media'
import {
  classifyColorRange,
  formatAudioSummary,
  formatBitrate,
  formatDuration,
  formatFrameRate,
  formatNclcInfo,
  formatResolution,
  formatVideoCodec,
  getDisplayVideoProxies,
  getHdrBadgeLabel,
  resolveProxyCodec,
  type VideoProxyItem,
} from '@/ui/lib/media-info'
import { m } from '@/ui/paraglide/messages.js'

const EMPTY_VALUE = '—'

interface VideoInfoDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  file: AssetInfo
}

function formatLocalizedColorRange(range?: string | null): string | null {
  const kind = classifyColorRange(range)
  if (!kind) return null
  if (kind === 'limited') return m.video_info_color_range_limited()
  if (kind === 'full') return m.video_info_color_range_full()
  return kind
}

function formatColorLine(item: {
  colorPrimaries?: string | null
  colorTransfer?: string | null
  colorSpace?: string | null
  colorRange?: string | null
}): string | null {
  const nclc = formatNclcInfo(item)
  const range = formatLocalizedColorRange(item.colorRange)
  if (nclc && range) return `${nclc.formatted} · ${range}`
  if (nclc) return nclc.formatted
  if (range) return range
  return null
}

function DetailItem({
  label,
  value,
  mono = false,
  className,
}: {
  label: string
  value: string
  mono?: boolean
  className?: string
}) {
  return (
    <div className={className ? `min-w-0 ${className}` : 'min-w-0'}>
      <dt className="text-[11px] font-medium text-muted-foreground">{label}</dt>
      <dd
        className={`mt-0.5 text-xs text-foreground break-words ${mono ? 'font-mono text-[11px]' : 'font-medium'}`}
        title={value}
      >
        {value}
      </dd>
    </div>
  )
}

function ProxyRenditionCard({
  item,
  usesOriginal,
  hlsCodec,
}: {
  item: VideoProxyItem
  usesOriginal?: boolean
  hlsCodec?: VideoProxyCodec
}) {
  const resLabel = getVideoResolutionLabel(item)
  const dimensions = formatResolution(item.width, item.height)
  const resolvedCodec = resolveProxyCodec(item, hlsCodec)
  const codecBadgeLabel = resolvedCodec ? formatVideoCodec(resolvedCodec) : null
  const hdrBadge = getHdrBadgeLabel({ isHdr: item.hdr, videoRange: item.videoRange })
  const bitrate = formatBitrate(item.bitrate)
  const peakBandwidth = hlsCodec ? formatBitrate(item.peakBitrate) : null
  const size = item.size && item.size > 0 ? formatSize(item.size) : null
  const colorLine = formatColorLine(item)
  const nclc = formatNclcInfo(item)
  const bitDepth =
    item.bitDepth && item.bitDepth > 0
      ? m.video_info_bit_depth_value({ bits: item.bitDepth })
      : null

  return (
    <div className="rounded-lg border border-border/70 bg-muted/25 p-3 space-y-2.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5">
          {resLabel && <span className="text-xs font-semibold text-foreground">{resLabel}</span>}
          {dimensions && <span className="text-xs text-muted-foreground">{dimensions}</span>}
          {usesOriginal && (
            <Badge variant="secondary" className="h-5 px-1.5 text-[10px] font-medium">
              {m.video_info_uses_original()}
            </Badge>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          {codecBadgeLabel && (
            <Badge variant="outline" className="h-5 px-1.5 text-[10px] font-medium">
              {codecBadgeLabel}
            </Badge>
          )}
          {bitDepth && (
            <Badge variant="secondary" className="h-5 px-1.5 text-[10px] font-medium">
              {bitDepth}
            </Badge>
          )}
          {hdrBadge && (
            <Badge variant="secondary" className="h-5 px-1.5 text-[10px] font-medium">
              {hdrBadge}
            </Badge>
          )}
        </div>
      </div>

      <dl className="grid grid-cols-2 sm:grid-cols-3 gap-x-3 gap-y-2">
        <DetailItem
          label={m.video_info_codec()}
          value={item.codecString ?? codecBadgeLabel ?? EMPTY_VALUE}
          mono={Boolean(item.codecString)}
        />
        <DetailItem
          label={m.video_info_pixel_format()}
          value={item.pixelFormat ?? EMPTY_VALUE}
          mono
        />
        <DetailItem label={m.video_info_size()} value={size ?? EMPTY_VALUE} />
        <DetailItem
          label={m.video_info_color_tags()}
          value={colorLine ?? EMPTY_VALUE}
          className={peakBandwidth ? undefined : 'sm:col-span-2'}
        />
        <DetailItem
          label={hlsCodec ? m.video_info_average_stream_bandwidth() : m.video_info_bitrate()}
          value={bitrate ?? EMPTY_VALUE}
        />
        {peakBandwidth && (
          <DetailItem label={m.video_info_peak_stream_bandwidth()} value={peakBandwidth} />
        )}
      </dl>

      {nclc && (nclc.primariesLabel || nclc.transferLabel || nclc.matrixLabel) && (
        <dl className="grid grid-cols-3 gap-x-3 gap-y-1.5 pt-2 border-t border-border/40">
          <DetailItem
            label={m.video_info_color_primaries()}
            value={nclc.primariesLabel ?? EMPTY_VALUE}
          />
          <DetailItem
            label={m.video_info_color_transfer()}
            value={nclc.transferLabel ?? EMPTY_VALUE}
          />
          <DetailItem label={m.video_info_color_matrix()} value={nclc.matrixLabel ?? EMPTY_VALUE} />
        </dl>
      )}
    </div>
  )
}

export function VideoInfoDialog({ open, onOpenChange, file }: VideoInfoDialogProps) {
  const meta = file.media?.metadata
  const originalSize = file.media?.original?.filesizeInBytes || file.sizeByte
  const originalCodec = formatVideoCodec(meta?.videoCodec || file.media?.original?.codec)
  const originalResolution = formatResolution(meta?.originalWidth, meta?.originalHeight)
  const originalBitrate = formatBitrate(meta?.bitRate)
  const originalVideoBitrate = formatBitrate(meta?.videoBitRate)
  const originalFps = formatFrameRate(meta?.frameRate)
  const originalDuration = formatDuration(meta?.duration)
  const originalHdrBadge = getHdrBadgeLabel({
    isHdr: meta?.isHdr,
    hdrType: meta?.hdrType,
    dvProfile: meta?.dvProfile,
  })
  const originalNclc = formatNclcInfo({
    colorPrimaries: meta?.colorPrimaries,
    colorTransfer: meta?.colorTransfer,
    colorSpace: meta?.colorSpace,
  })
  const originalColorRange = formatLocalizedColorRange(meta?.colorRange)
  const originalAudio = formatAudioSummary(meta ?? undefined, {
    mono: m.video_info_audio_mono(),
    stereo: m.video_info_audio_stereo(),
    channels: (count) => m.video_info_audio_channels({ count }),
    bitDepth: (bits) => m.video_info_bit_depth_value({ bits }),
  })
  const originalBitDepth =
    meta?.videoBitDepth && meta.videoBitDepth > 0
      ? m.video_info_bit_depth_value({ bits: meta.videoBitDepth })
      : null

  const { mp4Proxies, hlsGroups } = getDisplayVideoProxies(file.media)
  const hasProxies = mp4Proxies.length > 0 || hlsGroups.length > 0

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-2xl max-h-[85vh] flex flex-col gap-0 p-0 overflow-hidden">
        <DialogHeader className="px-6 pt-6 pb-4 border-b border-border/60 shrink-0">
          <DialogTitle>{m.video_info_dialog_title()}</DialogTitle>
          <DialogDescription className="truncate" title={file.name}>
            {file.name || m.video_info_dialog_description()}
          </DialogDescription>
        </DialogHeader>

        <ScrollArea
          className="flex flex-col flex-1 min-h-0 overflow-hidden [&>div>div]:block!"
          viewportProps={{ className: 'flex-1 min-h-0', tabIndex: 0 }}
        >
          <div className="px-6 py-5 space-y-6">
            {/* Original Video Section */}
            <section className="space-y-3">
              <div className="flex items-center gap-2">
                <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                  {m.video_info_original()}
                </h3>
                {originalHdrBadge && (
                  <Badge variant="secondary" className="h-5 px-1.5 text-[10px] font-medium">
                    {originalHdrBadge}
                  </Badge>
                )}
              </div>

              <div className="rounded-lg border border-border/70 bg-muted/25 p-4 space-y-3">
                <dl className="grid grid-cols-2 sm:grid-cols-3 gap-x-4 gap-y-3">
                  <DetailItem
                    label={m.video_info_size()}
                    value={originalSize > 0 ? formatSize(originalSize) : EMPTY_VALUE}
                  />
                  <DetailItem
                    label={m.video_info_resolution()}
                    value={originalResolution ?? EMPTY_VALUE}
                  />
                  <DetailItem
                    label={m.video_info_codec()}
                    value={
                      originalCodec
                        ? originalBitDepth
                          ? `${originalCodec} · ${originalBitDepth}`
                          : originalCodec
                        : EMPTY_VALUE
                    }
                  />
                  <DetailItem
                    label={m.video_info_pixel_format()}
                    value={meta?.pixelFormat ?? EMPTY_VALUE}
                    mono
                  />
                  <DetailItem
                    label={m.video_info_bitrate()}
                    value={originalBitrate ?? originalVideoBitrate ?? EMPTY_VALUE}
                  />
                  {originalVideoBitrate &&
                    originalBitrate &&
                    originalVideoBitrate !== originalBitrate && (
                      <DetailItem
                        label={m.video_info_video_bitrate()}
                        value={originalVideoBitrate}
                      />
                    )}
                  <DetailItem
                    label={m.video_info_frame_rate()}
                    value={originalFps ?? EMPTY_VALUE}
                  />
                  <DetailItem
                    label={m.video_info_duration()}
                    value={originalDuration ?? EMPTY_VALUE}
                  />
                  {meta?.startTimecode && (
                    <DetailItem label={m.video_info_timecode()} value={meta.startTimecode} mono />
                  )}
                  <DetailItem
                    label={m.video_info_dynamic_range()}
                    value={
                      originalHdrBadge
                        ? meta?.dvProfile != null
                          ? m.video_info_dv_profile({
                              label: originalHdrBadge,
                              profile: meta.dvProfile,
                            })
                          : originalHdrBadge
                        : 'SDR'
                    }
                  />
                  {meta?.rotation ? (
                    <DetailItem label={m.video_info_rotation()} value={`${meta.rotation}°`} />
                  ) : null}
                  {originalAudio && (
                    <DetailItem
                      label={m.video_info_audio()}
                      value={originalAudio}
                      className="col-span-2 sm:col-span-3"
                    />
                  )}
                </dl>

                {(originalNclc || originalColorRange) && (
                  <dl className="grid grid-cols-2 sm:grid-cols-3 gap-x-4 gap-y-2.5 pt-3 border-t border-border/50">
                    <DetailItem
                      label={m.video_info_color_tags()}
                      value={originalNclc?.formatted ?? EMPTY_VALUE}
                      className="col-span-2"
                    />
                    <DetailItem
                      label={m.video_info_color_range()}
                      value={originalColorRange ?? EMPTY_VALUE}
                    />
                    {originalNclc && (
                      <>
                        <DetailItem
                          label={m.video_info_color_primaries()}
                          value={originalNclc.primariesLabel ?? EMPTY_VALUE}
                        />
                        <DetailItem
                          label={m.video_info_color_transfer()}
                          value={originalNclc.transferLabel ?? EMPTY_VALUE}
                        />
                        <DetailItem
                          label={m.video_info_color_matrix()}
                          value={originalNclc.matrixLabel ?? EMPTY_VALUE}
                        />
                      </>
                    )}
                    {meta?.hdr10Metadata?.masterDisplay && (
                      <DetailItem
                        label={m.video_info_hdr_mastering()}
                        value={meta.hdr10Metadata.masterDisplay}
                        mono
                        className="col-span-2 sm:col-span-3"
                      />
                    )}
                    {meta?.hdr10Metadata?.maxCll && (
                      <DetailItem
                        label={m.video_info_hdr_max_cll()}
                        value={meta.hdr10Metadata.maxCll}
                        mono
                      />
                    )}
                  </dl>
                )}
              </div>
            </section>

            {/* MP4 Proxies Section */}
            {mp4Proxies.length > 0 && (
              <section className="space-y-3">
                <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                  {m.video_info_mp4_proxies()}
                </h3>
                <div className="space-y-2.5">
                  {mp4Proxies.map((proxy, index) => (
                    <ProxyRenditionCard
                      key={
                        proxy.key ?? `${proxy.resolution ?? proxy.height}-${proxy.codec ?? index}`
                      }
                      item={proxy}
                      usesOriginal={Boolean(proxy.key) && proxy.key === file.media?.original?.key}
                    />
                  ))}
                </div>
              </section>
            )}

            {/* HLS Streams Section */}
            {hlsGroups.length > 0 && (
              <section className="space-y-4">
                <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                  {m.video_info_hls_streams()}
                </h3>
                {hlsGroups.map((group) => (
                  <div key={group.codec} className="space-y-2.5">
                    <h4 className="text-xs font-medium text-foreground">
                      {m.video_info_hls_stream_label({
                        codec: getVideoDownloadFormat(group.codec),
                      })}
                    </h4>
                    <div className="space-y-2.5">
                      {group.renditions.map((rendition, index) => (
                        <ProxyRenditionCard
                          key={
                            rendition.key ??
                            `${group.codec}-${rendition.resolution ?? rendition.height}-${index}`
                          }
                          item={rendition}
                          hlsCodec={group.codec}
                        />
                      ))}
                    </div>
                  </div>
                ))}
              </section>
            )}

            {!hasProxies && (
              <p className="text-xs text-muted-foreground">{m.video_info_no_proxies()}</p>
            )}
          </div>
        </ScrollArea>
      </DialogContent>
    </Dialog>
  )
}
