import { toast } from 'sonner'
import { useState, useRef, useEffect } from 'react'
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from '@/ui/components/ui/dialog'
import { Button } from '@/ui/components/ui/button'
import { Move, ZoomIn, ZoomOut, Loader2 } from 'lucide-react'
import { m } from '@/ui/paraglide/messages.js'

interface ImageCropDialogProps {
  mode?: 'avatar' | 'logo' | 'signInImage'
  isOpen: boolean
  onClose: () => void
  imageSrc: string | null
  onConfirm: (croppedBlob: Blob) => Promise<void>
}

export function ImageCropDialog({
  mode = 'avatar',
  isOpen,
  onClose,
  imageSrc,
  onConfirm,
}: ImageCropDialogProps) {
  const [zoom, setZoom] = useState(1.0)
  const [offset, setOffset] = useState({ x: 0, y: 0 })
  const [isSaving, setIsSaving] = useState(false)
  const [imageSize, setImageSize] = useState({ width: 0, height: 0 })
  const dragStart = useRef<{ x: number; y: number } | null>(null)
  const imageRef = useRef<HTMLImageElement>(null)
  const avatar = mode === 'avatar'
  const portrait = mode === 'signInImage'
  const width = portrait ? 210 : 250
  const height = portrait ? 280 : 250
  const w = imageSize.width * zoom
  const h = imageSize.height * zoom

  function fitImage({ naturalWidth, naturalHeight }: HTMLImageElement) {
    // Avatars originally used max-height: 100% without upscaling or constraining width.
    const scaleY = height / naturalHeight
    const scaleX = width / naturalWidth
    const scale = avatar
      ? Math.min(1, scaleY)
      : portrait
        ? Math.max(scaleX, scaleY)
        : Math.min(scaleX, scaleY)
    setImageSize({ width: naturalWidth * scale, height: naturalHeight * scale })
  }

  const bound = (value: number, span: number, frame: number) => {
    if (avatar) return value
    const limit = portrait ? Math.max(0, (span - frame) / 2) : span / 2
    return Math.min(limit, Math.max(-limit, value))
  }
  const x = bound(offset.x, w, width)
  const y = bound(offset.y, h, height)

  useEffect(() => {
    setZoom(1)
    setOffset({ x: 0, y: 0 })
    setImageSize({ width: 0, height: 0 })
  }, [imageSrc, isOpen])

  const handleConfirm = async () => {
    const img = imageRef.current
    if (!img || !w) return
    setIsSaving(true)
    try {
      const canvas = document.createElement('canvas')
      canvas.width = portrait ? 1200 : 512
      canvas.height = portrait ? 1600 : 512
      const ctx = canvas.getContext('2d')
      if (!ctx) throw new Error()
      ctx.scale(canvas.width / width, canvas.height / height)
      ctx.drawImage(img, (width - w) / 2 + x, (height - h) / 2 + y, w, h)
      const blob = await new Promise<Blob | null>((resolve) =>
        canvas.toBlob(resolve, avatar ? 'image/jpeg' : 'image/png', 0.9),
      )
      if (!blob) throw new Error()
      await onConfirm(blob)
    } catch {
      toast.error(m.brand_invalid())
    } finally {
      setIsSaving(false)
    }
  }

  return (
    <Dialog open={isOpen} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-[420px] rounded-2xl border border-border bg-background/95 backdrop-blur-md shadow-2xl p-0 max-h-[95dvh] overflow-y-auto gap-0">
        <DialogHeader className="p-6 border-b border-border/40 bg-gradient-to-br from-primary/5 to-transparent">
          <DialogTitle className="text-xl font-bold flex items-center gap-2">
            <Move className="w-5 h-5 text-primary" />
            {m.position_and_resize()}
          </DialogTitle>
        </DialogHeader>

        <div className="p-6 flex flex-col items-center gap-6">
          {/* Viewport Container */}
          <div
            className="relative overflow-hidden bg-muted select-none touch-none cursor-move"
            style={{ width, height }}
            onPointerDown={(e) => {
              if (avatar && !e.isPrimary) {
                dragStart.current = null
                return
              }
              if (!avatar || e.pointerType !== 'mouse') {
                e.currentTarget.setPointerCapture(e.pointerId)
              }
              dragStart.current = { x: e.clientX - x, y: e.clientY - y }
            }}
            onPointerMove={(e) => {
              if (!dragStart.current) return
              setOffset({
                x: bound(e.clientX - dragStart.current.x, w, width),
                y: bound(e.clientY - dragStart.current.y, h, height),
              })
            }}
            onPointerLeave={(e) => {
              if (avatar && e.pointerType === 'mouse') dragStart.current = null
            }}
            onPointerUp={() => {
              dragStart.current = null
            }}
            onLostPointerCapture={() => {
              dragStart.current = null
            }}
            onWheel={
              avatar
                ? undefined
                : (e) => setZoom((z) => Math.max(1, Math.min(3, z - e.deltaY / 500)))
            }
          >
            {imageSrc && (
              <img
                ref={imageRef}
                src={imageSrc}
                alt={avatar ? m.avatar_source() : ''}
                onLoad={(e) => fitImage(e.currentTarget)}
                onError={() => {
                  toast.error(m.brand_invalid())
                  onClose()
                }}
                className="absolute max-w-none pointer-events-none"
                style={
                  w
                    ? { width: w, height: h, left: (width - w) / 2 + x, top: (height - h) / 2 + y }
                    : { visibility: 'hidden' }
                }
              />
            )}
            {avatar && (
              <>
                <div className="absolute inset-0 pointer-events-none border-[3px] border-primary/90 rounded-full" />
                <div
                  className="absolute inset-0 pointer-events-none bg-black/40"
                  style={{
                    clipPath: 'polygon(0% 0%, 100% 0%, 100% 100%, 0% 100%)',
                    maskImage: 'radial-gradient(circle, transparent 122px, black 123px)',
                    // eslint-disable-next-line @typescript-eslint/naming-convention
                    WebkitMaskImage: 'radial-gradient(circle, transparent 122px, black 123px)',
                  }}
                />
              </>
            )}
          </div>

          {/* Zoom Slider */}
          <div className="w-full flex items-center gap-3 px-2">
            <ZoomOut className="w-4 h-4 text-muted-foreground" />
            <input
              type="range"
              aria-label={m.brand_zoom()}
              min="1.0"
              max="3.0"
              step="0.01"
              value={zoom}
              onChange={(e) => setZoom(parseFloat(e.target.value))}
              className="flex-1 h-1.5 bg-muted rounded-lg appearance-none cursor-pointer accent-primary focus:outline-none"
            />
            <ZoomIn className="w-4 h-4 text-muted-foreground" />
          </div>
        </div>

        <DialogFooter className="p-6 border-t border-border/40 bg-muted/20 flex flex-row justify-end gap-3">
          <Button variant="outline" onClick={onClose} disabled={isSaving}>
            {m.cancel()}
          </Button>
          <Button onClick={handleConfirm} disabled={isSaving || !w} className="min-w-[80px]">
            {isSaving ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin mr-2" />
                {m.saving()}
              </>
            ) : avatar ? (
              m.save()
            ) : (
              m.apply()
            )}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
