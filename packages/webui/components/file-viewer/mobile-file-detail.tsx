import { client } from '@/ui/api/client'
import { FileViewer } from '@/ui/components/file-viewer'
import { AssetLinkedTasksDialog } from '@/ui/components/kanban/asset-linked-tasks-dialog'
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
import { useCommentTimeline } from '@/ui/hooks/use-asset-comments'
import { usePermissions } from '@/ui/hooks/use-permissions'
import { useVideoTranscript } from '@/ui/hooks/use-video-transcript'
import { selectFileNameWithoutExtension } from '@/ui/lib/rename-utils'
import { m } from '@/ui/paraglide/messages.js'
import { useMemberStore } from '@/ui/stores/members'
import type { Annotation } from '@/ui/types'
import type { AncestorFolder, AssetInfo, CommentInfo, FieldInfo, ShareLinkInfo } from '@shumai/dtos'
import { useQuery } from '@tanstack/react-query'
import { Loader2 } from 'lucide-react'
import React, { useEffect, useMemo, useRef, useState } from 'react'
import type { MediaController } from '../viewers/types'
import { MobileFileBottomSheet } from './mobile-file-bottom-sheet'
import { MobileFileHeader } from './mobile-file-header'
import { TranscriptPanel } from './transcript-panel'

export interface MobileFileDetailProps {
  projectId: string
  teamId?: string
  fileId: string
  file: AssetInfo
  projectInfo?: { name?: string; rootFolder?: string }
  ancestorFolders?: AncestorFolder[]
  parentFolderId?: string
  versions?: Array<{
    id: string
    version: number
    name?: string | null
    status?: string | null
    previewUrl?: string | null
  }>
  activeFileId: string
  startTime?: number
  isPublic?: boolean
  shareId?: string
  allowDownload?: boolean
  publicFields?: FieldInfo[]
  siblingFiles?: AssetInfo[]
  onNavigateToFile: (fileId: string) => void
  onNavigateBack: () => void
  onRenameFile?: (newName: string) => Promise<void>
  onDeleteFile?: () => Promise<void>
  onArchiveFile?: () => void
  onRestoreArchiveFile?: () => void
  shareLinks?: ShareLinkInfo[]
  onCreateShareLink?: () => void
  onAddToShareLink?: (shareId: string) => void
  isShareActionPending?: boolean
  onSaveField: (fieldId: string, value: unknown) => void
  onSelectVersion?: (versionId: string) => void
}

/**
 * Upright (portrait) videos need more height than wide ones, so the comments sheet starts lower
 * for them. Other files keep the half-and-half split. Dragging the sheet works as before.
 */
export function getInitialSheetHeightPercent(file: Pick<AssetInfo, 'media'>): number {
  const transcode = file.media?.videoTranscodes?.[0]
  if (transcode?.width && transcode.height && transcode.height > transcode.width) {
    return 35
  }
  return 50
}

