import type { CommentInfo } from '@shumai/dtos'
import { useAnnotationStore } from '@/ui/stores/annotation-store'
import { useEffect, useState, type Dispatch, type SetStateAction } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { client } from '@/ui/api/client'
import { ChatInput, type ChatInputProps } from '@/ui/components/chat/message-input'
import { GuestIdentityPopup } from '@/ui/components/guest-identity-popup'
import { m } from '@/ui/paraglide/messages.js'

type FileCommentInputProps = Omit<ChatInputProps, 'onSendMessage' | 'onCancelReply'> & {
  setReplyingTo: Dispatch<SetStateAction<CommentInfo | null>>
  fileId?: string
  isPublic: boolean
  shareId?: string
}

export function FileCommentInput({
  fileId,
  isPublic,
  shareId,
  setReplyingTo,
  ...props
}: FileCommentInputProps) {
  const queryClient = useQueryClient()
  const [identify, setIdentify] = useState<((confirmed: boolean) => void) | null>(null)

  // Public composers are keyed by file and share. Discard external draft state
  // with the editor so it cannot be submitted against a different file.
  useEffect(() => {
    if (!isPublic) return
    return () => {
      setReplyingTo(null)
      useAnnotationStore.getState().reset()
    }
  }, [isPublic, setReplyingTo])

  function requestIdentity() {
    return new Promise<boolean>((resolve) => {
      setIdentify(() => (confirmed: boolean) => {
        setIdentify(null)
        resolve(confirmed)
      })
    })
  }

  const send: ChatInputProps['onSendMessage'] = (
    message,
    attachmentIds,
    annotations,
    replyToId,
    second,
    _files,
    isInternal,
  ) => {
    if (!fileId) return Promise.resolve(false)
    const json = {
      message,
      attachmentIds,
      annotations,
      replyToId: replyToId ?? undefined,
      second: second ?? undefined,
    }
    const failed = () => {
      toast.error(m.failed_to_post_comment())
      return false
    }

    if (!isPublic) {
      void client.api.files[':fileId'].comments
        .$post({ param: { fileId }, json: { ...json, isInternal: isInternal ?? false } })
        .then((res) => {
          if (!res.ok) return failed()
          void queryClient.invalidateQueries({ queryKey: ['files', fileId, 'comments'] })
        })
        .catch(failed)
      return
    }

    async function postPublic(fileId: string, shareId: string) {
      const guestKey = `guest_user_id_${shareId}`
      const me = await client.api.me.$get()
      if (!me.ok) return failed()
      const guest = !(await me.json()).id
      let prompted = guest && !localStorage.getItem(guestKey)
      if (prompted && !(await requestIdentity())) return false

      const post = () =>
        client.api.shares[':shareId'].files[':fileId'].comments.$post(
          { param: { shareId, fileId }, json },
          { headers: { 'x-share-password': localStorage.getItem(`share_pwd_${shareId}`) || '' } },
        )
      while (true) {
        const res = await post()
        if (res.ok) {
          void queryClient.invalidateQueries({
            queryKey: ['shares', shareId, 'files', fileId, 'comments'],
          })
          return true
        }
        if (!guest || res.status !== 401) return failed()
        const body = await res.json()
        if (!('code' in body) || body.code !== 'GUEST_IDENTITY_REQUIRED') return failed()
        localStorage.removeItem(guestKey)
        if (prompted) return failed()
        if (!(await requestIdentity())) return false
        prompted = true
      }
    }
    return shareId ? postPublic(fileId, shareId).catch(failed) : Promise.resolve(failed())
  }

  return (
    <GuestIdentityPopup
      isOpen={!!identify}
      onClose={() => identify?.(false)}
      onSuccess={() => identify?.(true)}
      shareId={shareId}
    >
      <ChatInput
        {...props}
        onSendMessage={send}
        onCancelReply={() =>
          setReplyingTo((current) => (current === props.replyingTo ? null : current))
        }
      />
    </GuestIdentityPopup>
  )
}
