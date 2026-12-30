import { useEffect, useRef, useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import type { BrandingUpdate } from '@shumai/dtos'
import { ImageIcon, Loader2, Upload } from 'lucide-react'
import { toast } from 'sonner'
import { client } from '@/ui/api/client'
import { brandingQueryKey, useBrandingState } from '../branding'
import { m } from '@/ui/paraglide/messages.js'
import { Card, CardHeader, CardTitle, CardDescription, CardContent, CardFooter } from '../ui/card'
import { Button } from '../ui/button'
import { Input } from '../ui/input'
import { ShumaiLogo } from '../ui/icons'
import { ImageCropDialog } from './ImageCropDialog'

function useLocalUrl(file?: File) {
  const [url, setUrl] = useState<string>()
  useEffect(() => {
    if (!file) {
      setUrl(undefined)
      return
    }
    const src = URL.createObjectURL(file)
    setUrl(src)
    return () => URL.revokeObjectURL(src)
  }, [file])
  return url
}

function ImageField({
  mode,
  url,
  value,
  onChange,
}: {
  mode: 'logo' | 'signInImage'
  url?: string
  value: BrandingUpdate['logo']
  onChange: (value: BrandingUpdate['logo']) => void
}) {
  const logo = mode === 'logo'
  const input = useRef<HTMLInputElement>(null)
  const [source, setSource] = useState<File>()
  const src = useLocalUrl(source)
  const preview = useLocalUrl(value instanceof File ? value : undefined)
  const image = value === 'reset' ? undefined : (preview ?? url)
  const label = logo ? m.brand_logo() : m.brand_image()
  return (
    <div className="space-y-3 border-t pt-5">
      <label className="text-sm font-medium" htmlFor={mode}>
        {label}
      </label>
      <div className="flex items-center gap-5">
        <div
          className={
            'grid w-24 shrink-0 place-items-center overflow-hidden rounded-lg border bg-muted ' +
            (logo ? 'aspect-square' : 'aspect-[3/4]')
          }
        >
          {image ? (
            <img className="size-full object-contain" src={image} alt={label} />
          ) : logo ? (
            <ShumaiLogo className="size-16" />
          ) : (
            <ImageIcon className="size-7 text-muted-foreground" />
          )}
        </div>
        <div className="space-y-2">
          <input
            hidden
            ref={input}
            id={mode}
            type="file"
            accept="image/png,image/jpeg,image/webp"
            onChange={(e) => {
              const file = e.target.files?.[0]
              e.target.value = ''
              if (!file) return
              if (
                !['image/png', 'image/jpeg', 'image/webp'].includes(file.type) ||
                file.size > (logo ? 5 : 10) * 1024 * 1024
              ) {
                toast.error(m.brand_invalid())
                return
              }
              setSource(file)
            }}
          />
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => input.current?.click()}
            >
              <Upload />
              {m.upload_image()}
            </Button>
            {image && (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => onChange(url ? 'reset' : undefined)}
              >
                {m.brand_reset()}
              </Button>
            )}
          </div>
          <p className="text-xs text-muted-foreground">
            {logo ? m.brand_logo_hint() : m.brand_image_hint()}
          </p>
        </div>
      </div>
      {src && (
        <ImageCropDialog
          mode={mode}
          isOpen
          imageSrc={src}
          onClose={() => setSource(undefined)}
          onConfirm={async (blob) => {
            onChange(new File([blob], mode + '.png', { type: blob.type }))
            setSource(undefined)
          }}
        />
      )}
    </div>
  )
}

export function BrandingSettings({ teamId }: { teamId: string }) {
  const { data: brand, isPending } = useBrandingState()
  const queryClient = useQueryClient()
  const initial = brand?.hasCustomName ? brand.displayName : ''
  const [draft, setDraft] = useState<Partial<BrandingUpdate>>({})
  const displayName = draft.displayName ?? initial
  const dirty = displayName.trim() !== initial || !!draft.logo || !!draft.signInImage
  const save = useMutation({
    mutationFn: async () => {
      const res = await client.api.teams[':teamId'].branding.$put({
        param: { teamId },
        form: draft,
      })
      if (!res.ok) throw new Error()
      return res.json()
    },
    onSuccess: async (data) => {
      await queryClient.cancelQueries({ queryKey: brandingQueryKey })
      queryClient.setQueryData(brandingQueryKey, data)
      setDraft({})
      toast.success(m.appearance_settings_updated())
    },
    onError: () => toast.error(m.failed_update_appearance_settings()),
  })
  if (isPending)
    return (
      <Card className="items-center">
        <Loader2 className="animate-spin text-muted-foreground" />
      </Card>
    )
  if (!brand)
    return (
      <Card className="items-center">
        {m.failed_load_settings()}
        <Button onClick={() => queryClient.refetchQueries({ queryKey: brandingQueryKey })}>
          {m.retry()}
        </Button>
      </Card>
    )
  return (
    <Card>
      <CardHeader>
        <CardTitle>{m.branding()}</CardTitle>
        <CardDescription>{m.branding_description()}</CardDescription>
      </CardHeader>
      <CardContent>
        <fieldset disabled={save.isPending} className="space-y-5">
          <div className="space-y-2">
            <label htmlFor="brand-name" className="text-sm font-medium">
              {m.brand_name()}
            </label>
            <Input
              id="brand-name"
              maxLength={64}
              value={displayName}
              placeholder="Shumai"
              onChange={(e) => setDraft({ ...draft, displayName: e.target.value })}
            />
            <p className="text-xs text-muted-foreground">{m.brand_name_hint()}</p>
          </div>
          {(['logo', 'signInImage'] as const).map((mode) => (
            <ImageField
              key={mode}
              mode={mode}
              url={mode === 'logo' ? brand.logoUrl : brand.signInImageUrl}
              value={draft[mode]}
              onChange={(value) => setDraft({ ...draft, [mode]: value })}
            />
          ))}
        </fieldset>
      </CardContent>
      <CardFooter className="justify-end gap-2 border-t">
        <Button variant="ghost" disabled={!dirty || save.isPending} onClick={() => setDraft({})}>
          {m.brand_discard()}
        </Button>
        <Button disabled={!dirty || save.isPending} onClick={() => save.mutate()}>
          {save.isPending ? m.saving() : m.save_changes()}
        </Button>
      </CardFooter>
    </Card>
  )
}