export function MobileFileDetail({
  projectId,
  teamId = '',
  fileId,
  file,
  projectInfo,
  ancestorFolders = [],
  versions,
  activeFileId,
  startTime,
  isPublic = false,
  shareId,
  allowDownload = true,
  publicFields,
  siblingFiles = [],
  onNavigateToFile,
  onNavigateBack,
  onRenameFile,
  onDeleteFile,
  onArchiveFile,
  onRestoreArchiveFile,
  shareLinks,
  onCreateShareLink,
  onAddToShareLink,
  isShareActionPending = false,
  onSaveField,
  onSelectVersion,
}: MobileFileDetailProps) {
  const { canEdit } = usePermissions(projectId)
  const { members } = useMemberStore()
  const mediaControllerRef = useRef<MediaController | null>(null)
  const transcript = useVideoTranscript(!isPublic && file.id === activeFileId ? file : undefined, {
    canEdit: canEdit && !isPublic,
    projectId,
  })

  const [sheetHeightPercent, setSheetHeightPercent] = useState(() =>
    getInitialSheetHeightPercent(file),
  )
  const [annotations, setAnnotations] = useState<Annotation[]>([])
  const [currentTime, setCurrentTime] = useState(0)
  const [selectedCommentId, setSelectedCommentId] = useState<string | null>(null)
  const timeline = useCommentTimeline(
    !isPublic && file.proxyType === 'video' && file.id === activeFileId ? file.id : undefined,
  )

  // Dialogs
  const [isRenameDialogOpen, setIsRenameDialogOpen] = useState(false)
  const [renameInput, setRenameInput] = useState('')
  const renameInputRef = useRef<HTMLInputElement>(null)
  const [isDeleting, setIsDeleting] = useState(false)
  const [isRenaming, setIsRenaming] = useState(false)
  const [isDeleteDialogOpen, setIsDeleteDialogOpen] = useState(false)
  const [isLinkedTasksOpen, setIsLinkedTasksOpen] = useState(false)

  // Linked tasks query for count
  const { data: linkedTasksData } = useQuery({
    queryKey: ['teams', teamId, 'kanban', 'assets', activeFileId, 'tasks'],
    queryFn: async () => {
      if (!teamId || !activeFileId || isPublic) return { data: [], total: 0 }
      const res = await client.api.teams[':teamId'].kanban.assets[':assetId'].tasks.$get({
        param: { teamId, assetId: activeFileId },
      })
      if (!res.ok) return { data: [], total: 0 }
      return (await res.json()) as { data: Array<{ id: string }>; total: number }
    },
    enabled: !!teamId && !!activeFileId && !isPublic,
  })
  const linkedTaskCount = linkedTasksData?.total ?? linkedTasksData?.data?.length ?? 0

  // Prev / Next file calculation
  const { prevFile, nextFile } = useMemo(() => {
    if (!siblingFiles || siblingFiles.length === 0) {
      return { prevFile: null, nextFile: null }
    }
    const currentIndex = siblingFiles.findIndex((f) => f.id === fileId || f.id === activeFileId)
    if (currentIndex === -1) {
      return { prevFile: null, nextFile: null }
    }
    return {
      prevFile: currentIndex > 0 ? siblingFiles[currentIndex - 1] : null,
      nextFile: currentIndex < siblingFiles.length - 1 ? siblingFiles[currentIndex + 1] : null,
    }
  }, [siblingFiles, fileId, activeFileId])

  const folderName = ancestorFolders.length > 0 ? ancestorFolders[0]?.name : projectInfo?.name

  const currentVersionObj = versions?.find((v) => v.id === activeFileId)
  const versionNumber =
    currentVersionObj?.version ?? (versions && versions.length > 0 ? versions.length : undefined)

  const downloadInfo = useMemo(() => {
    return {
      originalKey: file.media?.original?.key,
      videoTranscodes: file.media?.videoTranscodes?.flatMap((t) =>
        t.key
          ? [
              {
                key: t.key,
                width: t.width,
                height: t.height,
                resolution: t.resolution,
                hdr: t.hdr,
                codec: t.codec,
              },
            ]
          : [],
      ),
    }
  }, [file.media])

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

  const handleCommentSelect = (comment: CommentInfo) => {
    timeline.cancelSelection()
    setSelectedCommentId(comment.id || null)
    const newAnnotations = comment.annotations as Annotation[]
    if (newAnnotations && newAnnotations.length > 0) {
      setAnnotations(newAnnotations)
    } else {
      setAnnotations([])
    }

    if (comment.second !== null && comment.second !== undefined) {
      mediaControllerRef.current?.seekTo(comment.second)
      mediaControllerRef.current?.pause()
    } else if (newAnnotations && newAnnotations.length > 0) {
      mediaControllerRef.current?.pause()
    }
  }

  const handleRenameSubmit = async (e?: React.FormEvent) => {
    e?.preventDefault()
    if (!renameInput.trim() || !onRenameFile) return
    try {
      setIsRenaming(true)
      await onRenameFile(renameInput.trim())
      setIsRenameDialogOpen(false)
    } finally {
      setIsRenaming(false)
    }
  }

  const handleDeleteSubmit = async () => {
    if (!onDeleteFile) return
    try {
      setIsDeleting(true)
      await onDeleteFile()
      setIsDeleteDialogOpen(false)
    } finally {
      setIsDeleting(false)
    }
  }

  useEffect(() => {
    setCurrentTime(0)
    setSelectedCommentId(null)
    setAnnotations([])
  }, [file?.id])

  return (
    <div className="flex h-[100dvh] w-full flex-col bg-background overflow-hidden relative">
      {/* Part 1: Mobile Header */}
      <MobileFileHeader
        fileName={file.name}
        folderName={folderName}
        version={versionNumber}
        status={file.status}
        versions={versions}
        activeFileId={activeFileId}
        isPublic={isPublic}
        shareId={shareId}
        allowDownload={allowDownload}
        downloadInfo={downloadInfo}
        canEdit={canEdit}
        onBack={onNavigateBack}
        hasPrevFile={!!prevFile}
        hasNextFile={!!nextFile}
        onPrevFile={() => prevFile && onNavigateToFile(prevFile.id!)}
        onNextFile={() => nextFile && onNavigateToFile(nextFile.id!)}
        onSelectVersion={onSelectVersion}
        onRename={() => {
          setRenameInput(file.name)
          setIsRenameDialogOpen(true)
        }}
        onDelete={() => setIsDeleteDialogOpen(true)}
        onArchive={onArchiveFile}
        onRestoreArchive={onRestoreArchiveFile}
        shareLinks={shareLinks}
        onCreateShareLink={onCreateShareLink}
        onAddToShareLink={onAddToShareLink}
        isShareActionPending={isShareActionPending}
        onLinkedTasks={!isPublic ? () => setIsLinkedTasksOpen(true) : undefined}
        linkedTaskCount={linkedTaskCount}
      />

      {/* Part 2: Media Viewer Content Area */}
      <div className="relative flex-1 min-h-0 bg-background overflow-hidden flex flex-col">
        <FileViewer
          file={file}
          mediaControllerRef={mediaControllerRef}
          onPlay={handlePlay}
          onTimeUpdate={setCurrentTime}
          onSeek={handleSeek}
          annotations={annotations}
          startTime={startTime}
          shareId={shareId}
          allowDownload={allowDownload}
          transcriptToggle={transcript?.toggle}
          commentTimeline={
            timeline.markers && {
              markers: timeline.markers,
              onSelect: (marker) => {
                void timeline.select(marker, (comment) => {
                  if (transcript?.panel) transcript.toggle.onToggle()
                  setSheetHeightPercent((height) => (height <= 15 ? 50 : height))
                  handleCommentSelect(comment)
                })
              },
            }
          }
        />
      </div>

      {/* Part 3: Freely Draggable Bottom Sheet */}
      {transcript?.panel && (
        <TranscriptPanel
          key={transcript.panel.assetId}
          {...transcript.panel}
          canEdit={canEdit}
          mediaControllerRef={mediaControllerRef}
          className="z-20 h-[46dvh] w-full rounded-t-2xl border-t border-border"
        />
      )}
      <div className={transcript?.panel ? 'hidden' : 'contents'}>
        <MobileFileBottomSheet
          teamId={teamId}
          projectId={projectId}
          file={file}
          onSaveField={onSaveField}
          members={members}
          onCommentSelect={handleCommentSelect}
          hideAnnotationControl={file.proxyType === 'audio'}
          readOnly={isPublic || !canEdit}
          publicFields={publicFields}
          isPublic={isPublic}
          shareId={shareId}
          currentTime={currentTime}
          onTyping={() => mediaControllerRef.current?.pause()}
          selectedCommentId={selectedCommentId}
          commentFocus={timeline.focus}
          heightPercent={sheetHeightPercent}
          onHeightPercentChange={setSheetHeightPercent}
        />
      </div>

      {/* Dialogs */}
      {!isPublic && isLinkedTasksOpen && (
        <AssetLinkedTasksDialog
          teamId={teamId}
          assetId={activeFileId}
          assetName={file.name}
          isOpen={isLinkedTasksOpen}
          onClose={() => setIsLinkedTasksOpen(false)}
        />
      )}

      {!isPublic && (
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
                  onFocus={() => {
                    setTimeout(() => {
                      if (renameInputRef.current) {
                        selectFileNameWithoutExtension(renameInputRef.current)
                      }
                    }, 0)
                  }}
                  autoFocus
                />
              </div>
              <DialogFooter>
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setIsRenameDialogOpen(false)}
                >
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
      )}

      {!isPublic && (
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
      )}
    </div>
  )
}
