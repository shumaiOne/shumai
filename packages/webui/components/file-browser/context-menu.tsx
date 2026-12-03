import { selectTranscriptVideoProxyKey, type AssetInfo, type ShareLinkInfo } from '@shumai/dtos'
import { m } from '@/ui/paraglide/messages.js'
import {
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuSub,
  ContextMenuSubContent,
  ContextMenuSubTrigger,
  ContextMenuPortal,
} from '@/ui/components/ui/context-menu'
import {
  Archive,
  ArchiveRestore,
  Download,
  Edit,
  ExternalLink,
  FolderPlus,
  Trash2,
  UploadCloud,
  History,
  FileText,
  Link,
  Plus,
  ArrowRight,
  Copy,
  Layers,
  ScanSearch,
  Captions,
} from 'lucide-react'
import { CopyContextMenuSub } from './copy-submenu'
import { isImageItem, type CopyKind } from './copy-options'

interface FileBrowserContextMenuProps {
  item: AssetInfo | null
  selectedIds: Set<string>
  openInNewTabHref?: string
  onRename: (item: AssetInfo) => void
  onDelete: (items: AssetInfo[]) => void
  onDownload: (items: AssetInfo[]) => void
  onCopy?: (kind: CopyKind, items: AssetInfo[]) => void
  onFindSimilar?: (item: AssetInfo) => void
  onGenerateTranscripts?: (assetId: string, name: string) => void
  onRestore: (items: AssetInfo[]) => void
  onArchive?: (items: AssetInfo[]) => void
  onRestoreArchive?: (items: AssetInfo[]) => void
  archiveStorageEnabled?: boolean
  isTeamOwner?: boolean
  allowDownload?: boolean
  onNewFolder: (name: string) => void
  onUploadFile: () => void
  onUploadFolder: () => void
  onNewVersion: (item: AssetInfo) => void
  onManageVersions?: (item: AssetInfo) => void
  onMoveTo: (items: AssetInfo[]) => void
  onCopyTo: (items: AssetInfo[]) => void
  folders: AssetInfo[]
  files: AssetInfo[]
  isRecentlyDeleted?: boolean
  isRecents?: boolean
  onOpenAgentsMd?: (item: AssetInfo | null) => void
  isShareView?: boolean
  onRemoveFromShare?: (items: AssetInfo[]) => void
  shareLinks?: ShareLinkInfo[]
  onCreateShareLink?: (items: AssetInfo[]) => void
  onAddToShareLink?: (shareId: string, items: AssetInfo[]) => void
  canEdit?: boolean
}

