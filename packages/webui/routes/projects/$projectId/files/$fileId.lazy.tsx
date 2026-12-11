import { client } from '@/ui/api/client'
import { ArchiveConfirmDialog } from '@/ui/components/archive-confirm-dialog'
import { ChatbotSidebar } from '@/ui/components/chatbot-sidebar'
import { pickDefaultCompareVersions } from '@/ui/components/compare/compare-utils'
import { CompareViewer } from '@/ui/components/compare/compare-viewer'
import { FileViewer } from '@/ui/components/file-viewer'
import { FileViewerLeftSidebar } from '@/ui/components/file-viewer-left-sidebar'
import { FileViewerRightSidebar } from '@/ui/components/file-viewer-right-sidebar'
import { MobileFileDetail } from '@/ui/components/file-viewer/mobile-file-detail'
import { ResizableTranscriptPanel } from '@/ui/components/file-viewer/resizable-transcript-panel'
import { FileDetailSkeleton } from '@/ui/components/loading-skeletons'
import { ResizeHandle } from '@/ui/components/resize-handle'
import { ShareLinkCreatedDialog } from '@/ui/components/share-link-created-dialog'
import { useCommentTimeline } from '@/ui/hooks/use-asset-comments'
import { useArchiveConfig } from '@/ui/hooks/use-archive-config'
import { useIsMobile } from '@/ui/hooks/use-mobile'
import { usePermissions } from '@/ui/hooks/use-permissions'
import { useShareLinkActions } from '@/ui/hooks/use-share-link-actions'
import { useVideoTranscript } from '@/ui/hooks/use-video-transcript'
import { m } from '@/ui/paraglide/messages.js'
import { useAnnotationStore } from '@/ui/stores/annotation-store'
import { useChatbotStore } from '@/ui/stores/chatbot'
import { useMemberStore } from '@/ui/stores/members'
import { useTeamContextStore } from '@/ui/stores/team-context'
import { useTopNavStore } from '@/ui/stores/top-nav'
import { useUiStore } from '@/ui/stores/ui'
import { useUserMetadataStore } from '@/ui/stores/user-metadata'
import { type Annotation } from '@/ui/types'
import type { EntryRecord } from '@earendil-works/pi-durable'
import { getShumaiMessage } from '@shumai/dtos'
import { useMutation } from '@tanstack/react-query'
import { createLazyFileRoute } from '@tanstack/react-router'
import { InferRequestType, InferResponseType } from 'hono/client'

import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/ui/components/ui/alert-dialog'
import { Button } from '@/ui/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/ui/components/ui/dialog'
import { Input } from '@/ui/components/ui/input'
import type { MediaController } from '@/ui/components/viewers/types'
import { selectFileNameWithoutExtension } from '@/ui/lib/rename-utils'
import type { AssetInfo, AssetInfoPaginatedList, CommentInfo } from '@shumai/dtos'
import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query'
import { useNavigate } from '@tanstack/react-router'
import { Loader2 } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'

