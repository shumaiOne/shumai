import { getOperationDefinition } from '@shumai/operations'
import { prisma } from '@shumai/db'
import { Prisma } from '@shumai/db'
import { PaginatedData, paginateQuery } from '@shumai/core/src/pagination'
import { providerService } from '@shumai/core/src/provider/provider'
import { notificationService } from '@shumai/core/src/notification/notification'
import { getAvatarUrl } from '@shumai/core/src/user/avatar'
import { HTTPException } from 'hono/http-exception'
import { getAllowedAgentRoles } from '@shumai/core/src/agent/permissions'
import { AgentService, agentService } from '@shumai/core/src/agent/agent'
import { getSystemAgentSetting } from '@shumai/core/src/agent/system-agents'
import { turntableService } from '@shumai/core/src/turntable/turntable'
import { gotenbergService } from '@shumai/core/src/gotenberg/gotenberg'
import {
  embeddingServerService,
  LOCAL_EMBEDDING_PROVIDER,
  resolveEmbeddingProvider,
} from '@shumai/core/src/search/embedding-server'
import {
  getArchiveStorageConfig,
  isArchiveStorageEnabled,
} from '@shumai/core/src/s3/archive-storage'
import {
  DEFAULT_PROXY_PROFILE,
  getHardwareAcceleration,
  ServiceCreateTeamRequest,
  ServiceGetUserTeamsRequest,
  ServiceJoinTeamRequest,
  ServiceGetMeRequest,
  ServiceGetTeamMembersRequest,
  ServiceUpdateTeamMemberRoleRequest,
  TeamInfo,
  GetMeResponse,
  UserInfo,
  TeamSettingsResponse,
  updateTeamSettingsRequestSchema,
  DEFAULT_AUTO_ARCHIVE_SETTINGS,
} from '@shumai/dtos'

export class TeamService {
  findDefaultTeam() {
    return prisma.team.findFirst({ where: { name: 'Default Team' }, orderBy: { id: 'desc' } })
  }

  async ensureDefaultTeam() {
    let team = await this.findDefaultTeam()

    if (!team) {
      team = await prisma.team.create({
        data: {
          name: 'Default Team',
          settings: {
            transcode: {
              videoStrategy: 'best_match',
              videoResolutions: ['480p', '720p', '1080p', '1440p', '2160p'],
              h264HardwareAcceleration: 'off',
              hevcHardwareAcceleration: 'off',
              threads: 0,
            },
          },
        },
      })
      await providerService.initBuiltinProviders(team.id)
      await agentService.ensureSystemAgentsForTeam(team.id)
    }

    return team
  }

  async createTeam(user: { id: string }, req: ServiceCreateTeamRequest): Promise<TeamInfo> {
    return await prisma.$transaction(async (tx) => {
      const team = await tx.team.create({
        data: {
          name: req.name,
          settings: {},
        },
      })

      const rootFolder = await tx.asset.create({
        data: {
          name: 'root',
          type: 'root',
          status: 'processed',
        },
      })

      const updatedTeam = await tx.team.update({
        where: { id: team.id },
        data: { rootFolderId: rootFolder.id },
        include: { rootFolder: true },
      })

      await tx.teamMember.create({
        data: {
          teamId: team.id,
          userId: user.id,
          role: 'owner',
          scope: 'team',
        },
      })

      await providerService.initBuiltinProviders(team.id, tx)
      await new AgentService(tx).ensureSystemAgentsForTeam(team.id)

      return this.toTeamInfo(updatedTeam)
    })
  }

  async getUserTeams(req: ServiceGetUserTeamsRequest): Promise<PaginatedData<TeamInfo[]>> {
    const where: Prisma.TeamWhereInput = {
      members: {
        some: {
          userId: req.userId,
        },
      },
    }

    return await paginateQuery(
      async (skip, take) => {
        const teams = await prisma.team.findMany({
          where,
          skip,
          take,
          orderBy: { id: 'desc' },
          include: { rootFolder: true },
        })
        return teams.map(this.toTeamInfo)
      },
      null,
      req.pagination,
    )
  }

  async joinTeam(req: ServiceJoinTeamRequest): Promise<void> {
    const existing = await prisma.teamMember.findUnique({
      where: {
        teamIdUserId: {
          teamId: req.teamId,
          userId: req.userId,
        },
      },
    })

    if (!existing) {
      await prisma.teamMember.create({
        data: {
          teamId: req.teamId,
          userId: req.userId,
          role: 'reviewer',
          scope: 'team',
        },
      })
    }
  }

