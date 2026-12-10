import { client } from '@/ui/api/client'
import { m } from '@/ui/paraglide/messages.js'
import { useUserMetadataStore } from '@/ui/stores/user-metadata'
import type { CommentInfo, CommentSort, CommentTimelineMarker } from '@shumai/dtos'
import {
  type InfiniteData,
  queryOptions,
  skipToken,
  useInfiniteQuery,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { useInView } from 'react-intersection-observer'
import { toast } from 'sonner'

type CommentPage = { data: CommentInfo[]; pageInfo: { total?: number; cursor?: string } }

const commentSortKey = 'appearance.commentSort'
const emptyTimeline: CommentTimelineMarker[] = []

const fileCommentsKey = (fileId?: string | null) => ['files', fileId, 'comments'] as const
const listsKey = (fileId?: string | null) => [...fileCommentsKey(fileId), 'list'] as const

function threadQuery(fileId: string, threadId: string) {
  return queryOptions({
    queryKey: [...fileCommentsKey(fileId), 'thread', threadId],
    staleTime: 2000,
    queryFn: async ({ signal }) => {
      const response = await client.api.files[':fileId'].comments.threads[':threadId'].$get(
        { param: { fileId, threadId } },
        { init: { signal } },
      )
      if (!response.ok) throw new Error('Failed to fetch comment thread')
      return (await response.json()) as CommentInfo
    },
  })
}

export type CommentFocus = {
  fileId: string
  threadId: string
  commentId: string
}

export function useCommentTimeline(fileId?: string | null) {
  const queryClient = useQueryClient()
  const request = useRef<object | null>(null)
  const [focus, setFocus] = useState<CommentFocus | null>(null)

  useEffect(
    () => () => {
      request.current = null
    },
    [fileId],
  )

  const { data: markers } = useQuery({
    queryKey: [...fileCommentsKey(fileId), 'timeline'],
    queryFn: fileId
      ? async ({ signal }) => {
          const response = await client.api.files[':fileId'].comments.timeline.$get(
            { param: { fileId } },
            { init: { signal } },
          )
          if (!response.ok) throw new Error('Failed to fetch comment timeline')
          return await response.json()
        }
      : skipToken,
    refetchInterval: 2000,
  })

  const cancelSelection = () => {
    request.current = null
  }

  const select = async (
    marker: CommentTimelineMarker,
    onSelect: (comment: CommentInfo) => void,
  ) => {
    if (!fileId) return
    const selection = { fileId, threadId: marker.threadId, commentId: marker.id }
    request.current = selection
    const cachedLists = queryClient.getQueriesData<InfiniteData<CommentPage>>({
      queryKey: listsKey(fileId),
      type: 'active',
    })
    const cachedThread = cachedLists
      .flatMap(([, data]) => data?.pages.flatMap((page) => page.data) ?? [])
      .find((thread) => thread.id === marker.threadId)

    try {
      const thread =
        cachedThread ?? (await queryClient.fetchQuery(threadQuery(fileId, marker.threadId)))
      if (request.current !== selection) return
      const comment =
        thread.id === marker.id ? thread : thread.replies.find((reply) => reply.id === marker.id)
      if (!comment) throw new Error('Comment is no longer available')
      setFocus(selection)
      onSelect(comment)
    } catch {
      if (request.current === selection) toast.error(m.comment_unavailable())
    }
  }

  return {
    markers: fileId ? (markers ?? emptyTimeline) : undefined,
    select,
    cancelSelection,
    focus: focus?.fileId === fileId ? focus : null,
  }
}

interface CommentPanelOptions {
  fileId?: string | null
  teamId: string
  isPublic: boolean
  shareId?: string
  showSort: boolean
  focus?: CommentFocus | null
  selectedCommentId?: string | null
}

export function useAssetCommentPanel({
  fileId,
  teamId,
  isPublic,
  shareId,
  showSort,
  focus,
  selectedCommentId,
}: CommentPanelOptions) {
  const savedSort = useUserMetadataStore((state) => state.metadata[commentSortKey])
  const setMetadata = useUserMetadataStore((state) => state.setMetadata)
  const sort: CommentSort = showSort && savedSort === 'timecode' ? 'timecode' : 'created'
  const setSort = (value: CommentSort) => void setMetadata(teamId, commentSortKey, value)
  const { ref: nextPageRef, inView } = useInView()
  const contentRef = useRef<HTMLDivElement>(null)
  const [tab, setTab] = useState('comments')
  const lastReveal = useRef<{ focus: CommentFocus; card: Element; threadIndex: number } | null>(
    null,
  )
  const activeFocus =
    focus && focus.fileId === fileId && focus.commentId === selectedCommentId ? focus : null

  const { data, fetchNextPage, hasNextPage, isFetching } = useInfiniteQuery({
    queryKey: isPublic
      ? ['shares', shareId, 'files', fileId, 'comments']
      : [...listsKey(fileId), sort],
    queryFn: async ({ pageParam, signal }): Promise<CommentPage> => {
      if (!fileId) throw new Error('Missing file for comment list')
      if (isPublic && shareId) {
        const password = localStorage.getItem(`share_pwd_${shareId}`) || ''
        const response = await client.api.shares[':shareId'].files[':fileId'].comments.$get(
          { param: { shareId, fileId }, query: { after: pageParam } },
          { headers: { 'x-share-password': password }, init: { signal } },
        )
        if (!response.ok) throw new Error('Failed to fetch comments')
        return (await response.json()) as CommentPage
      }
      const response = await client.api.files[':fileId'].comments.$get(
        { param: { fileId }, query: { after: pageParam, sort } },
        { init: { signal } },
      )
      if (!response.ok) throw new Error('Failed to fetch comments')
      return (await response.json()) as CommentPage
    },
    enabled: !!fileId && (!isPublic || !!shareId),
    initialPageParam: '',
    refetchInterval: 2000,
    getNextPageParam: (lastPage) => lastPage.pageInfo.cursor,
  })

  const comments = data?.pages.flatMap((page) => page.data) ?? []
  const loadedThreadIndex = activeFocus
    ? comments.findIndex((thread) => thread.id === activeFocus.threadId)
    : -1
  const selectedThreadIndex = loadedThreadIndex < 0 ? comments.length : loadedThreadIndex
  const { data: selectedThread } = useQuery(
    activeFocus && loadedThreadIndex < 0
      ? threadQuery(activeFocus.fileId, activeFocus.threadId)
      : { queryKey: [...fileCommentsKey(fileId), 'thread', null], queryFn: skipToken },
  )

  useEffect(() => {
    if (inView && hasNextPage && !isFetching) void fetchNextPage()
  }, [inView, fetchNextPage, hasNextPage, isFetching])

  useLayoutEffect(() => {
    if (!activeFocus) {
      lastReveal.current = null
      return
    }
    if (lastReveal.current?.focus !== activeFocus && tab !== 'comments') {
      setTab('comments')
      return
    }
    const card = contentRef.current?.querySelector(
      `[data-comment-id="${CSS.escape(activeFocus.commentId)}"]`,
    )
    const previous = lastReveal.current
    // A page can insert threads above the selected card without replacing its DOM element.
    if (
      !card ||
      (previous?.focus === activeFocus &&
        previous.card === card &&
        previous.threadIndex === selectedThreadIndex)
    ) {
      return
    }
    card.scrollIntoView({ block: 'nearest' })
    lastReveal.current = { focus: activeFocus, card, threadIndex: selectedThreadIndex }
  }, [activeFocus, data, selectedThread, selectedThreadIndex, tab])

  return {
    comments: selectedThread ? [...comments, selectedThread] : comments,
    totalComments: data?.pages[0]?.pageInfo.total ?? comments.length,
    nextPageRef,
    contentRef,
    sort,
    setSort,
    tab,
    setTab,
  }
}