function FileViewPage() {
  const { projectId, fileId } = Route.useParams()
  const search = Route.useSearch()
  const versionAssetId = search.version
  const startTime = search.start
  const activeFileId = versionAssetId || fileId
  const compareLeftId = search.cmpLeft
  const compareRightId = search.cmpRight
  const compareActiveSide = search.cmpActive ?? 'left'
  const isCompareMode = !!search.compare && !!compareLeftId && !!compareRightId

  const mediaControllerRef = useRef<MediaController | null>(null)
  const { archiveStorageEnabled } = useArchiveConfig()
  const { canEdit } = usePermissions(projectId)
  const {
    shareLinks,
    createShareLink,
    addToShareLink,
    isShareActionPending,
    createdShareLink,
    clearCreatedShareLink,
  } = useShareLinkActions({ projectId, enabled: canEdit })
  const { teamId, ensureTeamIdForProject } = useTeamContextStore()
  const [rightSidebarWidth, setRightSidebarWidth] = useState(360)
  const [transcriptWidthPercent, setTranscriptWidthPercent] = useState(30)
  const [annotations, setAnnotations] = useState<Annotation[]>([])
  const { fileViewRightSidebarCollapsed, setFileViewRightSidebarCollapsed } = useUiStore()
  const { isChatbotOpen, setIsChatbotOpen } = useChatbotStore()
  const hideAgent = useUserMetadataStore((s) => Boolean(s.metadata['appearance.hideAgent']))
  const [currentTime, setCurrentTime] = useState(0)
  const [selectedCommentId, setSelectedCommentId] = useState<string | null>(null)
  const [compareActiveAsset, setCompareActiveAsset] = useState<AssetInfo | null>(null)
  const [seekRequest, setSeekRequest] = useState<{ second: number; nonce: number } | undefined>(
    undefined,
  )
  const [carouselState, setCarouselState] = useState<{
    show: boolean
    files: AssetInfo[]
    nextCursor?: string
    folderId?: string
  }>({ show: true, files: [], nextCursor: undefined, folderId: undefined })
  const [isCarouselLoading, setIsCarouselLoading] = useState(true)
  const $patchMetadata = client.api.files[':fileId'].metadata.$patch
  const { mutate: patchMetadata } = useMutation<
    InferResponseType<typeof $patchMetadata>,
    Error,
    InferRequestType<typeof $patchMetadata>
  >({
    mutationFn: async (request) => {
      const res = await $patchMetadata(request)
      if (!res.ok) throw new Error('Failed to patch metadata')
      return (await res.json()) as unknown as InferResponseType<typeof $patchMetadata>
    },
  })
  const queryClient = useQueryClient()
  const { members, fetchProjectMembers } = useMemberStore()
  const isMobile = useIsMobile()

  useEffect(() => {
    ensureTeamIdForProject(projectId)
  }, [projectId, ensureTeamIdForProject])

  useEffect(() => {
    if (projectId) {
      fetchProjectMembers(projectId, true)
    }
  }, [projectId, fetchProjectMembers])

  useEffect(() => {
    if (projectId && fileId) {
      client.api.projects[':projectId'].recents.view
        .$post({
          param: { projectId },
          json: { assetId: fileId },
        })
        .catch(() => {
          // ignore background view recording errors
        })
    }
  }, [projectId, fileId])

  const {
    data: stackData,
    isLoading: isStackLoading,
    isError: isStackError,
    isFetching: isStackFetching,
  } = useQuery({
    queryKey: ['files', fileId],
    queryFn: async () => {
      const res = await client.api.files[':fileId'].$get({
        param: { fileId: fileId },
      })
      if (!res.ok) throw new Error('Failed to fetch stack')
      return await res.json()
    },
    enabled: !!teamId,
    placeholderData: keepPreviousData,
    refetchInterval: (query) => {
      const status = query.state.data?.status
      return status === 'archiving' || status === 'restoring' ? 15000 : false
    },
  })

  const {
    data: versionData,
    isLoading: isVersionLoading,
    isError: isVersionError,
    isFetching: isVersionFetching,
  } = useQuery({
    queryKey: ['files', versionAssetId],
    queryFn: async () => {
      const res = await client.api.files[':fileId'].$get({
        param: { fileId: versionAssetId! },
      })
      if (!res.ok) throw new Error('Failed to fetch version')
      return await res.json()
    },
    enabled: !!teamId && !!versionAssetId,
    placeholderData: keepPreviousData,
    refetchInterval: (query) => {
      const status = query.state.data?.status
      return status === 'archiving' || status === 'restoring' ? 15000 : false
    },
  })

  const { data: versionsList } = useQuery({
    queryKey: ['version_stacks', fileId, 'versions'],
    queryFn: async () => {
      const res = await client.api.version_stacks[':stackId'].versions.$get({
        param: { stackId: fileId },
      })
      if (!res.ok) throw new Error('Failed to fetch versions')
      return await res.json()
    },
    enabled: !!projectId && !!fileId && (!!versionAssetId || isCompareMode),
  })

  const { data: projectInfo } = useQuery({
    queryKey: ['projects', projectId],
    queryFn: async () => {
      const res = await client.api.projects[':projectId'].$get({
        param: { projectId: projectId },
      })
      if (!res.ok) throw new Error('Failed to fetch project')
      return await res.json()
    },
  })

  const navigate = useNavigate()
  const { setProjectState, clearProjectState } = useTopNavStore()

  const isLoading = isStackLoading || (!!versionAssetId && isVersionLoading)
  const isError = isStackError || (!!versionAssetId && isVersionError)
  const isFetching = isStackFetching || (!!versionAssetId && isVersionFetching)
  const fileData = versionData || stackData
  const timeline = useCommentTimeline(
    !isMobile && !isCompareMode && fileData?.proxyType === 'video' && fileData.id === activeFileId
      ? fileData.id
      : undefined,
  )
  const transcript = useVideoTranscript(
    !isMobile && !isCompareMode && fileData?.id === activeFileId ? fileData : undefined,
    { canEdit, projectId },
  )
  const versionsDataList = versionAssetId ? versionsList : stackData?.versionStack?.versions

  const parentFolderId = fileData?.ancestorFolders?.[0]?.id ?? projectInfo?.rootFolder ?? ''

  const [isRenameDialogOpen, setIsRenameDialogOpen] = useState(false)
  const [renameInput, setRenameInput] = useState('')
  const renameInputRef = useRef<HTMLInputElement>(null)
  const renameSettledRef = useRef(false)
  const [isDeleteDialogOpen, setIsDeleteDialogOpen] = useState(false)
  const [archiveConfirmState, setArchiveConfirmState] = useState<{
    open: boolean
    mode: 'archive' | 'restore'
  }>({ open: false, mode: 'archive' })

  const { mutate: archiveFile, isPending: isArchivingFile } = useMutation({
    mutationFn: async (targetId: string) => {
      const res = await client.api.files.archive.$post({
        json: { ids: [targetId] },
      })
      if (!res.ok) throw new Error(m.archive_failed_toast())
      return await res.json()
    },
    onSuccess: (data) => {
      if (data.archivedAssetIds.length > 0) {
        toast.success(m.archive_started_toast({ count: data.archivedAssetIds.length }))
      } else {
        toast.info(m.archive_no_eligible_assets_toast())
      }
      queryClient.invalidateQueries({ queryKey: ['files'] })
      queryClient.removeQueries({ queryKey: ['file', teamId] })
      queryClient.invalidateQueries({ queryKey: ['version_stacks'] })
      queryClient.invalidateQueries({ queryKey: ['search', teamId] })
      setArchiveConfirmState((prev) => ({ ...prev, open: false }))
    },
    onError: () => {
      toast.error(m.archive_failed_toast())
    },
  })

  const { mutate: restoreArchiveFile, isPending: isRestoringArchiveFile } = useMutation({
    mutationFn: async (targetId: string) => {
      const res = await client.api.files['restore-archive'].$post({
        json: { ids: [targetId] },
      })
      if (!res.ok) throw new Error(m.restore_archive_failed_toast())
      return await res.json()
    },
    onSuccess: (data) => {
      if (data.restoredAssetIds.length > 0) {
        toast.success(m.restore_archive_started_toast({ count: data.restoredAssetIds.length }))
      } else {
        toast.info(m.restore_archive_no_eligible_assets_toast())
      }
      queryClient.invalidateQueries({ queryKey: ['files'] })
      queryClient.removeQueries({ queryKey: ['file', teamId] })
      queryClient.invalidateQueries({ queryKey: ['version_stacks'] })
      queryClient.invalidateQueries({ queryKey: ['search', teamId] })
      setArchiveConfirmState((prev) => ({ ...prev, open: false }))
    },
    onError: () => {
      toast.error(m.restore_archive_failed_toast())
    },
  })

  const $renameFile = client.api.files[':fileId'].$put
  const {
    mutate: renameFile,
    mutateAsync: renameFileAsync,
    isPending: isRenaming,
  } = useMutation<
    InferResponseType<typeof $renameFile, 200>,
    Error,
    InferRequestType<typeof $renameFile>
  >({
    mutationFn: async (request) => {
      const res = await $renameFile(request)
      if (!res.ok) throw new Error('Failed to rename file')
      return (await res.json()) as unknown as InferResponseType<typeof $renameFile, 200>
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['files'] })
      queryClient.invalidateQueries({ queryKey: ['version_stacks'] })
      toast.success(m.renamed_successfully?.() || 'Renamed successfully')
      setIsRenameDialogOpen(false)
    },
    onError: () => {
      toast.error(m.failed_to_rename?.() || 'Failed to rename')
    },
  })

  const $deleteFiles = client.api.files.$delete
  const {
    mutate: deleteFiles,
    mutateAsync: deleteFilesAsync,
    isPending: isDeleting,
  } = useMutation<void, Error, InferRequestType<typeof $deleteFiles>>({
    mutationFn: async (request) => {
      const res = await $deleteFiles(request)
      if (!res.ok) throw new Error('Failed to delete file')
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['files'] })
      queryClient.invalidateQueries({ queryKey: ['version_stacks'] })
      toast.success(m.deleted?.() || 'Deleted')
      setIsDeleteDialogOpen(false)
      if (parentFolderId && parentFolderId !== projectInfo?.rootFolder) {
        navigate({
          to: '/projects/$projectId/folders/$folderId',
          params: { projectId, folderId: parentFolderId },
        })
      } else {
        navigate({
          to: '/projects/$projectId',
          params: { projectId },
        })
      }
    },
    onError: () => {
      toast.error(m.failed_to_delete?.() || 'Failed to delete')
    },
  })

  const handleRenameSubmit = (e?: React.FormEvent) => {
    e?.preventDefault()
    if (!renameInput.trim() || !activeFileId) return
    renameFile({
      param: { fileId: activeFileId },
      json: { name: renameInput.trim() },
    })
  }

  const handleDeleteSubmit = () => {
    if (!activeFileId) return
    deleteFiles({
      json: { ids: [activeFileId] },
    })
  }

  useEffect(() => {
    if (fileData && projectInfo && teamId) {
      setProjectState({
        teamId,
        projectId,
        projectName: projectInfo.name ?? '',
        ancestorFolders: fileData.ancestorFolders ?? [],
        currentAsset: {
          id: activeFileId || fileId,
          name: fileData.name,
          type: 'file',
          status: fileData.status,
          version: versionsDataList
            ? (versionsDataList.find((v: { id: string }) => v.id === activeFileId)?.version ??
              versionsDataList.length)
            : undefined,
          proxyType: fileData.proxyType,
        },
        isRootFolder: false,
        fileId,
        downloadInfo: {
          originalKey: fileData.media?.original?.key,
          videoTranscodes: fileData.media?.videoTranscodes?.map((t) => ({
            key: t.key,
            width: t.width,
            height: t.height,
            resolution: t.resolution,
            hdr: t.hdr,
            codec: t.codec,
          })),
        },
        versions: versionsDataList,
        compareMode: isCompareMode,
        canCompareVersions: (versionsDataList?.length ?? 0) >= 2,
        onCompareVersions: () => {
          const pair = pickDefaultCompareVersions(versionsDataList)
          if (!pair) return
          navigate({
            to: '/projects/$projectId/files/$fileId',
            params: { projectId, fileId },
            search: (p: Record<string, unknown>) => ({
              ...p,
              version: undefined,
              compare: true,
              cmpLeft: pair.left.id,
              cmpRight: pair.right.id,
              cmpActive: 'left' as const,
            }),
          })
        },
        onFolderClick: (id: string) => {
          navigate({
            to: '/projects/$projectId/folders/$folderId',
            params: { projectId, folderId: id },
          })
        },
        onRename: () => {
          renameSettledRef.current = false
          setRenameInput(fileData?.name ?? '')
          setIsRenameDialogOpen(true)
        },
        onDelete: () => {
          setIsDeleteDialogOpen(true)
        },
        onArchive: () => {
          setArchiveConfirmState({ open: true, mode: 'archive' })
        },
        onRestoreArchive: () => {
          setArchiveConfirmState({ open: true, mode: 'restore' })
        },
        shareLinks,
        onCreateShareLink: () => {
          createShareLink([{ id: fileId, name: stackData?.name ?? fileData.name }])
        },
        onAddToShareLink: (targetShareId: string) => {
          addToShareLink({
            shareId: targetShareId,
            items: [{ id: fileId, name: stackData?.name ?? fileData.name }],
          })
        },
        isShareActionPending,
      })
    }

    return () => clearProjectState()
  }, [
    teamId,
    projectId,
    projectInfo,
    fileData,
    stackData?.name,
    versionsDataList,
    activeFileId,
    fileId,
    isCompareMode,
    shareLinks,
    createShareLink,
    addToShareLink,
    isShareActionPending,
    setProjectState,
    clearProjectState,
    navigate,
  ])

  useEffect(() => {
    if (!isRenameDialogOpen) return
    // Stop correcting the selection shortly after the dialog opens so user
    // edits are not disturbed. The dropdown's focus restoration settles well
    // within this window.
    const timeoutId = setTimeout(() => {
      renameSettledRef.current = true
    }, 1000)
    return () => clearTimeout(timeoutId)
  }, [isRenameDialogOpen])

  const handleRenameInputFocus = () => {
    if (renameSettledRef.current) return
    // The dialog focus scope calls select() synchronously right after the
    // focus event, and the breadcrumb dropdown restores focus ~150ms later
    // (after its exit animation), re-triggering the trap's select-all. Defer
    // the base-name selection so it runs after those select-all calls.
    setTimeout(() => {
      if (renameInputRef.current) {
        selectFileNameWithoutExtension(renameInputRef.current)
      }
    }, 0)
  }

  useEffect(() => {
    if (!parentFolderId || !activeFileId) return
    if (carouselState.folderId === parentFolderId) {
      setIsCarouselLoading(false)
      return
    }

    setIsCarouselLoading(true)
    let isMounted = true

    const fetchCarouselData = async () => {
      try {
        let cursor = ''
        let found = false
        const allFiles: AssetInfo[] = []
        let lastCursor: string | undefined = undefined

        for (let batch = 0; batch < 5; batch++) {
          const res = await client.api.folders[':folderId'].search.$post({
            param: { folderId: parentFolderId },
            json: {
              assetType: 'file',
              after: cursor,
              first: 200,
              recursively: false,
              conditions: [],
            },
          })
          if (!res.ok) {
            throw new Error('Failed to search parent folder for carousel')
          }
          const result = (await res.json()) as unknown as AssetInfoPaginatedList
          const batchFiles = (result.data || []) as AssetInfo[]
          allFiles.push(...batchFiles)

          if (batchFiles.some((f) => f.id === activeFileId)) {
            found = true
            lastCursor = result.pageInfo?.cursor || undefined
            if (result.pageInfo?.cursor) {
              try {
                const nextRes = await client.api.folders[':folderId'].search.$post({
                  param: { folderId: parentFolderId },
                  json: {
                    assetType: 'file',
                    after: result.pageInfo.cursor,
                    first: 200,
                    recursively: false,
                    conditions: [],
                  },
                })
                if (nextRes.ok) {
                  const nextResult = (await nextRes.json()) as unknown as AssetInfoPaginatedList
                  const nextBatchFiles = (nextResult.data || []) as AssetInfo[]
                  allFiles.push(...nextBatchFiles)
                  lastCursor = nextResult.pageInfo?.cursor || undefined
                }
              } catch {
                // Ignore prefetch error
              }
            }
            break
          }
          if (!result.pageInfo?.cursor || batchFiles.length < 200) {
            break
          }
          cursor = result.pageInfo.cursor
        }

        if (isMounted) {
          const fallbackFiles = fileData ? [fileData as unknown as AssetInfo] : []
          const finalFiles = found ? allFiles : fallbackFiles
          setCarouselState({
            show: true,
            files: finalFiles,
            nextCursor: found ? lastCursor : undefined,
            folderId: parentFolderId,
          })
        }
      } catch (err) {
        console.error(err)
        if (isMounted) {
          const fallbackFiles = fileData ? [fileData as unknown as AssetInfo] : []
          setCarouselState({
            show: true,
            files: fallbackFiles,
            nextCursor: undefined,
            folderId: parentFolderId,
          })
        }
      } finally {
        if (isMounted) {
          setIsCarouselLoading(false)
        }
      }
    }

    fetchCarouselData()

    return () => {
      isMounted = false
    }
  }, [parentFolderId, activeFileId, carouselState.folderId, fileData])

  useEffect(() => {
    setCurrentTime(0)
    setSelectedCommentId(null)
    setAnnotations([])
  }, [fileData?.id])

  useEffect(() => {
    setSelectedCommentId(null)
    setAnnotations([])
  }, [compareActiveAsset?.id])

  useEffect(() => {
    useAnnotationStore.getState().reset()
    useAnnotationStore.getState().setIsDrawing(false)
    setAnnotations([])
    setSelectedCommentId(null)
  }, [activeFileId])

  if (isLoading && !fileData) {
    return <FileDetailSkeleton />
  }

  if (isError || !fileData || !projectInfo || !teamId) {
    return <div>{m.file_not_found()}</div>
  }

  const sidebarFile = isCompareMode ? compareActiveAsset : (fileData as unknown as AssetInfo)
  const sidebarFileId = sidebarFile?.id ?? activeFileId

  const handleSaveField = (fieldId: string, value: unknown) => {
    if (!teamId) return
    patchMetadata(
      {
        param: { fileId: sidebarFileId },
        json: [{ key: fieldId, value }] as InferRequestType<typeof $patchMetadata>['json'],
      },
      {
        onSuccess: () => {
          queryClient.invalidateQueries({
            queryKey: ['files', sidebarFileId],
          })
        },
      },
    )
  }

  const updateCompareSearch = (patch: Record<string, unknown>) => {
    navigate({
      to: '/projects/$projectId/files/$fileId',
      params: { projectId, fileId },
      search: (p: Record<string, unknown>) => ({ ...p, ...patch }),
    })
  }

  const handleCompareExit = () => {
    const activeId = compareActiveSide === 'left' ? compareLeftId : compareRightId
    updateCompareSearch({
      compare: undefined,
      cmpLeft: undefined,
      cmpRight: undefined,
      cmpActive: undefined,
      version: activeId,
    })
  }

  const handleCommentSelect = (comment: CommentInfo) => {
    timeline.cancelSelection()
    setSelectedCommentId(comment.id || null)
    const newAnnotations = comment.annotations as Annotation[]
    if (newAnnotations && newAnnotations.length > 0) {
      setAnnotations(newAnnotations)
    } else {
      setAnnotations([])
    }

    if (isCompareMode) {
      if (comment.second !== null && comment.second !== undefined) {
        setSeekRequest({ second: comment.second, nonce: Date.now() })
      }
      return
    }

    if (comment.second !== null && comment.second !== undefined) {
      mediaControllerRef.current?.seekTo(comment.second)
      mediaControllerRef.current?.pause()
    } else if (newAnnotations && newAnnotations.length > 0) {
      mediaControllerRef.current?.pause()
    }
  }

  const handleChatMessageSelect = (msg: EntryRecord) => {
    setSelectedCommentId(String(msg.id))
    const details = getShumaiMessage(msg)?.context
    const rawAnnotations = details?.annotations as Annotation[] | undefined
    if (rawAnnotations && rawAnnotations.length > 0) {
      setAnnotations(rawAnnotations)
    } else {
      setAnnotations([])
    }

    const second =
      details?.position?.type === 'time'
        ? details.position.seconds
        : details?.position?.type === 'page'
          ? details.position.page
          : undefined

    if (isCompareMode) {
      if (second !== undefined) {
        setSeekRequest({ second, nonce: Date.now() })
      }
      return
    }

    if (second !== undefined) {
      mediaControllerRef.current?.seekTo(second)
      mediaControllerRef.current?.pause()
    } else if (rawAnnotations && rawAnnotations.length > 0) {
      mediaControllerRef.current?.pause()
    }
  }

  const handlePlay = () => {
    timeline.cancelSelection()
    setAnnotations([])
    setSelectedCommentId(null)
  }

  const handleSeek = () => {
    timeline.cancelSelection()
    setAnnotations([])
    setSelectedCommentId(null)
  }

  if (isMobile && !isCompareMode) {
    return (
      <>
        <MobileFileDetail
          projectId={projectId}
          teamId={teamId}
          fileId={fileId}
          file={fileData as unknown as AssetInfo}
          projectInfo={projectInfo}
          ancestorFolders={fileData.ancestorFolders ?? []}
          parentFolderId={parentFolderId}
          versions={versionsDataList}
          activeFileId={activeFileId}
          startTime={startTime}
          siblingFiles={carouselState.files}
          onNavigateToFile={(targetId) => {
            navigate({
              to: '/projects/$projectId/files/$fileId',
              params: { projectId, fileId: targetId },
            })
          }}
          onNavigateBack={() => {
            if (parentFolderId && parentFolderId !== projectInfo?.rootFolder) {
              navigate({
                to: '/projects/$projectId/folders/$folderId',
                params: { projectId, folderId: parentFolderId },
              })
            } else {
              navigate({
                to: '/projects/$projectId',
                params: { projectId },
              })
            }
          }}
          onSelectVersion={(versionId) => {
            navigate({
              to: '/projects/$projectId/files/$fileId',
              params: { projectId, fileId },
              search: (prev: Record<string, unknown>) => ({
                ...prev,
                version: versionId,
              }),
            })
          }}
          onRenameFile={async (newName) => {
            await renameFileAsync({
              param: { fileId: activeFileId },
              json: { name: newName },
            })
          }}
          onDeleteFile={async () => {
            await deleteFilesAsync({
              json: { ids: [activeFileId] },
            })
          }}
          onArchiveFile={
            archiveStorageEnabled
              ? () => setArchiveConfirmState({ open: true, mode: 'archive' })
              : undefined
          }
          onRestoreArchiveFile={
            archiveStorageEnabled
              ? () => setArchiveConfirmState({ open: true, mode: 'restore' })
              : undefined
          }
          shareLinks={shareLinks}
          onCreateShareLink={() => {
            createShareLink([{ id: fileId, name: stackData?.name ?? fileData.name }])
          }}
          onAddToShareLink={(targetShareId) => {
            addToShareLink({
              shareId: targetShareId,
              items: [{ id: fileId, name: stackData?.name ?? fileData.name }],
            })
          }}
          isShareActionPending={isShareActionPending}
          onSaveField={handleSaveField}
        />
        <ShareLinkCreatedDialog
          open={!!createdShareLink}
          onOpenChange={(open) => {
            if (!open) clearCreatedShareLink()
          }}
          shareLink={createdShareLink}
          projectId={projectId}
        />
        <ArchiveConfirmDialog
          open={archiveConfirmState.open}
          onOpenChange={(open) => setArchiveConfirmState((prev) => ({ ...prev, open }))}
          mode={archiveConfirmState.mode}
          onConfirm={() => {
            if (!activeFileId) return
            if (archiveConfirmState.mode === 'archive') {
              archiveFile(activeFileId)
            } else {
              restoreArchiveFile(activeFileId)
            }
          }}
          isPending={isArchivingFile || isRestoringArchiveFile}
        />
      </>
    )
  }

  return (
    <div className="h-full flex flex-1 flex-col bg-background">
      <div className="h-full flex flex-1 overflow-hidden">
        <div className="relative min-w-0 flex-1">
          {isFetching && !isCompareMode && (
            <div className="absolute inset-0 z-10 flex items-center justify-center bg-background/50">
              <Loader2 className="h-8 w-8 animate-spin text-foreground" />
            </div>
          )}
          {isCompareMode && compareLeftId && compareRightId ? (
            <CompareViewer
              versions={versionsDataList ?? []}
              leftId={compareLeftId}
              rightId={compareRightId}
              activeSide={compareActiveSide}
              annotations={annotations}
              seekRequest={seekRequest}
              onActiveSideChange={(side) => updateCompareSearch({ cmpActive: side })}
              onSwitchVersion={(side, versionId) =>
                updateCompareSearch(
                  side === 'left' ? { cmpLeft: versionId } : { cmpRight: versionId },
                )
              }
              onExit={handleCompareExit}
              onActiveAssetChange={setCompareActiveAsset}
              onPlay={handlePlay}
              onTimeUpdate={setCurrentTime}
            />
          ) : (
            <FileViewer
              file={fileData as unknown as AssetInfo}
              mediaControllerRef={mediaControllerRef}
              onPlay={handlePlay}
              onTimeUpdate={setCurrentTime}
              onSeek={handleSeek}
              annotations={annotations}
              startTime={startTime}
              transcriptToggle={transcript?.toggle}
              commentTimeline={
                timeline.markers && {
                  markers: timeline.markers,
                  onSelect: (marker) => {
                    void timeline.select(marker, (comment) => {
                      setIsChatbotOpen(false)
                      setFileViewRightSidebarCollapsed(false)
                      handleCommentSelect(comment)
                    })
                  },
                }
              }
            >
              {transcript?.panel && (
                <ResizableTranscriptPanel
                  key={transcript.panel.assetId}
                  {...transcript.panel}
                  canEdit={canEdit}
                  mediaControllerRef={mediaControllerRef}
                  widthPercent={transcriptWidthPercent}
                  setWidthPercent={setTranscriptWidthPercent}
                />
              )}
              <div className={transcript?.panel ? 'hidden' : 'contents'}>
                <FileViewerLeftSidebar
                  projectId={projectId}
                  currentAssetId={activeFileId}
                  parentFolderId={parentFolderId}
                  initialFiles={carouselState.files}
                  initialNextCursor={carouselState.nextCursor}
                  isLoading={isCarouselLoading}
                />
              </div>
            </FileViewer>
          )}
        </div>
        {(!fileViewRightSidebarCollapsed || (isChatbotOpen && !hideAgent)) && (
          <>
            <ResizeHandle
              onResize={(delta) => {
                setRightSidebarWidth((prev) => Math.max(300, Math.min(600, prev - delta)))
              }}
              className="hidden md:block"
            />
            <div
              style={{ width: rightSidebarWidth }}
              className="flex-shrink-0 bg-background flex flex-col"
            >
              {isChatbotOpen && !hideAgent ? (
                <ChatbotSidebar
                  projectId={projectId}
                  contextAssetId={activeFileId}
                  file={sidebarFile}
                  currentTime={currentTime}
                  frameRate={sidebarFile?.media?.metadata?.frameRate || 30}
                  startTimecode={sidebarFile?.media?.metadata?.startTimecode}
                  onTyping={() => {
                    if (isCompareMode) return
                    mediaControllerRef.current?.pause()
                  }}
                  onSelectMessage={handleChatMessageSelect}
                  selectedMessageId={selectedCommentId}
                />
              ) : (
                <FileViewerRightSidebar
                  teamId={teamId}
                  projectId={projectId}
                  file={sidebarFile}
                  onSaveField={handleSaveField}
                  members={members}
                  onCommentSelect={handleCommentSelect}
                  currentTime={currentTime}
                  onTyping={() => {
                    if (isCompareMode) return
                    mediaControllerRef.current?.pause()
                  }}
                  selectedCommentId={selectedCommentId}
                  commentFocus={timeline.focus}
                  hideAnnotationControl={sidebarFile?.proxyType === 'audio'}
                />
              )}
            </div>
          </>
        )}
      </div>

      <Dialog open={isRenameDialogOpen} onOpenChange={setIsRenameDialogOpen}>
        <DialogContent>
          <form onSubmit={handleRenameSubmit}>
            <DialogHeader>
              <DialogTitle>{m.rename()}</DialogTitle>
            </DialogHeader>
            <div className="py-4">
              <Input
                ref={renameInputRef}
                value={renameInput}
                onChange={(e) => setRenameInput(e.target.value)}
                placeholder={m.enter_new_name?.() || 'Enter new name'}
                onFocus={handleRenameInputFocus}
                autoFocus
              />
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setIsRenameDialogOpen(false)}>
                {m.cancel()}
              </Button>
              <Button type="submit" disabled={isRenaming || !renameInput.trim()}>
                {isRenaming && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                {m.save()}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <AlertDialog open={isDeleteDialogOpen} onOpenChange={setIsDeleteDialogOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{m.delete_asset_title?.() || 'Delete Asset?'}</AlertDialogTitle>
            <AlertDialogDescription>
              {m.delete_asset_description?.() ||
                'Deleted items can be recovered for 30 days before being permanently deleted.'}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{m.cancel()}</AlertDialogCancel>
            <AlertDialogAction
              onClick={handleDeleteSubmit}
              disabled={isDeleting}
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
            >
              {isDeleting && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
              {m.delete()}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <ShareLinkCreatedDialog
        open={!!createdShareLink}
        onOpenChange={(open) => {
          if (!open) clearCreatedShareLink()
        }}
        shareLink={createdShareLink}
        projectId={projectId}
      />

      <ArchiveConfirmDialog
        open={archiveConfirmState.open}
        onOpenChange={(open) => setArchiveConfirmState((prev) => ({ ...prev, open }))}
        mode={archiveConfirmState.mode}
        onConfirm={() => {
          if (!activeFileId) return
          if (archiveConfirmState.mode === 'archive') {
            archiveFile(activeFileId)
          } else {
            restoreArchiveFile(activeFileId)
          }
        }}
        isPending={isArchivingFile || isRestoringArchiveFile}
      />
    </div>
  )
}

export const Route = createLazyFileRoute('/projects/$projectId/files/$fileId')({
  component: FileViewPage,
})
