import { useState } from 'react'
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from '@/ui/components/ui/dialog'
import { Button } from '@/ui/components/ui/button'
import { useQuery } from '@tanstack/react-query'
import { client } from '@/ui/api/client'
import { FolderTree } from '@/ui/components/folder-tree'
import { ScrollArea } from '@/ui/components/ui/scroll-area'
import { m } from '@/ui/paraglide/messages.js'
import type { AssetInfo } from '@shumai/dtos'
import { TaskProjectSelect } from '../task-project-select'
import { Loader2, Folder } from 'lucide-react'

export interface DeliveryFolder {
  id: string
  projectId: string
  name: string
}
interface Props {
  teamId: string
  projectId?: string | null
  value?: DeliveryFolder | null
  onChange: (folder: DeliveryFolder | null) => void
  disabled?: boolean
}

export function DeliveryFolderField({ teamId, projectId, value, onChange, disabled }: Props) {
  const [open, setOpen] = useState(false)
  return (
    <div className="sm:col-span-2 min-w-0 space-y-1.5">
      <div className="text-xs font-medium text-muted-foreground">{m.target_folder()}</div>
      <div className="flex items-center gap-2">
        {value && (
          <a
            className="flex min-w-0 flex-1 items-center gap-2 text-xs text-primary hover:underline"
            href={`/projects/${value.projectId}/folders/${value.id}`}
            target="_blank"
            rel="noopener noreferrer"
          >
            <Folder className="size-4 shrink-0" />
            <span className="truncate">{value.name}</span>
          </a>
        )}
        {(!value || !disabled) && (
          <Button
            type="button"
            disabled={disabled}
            variant="outline"
            size="sm"
            className={value ? 'text-xs' : 'w-full justify-start text-xs font-normal'}
            onClick={() => setOpen(true)}
          >
            {!value && <Folder className="size-4" />}
            {value ? m.change() : m.select_target_folder()}
          </Button>
        )}
        {value && !disabled && (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="text-xs"
            onClick={() => onChange(null)}
          >
            {m.clear()}
          </Button>
        )}
      </div>
      {open && (
        <TaskTargetFolderDialog
          teamId={teamId}
          projectId={projectId}
          value={value}
          onChange={onChange}
          onClose={() => setOpen(false)}
        />
      )}
    </div>
  )
}

function TaskTargetFolderDialog({
  teamId,
  projectId,
  value,
  onChange,
  onClose,
}: Props & { onClose: () => void }) {
  const [pickerProjectId, setPickerProjectId] = useState(value?.projectId ?? null)
  const currentProjectId = projectId || pickerProjectId
  const previous = value?.projectId === currentProjectId ? value : null
  const [selectedFolder, setSelectedFolder] = useState<AssetInfo | null>(null)

  const { data: selectedProject, isLoading: isLoadingProjects } = useQuery({
    queryKey: ['projects', currentProjectId, 'kanban-folder'],
    enabled: !!currentProjectId,
    queryFn: async () => {
      if (!currentProjectId) return null
      const res = await client.api.projects[':projectId'].$get({
        param: { projectId: currentProjectId },
      })
      if (!res.ok) throw new Error('Failed to fetch project')
      return res.json()
    },
  })
  const folder = selectedFolder ?? previous
  const folderId = folder?.id ?? selectedProject?.rootFolder
  const handleConfirm = () => {
    if (!folderId || !selectedProject) return
    onChange({
      id: folderId,
      projectId: selectedProject.id,
      name: folder?.name || selectedProject.name,
    })
    onClose()
  }

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-2xl flex flex-col h-[580px] max-h-[90dvh]">
        <DialogHeader>
          <div className="flex items-center gap-2">
            <Folder className="w-5 h-5 text-primary" />
            <DialogTitle>{m.select_target_folder()}</DialogTitle>
          </div>
        </DialogHeader>

        <div className="flex flex-col gap-3 flex-1 min-h-0 overflow-hidden py-2">
          {!projectId && (
            <TaskProjectSelect
              mode="delivery"
              teamId={teamId}
              value={pickerProjectId}
              onChange={(id) => {
                setPickerProjectId(id)
                setSelectedFolder(null)
              }}
            />
          )}
          <div className="space-y-1.5 flex-1 flex flex-col overflow-hidden">
            <label className="text-xs font-medium text-muted-foreground">{m.target_folder()}</label>
            <div className="border rounded-md flex-1 overflow-hidden bg-sidebar/50">
              <ScrollArea className="h-full">
                {selectedProject && selectedProject.rootFolder ? (
                  <FolderTree
                    key={selectedProject.id}
                    teamId={teamId}
                    projectId={selectedProject.id}
                    projectName={selectedProject.name}
                    rootFolderId={selectedProject.rootFolder}
                    onSelect={setSelectedFolder}
                    selectedFolderId={folderId}
                    hideRecents
                    hideCollections
                    hideShares
                    hideRecentlyDeleted
                  />
                ) : (
                  <div className="flex items-center justify-center h-full p-6 text-xs text-muted-foreground">
                    {isLoadingProjects ? (
                      <Loader2 className="w-5 h-5 animate-spin text-muted-foreground" />
                    ) : (
                      m.no_project_selected()
                    )}
                  </div>
                )}
              </ScrollArea>
            </div>
          </div>
        </div>

        <DialogFooter>
          <Button type="button" variant="outline" onClick={onClose}>
            {m.cancel()}
          </Button>
          <Button type="button" onClick={handleConfirm} disabled={!folderId || !selectedProject}>
            {m.confirm()}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
