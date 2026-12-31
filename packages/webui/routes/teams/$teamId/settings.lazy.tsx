import { createLazyFileRoute } from '@tanstack/react-router'
import {
  VideoTranscodeStrategy,
  VideoResolutionLadder,
  DEFAULT_VIDEO_RESOLUTIONS,
  DEFAULT_PROXY_PROFILE,
  getHardwareAcceleration,
  UpdateTeamSettingsRequest,
  TeamSettingsResponse,
  HlsResolutionLadder,
  DEFAULT_HLS_RESOLUTIONS,
} from '@shumai/dtos'
import { Switch } from '@/ui/components/ui/switch'
import { Checkbox } from '@/ui/components/ui/checkbox'
import { client } from '@/ui/api/client'
import { ProxyProfileCard } from '@/ui/components/settings/ProxyProfileCard'
import { AgentsSettings } from '@/ui/components/settings/AgentsSettings'
import { ProvidersSettings } from '@/ui/components/settings/ProvidersSettings'
import { RunnerSettings } from '@/ui/components/settings/RunnerSettings'
import { SkillsConfigCard } from '@/ui/components/settings/SkillsConfigCard'
import { OperationsSettings } from '@/ui/components/settings/OperationsSettings'
import { McpConfigCard } from '@/ui/components/settings/McpConfigCard'
import { NotificationSettings } from '@/ui/components/settings/NotificationSettings'
import { DeveloperSettings } from '@/ui/components/settings/DeveloperSettings'
import { QuotasSettings } from '@/ui/components/settings/QuotasSettings'
import { AppearanceSettings } from '@/ui/components/settings/AppearanceSettings'
import { EmailNotificationSettings } from '@/ui/components/settings/EmailNotificationSettings'
import { ImageVideoGenerationSettings } from '@/ui/components/settings/ImageVideoGenerationSettings'
import { TurntableSettingsCard } from '@/ui/components/settings/TurntableSettingsCard'
import { EmbeddingServerSettingsCard } from '@/ui/components/settings/EmbeddingServerSettingsCard'
import { GotenbergSettingsCard } from '@/ui/components/settings/GotenbergSettingsCard'
import { StorageSettings } from '@/ui/components/settings/StorageSettings'
import {
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/ui/components/ui/card'
import { Slider } from '@/ui/components/ui/slider'
import { cn } from '@/ui/lib/utils'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  Blocks,
  Bot,
  Cpu,
  Film,
  Loader2,
  Mail,
  Puzzle,
  SlidersHorizontal,
  Server,
  Shield,
  Sparkles,
  User,
  Bell,
  Key,
  Gauge,
  Palette,
  HardDrive,
} from 'lucide-react'
import { useState, useRef, useEffect } from 'react'
import { Avatar, AvatarFallback, AvatarImage } from '@/ui/components/ui/avatar'
import { Input } from '@/ui/components/ui/input'
import { Button } from '@/ui/components/ui/button'
import { ImageCropDialog } from '@/ui/components/settings/ImageCropDialog'
import { toast } from 'sonner'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/ui/components/ui/select'
import { useUserMetadataStore } from '@/ui/stores/user-metadata'
import { getLocale, setLocale } from '@/ui/paraglide/runtime.js'
import { m } from '@/ui/paraglide/messages.js'

type SettingsTab =
  | 'general'
  | 'transcode'
  | 'quotas'
  | 'appearance'
  | 'email'
  | 'integrations'
  | 'storage'
  | 'skills'
  | 'operations'
  | 'mcp'
  | 'providers'
  | 'image-video'
  | 'agents'
  | 'runners'
  | 'notifications'
  | 'developer'

const VALID_SETTINGS_TABS: readonly SettingsTab[] = [
  'general',
  'transcode',
  'quotas',
  'appearance',
  'email',
  'integrations',
  'storage',
  'skills',
  'operations',
  'mcp',
  'providers',
  'image-video',
  'agents',
  'runners',
  'notifications',
  'developer',
]

const ALL_VIDEO_LADDERS: VideoResolutionLadder[] = ['480p', '720p', '1080p', '1440p', '2160p']
const ALL_HLS_LADDERS: HlsResolutionLadder[] = ['480p', '720p', '1080p', '1440p', '2160p']
const VIDEO_PROXY_MODE_OPTIONS = [
  { value: 'h264', title: m.video_proxy_h264, description: m.video_proxy_h264_description },
  { value: 'h264_hevc', title: m.video_proxy_dual, description: m.video_proxy_dual_description },
  { value: 'hevc', title: m.video_proxy_hevc, description: m.video_proxy_hevc_description },
] as const

function useCoalescedLadderSettings<TLadder extends VideoResolutionLadder | HlsResolutionLadder>({
  teamId,
  settingKey,
  field,
  serverResolutions,
  defaultResolutions,
}: {
  teamId: string
  settingKey: 'transcode.videoResolutions' | 'transcode.hlsResolutions'
  field: 'videoResolutions' | 'hlsResolutions'
  serverResolutions: TLadder[] | undefined
  defaultResolutions: TLadder[]
}) {
  const queryClient = useQueryClient()
  const pendingResolutionsRef = useRef<TLadder[] | null>(null)
  const [optimisticResolutions, setOptimisticResolutions] = useState<TLadder[] | null>(null)
  const queueRef = useRef<Promise<void>>(Promise.resolve())
  const isUpdatingRef = useRef<boolean>(false)

  useEffect(() => {
    if (!isUpdatingRef.current) {
      pendingResolutionsRef.current = null
      setOptimisticResolutions(null)
    }
  }, [serverResolutions])

  const currentResolutions: TLadder[] =
    optimisticResolutions ?? serverResolutions ?? defaultResolutions

  const handleToggle = (ladder: TLadder) => {
    const current =
      pendingResolutionsRef.current ??
      optimisticResolutions ??
      serverResolutions ??
      defaultResolutions

    // If currently checked and it's the last remaining option, do not allow unselecting
    if (current.includes(ladder) && current.length === 1) {
      return
    }

    const updated = current.includes(ladder)
      ? current.filter((l) => l !== ladder)
      : [...current, ladder]

    if (updated.length === 0) return

    pendingResolutionsRef.current = updated
    setOptimisticResolutions(updated)

    queryClient.setQueryData(
      ['teams', teamId, 'settings'],
      (old: TeamSettingsResponse | undefined) => {
        if (!old) return old
        return {
          ...old,
          transcode: {
            ...old.transcode,
            [field]: updated,
          },
        }
      },
    )

    isUpdatingRef.current = true

    queueRef.current = queueRef.current
      .then(async () => {
        const target = pendingResolutionsRef.current
        if (!target) return

        const res = await client.api.teams[':teamId'].settings.$patch({
          param: { teamId },
          json: {
            key: settingKey,
            value: target,
          } as UpdateTeamSettingsRequest,
        })
        if (!res.ok) throw new Error('Failed to update settings')
        await res.json()

        if (pendingResolutionsRef.current === target) {
          pendingResolutionsRef.current = null
          isUpdatingRef.current = false
          setOptimisticResolutions(null)
          await queryClient.invalidateQueries({
            queryKey: ['teams', teamId, 'settings'],
          })
          toast.success(m.settings_updated())
        }
      })
      .catch((err) => {
        console.error(err)
        pendingResolutionsRef.current = null
        isUpdatingRef.current = false
        setOptimisticResolutions(null)
        queryClient.invalidateQueries({
          queryKey: ['teams', teamId, 'settings'],
        })
        toast.error(m.failed_update_settings())
      })
  }

  return {
    currentResolutions,
    handleToggle,
  }
}