  async getMe(req: ServiceGetMeRequest): Promise<GetMeResponse> {
    const member = await prisma.teamMember.findUnique({
      where: {
        teamIdUserId: {
          teamId: req.teamId,
          userId: req.user.id,
        },
      },
      include: { user: true, projectMembers: { select: { projectId: true, role: true } } },
    })

    if (!member) throw new HTTPException(403, { message: 'user is not a team member' })

    const unreadNotificationCount = await notificationService.getUnreadCount(
      req.teamId,
      req.user.id,
    )

    return {
      id: member.user.id,
      name: member.user.name,
      email: member.user.email || undefined,
      role: member.role,
      scope: member.scope,
      projectRoles: member.projectMembers,
      image: await getAvatarUrl(member.user.image),
      unreadNotificationCount,
    }
  }

  async updateMe(userId: string, req: { name?: string; imageKey?: string | null }): Promise<void> {
    const data: Prisma.UserUpdateInput = {}
    if (req.name !== undefined) {
      data.name = req.name
    }
    if (req.imageKey !== undefined) {
      data.image = req.imageKey
    }
    await prisma.user.update({
      where: { id: userId },
      data,
    })
  }

  async getTeamMembers(req: ServiceGetTeamMembersRequest): Promise<UserInfo[]> {
    const requester = await prisma.teamMember.findUnique({
      where: {
        teamIdUserId: {
          teamId: req.teamId,
          userId: req.userId,
        },
      },
    })

    if (!requester) {
      throw new HTTPException(403, { message: 'Requester is not a team member' })
    }

    const allowedAgentRoles = getAllowedAgentRoles(requester.role)

    const members = await prisma.teamMember.findMany({
      where: {
        teamId: req.teamId,
        ...(req.includeAgents
          ? {
              user: {
                OR: [
                  { type: 'human' },
                  {
                    type: 'agent',
                    agent: {
                      type: 'chat',
                      enabled: true,
                      permission: { in: allowedAgentRoles },
                    },
                  },
                ],
              },
            }
          : { user: { type: { not: 'agent' } } }),
      },
      include: {
        user: true,
        projectMembers: true,
      },
    })

    let filteredMembers = members

    if (requester.scope === 'project') {
      const requesterProjectIds = await prisma.projectMember
        .findMany({
          where: { teamMemberId: requester.id },
          select: { projectId: true },
        })
        .then((pms) => pms.map((pm) => pm.projectId))

      filteredMembers = members.filter((m) => {
        // Team-scoped members are always visible
        if (m.scope === 'team') return true
        // Project-scoped members are visible if they share a project
        return m.projectMembers.some((pm) => requesterProjectIds.includes(pm.projectId))
      })
    }

    return Promise.all(
      filteredMembers.map(async (m) => ({
        id: m.user.id,
        name: m.user.name,
        email: undefined,
        role: m.role,
        type: m.user.type || undefined,
        image: await getAvatarUrl(m.user.image),
        scope: m.scope,
      })),
    )
  }

  async updateMemberRole(req: ServiceUpdateTeamMemberRoleRequest): Promise<void> {
    const member = await prisma.teamMember.findUnique({
      where: {
        teamIdUserId: {
          teamId: req.teamId,
          userId: req.userId,
        },
      },
    })

    if (!member) throw new HTTPException(404, { message: 'Member not found' })
    if (member.role === 'owner')
      throw new HTTPException(403, { message: 'Cannot change the role of an owner' })

    await prisma.teamMember.update({
      where: { id: member.id },
      data: { role: req.role },
    })
  }

  async removeMember(teamId: string, userId: string): Promise<void> {
    const member = await prisma.teamMember.findUnique({
      where: {
        teamIdUserId: {
          teamId: teamId,
          userId: userId,
        },
      },
    })

    if (!member) throw new HTTPException(404, { message: 'Member not found' })
    if (member.role === 'owner') throw new HTTPException(403, { message: 'Cannot remove an owner' })

    await prisma.teamMember.delete({
      where: { id: member.id },
    })
  }

  async getOperationOverrides(teamId?: string): Promise<Record<string, boolean>> {
    // The MCP endpoint is instance-wide. Shumai has a single team per instance.
    const team =
      teamId === undefined
        ? await this.findDefaultTeam()
        : await prisma.team.findUnique({ where: { id: teamId }, select: { settings: true } })
    if (!team && teamId) throw new HTTPException(404, { message: 'team not found' })
    return team?.settings?.operationOverrides ?? {}
  }