export function FileBrowserContextMenu({
  item,
  selectedIds,
  openInNewTabHref,
  onRename,
  onDelete,
  onDownload,
  onCopy,
  onFindSimilar,
  onGenerateTranscripts,
  onRestore,
  onArchive,
  onRestoreArchive,
  archiveStorageEnabled = false,
  isTeamOwner = false,
  allowDownload = true,
  onNewFolder,
  onUploadFile,
  onUploadFolder,
  onNewVersion,
  onManageVersions,
  onMoveTo,
  onCopyTo,
  folders,
  files,
  isRecentlyDeleted,
  isRecents,
  onOpenAgentsMd,
  isShareView,
  onRemoveFromShare,
  shareLinks = [],
  onCreateShareLink,
  onAddToShareLink,
  canEdit = true,
}: FileBrowserContextMenuProps) {
  const allItems = [...folders, ...files]
  const selectedItems = allItems.filter((i) => selectedIds.has(i.id!))
  const isItemSelected = item && selectedIds.has(item.id!)
  const itemsToModify = isItemSelected ? selectedItems : item ? [item] : []
  const itemsToDelete = itemsToModify
  const itemsToRestore = itemsToModify

  const handleRename = () => {
    if (item) {
      onRename(item)
    }
  }

  const handleDelete = () => {
    onDelete(itemsToDelete)
  }

  const handleDownload = () => {
    if (isItemSelected) {
      onDownload(selectedItems)
    } else if (item) {
      onDownload([item])
    }
  }

  const handleRestore = () => {
    onRestore(itemsToRestore)
  }

  const canArchiveSelection = itemsToModify.some((i) => {
    if (i.type === 'folder') return true
    if (i.type === 'version_stack') {
      return (
        i.status === 'processed' ||
        (i.versionStack?.versions.some((v) => !v.status || v.status === 'processed') ?? false)
      )
    }
    return i.status === 'processed'
  })

  const canRestoreArchiveSelection = itemsToModify.some((i) => {
    if (i.type === 'folder') return true
    if (i.type === 'version_stack') {
      return (
        i.status === 'archived' ||
        (i.versionStack?.versions.some((v) => v.status === 'archived') ?? false)
      )
    }
    return i.status === 'archived'
  })

  const isDownloadUnavailable =
    itemsToModify.length > 0 &&
    itemsToModify.every(
      (i) =>
        i.type === 'file' &&
        (i.status === 'archived' || i.status === 'archiving' || i.status === 'restoring'),
    )

  if (isRecents) {
    return null
  }

  if (isShareView) {
    if (!item) return null
    return (
      <ContextMenuContent className="w-52">
        <ContextMenuItem onSelect={handleDownload}>
          <Download className="mr-2 h-4 w-4" />
          <span>{m.download()}</span>
        </ContextMenuItem>
        {canEdit && (
          <ContextMenuItem
            onSelect={() => onRemoveFromShare?.(itemsToModify)}
            className="text-destructive"
          >
            <Trash2 className="mr-2 h-4 w-4" />
            <span>{m.remove_from_share()}</span>
          </ContextMenuItem>
        )}
      </ContextMenuContent>
    )
  }

  if (isRecentlyDeleted) {
    if (!item) {
      return null
    }
    return (
      <ContextMenuContent className="w-52">
        <ContextMenuItem onSelect={handleRestore}>
          <History className="mr-2 h-4 w-4" />
          <span>{m.restore()}</span>
        </ContextMenuItem>
      </ContextMenuContent>
    )
  }

  if (!item) {
    if (!canEdit || isRecents) return null
    // Right-click on empty area
    return (
      <ContextMenuContent
        className="w-52"
        onCloseAutoFocus={(e) => {
          e.preventDefault()
        }}
      >
        <ContextMenuItem onSelect={onUploadFile}>
          <UploadCloud className="mr-2 h-4 w-4" />
          <span>{m.upload_file()}</span>
        </ContextMenuItem>
        <ContextMenuItem onSelect={onUploadFolder}>
          <UploadCloud className="mr-2 h-4 w-4" />
          <span>{m.upload_folder()}</span>
        </ContextMenuItem>
        <ContextMenuItem
          onSelect={() => {
            onNewFolder(m.new_folder())
          }}
        >
          <FolderPlus className="mr-2 h-4 w-4" />
          <span>{m.new_folder()}</span>
        </ContextMenuItem>
      </ContextMenuContent>
    )
  }

  const findSimilarItem = onFindSimilar &&
    (item.type === 'file' || item.type === 'version_stack') &&
    isImageItem(item) && (
      <ContextMenuItem onSelect={() => onFindSimilar(item)}>
        <ScanSearch className="mr-2 h-4 w-4" />
        <span>{m.find_similar()}</span>
      </ContextMenuItem>
    )

  const videoVersion =
    item.type === 'version_stack'
      ? item.versionStack?.versions.find((version) => version.current)
      : undefined
  const transcriptAssetId = item.type === 'file' ? item.id : videoVersion?.id
  const transcriptAssetStatus = videoVersion?.status ?? item.status
  const isTranscriptVideo = item.proxyType
    ? item.proxyType === 'video'
    : item.mediaType?.startsWith('video/')
  const transcriptReady =
    transcriptAssetStatus === 'processed' && Boolean(selectTranscriptVideoProxyKey(item.media))

  const contextMenuContent =
    isItemSelected && selectedIds.size > 1 ? (
      <ContextMenuContent
        className="w-52"
        onCloseAutoFocus={(e) => {
          e.preventDefault()
        }}
      >
        <ContextMenuItem onSelect={handleDownload} disabled={isDownloadUnavailable}>
          <Download className="mr-2 h-4 w-4" />
          <span>{m.download()}</span>
        </ContextMenuItem>
        {findSimilarItem}
        <CopyContextMenuSub
          items={itemsToModify}
          context={{
            isTeamOwner,
            allowDownload,
          }}
          onCopy={(kind, targetItems) => onCopy?.(kind, targetItems)}
        />
        {canEdit && (
          <ContextMenuItem onSelect={() => onMoveTo(itemsToModify)}>
            <ArrowRight className="mr-2 h-4 w-4" />
            <span>{m.move_to()}</span>
          </ContextMenuItem>
        )}
        {canEdit && (
          <ContextMenuItem onSelect={() => onCopyTo(itemsToModify)}>
            <Copy className="mr-2 h-4 w-4" />
            <span>{m.copy_to()}</span>
          </ContextMenuItem>
        )}
        {canEdit && archiveStorageEnabled && canArchiveSelection && (
          <ContextMenuItem
            data-testid="context-menu-archive"
            onSelect={() => onArchive?.(itemsToModify)}
          >
            <Archive className="mr-2 h-4 w-4" />
            <span>{m.archive()}</span>
          </ContextMenuItem>
        )}
        {canEdit && archiveStorageEnabled && canRestoreArchiveSelection && (
          <ContextMenuItem
            data-testid="context-menu-restore-archive"
            onSelect={() => onRestoreArchive?.(itemsToModify)}
          >
            <ArchiveRestore className="mr-2 h-4 w-4" />
            <span>{m.restore_from_archive()}</span>
          </ContextMenuItem>
        )}
        {canEdit && (
          <ContextMenuItem onSelect={handleDelete} className="text-destructive">
            <Trash2 className="mr-2 h-4 w-4" />
            <span>{m.delete()}</span>
          </ContextMenuItem>
        )}

        {canEdit && (
          <>
            <ContextMenuSeparator />
            <ContextMenuItem onSelect={() => onCreateShareLink?.(itemsToModify)}>
              <Plus className="mr-2 h-4 w-4" />
              <span>{m.create_share_link()}</span>
            </ContextMenuItem>

            {shareLinks.length > 0 && (
              <ContextMenuSub>
                <ContextMenuSubTrigger>
                  <Link className="mr-2 h-4 w-4" />
                  <span>{m.add_to_share_links()}</span>
                </ContextMenuSubTrigger>
                <ContextMenuPortal>
                  <ContextMenuSubContent className="w-52">
                    {shareLinks.map((share) => (
                      <ContextMenuItem
                        key={share.id}
                        onSelect={() => onAddToShareLink?.(share.id, itemsToModify)}
                      >
                        <span className="truncate">{share.name}</span>
                      </ContextMenuItem>
                    ))}
                  </ContextMenuSubContent>
                </ContextMenuPortal>
              </ContextMenuSub>
            )}
          </>
        )}
      </ContextMenuContent>
    ) : (
      <ContextMenuContent
        className="w-52"
        onCloseAutoFocus={(e) => {
          e.preventDefault()
        }}
      >
        {openInNewTabHref && (
          <ContextMenuItem
            onPointerUp={(event) => {
              // Radix can synthesize a click as the right button that opened the menu is released.
              if (event.button !== 0) event.preventDefault()
            }}
            onSelect={() => window.open(openInNewTabHref, '_blank', 'noopener,noreferrer')}
          >
            <ExternalLink className="mr-2 h-4 w-4" />
            <span>{m.open_in_new_tab()}</span>
          </ContextMenuItem>
        )}
        {canEdit && (
          <ContextMenuItem
            onSelect={() => {
              handleRename()
            }}
          >
            <Edit className="mr-2 h-4 w-4" />
            <span>{m.rename()}</span>
          </ContextMenuItem>
        )}
        <ContextMenuItem onSelect={handleDownload} disabled={isDownloadUnavailable}>
          <Download className="mr-2 h-4 w-4" />
          <span>{m.download()}</span>
        </ContextMenuItem>
        {findSimilarItem}
        {canEdit &&
          onGenerateTranscripts &&
          transcriptAssetId &&
          ['uploading', 'uploaded', 'processing', 'processed'].includes(transcriptAssetStatus) &&
          isTranscriptVideo && (
            <ContextMenuItem
              disabled={!transcriptReady}
              onSelect={() =>
                onGenerateTranscripts(transcriptAssetId, videoVersion?.name || item.name)
              }
            >
              <Captions className="mr-2 h-4 w-4" />
              <span>{m.generate_transcripts()}</span>
            </ContextMenuItem>
          )}
        <CopyContextMenuSub
          items={itemsToModify}
          context={{
            isTeamOwner,
            allowDownload,
          }}
          onCopy={(kind, targetItems) => onCopy?.(kind, targetItems)}
        />

        {canEdit && (
          <ContextMenuItem onSelect={() => onMoveTo(itemsToModify)}>
            <ArrowRight className="mr-2 h-4 w-4" />
            <span>{m.move_to()}</span>
          </ContextMenuItem>
        )}
        {canEdit && (
          <ContextMenuItem onSelect={() => onCopyTo(itemsToModify)}>
            <Copy className="mr-2 h-4 w-4" />
            <span>{m.copy_to()}</span>
          </ContextMenuItem>
        )}

        {canEdit && (item.type === 'file' || item.type === 'version_stack') && (
          <ContextMenuItem onSelect={() => onNewVersion(item)}>
            <UploadCloud className="mr-2 h-4 w-4" />
            <span>{m.create_new_version()}</span>
          </ContextMenuItem>
        )}

        {canEdit && item.type === 'version_stack' && (
          <ContextMenuItem onSelect={() => onManageVersions?.(item)}>
            <Layers className="mr-2 h-4 w-4" />
            <span>{m.manage_versions()}</span>
          </ContextMenuItem>
        )}

        {canEdit && archiveStorageEnabled && canArchiveSelection && (
          <ContextMenuItem
            data-testid="context-menu-archive"
            onSelect={() => onArchive?.(itemsToModify)}
          >
            <Archive className="mr-2 h-4 w-4" />
            <span>{m.archive()}</span>
          </ContextMenuItem>
        )}
        {canEdit && archiveStorageEnabled && canRestoreArchiveSelection && (
          <ContextMenuItem
            data-testid="context-menu-restore-archive"
            onSelect={() => onRestoreArchive?.(itemsToModify)}
          >
            <ArchiveRestore className="mr-2 h-4 w-4" />
            <span>{m.restore_from_archive()}</span>
          </ContextMenuItem>
        )}

        {item.type === 'folder' && onOpenAgentsMd && (
          <ContextMenuItem onSelect={() => onOpenAgentsMd(item)}>
            <FileText className="mr-2 h-4 w-4" />
            <span>AGENTS.md</span>
          </ContextMenuItem>
        )}

        {canEdit && (
          <>
            <ContextMenuSeparator />
            <ContextMenuItem onSelect={handleDelete} className="text-destructive">
              <Trash2 className="mr-2 h-4 w-4" />
              <span>{m.delete()}</span>
            </ContextMenuItem>

            <ContextMenuSeparator />
            <ContextMenuItem onSelect={() => onCreateShareLink?.(itemsToModify)}>
              <Plus className="mr-2 h-4 w-4" />
              <span>{m.create_share_link()}</span>
            </ContextMenuItem>

            {shareLinks.length > 0 && (
              <ContextMenuSub>
                <ContextMenuSubTrigger>
                  <Link className="mr-2 h-4 w-4" />
                  <span>{m.add_to_share_links()}</span>
                </ContextMenuSubTrigger>
                <ContextMenuPortal>
                  <ContextMenuSubContent className="w-52">
                    {shareLinks.map((share) => (
                      <ContextMenuItem
                        key={share.id}
                        onSelect={() => onAddToShareLink?.(share.id, itemsToModify)}
                      >
                        <span className="truncate">{share.name}</span>
                      </ContextMenuItem>
                    ))}
                  </ContextMenuSubContent>
                </ContextMenuPortal>
              </ContextMenuSub>
            )}
          </>
        )}
      </ContextMenuContent>
    )

  return <>{contextMenuContent}</>
}