function getTabFromHash(): SettingsTab {
  if (typeof window === 'undefined') return 'general'
  const hash = window.location.hash.replace(/^#/, '')
  if (hash === 'sandbox') return 'runners'
  return (VALID_SETTINGS_TABS as readonly string[]).includes(hash)
    ? (hash as SettingsTab)
    : 'general'
}

export function TeamSettingsPage() {
  const { teamId } = Route.useParams()
  const queryClient = useQueryClient()
  const [activeTab, setActiveTabState] = useState<SettingsTab>(getTabFromHash)

  const handleTabChange = (tab: SettingsTab) => {
    setActiveTabState(tab)
    const newHash = tab === 'general' ? '' : `#${tab}`
    if (window.location.hash !== newHash) {
      window.history.replaceState(
        null,
        '',
        window.location.pathname + window.location.search + newHash,
      )
    }
  }

  useEffect(() => {
    const onHashChange = () => {
      setActiveTabState(getTabFromHash())
    }
    window.addEventListener('hashchange', onHashChange)
    return () => window.removeEventListener('hashchange', onHashChange)
  }, [])
  const [profileName, setProfileName] = useState('')
  const [isCropOpen, setIsCropOpen] = useState(false)
  const [cropImageSrc, setCropImageSrc] = useState<string | null>(null)
  const fileInputRef = useRef<HTMLInputElement>(null)
  const [isUpdatingProfile, setIsUpdatingProfile] = useState(false)

  const { setMetadata, getStringMetadata } = useUserMetadataStore()
  const currentLocale = getStringMetadata('locale') || getLocale()

  const handleLanguageChange = async (newLocale: string) => {
    if (newLocale === 'en' || newLocale === 'zh' || newLocale === 'ko' || newLocale === 'pt-BR') {
      try {
        await setMetadata(teamId, 'locale', newLocale)
        setLocale(newLocale)
        toast.success(m.language_updated())
      } catch (e) {
        console.error(e)
        toast.error(m.failed_update_language())
      }
    }
  }

  const {
    data: settings,
    isLoading: isSettingsLoading,
    error: settingsError,
  } = useQuery({
    queryKey: ['teams', teamId, 'settings'],
    queryFn: async () => {
      const res = await client.api.teams[':teamId'].settings.$get({
        param: { teamId: teamId },
      })
      if (!res.ok) throw new Error('Failed to fetch settings')
      return await res.json()
    },
  })

  const { data: me, isLoading: isMeLoading } = useQuery({
    queryKey: ['teams', teamId, 'me'],
    queryFn: async () => {
      const res = await client.api.teams[':teamId'].me.$get({
        param: { teamId: teamId },
      })
      if (!res.ok) throw new Error('Failed to fetch me')
      return await res.json()
    },
    enabled: !!teamId,
  })

  useEffect(() => {
    if (me?.name) {
      setProfileName(me.name)
    }
  }, [me])

  useEffect(() => {
    const ownerOnlyTabs: SettingsTab[] = [
      'transcode',
      'quotas',
      'appearance',
      'email',
      'integrations',
      'storage',
      'providers',
      'image-video',
      'skills',
      'operations',
      'mcp',
      'agents',
      'runners',
    ]
    if (me && me.role !== 'owner' && ownerOnlyTabs.includes(activeTab)) {
      handleTabChange('general')
    }
  }, [me, activeTab])

  const getInitials = (name?: string) => {
    if (!name) return 'U'
    const names = name.split(' ')
    if (names.length > 1) {
      return `${names[0][0]}${names[names.length - 1][0]}`.toUpperCase()
    }
    return name.substring(0, 2).toUpperCase()
  }

  const handleAvatarFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (file) {
      const reader = new FileReader()
      reader.onload = () => {
        setCropImageSrc(reader.result as string)
        setIsCropOpen(true)
      }
      reader.readAsDataURL(file)
      e.target.value = ''
    }
  }

  const handleConfirmCrop = async (blob: Blob) => {
    setIsUpdatingProfile(true)
    try {
      const fileToUpload = new File([blob], 'avatar.jpg', { type: 'image/jpeg' })
      const uploadRes = await client.api.teams[':teamId'].files.$post({
        param: { teamId },
        form: { file: fileToUpload },
      })
      if (!uploadRes.ok) throw new Error('Failed to upload avatar')
      const uploadData = await uploadRes.json()
      const key = (uploadData as { key: string }).key

      const patchRes = await client.api.teams[':teamId'].me.$patch({
        param: { teamId },
        json: { imageKey: key },
      })
      if (!patchRes.ok) throw new Error('Failed to save profile')

      toast.success(m.avatar_updated())
      queryClient.invalidateQueries({ queryKey: ['teams', teamId, 'me'] })
      setIsCropOpen(false)
    } catch (err) {
      console.error(err)
      toast.error(m.failed_update_avatar())
    } finally {
      setIsUpdatingProfile(false)
    }
  }

  const handleRemoveAvatar = async () => {
    setIsUpdatingProfile(true)
    try {
      const patchRes = await client.api.teams[':teamId'].me.$patch({
        param: { teamId },
        json: { imageKey: null },
      })
      if (!patchRes.ok) throw new Error('Failed to remove avatar')

      toast.success(m.avatar_removed())
      queryClient.invalidateQueries({ queryKey: ['teams', teamId, 'me'] })
    } catch (err) {
      console.error(err)
      toast.error(m.failed_remove_avatar())
    } finally {
      setIsUpdatingProfile(false)
    }
  }

  const handleUpdateProfile = async () => {
    if (!profileName.trim()) return
    setIsUpdatingProfile(true)
    try {
      const patchRes = await client.api.teams[':teamId'].me.$patch({
        param: { teamId },
        json: { name: profileName.trim() },
      })
      if (!patchRes.ok) throw new Error('Failed to update name')

      toast.success(m.profile_updated())
      queryClient.invalidateQueries({ queryKey: ['teams', teamId, 'me'] })
    } catch (err) {
      console.error(err)
      toast.error(m.failed_update_profile())
    } finally {
      setIsUpdatingProfile(false)
    }
  }

  const settingsMutationOptions = {
    scope: { id: `team-settings:${teamId}` },
    mutationFn: async (data: { teamId: string; data: UpdateTeamSettingsRequest }) => {
      const res = await client.api.teams[':teamId'].settings.$patch({
        param: { teamId: data.teamId },
        json: data.data,
      })
      if (!res.ok) throw new Error('Failed to update settings')
      return await res.json()
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({
        queryKey: ['teams', teamId, 'settings'],
      })
      toast.success(m.settings_updated())
    },
    onError: () => {
      toast.error(m.failed_update_settings())
    },
  }
  const reuseOriginal = useMutation(settingsMutationOptions)
  const { mutate: updateSettings } = useMutation(settingsMutationOptions)
  const accelerationMutations = {
    h264: useMutation(settingsMutationOptions),
    hevc: useMutation(settingsMutationOptions),
  }
  const {
    mutate: updateVideoProxyMode,
    variables: pendingVideoProxyMode,
    isPending: isSavingVideoProxyMode,
  } = useMutation(settingsMutationOptions)
  const {
    mutate: updateProfile,
    variables: pendingProfile,
    isPending: isSavingProfile,
  } = useMutation(settingsMutationOptions)
  const proxyProfile =
    isSavingProfile && pendingProfile?.data.key === 'transcode.profile'
      ? pendingProfile.data.value
      : (settings?.transcode?.profile ?? DEFAULT_PROXY_PROFILE)

  const handleVideoStrategyChange = (value: VideoTranscodeStrategy) => {
    updateSettings({
      teamId,
      data: {
        key: 'transcode.videoStrategy',
        value: value,
      },
    })
  }

  const { currentResolutions: currentVideoResolutions, handleToggle: handleVideoLadderToggle } =
    useCoalescedLadderSettings({
      teamId,
      settingKey: 'transcode.videoResolutions',
      field: 'videoResolutions',
      serverResolutions: (settings as TeamSettingsResponse | undefined)?.transcode
        ?.videoResolutions,
      defaultResolutions: DEFAULT_VIDEO_RESOLUTIONS,
    })

  const { currentResolutions: currentHlsResolutions, handleToggle: handleHlsLadderToggle } =
    useCoalescedLadderSettings({
      teamId,
      settingKey: 'transcode.hlsResolutions',
      field: 'hlsResolutions',
      serverResolutions: (settings as TeamSettingsResponse | undefined)?.transcode?.hlsResolutions,
      defaultResolutions: DEFAULT_HLS_RESOLUTIONS,
    })

  const [localThreads, setLocalThreads] = useState<number | null>(null)
  const serverThreads = (settings as TeamSettingsResponse | undefined)?.transcode?.threads ?? 0

  useEffect(() => {
    setLocalThreads(null)
  }, [serverThreads])

  const handleThreadsChange = (value: number) => {
    updateSettings({
      teamId,
      data: {
        key: 'transcode.threads',
        value,
      },
    })
  }

  const handleHlsEnabledChange = (enabled: boolean) => {
    updateSettings({
      teamId,
      data: {
        key: 'transcode.hlsEnabled',
        value: enabled,
      },
    })
  }

  if (isSettingsLoading || isMeLoading) {
    return (
      <div className="flex h-screen items-center justify-center">
        <Loader2 className="h-8 w-8 animate-spin text-muted-foreground" />
      </div>
    )
  }

  if (settingsError) {
    return <div className="p-8 text-center text-red-500">{m.failed_load_settings()}</div>
  }

  const currentVideoStrategy =
    settings?.transcode?.videoStrategy || VideoTranscodeStrategy.best_match

  const currentThreads = localThreads ?? serverThreads
  const currentHlsEnabled =
    (settings as TeamSettingsResponse | undefined)?.transcode?.hlsEnabled ?? false
  const currentVideoProxyMode =
    isSavingVideoProxyMode && pendingVideoProxyMode?.data.key === 'transcode.videoProxyMode'
      ? pendingVideoProxyMode.data.value
      : (settings?.transcode?.videoProxyMode ?? 'h264')

  return (
    <div className="h-full bg-background font-sans selection:bg-primary/20 transition-colors duration-300">
      <div className="flex flex-col md:flex-row h-full">
        {/* Sidebar */}
        <div className="w-full shrink-0 md:h-full md:w-72 bg-sidebar border-b md:border-b-0 md:border-r border-sidebar-border z-10 md:left-16 overflow-x-auto overflow-y-hidden md:overflow-x-hidden md:overflow-y-auto transition-colors duration-300">
          <nav className="flex w-max items-center gap-1.5 px-2 py-1.5 md:block md:w-auto md:p-4 md:space-y-1 md:mt-4">
            {/* Personal Settings */}
            <div className="hidden md:block mb-2 px-4 text-xs font-semibold text-sidebar-foreground/60 uppercase tracking-wider">
              {m.personal_settings()}
            </div>

            <button
              onClick={() => handleTabChange('general')}
              className={cn(
                'flex shrink-0 items-center gap-2 min-h-11 px-3.5 text-sm font-medium whitespace-nowrap rounded-lg transition-all md:w-full md:gap-3 md:min-h-0 md:px-4 md:py-3',
                activeTab === 'general'
                  ? 'bg-sidebar-accent text-sidebar-accent-foreground ring-1 ring-sidebar-border'
                  : 'text-sidebar-foreground/75 hover:bg-sidebar-accent hover:text-sidebar-accent-foreground',
              )}
            >
              <User className="w-5 h-5" />
              {m.general()}
              {activeTab === 'general' && (
                <div className="hidden md:block ml-auto w-1.5 h-1.5 rounded-full bg-sidebar-primary" />
              )}
            </button>

            <button
              onClick={() => handleTabChange('notifications')}
              className={cn(
                'flex shrink-0 items-center gap-2 min-h-11 px-3.5 text-sm font-medium whitespace-nowrap rounded-lg transition-all md:w-full md:gap-3 md:min-h-0 md:px-4 md:py-3',
                activeTab === 'notifications'
                  ? 'bg-sidebar-accent text-sidebar-accent-foreground ring-1 ring-sidebar-border'
                  : 'text-sidebar-foreground/75 hover:bg-sidebar-accent hover:text-sidebar-accent-foreground',
              )}
            >
              <Bell className="w-5 h-5" />
              {m.notifications()}
              {activeTab === 'notifications' && (
                <div className="hidden md:block ml-auto w-1.5 h-1.5 rounded-full bg-sidebar-primary" />
              )}
            </button>

            <button
              onClick={() => handleTabChange('developer')}
              className={cn(
                'flex shrink-0 items-center gap-2 min-h-11 px-3.5 text-sm font-medium whitespace-nowrap rounded-lg transition-all md:w-full md:gap-3 md:min-h-0 md:px-4 md:py-3',
                activeTab === 'developer'
                  ? 'bg-sidebar-accent text-sidebar-accent-foreground ring-1 ring-sidebar-border'
                  : 'text-sidebar-foreground/75 hover:bg-sidebar-accent hover:text-sidebar-accent-foreground',
              )}
            >
              <Key className="w-5 h-5" />
              {m.api_tokens()}
              {activeTab === 'developer' && (
                <div className="hidden md:block ml-auto w-1.5 h-1.5 rounded-full bg-sidebar-primary" />
              )}
            </button>

            {/* Team Settings */}
            {me?.role === 'owner' && (
              <>
                <div className="hidden md:block mt-6 mb-2 px-4 text-xs font-semibold text-sidebar-foreground/60 uppercase tracking-wider pt-4 border-t border-sidebar-border">
                  {m.team_settings()}
                </div>

                <button
                  onClick={() => handleTabChange('transcode')}
                  className={cn(
                    'flex shrink-0 items-center gap-2 min-h-11 px-3.5 text-sm font-medium whitespace-nowrap rounded-lg transition-all md:w-full md:gap-3 md:min-h-0 md:px-4 md:py-3',
                    activeTab === 'transcode'
                      ? 'bg-sidebar-accent text-sidebar-accent-foreground ring-1 ring-sidebar-border'
                      : 'text-sidebar-foreground/75 hover:bg-sidebar-accent hover:text-sidebar-accent-foreground',
                  )}
                >
                  <Film className="w-5 h-5" />
                  {m.video_transcoding()}
                  {activeTab === 'transcode' && (
                    <div className="hidden md:block ml-auto w-1.5 h-1.5 rounded-full bg-sidebar-primary" />
                  )}
                </button>

                <button
                  onClick={() => handleTabChange('quotas')}
                  className={cn(
                    'flex shrink-0 items-center gap-2 min-h-11 px-3.5 text-sm font-medium whitespace-nowrap rounded-lg transition-all md:w-full md:gap-3 md:min-h-0 md:px-4 md:py-3',
                    activeTab === 'quotas'
                      ? 'bg-sidebar-accent text-sidebar-accent-foreground ring-1 ring-sidebar-border'
                      : 'text-sidebar-foreground/75 hover:bg-sidebar-accent hover:text-sidebar-accent-foreground',
                  )}
                >
                  <Gauge className="w-5 h-5" />
                  {m.quotas()}
                  {activeTab === 'quotas' && (
                    <div className="hidden md:block ml-auto w-1.5 h-1.5 rounded-full bg-sidebar-primary" />
                  )}
                </button>

                <button
                  onClick={() => handleTabChange('appearance')}
                  className={cn(
                    'flex shrink-0 items-center gap-2 min-h-11 px-3.5 text-sm font-medium whitespace-nowrap rounded-lg transition-all md:w-full md:gap-3 md:min-h-0 md:px-4 md:py-3',
                    activeTab === 'appearance'
                      ? 'bg-sidebar-accent text-sidebar-accent-foreground ring-1 ring-sidebar-border'
                      : 'text-sidebar-foreground/75 hover:bg-sidebar-accent hover:text-sidebar-accent-foreground',
                  )}
                >
                  <Palette className="w-5 h-5" />
                  {m.appearance()}
                  {activeTab === 'appearance' && (
                    <div className="hidden md:block ml-auto w-1.5 h-1.5 rounded-full bg-sidebar-primary" />
                  )}
                </button>

                <button
                  onClick={() => handleTabChange('email')}
                  className={cn(
                    'flex shrink-0 items-center gap-2 min-h-11 px-3.5 text-sm font-medium whitespace-nowrap rounded-lg transition-all md:w-full md:gap-3 md:min-h-0 md:px-4 md:py-3',
                    activeTab === 'email'
                      ? 'bg-sidebar-accent text-sidebar-accent-foreground ring-1 ring-sidebar-border'
                      : 'text-sidebar-foreground/75 hover:bg-sidebar-accent hover:text-sidebar-accent-foreground',
                  )}
                >
                  <Mail className="w-5 h-5" />
                  {m.email_notifications()}
                  {activeTab === 'email' && (
                    <div className="hidden md:block ml-auto w-1.5 h-1.5 rounded-full bg-sidebar-primary" />
                  )}
                </button>

                <button
                  onClick={() => handleTabChange('integrations')}
                  className={cn(
                    'flex shrink-0 items-center gap-2 min-h-11 px-3.5 text-sm font-medium whitespace-nowrap rounded-lg transition-all md:w-full md:gap-3 md:min-h-0 md:px-4 md:py-3',
                    activeTab === 'integrations'
                      ? 'bg-sidebar-accent text-sidebar-accent-foreground ring-1 ring-sidebar-border'
                      : 'text-sidebar-foreground/75 hover:bg-sidebar-accent hover:text-sidebar-accent-foreground',
                  )}
                >
                  <Blocks className="w-5 h-5" />
                  {m.integrations()}
                  {activeTab === 'integrations' && (
                    <div className="hidden md:block ml-auto w-1.5 h-1.5 rounded-full bg-sidebar-primary" />
                  )}
                </button>

                <button
                  onClick={() => handleTabChange('storage')}
                  className={cn(
                    'flex shrink-0 items-center gap-2 min-h-11 px-3.5 text-sm font-medium whitespace-nowrap rounded-lg transition-all md:w-full md:gap-3 md:min-h-0 md:px-4 md:py-3',
                    activeTab === 'storage'
                      ? 'bg-sidebar-accent text-sidebar-accent-foreground ring-1 ring-sidebar-border'
                      : 'text-sidebar-foreground/75 hover:bg-sidebar-accent hover:text-sidebar-accent-foreground',
                  )}
                >
                  <HardDrive className="w-5 h-5" />
                  {m.storage()}
                  {activeTab === 'storage' && (
                    <div className="hidden md:block ml-auto w-1.5 h-1.5 rounded-full bg-sidebar-primary" />
                  )}
                </button>
              </>
            )}

            {/* AI */}
            {me?.role === 'owner' && (
              <>
                <div className="hidden md:block mt-6 mb-2 px-4 text-xs font-semibold text-sidebar-foreground/60 uppercase tracking-wider pt-4 border-t border-sidebar-border">
                  {m.team_ai_settings()}
                </div>

                <button
                  onClick={() => handleTabChange('providers')}
                  className={cn(
                    'flex shrink-0 items-center gap-2 min-h-11 px-3.5 text-sm font-medium whitespace-nowrap rounded-lg transition-all md:w-full md:gap-3 md:min-h-0 md:px-4 md:py-3',
                    activeTab === 'providers'
                      ? 'bg-sidebar-accent text-sidebar-accent-foreground ring-1 ring-sidebar-border'
                      : 'text-sidebar-foreground/75 hover:bg-sidebar-accent hover:text-sidebar-accent-foreground',
                  )}
                >
                  <Cpu className="w-5 h-5" />
                  {m.providers()}
                  {activeTab === 'providers' && (
                    <div className="hidden md:block ml-auto w-1.5 h-1.5 rounded-full bg-sidebar-primary" />
                  )}
                </button>

                <button
                  onClick={() => handleTabChange('image-video')}
                  className={cn(
                    'flex shrink-0 items-center gap-2 min-h-11 px-3.5 text-sm font-medium whitespace-nowrap rounded-lg transition-all md:w-full md:gap-3 md:min-h-0 md:px-4 md:py-3',
                    activeTab === 'image-video'
                      ? 'bg-sidebar-accent text-sidebar-accent-foreground ring-1 ring-sidebar-border'
                      : 'text-sidebar-foreground/75 hover:bg-sidebar-accent hover:text-sidebar-accent-foreground',
                  )}
                >
                  <Sparkles className="w-5 h-5" />
                  {m.image_video_generation()}
                  {activeTab === 'image-video' && (
                    <div className="hidden md:block ml-auto w-1.5 h-1.5 rounded-full bg-sidebar-primary" />
                  )}
                </button>

                <button
                  onClick={() => handleTabChange('skills')}
                  className={cn(
                    'flex shrink-0 items-center gap-2 min-h-11 px-3.5 text-sm font-medium whitespace-nowrap rounded-lg transition-all md:w-full md:gap-3 md:min-h-0 md:px-4 md:py-3',
                    activeTab === 'skills'
                      ? 'bg-sidebar-accent text-sidebar-accent-foreground ring-1 ring-sidebar-border'
                      : 'text-sidebar-foreground/75 hover:bg-sidebar-accent hover:text-sidebar-accent-foreground',
                  )}
                >
                  <Puzzle className="w-5 h-5" />
                  {m.skills()}
                  {activeTab === 'skills' && (
                    <div className="hidden md:block ml-auto w-1.5 h-1.5 rounded-full bg-sidebar-primary" />
                  )}
                </button>

                <button
                  onClick={() => handleTabChange('operations')}
                  className={cn(
                    'flex shrink-0 items-center gap-2 min-h-11 px-3.5 text-sm font-medium whitespace-nowrap rounded-lg transition-all md:w-full md:gap-3 md:min-h-0 md:px-4 md:py-3',
                    activeTab === 'operations'
                      ? 'bg-sidebar-accent text-sidebar-accent-foreground ring-1 ring-sidebar-border'
                      : 'text-sidebar-foreground/75 hover:bg-sidebar-accent hover:text-sidebar-accent-foreground',
                  )}
                >
                  <SlidersHorizontal className="w-5 h-5" />
                  {m.operations()}
                  {activeTab === 'operations' && (
                    <div className="hidden md:block ml-auto w-1.5 h-1.5 rounded-full bg-sidebar-primary" />
                  )}
                </button>

                <button
                  onClick={() => handleTabChange('mcp')}
                  className={cn(
                    'flex shrink-0 items-center gap-2 min-h-11 px-3.5 text-sm font-medium whitespace-nowrap rounded-lg transition-all md:w-full md:gap-3 md:min-h-0 md:px-4 md:py-3',
                    activeTab === 'mcp'
                      ? 'bg-sidebar-accent text-sidebar-accent-foreground ring-1 ring-sidebar-border'
                      : 'text-sidebar-foreground/75 hover:bg-sidebar-accent hover:text-sidebar-accent-foreground',
                  )}
                >
                  <Server className="w-5 h-5" />
                  {m.mcp_servers()}
                  {activeTab === 'mcp' && (
                    <div className="hidden md:block ml-auto w-1.5 h-1.5 rounded-full bg-sidebar-primary" />
                  )}
                </button>

                <button
                  onClick={() => handleTabChange('agents')}
                  className={cn(
                    'flex shrink-0 items-center gap-2 min-h-11 px-3.5 text-sm font-medium whitespace-nowrap rounded-lg transition-all md:w-full md:gap-3 md:min-h-0 md:px-4 md:py-3',
                    activeTab === 'agents'
                      ? 'bg-sidebar-accent text-sidebar-accent-foreground ring-1 ring-sidebar-border'
                      : 'text-sidebar-foreground/75 hover:bg-sidebar-accent hover:text-sidebar-accent-foreground',
                  )}
                >
                  <Bot className="w-5 h-5" />
                  {m.agents()}
                  {activeTab === 'agents' && (
                    <div className="hidden md:block ml-auto w-1.5 h-1.5 rounded-full bg-sidebar-primary" />
                  )}
                </button>

                <button
                  onClick={() => handleTabChange('runners')}
                  className={cn(
                    'flex shrink-0 items-center gap-2 min-h-11 px-3.5 text-sm font-medium whitespace-nowrap rounded-lg transition-all md:w-full md:gap-3 md:min-h-0 md:px-4 md:py-3',
                    activeTab === 'runners'
                      ? 'bg-sidebar-accent text-sidebar-accent-foreground ring-1 ring-sidebar-border'
                      : 'text-sidebar-foreground/75 hover:bg-sidebar-accent hover:text-sidebar-accent-foreground',
                  )}
                >
                  <Shield className="w-5 h-5" />
                  {m.agent_runners()}
                  {activeTab === 'runners' && (
                    <div className="hidden md:block ml-auto w-1.5 h-1.5 rounded-full bg-sidebar-primary" />
                  )}
                </button>
              </>
            )}
          </nav>
        </div>

        {/* Main Content Area */}
        <main className="flex-1 min-h-0 min-w-0 bg-background/50 md:h-full flex flex-col transition-colors duration-300 overflow-y-hidden">
          <div
            className={cn(
              'flex-1 min-h-0 flex flex-col w-full overflow-hidden',
              activeTab !== 'operations' && 'max-w-4xl mx-auto p-4 md:p-10',
            )}
          >
            <div
              className={cn(
                'flex-none flex items-center justify-between mb-6',
                activeTab === 'operations' && 'hidden',
              )}
            >
              <div>
                <h2 className="text-2xl font-bold text-foreground">
                  {activeTab === 'general' && m.general_settings()}
                  {activeTab === 'transcode' && m.video_transcoding()}
                  {activeTab === 'quotas' && m.resource_quotas()}
                  {activeTab === 'appearance' && m.appearance_settings()}
                  {activeTab === 'email' && m.email_notifications()}
                  {activeTab === 'integrations' && m.integrations()}
                  {activeTab === 'storage' && m.storage_settings()}
                  {activeTab === 'skills' && m.skills_management()}
                  {activeTab === 'mcp' && m.mcp_servers()}
                  {activeTab === 'providers' && m.ai_providers()}
                  {activeTab === 'image-video' && m.image_video_generation()}
                  {activeTab === 'agents' && m.ai_agents()}
                  {activeTab === 'runners' && m.agent_runners_settings()}
                  {activeTab === 'notifications' && m.notification_settings()}
                  {activeTab === 'developer' && m.developer_settings()}
                </h2>
                <p className="text-sm text-muted-foreground mt-1">
                  {activeTab === 'general' && m.general_settings_description()}
                  {activeTab === 'transcode' && m.video_transcoding_description()}
                  {activeTab === 'quotas' && m.resource_quotas_description()}
                  {activeTab === 'appearance' && m.appearance_settings_description()}
                  {activeTab === 'email' && m.email_notifications_description()}
                  {activeTab === 'integrations' && m.integrations_settings_description()}
                  {activeTab === 'storage' && m.storage_settings_description()}
                  {activeTab === 'skills' && m.skills_description()}
                  {activeTab === 'mcp' && m.mcp_servers_description()}
                  {activeTab === 'providers' && m.providers_description()}
                  {activeTab === 'image-video' && m.media_generation_settings_description()}
                  {activeTab === 'agents' && m.agents_description()}
                  {activeTab === 'runners' && m.runners_description()}
                  {activeTab === 'notifications' && m.notifications_description()}
                  {activeTab === 'developer' && m.developer_description()}
                </p>
              </div>
            </div>

            <div className="flex-1 overflow-hidden animate-in fade-in slide-in-from-bottom-4 duration-500">
              {activeTab === 'general' && (
                <div className="h-full overflow-y-auto space-y-6 pr-1">
                  <Card>
                    <CardHeader>
                      <CardTitle>{m.personal_info()}</CardTitle>
                      <CardDescription>{m.personal_info_description()}</CardDescription>
                    </CardHeader>
                    <CardContent className="space-y-6">
                      <div className="flex flex-col md:flex-row gap-8 items-start">
                        {/* Avatar Column */}
                        <div className="flex flex-col items-center gap-3">
                          <span className="text-sm font-medium text-muted-foreground">
                            {m.avatar()}
                          </span>
                          <div
                            className="group relative cursor-pointer overflow-hidden rounded-full w-24 h-24 border border-border/60 shadow-md transition-all hover:opacity-90"
                            onClick={() => fileInputRef.current?.click()}
                          >
                            <Avatar className="w-24 h-24">
                              {me?.image && (
                                <AvatarImage
                                  src={me.image}
                                  alt={me.name}
                                  className="object-cover w-24 h-24"
                                />
                              )}
                              <AvatarFallback className="text-2xl bg-primary/40 text-foreground">
                                {getInitials(me?.name)}
                              </AvatarFallback>
                            </Avatar>
                            <div className="absolute inset-0 bg-black/40 flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity">
                              <span className="text-white text-xs font-semibold">{m.change()}</span>
                            </div>
                          </div>
                          <div className="flex gap-2">
                            <Button
                              variant="outline"
                              size="sm"
                              onClick={() => fileInputRef.current?.click()}
                            >
                              {m.upload()}
                            </Button>
                            {me?.image && (
                              <Button
                                variant="ghost"
                                size="sm"
                                className="text-red-500 hover:text-red-600"
                                onClick={handleRemoveAvatar}
                              >
                                {m.remove()}
                              </Button>
                            )}
                          </div>
                          <input
                            type="file"
                            ref={fileInputRef}
                            className="hidden"
                            accept="image/*"
                            onChange={handleAvatarFileChange}
                          />
                        </div>

                        {/* Details Column */}
                        <div className="flex-1 space-y-4 w-full">
                          <div className="space-y-2">
                            <label className="text-sm font-medium text-muted-foreground">
                              {m.name()}
                            </label>
                            <Input
                              value={profileName}
                              onChange={(e) => setProfileName(e.target.value)}
                              placeholder={m.enter_your_name()}
                              className="max-w-md"
                            />
                          </div>
                          <div className="space-y-2">
                            <label className="text-sm font-medium text-muted-foreground">
                              {m.email()}
                            </label>
                            <Input
                              value={me?.email || ''}
                              disabled
                              className="max-w-md bg-muted/50 cursor-not-allowed"
                            />
                            <p className="text-xs text-muted-foreground">
                              {m.email_managed_by_auth()}
                            </p>
                          </div>
                          <Button
                            onClick={handleUpdateProfile}
                            disabled={isUpdatingProfile || !profileName.trim()}
                            className="mt-2"
                          >
                            {isUpdatingProfile && <Loader2 className="w-4 h-4 animate-spin mr-2" />}
                            {m.save_changes()}
                          </Button>
                        </div>
                      </div>
                    </CardContent>
                  </Card>

                  <Card className="border border-slate-200 dark:border-slate-800 mt-6">
                    <CardHeader>
                      <CardTitle>{m.language_settings()}</CardTitle>
                      <CardDescription>{m.select_preferred_language()}</CardDescription>
                    </CardHeader>
                    <CardContent className="space-y-4">
                      <div className="max-w-xs">
                        <Select value={currentLocale} onValueChange={handleLanguageChange}>
                          <SelectTrigger>
                            <SelectValue placeholder={m.select_language()} />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem value="en">{m.english()}</SelectItem>
                            <SelectItem value="zh">{m.chinese()}</SelectItem>
                            <SelectItem value="ko">{m.korean()}</SelectItem>
                            <SelectItem value="pt-BR">{m.portuguese()}</SelectItem>
                          </SelectContent>
                        </Select>
                      </div>
                    </CardContent>
                  </Card>

                  <ImageCropDialog
                    isOpen={isCropOpen}
                    onClose={() => setIsCropOpen(false)}
                    imageSrc={cropImageSrc}
                    onConfirm={handleConfirmCrop}
                  />
                </div>
              )}

              {activeTab === 'transcode' && (
                <div className="h-full overflow-y-auto space-y-6 pr-1 pb-8">
                  <Card>
                    <CardHeader>
                      <CardTitle role="heading" aria-level={3}>
                        {m.mp4_transcoding()}
                      </CardTitle>
                      <CardDescription>{m.mp4_transcoding_description()}</CardDescription>
                    </CardHeader>
                    <CardContent className="space-y-3">
                      <div
                        className={cn(
                          'cursor-pointer rounded-lg border p-4 transition-all hover:border-primary',
                          currentVideoStrategy === VideoTranscodeStrategy.best_match
                            ? 'border-primary bg-primary/5'
                            : 'border-border',
                        )}
                        onClick={() => handleVideoStrategyChange(VideoTranscodeStrategy.best_match)}
                      >
                        <div className="font-semibold">{m.best_match()}</div>
                        <div className="text-sm text-muted-foreground">
                          {m.best_match_description()}
                        </div>
                      </div>

                      <div
                        className={cn(
                          'cursor-pointer rounded-lg border p-4 transition-all hover:border-primary',
                          currentVideoStrategy === VideoTranscodeStrategy.multi
                            ? 'border-primary bg-primary/5'
                            : 'border-border',
                        )}
                        onClick={() => handleVideoStrategyChange(VideoTranscodeStrategy.multi)}
                      >
                        <div className="font-semibold">{m.multi_resolutions()}</div>
                        <div className="text-sm text-muted-foreground">
                          {m.multi_resolutions_description()}
                        </div>
                      </div>

                      {currentVideoStrategy === VideoTranscodeStrategy.multi && (
                        <div className="space-y-3 pt-2 pl-1">
                          <div className="space-y-1">
                            <h4 className="text-sm font-medium">{m.video_resolution_ladders()}</h4>
                            <p className="text-xs text-muted-foreground">
                              {m.video_resolution_ladders_description()}
                            </p>
                          </div>
                          <div className="flex flex-wrap gap-4 pt-1">
                            {ALL_VIDEO_LADDERS.map((ladder) => {
                              const checked = currentVideoResolutions.includes(ladder)
                              const isLastSelected = checked && currentVideoResolutions.length === 1
                              return (
                                <label
                                  key={ladder}
                                  className={cn(
                                    'flex items-center space-x-2 text-sm',
                                    isLastSelected
                                      ? 'cursor-not-allowed opacity-50'
                                      : 'cursor-pointer',
                                  )}
                                >
                                  <Checkbox
                                    checked={checked}
                                    disabled={isLastSelected}
                                    onCheckedChange={() => handleVideoLadderToggle(ladder)}
                                  />
                                  <span>{ladder}</span>
                                </label>
                              )
                            })}
                          </div>
                        </div>
                      )}
                    </CardContent>
                  </Card>

                  <Card>
                    <CardHeader>
                      <CardTitle id="video-proxy-mode" role="heading" aria-level={3}>
                        {m.video_proxy_mode()}
                      </CardTitle>
                      <CardDescription id="video-proxy-mode-description">
                        {m.video_proxy_mode_description()}
                      </CardDescription>
                    </CardHeader>
                    <CardContent>
                      <div
                        className="space-y-3"
                        role="radiogroup"
                        aria-labelledby="video-proxy-mode"
                        aria-describedby="video-proxy-mode-description"
                      >
                        {VIDEO_PROXY_MODE_OPTIONS.map(({ value, title, description }) => {
                          const id = `video-proxy-mode-${value}`
                          return (
                            <div key={value} className="relative">
                              <input
                                id={id}
                                type="radio"
                                name="video-proxy-mode"
                                value={value}
                                aria-labelledby={`${id}-title`}
                                aria-describedby={`${id}-description`}
                                className="peer sr-only"
                                checked={currentVideoProxyMode === value}
                                onChange={() =>
                                  updateVideoProxyMode({
                                    teamId,
                                    data: { key: 'transcode.videoProxyMode', value },
                                  })
                                }
                              />
                              <label
                                htmlFor={id}
                                className={cn(
                                  'block cursor-pointer rounded-lg border border-border p-4 transition-colors hover:border-primary',
                                  'peer-checked:border-primary peer-checked:bg-primary/5 peer-focus-visible:ring-2 peer-focus-visible:ring-ring',
                                  'forced-colors:peer-checked:border-[3px] forced-colors:peer-checked:p-3.5 forced-colors:peer-focus-visible:outline-2 forced-colors:peer-focus-visible:outline-offset-2',
                                )}
                              >
                                <span id={`${id}-title`} className="block font-semibold">
                                  {title()}
                                </span>
                                <span
                                  id={`${id}-description`}
                                  className="block text-sm text-muted-foreground"
                                >
                                  {description()}
                                </span>
                              </label>
                            </div>
                          )
                        })}
                      </div>
                    </CardContent>
                  </Card>

                  <ProxyProfileCard
                    profile={proxyProfile}
                    onChange={(value) =>
                      updateProfile({ teamId, data: { key: 'transcode.profile', value } })
                    }
                  />

                  <Card>
                    <CardHeader>
                      <CardTitle id="reuse-original-video" role="heading" aria-level={3}>
                        {m.reuse_original_video()}
                      </CardTitle>
                      <CardDescription id="reuse-original-video-description">
                        {m.reuse_original_video_description()}{' '}
                        <a
                          href={
                            getLocale() === 'zh'
                              ? 'https://docs.shumai.one/zh/using-shumai/transcode-settings#将原始视频用作代理'
                              : 'https://docs.shumai.one/using-shumai/transcode-settings#reuse-original-video-as-proxy'
                          }
                          target="_blank"
                          rel="noopener noreferrer"
                          className="text-primary underline underline-offset-4"
                        >
                          {m.reuse_original_video_requirements()}
                        </a>
                      </CardDescription>
                      <CardAction>
                        <Switch
                          aria-labelledby="reuse-original-video"
                          aria-describedby="reuse-original-video-description"
                          checked={settings?.transcode?.reuseOriginalVideo ?? false}
                          disabled={reuseOriginal.isPending}
                          onCheckedChange={(value) =>
                            reuseOriginal.mutate({
                              teamId,
                              data: { key: 'transcode.reuseOriginalVideo', value },
                            })
                          }
                        />
                      </CardAction>
                    </CardHeader>
                  </Card>

                  <Card>
                    <CardHeader>
                      <CardTitle id="hls-streaming" role="heading" aria-level={3}>
                        {m.hls_streaming()}
                      </CardTitle>
                      <CardDescription id="hls-streaming-description">
                        {m.hls_streaming_description()}
                      </CardDescription>
                      <CardAction>
                        <Switch
                          aria-labelledby="hls-streaming"
                          aria-describedby="hls-streaming-description"
                          checked={currentHlsEnabled}
                          onCheckedChange={handleHlsEnabledChange}
                        />
                      </CardAction>
                    </CardHeader>
                    {currentHlsEnabled && (
                      <CardContent className="space-y-3">
                        <div className="space-y-1">
                          <h4 className="text-sm font-medium">{m.hls_resolution_ladders()}</h4>
                          <p className="text-xs text-muted-foreground">
                            {m.hls_resolution_ladders_description()}
                          </p>
                        </div>
                        <div className="flex flex-wrap gap-4 pt-1">
                          {ALL_HLS_LADDERS.map((ladder) => {
                            const checked = currentHlsResolutions.includes(ladder)
                            const isLastSelected = checked && currentHlsResolutions.length === 1
                            return (
                              <label
                                key={ladder}
                                className={cn(
                                  'flex items-center space-x-2 text-sm',
                                  isLastSelected
                                    ? 'cursor-not-allowed opacity-50'
                                    : 'cursor-pointer',
                                )}
                              >
                                <Checkbox
                                  checked={checked}
                                  disabled={isLastSelected}
                                  onCheckedChange={() => handleHlsLadderToggle(ladder)}
                                />
                                <span>{ladder}</span>
                              </label>
                            )
                          })}
                        </div>
                      </CardContent>
                    )}
                  </Card>

                  <Card>
                    <CardHeader>
                      <CardTitle role="heading" aria-level={3}>
                        {m.hardware_acceleration()}
                      </CardTitle>
                      <CardDescription>
                        {m.hardware_acceleration_section_description()}
                      </CardDescription>
                    </CardHeader>
                    <CardContent className="space-y-4">
                      {(['h264', 'hevc'] as const).map((codec) => {
                        const key = `transcode.${codec}HardwareAcceleration` as const
                        const mutation = accelerationMutations[codec]
                        const pending = mutation.variables?.data
                        const current =
                          mutation.isPending && pending?.key === key
                            ? pending.value
                            : getHardwareAcceleration(settings?.transcode, codec)
                        return (
                          <fieldset key={codec} className="space-y-2">
                            <legend className="font-semibold">
                              {codec === 'h264'
                                ? m.hardware_acceleration_h264()
                                : m.hardware_acceleration_hevc()}
                            </legend>
                            <div className="grid gap-2 sm:grid-cols-2">
                              {(['off', 'auto'] as const).map((value) => (
                                <label
                                  key={value}
                                  className={cn(
                                    'relative cursor-pointer rounded-lg border p-3 text-sm hover:border-primary',
                                    'has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-ring',
                                    current === value &&
                                      'border-primary bg-primary/5 forced-colors:border-[3px] forced-colors:p-2.5',
                                  )}
                                >
                                  <input
                                    type="radio"
                                    name={key}
                                    value={value}
                                    checked={current === value}
                                    className="sr-only"
                                    onChange={() =>
                                      mutation.mutate({ teamId, data: { key, value } })
                                    }
                                  />
                                  {value === 'off'
                                    ? m.hardware_acceleration_off()
                                    : m.hardware_acceleration_auto()}
                                </label>
                              ))}
                            </div>
                          </fieldset>
                        )
                      })}
                      <div className="space-y-1 text-sm text-muted-foreground">
                        <p>{m.hardware_acceleration_off_description()}</p>
                        <p>{m.hardware_acceleration_auto_description()}</p>
                      </div>
                    </CardContent>
                  </Card>

                  <Card>
                    <CardHeader>
                      <CardTitle role="heading" aria-level={3}>
                        {m.ffmpeg_threads()}
                      </CardTitle>
                      <CardDescription>{m.ffmpeg_threads_description()}</CardDescription>
                      <CardAction className="rounded border border-border bg-muted px-2.5 py-1 font-mono text-sm font-semibold text-foreground">
                        {currentThreads === 0
                          ? m.threads_auto()
                          : m.threads_count({ count: currentThreads })}
                      </CardAction>
                    </CardHeader>
                    <CardContent>
                      <div className="pt-2 px-1">
                        <Slider
                          value={[currentThreads]}
                          min={0}
                          max={32}
                          step={1}
                          onValueChange={([val]) => setLocalThreads(val)}
                          onValueCommit={([val]) => {
                            setLocalThreads(val)
                            handleThreadsChange(val)
                          }}
                        />
                        <div className="flex justify-between text-xs text-muted-foreground mt-2">
                          <span>{m.threads_auto()} (0)</span>
                          <span>16</span>
                          <span>32</span>
                        </div>
                      </div>
                    </CardContent>
                  </Card>
                </div>
              )}

              {activeTab === 'skills' && (
                <div className="h-full overflow-y-auto pr-1">
                  <SkillsConfigCard teamId={teamId} />
                </div>
              )}

              {activeTab === 'operations' && me?.role === 'owner' && (
                <OperationsSettings teamId={teamId} />
              )}

              {activeTab === 'mcp' && (
                <div className="h-full overflow-y-auto pr-1">
                  <McpConfigCard teamId={teamId} />
                </div>
              )}

              {activeTab === 'providers' && <ProvidersSettings teamId={teamId} />}

              {activeTab === 'image-video' && <ImageVideoGenerationSettings teamId={teamId} />}

              {activeTab === 'agents' && (
                <div className="h-full overflow-y-auto pr-1">
                  <AgentsSettings
                    teamId={teamId}
                    localEmbeddingProviderConfigured={
                      settings?.localEmbeddingProviderConfigured ?? false
                    }
                    transcriptionAgentManagedByEnv={settings?.transcriptionAgentManagedByEnv}
                    onOpenIntegrations={() => handleTabChange('integrations')}
                  />
                </div>
              )}

              {activeTab === 'runners' && (
                <div className="h-full overflow-y-auto pr-1">
                  <RunnerSettings teamId={teamId} />
                </div>
              )}

              {activeTab === 'notifications' && <NotificationSettings teamId={teamId} />}

              {activeTab === 'developer' && <DeveloperSettings teamId={teamId} />}

              {activeTab === 'quotas' && <QuotasSettings teamId={teamId} />}

              {activeTab === 'appearance' && <AppearanceSettings teamId={teamId} />}

              {activeTab === 'email' && <EmailNotificationSettings teamId={teamId} />}

              {activeTab === 'integrations' && (
                <div className="h-full overflow-y-auto space-y-6 pr-1">
                  <EmbeddingServerSettingsCard key={teamId} teamId={teamId} />
                  <TurntableSettingsCard teamId={teamId} />
                  <GotenbergSettingsCard teamId={teamId} />
                </div>
              )}

              {activeTab === 'storage' && <StorageSettings teamId={teamId} />}
            </div>
          </div>
        </main>
      </div>
    </div>
  )
}

export const Route = createLazyFileRoute('/teams/$teamId/settings')({
  component: TeamSettingsPage,
})