  async getSettings(
    teamId: string,
    options?: { isAdmin?: boolean },
  ): Promise<TeamSettingsResponse> {
    const team = await prisma.team.findUnique({
      where: { id: teamId },
    })
    if (!team) throw new HTTPException(404, { message: 'team not found' })
    const rawSettings = { ...(team.settings || {}) } as PrismaJson.Settings & {
      [key: string]: unknown
    }
    delete rawSettings.operationOverrides
    delete rawSettings.emailNotification
    if (rawSettings.appearance)
      rawSettings.appearance = { hideAgent: rawSettings.appearance.hideAgent }
    const settings = rawSettings as TeamSettingsResponse

    const embeddingAgent =
      process.env.ENABLE_EMBEDDING_AGENT === 'false'
        ? null
        : await prisma.agent.findFirst({
            where: { teamId, type: 'embedding', enabled: true },
          })
    settings.semanticSearchEnabled = !!embeddingAgent

    if (!settings.transcode) {
      settings.transcode = {
        videoStrategy: 'best_match',
        videoResolutions: ['480p', '720p', '1080p', '1440p', '2160p'],
        h264HardwareAcceleration: 'off',
        hevcHardwareAcceleration: 'off',
        threads: 0,
        hlsEnabled: false,
        hlsResolutions: ['480p', '720p', '1080p'],
      }
    } else {
      const strategyStr: string | undefined = settings.transcode.videoStrategy
      if (strategyStr === 'single' || strategyStr === 'disable') {
        settings.transcode.videoStrategy = 'best_match'
      } else if (strategyStr === 'full' || strategyStr === 'all') {
        settings.transcode.videoStrategy = 'multi'
      }
      if (!settings.transcode.videoResolutions) {
        settings.transcode.videoResolutions = ['480p', '720p', '1080p', '1440p', '2160p']
      }
      if (settings.transcode.hlsEnabled === undefined) {
        settings.transcode.hlsEnabled = false
      }
      if (!settings.transcode.hlsResolutions) {
        settings.transcode.hlsResolutions = ['480p', '720p', '1080p']
      }
    }
    const transcode = settings.transcode
    transcode.h264HardwareAcceleration = getHardwareAcceleration(transcode, 'h264')
    transcode.hevcHardwareAcceleration = getHardwareAcceleration(transcode, 'hevc')
    // Older clients can represent only a choice shared by both codecs.
    if (transcode.h264HardwareAcceleration === transcode.hevcHardwareAcceleration) {
      transcode.hardwareAcceleration = transcode.h264HardwareAcceleration
    } else {
      delete transcode.hardwareAcceleration
    }
    settings.transcode.profile ??= { ...DEFAULT_PROXY_PROFILE }
    settings.transcode.reuseOriginalVideo ??= false
    settings.transcode.videoProxyMode ??= 'h264'

    if (!settings.appearance) {
      settings.appearance = { hideAgent: false }
    } else if (settings.appearance.hideAgent === undefined) {
      settings.appearance.hideAgent = false
    }

    settings.turntable = await turntableService.getSettings(teamId)
    settings.gotenberg = await gotenbergService.getSettings(teamId)
    settings.embeddingServer = await embeddingServerService.getSettings(teamId)
    settings.localEmbeddingProviderConfigured =
      Boolean(settings.embeddingServer.url) &&
      resolveEmbeddingProvider(settings.embeddingServer) === LOCAL_EMBEDDING_PROVIDER
    settings.transcriptionAgentManagedByEnv = getSystemAgentSetting('transcription') !== undefined

    const archiveConfig = getArchiveStorageConfig()
    if (!archiveConfig.enabled) {
      settings.archiveStorage = { enabled: false }
    } else if (options?.isAdmin === false) {
      settings.archiveStorage = { enabled: true }
    } else if (archiveConfig.backend === 'local') {
      settings.archiveStorage = {
        enabled: true,
        backend: 'local',
        localRoot: archiveConfig.localRoot,
      }
    } else {
      settings.archiveStorage = {
        enabled: true,
        backend: 's3',
        endpoint: archiveConfig.endpoint,
        bucket: archiveConfig.bucket,
      }
    }

    settings.autoArchive = {
      enabled: settings.autoArchive?.enabled ?? false,
      method: settings.autoArchive?.method ?? 'not_updated',
      days: settings.autoArchive?.days ?? 30,
      postRestoreGraceDays: settings.autoArchive?.postRestoreGraceDays ?? 30,
    }

    return settings
  }

  async updateSettings(teamId: string, key: string, value: unknown): Promise<TeamSettingsResponse> {
    // Compare the JSON snapshot so concurrent partial updates cannot replace each other.
    for (let attempt = 0; attempt < 5; attempt++) {
      const team = await prisma.team.findUnique({
        where: { id: teamId },
        select: { settings: true },
      })
      if (!team) throw new HTTPException(404, { message: 'team not found' })
      const settings = this.patchSettings({ ...structuredClone(team.settings) }, key, value)
      const result = await prisma.team.updateMany({
        where: {
          id: teamId,
          settings: {
            equals:
              team.settings === null ? Prisma.AnyNull : (team.settings as Prisma.InputJsonValue),
          },
        },
        data: { settings },
      })
      if (result.count) return this.getSettings(teamId)
    }
    throw new HTTPException(409, { message: 'Team settings changed concurrently. Please retry.' })
  }

