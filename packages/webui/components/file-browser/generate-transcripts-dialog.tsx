import { useRef, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { client } from '@/ui/api/client'
import { getChineseTranscriptLanguageName } from '@/ui/lib/transcript'
import { m } from '@/ui/paraglide/messages.js'
import { savedTranscriptLanguagesKey } from '@/ui/hooks/use-video-transcript'
import { Button } from '@/ui/components/ui/button'
import {
  Combobox,
  ComboboxContent,
  ComboboxEmpty,
  ComboboxInput,
  ComboboxItem,
  ComboboxList,
  ComboboxTrigger,
  ComboboxValue,
} from '@/ui/components/ui/combobox'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/ui/components/ui/dialog'

export function GenerateTranscriptsDialog({
  assetId,
  name,
  isTranscribing,
  onJobAccepted,
  onClose,
}: {
  assetId: string
  name: string
  isTranscribing: boolean
  onJobAccepted: (assetId: string) => Promise<void>
  onClose: () => void
}) {
  const popupContainerRef = useRef<HTMLDivElement>(null)
  const languageTriggerRef = useRef<HTMLButtonElement>(null)
  const queryClient = useQueryClient()
  const [language, setLanguage] = useState('')
  const [isLanguagePickerOpen, setLanguagePickerOpen] = useState(false)
  const param = { fileId: assetId }

  const languages = useQuery({
    queryKey: ['transcription-languages'],
    queryFn: async () => {
      const response = await client.api.transcription.languages.$get()
      if (!response.ok) throw new Error(m.transcript_languages_unavailable())
      return await response.json()
    },
    staleTime: 5 * 60 * 1000,
    retry: false,
  })

  const generate = useMutation({
    mutationFn: async () => {
      const response = await client.api.files[':fileId'].transcripts.$post({
        param,
        json: { language: language || undefined },
      })
      if (!response.ok) throw new Error(m.transcript_submit_failed())
      return await response.json()
    },
    onSuccess: async (result) => {
      if (result.kind === 'existing' || result.kind === 'no_speech') {
        if (result.kind === 'existing') {
          void queryClient.invalidateQueries({ queryKey: savedTranscriptLanguagesKey(assetId) })
        }
        toast.info(
          result.kind === 'existing' ? m.transcript_already_exists() : m.transcript_no_speech(),
        )
        return
      }
      await onJobAccepted(assetId)
      onClose()
    },
  })

  const choices = [
    { code: '', name: m.transcript_language_auto() },
    ...(languages.data?.languages ?? []).map(({ code, name }) => ({
      code,
      name: getChineseTranscriptLanguageName(code) ?? name,
    })),
  ]
  const busy = generate.isPending || isTranscribing
  const searchLabel = m.transcript_search_languages()

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose()
      }}
    >
      <DialogContent
        showCloseButton={false}
        onEscapeKeyDown={(event) => {
          if (isLanguagePickerOpen) event.preventDefault()
        }}
      >
        <DialogHeader>
          <DialogTitle>{m.generate_transcripts()}</DialogTitle>
          <DialogDescription>{name}</DialogDescription>
        </DialogHeader>

        <Combobox
          items={choices}
          open={isLanguagePickerOpen}
          onOpenChange={(open, details) => {
            const container = popupContainerRef.current
            const activeElement = container?.ownerDocument.activeElement
            // WebKit can report focus-out while focus is still within the language picker.
            if (
              !open &&
              details.reason === 'focus-out' &&
              (activeElement === languageTriggerRef.current ||
                container?.contains(activeElement ?? null))
            ) {
              details.cancel()
              return
            }
            if (!open && details.reason === 'escape-key') {
              languageTriggerRef.current?.focus({ preventScroll: true })
            }
            setLanguagePickerOpen(open)
          }}
          value={choices.find((choice) => choice.code === language)}
          onValueChange={(choice) => setLanguage(choice?.code ?? '')}
          itemToStringLabel={(choice) => choice.name}
          isItemEqualToValue={(choice, value) => choice.code === value.code}
          disabled={busy || languages.isPending || languages.isError}
        >
          <div className="grid gap-2">
            <label htmlFor="transcript-language" className="text-sm font-medium">
              {m.language()}
            </label>
            <ComboboxTrigger
              ref={languageTriggerRef}
              id="transcript-language"
              render={<Button variant="outline" className="w-full justify-between font-normal" />}
            >
              <ComboboxValue />
            </ComboboxTrigger>
          </div>
          {/* Keep the popup inside the modal focus trap and outside the dialog grid. */}
          <div ref={popupContainerRef} className="absolute top-0 left-0">
            <ComboboxContent
              container={popupContainerRef}
              className="min-w-0"
              aria-label={m.language()}
            >
              <ComboboxInput
                aria-label={searchLabel}
                placeholder={searchLabel}
                showTrigger={false}
              />
              <ComboboxEmpty>{m.transcript_no_languages_found()}</ComboboxEmpty>
              <ComboboxList>
                {(choice) => (
                  <ComboboxItem key={choice.code} value={choice}>
                    {choice.name}
                  </ComboboxItem>
                )}
              </ComboboxList>
            </ComboboxContent>
          </div>
        </Combobox>

        {languages.isPending && (
          <p role="status" className="text-sm text-muted-foreground">
            {m.loading()}
          </p>
        )}
        {languages.isError && (
          <div className="flex items-center justify-between gap-2">
            <p role="alert" className="text-sm text-destructive">
              {m.transcript_languages_unavailable()}
            </p>
            <Button variant="outline" size="sm" onClick={() => languages.refetch()}>
              {m.retry()}
            </Button>
          </div>
        )}
        {generate.isError && (
          <p role="alert" className="text-sm text-destructive">
            {generate.error.message}
          </p>
        )}
        {isTranscribing && (
          <p role="status" className="text-sm text-muted-foreground">
            {m.transcript_generating()}
          </p>
        )}

        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            {m.close()}
          </Button>
          <Button disabled={busy || !languages.data} onClick={() => generate.mutate()}>
            {m.generate()}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