  private patchSettings(
    settings: PrismaJson.Settings & Record<string, unknown>,
    key: string,
    value: unknown,
  ) {
    if (key === 'transcode.videoStrategy') {
      if (value === 'single' || value === 'disable') value = 'best_match'
      if (value === 'full' || value === 'all') value = 'multi'
    }

    const parsed = updateTeamSettingsRequestSchema.safeParse({ key, value })
    if (!parsed.success) {
      if (
        updateTeamSettingsRequestSchema.options.some((option) => option.shape.key.value === key)
      ) {
        throw new HTTPException(400, { message: 'Invalid team setting value' })
      }
      // Preserve custom keys used by older installations.
      settings[key] = value
    } else {
      const update = parsed.data
      if (
        ((update.key === 'autoArchive' && update.value.enabled) ||
          (update.key === 'autoArchive.enabled' && update.value)) &&
        !isArchiveStorageEnabled()
      ) {
        throw new HTTPException(400, {
          message: 'Cannot enable auto archive when archive storage is not configured',
        })
      }
      if (update.key === 'operationOverrides') {
        const overrides = settings.operationOverrides ?? {}
        for (const [name, enabled] of Object.entries(update.value ?? {})) {
          const definition = getOperationDefinition(name)
          if (!definition || !definition.surfaces.some((surface) => surface !== 'cli')) {
            throw new HTTPException(400, { message: 'Unknown or unsupported operation' })
          }
          if (enabled === (definition.defaultEnabled ?? true)) delete overrides[name]
          else overrides[name] = enabled
        }
        if (update.value && Object.keys(overrides).length) settings.operationOverrides = overrides
        else delete settings.operationOverrides
        return settings
      }
      const transcode = () => (settings.transcode ??= { videoStrategy: 'best_match' })
      const autoArchive = () => (settings.autoArchive ??= { ...DEFAULT_AUTO_ARCHIVE_SETTINGS })
      // Remove stale flat values before writing their nested equivalents.
      delete settings[key]
      switch (update.key) {
        case 'transcode.videoStrategy':
          transcode().videoStrategy = update.value === 'all' ? 'multi' : update.value
          break
        case 'transcode.videoResolutions':
          transcode().videoResolutions = update.value
          break
        case 'transcode.profile':
          transcode().profile = update.value
          break
        case 'transcode.reuseOriginalVideo':
          transcode().reuseOriginalVideo = update.value
          break
        case 'transcode.videoProxyMode':
          transcode().videoProxyMode = update.value
          break
        case 'transcode.hardwareAcceleration':
          transcode().h264HardwareAcceleration = update.value
          transcode().hevcHardwareAcceleration = update.value
          delete transcode().hardwareAcceleration
          break
        case 'transcode.h264HardwareAcceleration':
          transcode().h264HardwareAcceleration = update.value
          break
        case 'transcode.hevcHardwareAcceleration':
          transcode().hevcHardwareAcceleration = update.value
          break
        case 'transcode.threads':
          transcode().threads = update.value
          break
        case 'transcode.hlsEnabled':
          transcode().hlsEnabled = update.value
          break
        case 'transcode.hlsResolutions':
          transcode().hlsResolutions = update.value
          break
        case 'appearance.hideAgent':
          settings.appearance ??= {}
          settings.appearance.hideAgent = update.value
          break
        case 'autoArchive':
          settings.autoArchive = update.value
          break
        case 'autoArchive.enabled':
          autoArchive().enabled = update.value
          break
        case 'autoArchive.method':
          autoArchive().method = update.value
          break
        case 'autoArchive.days':
          autoArchive().days = update.value
          break
        case 'autoArchive.postRestoreGraceDays':
          autoArchive().postRestoreGraceDays = update.value
          break
      }
    }

    return settings
  }

  async getSignupInfo() {
    const count = await prisma.user.count()

    return {
      initialized: count > 0,
      userCount: count,
      demoMode: process.env.SHUMAI_DEMO_MODE === '1',
    }
  }

  async hasWritableRoleInAnyTeam(userId: string): Promise<boolean> {
    const member = await prisma.teamMember.findFirst({
      where: {
        userId,
        role: { in: ['owner', 'editor'] },
      },
    })
    return !!member
  }

  private toTeamInfo(team: Prisma.TeamGetPayload<{ include: { rootFolder: true } }>): TeamInfo {
    return {
      id: team.id,
      name: team.name,
      rootFolder: team.rootFolder?.id || team.rootFolderId || undefined,
      updatedAt: team.updatedAt,
    }
  }
}

export const teamService = new TeamService()
