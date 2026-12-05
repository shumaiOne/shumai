import { resolveEffectiveRole } from '@shumai/core/src/authz/authz'
import {
  paginateQuery,
  type PaginatedData,
  type PaginationParams,
} from '@shumai/core/src/pagination'
import { s3Service } from '@shumai/core/src/s3/s3'
import { getAvatarUrl } from '@shumai/core/src/user/avatar'
import { prisma, type Prisma, type TeamMemberRole } from '@shumai/db'
import '@shumai/db/src/prisma-json-types'
import {
  AgentInfo,
  AgentSessionInfo,
  AgentType,
  CreateAgentParams,
  DEFAULT_DENIED_TOOLS,
  DeleteAgentParams,
  ListAgentsParams,
  UpdateAgentParams,
} from '@shumai/dtos'
import AdmZip from 'adm-zip'
import { getAllowedAgentRoles } from './permissions'
import { getPresetAvatarBuffer, getPresetAvatarStorageKey, isPresetAvatarId } from './presets'
import { agentSessionService } from './session-service'
import { getSystemAgentSetting } from './system-agents'

const agentInclude = {
  user: true,
  provider: true,
  modelRef: true,
  skills: { include: { skill: true } },
  mcpServers: true,
} satisfies Prisma.AgentInclude

/** Structural shape consumed by `toAgentInfo` (works with any standard include). */
interface AgentInfoSource {
  id: string
  type: AgentType
  enabled: boolean
  permission: TeamMemberRole
  providerId: string | null
  modelId: string | null
  runnerId?: string | null
  config: unknown
  soul: string | null
  user: { name: string; image: string | null }
  skills?: Array<{ id: string; skillId: string; skill: { id: string; name: string } }>
  mcpServers?: Array<{ mcpServerId: string }>
}

function extractS3Key(urlOrKey?: string | null): string | null | undefined {
  if (!urlOrKey) return urlOrKey
  const match = urlOrKey.match(
    /(files\/avatars\/[a-zA-Z0-9_-]+\.webp|files\/[A-Z0-9]{26}(\.[a-zA-Z0-9]+)?)/,
  )
  return match ? match[0] : urlOrKey
}

export class AgentService {
  private skillContentCache = new Map<string, string>()

  constructor(private readonly prismaClient: typeof prisma | Prisma.TransactionClient = prisma) {}

  private inTransaction<T>(work: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> {
    const db = this.prismaClient
    return '$transaction' in db ? db.$transaction(work) : work(db)
  }

  private async requireUniqueAgentType(
    tx: Prisma.TransactionClient,
    teamId: string,
    type: AgentType,
    agentId?: string,
  ): Promise<void> {
    if (type === 'chat') return

    await tx.$queryRaw`SELECT id FROM teams WHERE id = ${teamId} FOR UPDATE`
    const existing = await tx.agent.findFirst({
      where: { type, teamId, id: agentId ? { not: agentId } : undefined },
    })
    if (existing) throw new Error(`Agent of type ${type} already exists for this team`)
  }

  async getSkillContent(skillId: string): Promise<string> {
    const skill = await this.prismaClient.skill.findUnique({
      where: { id: skillId },
    })

    if (!skill) {
      throw new Error(`Skill with ID ${skillId} not found.`)
    }

    const cacheKey = `${skill.id}:${skill.hash}`
    const cached = this.skillContentCache.get(cacheKey)
    if (cached !== undefined) {
      return cached
    }

    const asset = await this.prismaClient.asset.findUnique({
      where: { id: skill.assetId },
      include: { storageKey: true },
    })

    if (!asset || !asset.storageKey?.key) {
      throw new Error('Skill asset not found or has no key')
    }

    const { buffer: zipBuffer } = await s3Service.getObject(
      process.env.S3_BUCKET || 'shumai',
      asset.storageKey.key,
    )

    const zip = new AdmZip(zipBuffer)
    const entries = zip.getEntries()
    const skillMdEntry =
      entries.find((e) => !e.isDirectory && e.entryName === 'SKILL.md') ||
      entries.find((e) => !e.isDirectory && e.entryName === 'skill.md') ||
      entries.find(
        (e) =>
          !e.isDirectory &&
          (e.entryName.endsWith('/SKILL.md') || e.entryName.endsWith('/skill.md')),
      )

    if (!skillMdEntry) {
      throw new Error(`Skill downloaded but SKILL.md not found in skill ${skill.id}`)
    }

    const content = skillMdEntry.getData().toString('utf8')
    this.skillContentCache.set(cacheKey, content)
    return content
  }

  async getSkillEnvs(skillId: string): Promise<Record<string, string>> {
    const skill = await this.prismaClient.skill.findUnique({
      where: { id: skillId },
    })
    if (!skill) return {}

    const config = skill.config as unknown as PrismaJson.SkillConfig
    const envs: Record<string, string> = {}
    if (config?.environmentVariables && Array.isArray(config.environmentVariables)) {
      for (const envVar of config.environmentVariables) {
        const value =
          envVar.default !== undefined && envVar.default !== null && envVar.default !== ''
            ? envVar.default
            : process.env[envVar.name]
        if (value !== undefined) {
          envs[envVar.name] = value
        }
      }
    }
    return envs
  }

  async createAgent(params: CreateAgentParams) {
    const {
      teamId,
      name,
      type,
      enabled,
      permission,
      avatar,
      providerId,
      modelId,
      runnerId,
      thinkingLevel,
      systemPrompt,
      soul,
      skills,
      mcpServerIds,
      deniedTools,
    } = params

    if (type === 'chat' || type === 'autofill') {
      if (!providerId || !modelId) {
        throw new Error('providerId and modelId are required for chat/autofill agents')
      }
      const model = await this.prismaClient.model.findUnique({
        where: { id: modelId },
      })
      if (!model) throw new Error('model not found')
      if (model.providerId !== providerId) {
        throw new Error('model does not belong to provider')
      }
    }

    const targetAvatar = avatar || 'avatar-1'
    let avatarPreset: string | undefined
    let imageKey: string | null | undefined

    if (isPresetAvatarId(targetAvatar)) {
      avatarPreset = targetAvatar
      const buffer = getPresetAvatarBuffer(targetAvatar)
      if (buffer) {
        const bucket = process.env.S3_BUCKET || 'shumai'
        const key = getPresetAvatarStorageKey(targetAvatar)
        await s3Service.putObject(bucket, key, buffer, buffer.length, 'image/webp')
        imageKey = key
      }
    } else {
      imageKey = extractS3Key(avatar)
    }

    return this.inTransaction(async (tx) => {
      const team = await tx.team.findUnique({
        where: { id: teamId },
      })
      if (!team) throw new Error('team not found')
      await this.requireUniqueAgentType(tx, teamId, type)

      if (runnerId) {
        const runner = await tx.runner.findFirst({
          where: { id: runnerId, teamId },
        })
        if (!runner) {
          throw new Error('runner not found in team')
        }
      }

      const agentConfig: PrismaJson.AgentConfig = {
        provider: providerId || '',
        model: modelId || '',
        thinkingLevel,
        systemPrompt,
        deniedTools: deniedTools ?? [...DEFAULT_DENIED_TOOLS],
        avatarPreset,
      }

      const user = await tx.user.create({
        data: {
          name,
          email: `agent-${Date.now()}-${Math.random().toString(36).substring(7)}@shumai.ai`,
          type: 'agent',
          image: imageKey,
        },
      })

      const agent = await tx.agent.create({
        data: {
          id: user.id,
          teamId,
          type,
          enabled: enabled ?? true,
          permission: permission || 'reviewer',
          providerId: providerId || null,
          modelId: modelId || null,
          runnerId: runnerId || null,
          soul,
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          config: agentConfig as any,
          skills: {
            create:
              skills?.map((skillId) => ({
                skillId,
              })) || [],
          },
          mcpServers: {
            create:
              mcpServerIds?.map((mcpServerId) => ({
                mcpServerId,
              })) || [],
          },
        },
      })

      await tx.teamMember.create({
        data: {
          teamId,
          userId: user.id,
          role: 'reviewer', // Default role for agents
        },
      })

      return tx.agent.findUnique({
        where: { id: agent.id },
        include: {
          user: true,
          skills: { include: { skill: true } },
          mcpServers: { include: { mcpServer: true } },
        },
      })
    })
  }

  async updateAgent(params: UpdateAgentParams) {
    const {
      agentId,
      name,
      type,
      enabled,
      permission,
      avatar,
      providerId,
      modelId,
      runnerId,
      thinkingLevel,
      systemPrompt,
      soul,
      skills,
      mcpServerIds,
      deniedTools,
    } = params

    const agent = await this.prismaClient.agent.findUnique({
      where: { id: agentId },
      include: { user: { include: { teamMembers: true } } },
    })

    if (!agent) throw new Error('agent not found')

    if (type === 'chat' || type === 'autofill') {
      if (!providerId || !modelId) {
        throw new Error('providerId and modelId are required for chat/autofill agents')
      }
      const model = await this.prismaClient.model.findUnique({
        where: { id: modelId },
      })
      if (!model) throw new Error('model not found')
      if (model.providerId !== providerId) {
        throw new Error('model does not belong to provider')
      }
    }

    const currentConfig = (agent.config as unknown as PrismaJson.AgentConfig) || {}
    let newAvatarPreset: string | undefined = currentConfig.avatarPreset
    let imageKey: string | null | undefined

    if (avatar !== undefined) {
      if (!avatar) {
        imageKey = null
        newAvatarPreset = undefined
      } else if (isPresetAvatarId(avatar)) {
        if (avatar === currentConfig.avatarPreset && agent.user.image) {
          imageKey = agent.user.image
          newAvatarPreset = avatar
        } else {
          const buffer = getPresetAvatarBuffer(avatar)
          if (buffer) {
            const bucket = process.env.S3_BUCKET || 'shumai'
            const key = getPresetAvatarStorageKey(avatar)
            await s3Service.putObject(bucket, key, buffer, buffer.length, 'image/webp')
            imageKey = key
            newAvatarPreset = avatar
          }
        }
      } else {
        imageKey = extractS3Key(avatar)
        newAvatarPreset = undefined
      }
    }

    const agentConfig: PrismaJson.AgentConfig = {
      provider: providerId || '',
      model: modelId || '',
      thinkingLevel,
      systemPrompt,
      deniedTools:
        deniedTools !== undefined
          ? deniedTools
          : (currentConfig.deniedTools ?? [...DEFAULT_DENIED_TOOLS]),
      avatarPreset: newAvatarPreset,
    }

    return this.inTransaction(async (tx) => {
      await this.requireUniqueAgentType(tx, agent.teamId, type, agentId)

      await tx.user.update({
        where: { id: agentId },
        data: {
          name,
          ...(imageKey !== undefined ? { image: imageKey } : {}),
        },
      })

      // Update skills: easier to delete all and recreate
      await tx.agentSkill.deleteMany({
        where: { agentId },
      })

      // Update MCP server assignments: easier to delete all and recreate
      await tx.agentMcpServer.deleteMany({
        where: { agentId },
      })

      if (runnerId) {
        const runner = await tx.runner.findFirst({
          where: { id: runnerId, teamId: agent.teamId },
        })
        if (!runner) {
          throw new Error('runner not found in team')
        }
      }

      return tx.agent.update({
        where: { id: agentId },
        data: {
          type,
          enabled: enabled ?? true,
          ...(permission ? { permission } : {}),
          providerId: providerId || null,
          modelId: modelId || null,
          ...(runnerId !== undefined ? { runnerId: runnerId || null } : {}),
          soul,
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          config: agentConfig as any,
          skills: {
            create:
              skills?.map((skillId) => ({
                skillId,
              })) || [],
          },
          mcpServers: {
            create:
              mcpServerIds?.map((mcpServerId) => ({
                mcpServerId,
              })) || [],
          },
        },
        include: {
          user: true,
          skills: { include: { skill: true } },
          mcpServers: { include: { mcpServer: true } },
        },
      })
    })
  }

  async updateAgentPermission(agentId: string, permission: 'owner' | 'editor' | 'reviewer') {
    const existing = await this.prismaClient.agent.findUnique({
      where: { id: agentId },
    })
    if (!existing) throw new Error('agent not found')

    return this.prismaClient.agent.update({
      where: { id: agentId },
      data: { permission },
      include: {
        user: true,
        provider: true,
        modelRef: true,
        skills: {
          include: {
            skill: true,
          },
        },
        mcpServers: true,
      },
    })
  }

  async getAgent(params: { agentId: string }) {
    return this.prismaClient.agent.findUnique({
      where: { id: params.agentId },
    })
  }

  async deleteAgent(params: DeleteAgentParams) {
    const { agentId } = params

    const agent = await this.prismaClient.agent.findUnique({
      where: { id: agentId },
    })

    if (!agent) throw new Error('agent not found')

    // Deleting user will cascade to agent and teamMember due to schema definition
    await this.prismaClient.user.delete({
      where: { id: agentId },
    })
  }

  /**
   * Map an agent (with the standard relations include) to the AgentInfo DTO.
   * Shared by the team-level agent list and the project-scoped chat-agent list.
   */
  async toAgentInfo(agent: AgentInfoSource): Promise<AgentInfo> {
    const config = agent.config as unknown as PrismaJson.AgentConfig
    const isReadOnly = getSystemAgentSetting(agent.type) !== undefined

    return {
      id: agent.id,
      name: agent.user.name,
      type: agent.type as AgentType,
      enabled: agent.enabled,
      permission: agent.permission,
      avatar: (await getAvatarUrl(agent.user.image)) || undefined,
      avatarPreset: config.avatarPreset,
      providerId: agent.providerId || undefined,
      modelId: agent.modelId || undefined,
      runnerId: agent.runnerId ?? null,
      thinkingLevel: config.thinkingLevel || 'off',
      systemPrompt: config.systemPrompt,
      soul: agent.soul || undefined,
      skills: (agent.skills || []).map((s) => ({
        id: s.id,
        skillId: s.skillId,
        skill: s.skill,
      })),
      mcpServerIds: (agent.mcpServers || []).map((m) => m.mcpServerId),
      deniedTools: config.deniedTools || [],
      readOnly: isReadOnly,
    }
  }

  /**
   * List the chat agents available to a user inside a specific project,
   * resolved against the user's effective project role (project override wins;
   * restricted users get an empty list). Used by the one-to-one chat selector.
   */
  async listProjectChatAgents(projectId: string, userId: string): Promise<AgentInfo[]> {
    const project = await this.prismaClient.project.findUnique({
      where: { id: projectId },
      select: { teamId: true },
    })
    if (!project) return []

    const effectiveRole = await resolveEffectiveRole(project.teamId, projectId, userId)
    if (!effectiveRole) return []

    const allowedRoles = getAllowedAgentRoles(effectiveRole)

    const agents = await this.prismaClient.agent.findMany({
      where: {
        teamId: project.teamId,
        type: 'chat',
        enabled: true,
        permission: { in: allowedRoles },
      },
      orderBy: { id: 'desc' },
      include: agentInclude,
    })

    return Promise.all(agents.map((agent) => this.toAgentInfo(agent)))
  }

  async listAgents(params: ListAgentsParams) {
    const allowedRoles = params.userId
      ? getAllowedAgentRoles(
          (
            await this.prismaClient.teamMember.findUnique({
              where: {
                teamIdUserId: {
                  teamId: params.teamId,
                  userId: params.userId,
                },
              },
              select: { role: true },
            })
          )?.role,
        )
      : null

    return this.prismaClient.agent.findMany({
      where: {
        teamId: params.teamId,
        ...(allowedRoles
          ? {
              OR: [
                { type: { not: 'chat' } },
                {
                  type: 'chat',
                  permission: { in: allowedRoles },
                },
              ],
            }
          : {}),
      },
      orderBy: {
        id: 'desc',
      },
      include: {
        user: true,
        provider: true,
        modelRef: true,
        skills: {
          include: {
            skill: true,
          },
        },
        mcpServers: true,
      },
    })
  }

  async getSessionEntries(params: { sessionId: string }) {
    return agentSessionService.getEntries(params.sessionId)
  }

  async listSessions(
    teamId: string,
    params: PaginationParams,
  ): Promise<PaginatedData<AgentSessionInfo[]>> {
    const where: Prisma.AgentSessionWhereInput = {
      id: { not: 'pending' },
      agent: {
        teamId,
      },
      OR: [
        { type: { not: 'comment' } },
        {
          type: 'comment',
          userCommentId: { not: null },
        },
      ],
    }

    return await paginateQuery(
      async (skip, take) => {
        const sessions = await this.prismaClient.agentSession.findMany({
          where,
          skip,
          take,
          orderBy: { id: 'desc' },
          include: {
            user: {
              select: {
                id: true,
                name: true,
                email: true,
                image: true,
              },
            },
          },
        })

        return await Promise.all(
          sessions.map(async (s) => ({
            id: s.id,
            name: s.name,
            type: s.type,
            createdAt: s.createdAt.toISOString(),
            creator: s.user
              ? {
                  id: s.user.id,
                  name: s.user.name,
                  email: s.user.email,
                  image: await getAvatarUrl(s.user.image),
                }
              : null,
            agentId: s.agentId,
          })),
        )
      },
      async () => {
        return this.prismaClient.agentSession.count({ where })
      },
      params,
    )
  }

  async ensureSystemAgents(): Promise<void> {
    if (!getSystemAgentSetting('embedding') && !getSystemAgentSetting('transcription')) return

    const teams = await this.prismaClient.team.findMany({
      orderBy: { id: 'desc' },
      select: { id: true },
    })

    for (const team of teams) {
      await this.ensureSystemAgentsForTeam(team.id)
    }
  }

  async ensureSystemAgentsForTeam(teamId: string): Promise<void> {
    for (const type of ['embedding', 'transcription'] as const) {
      const setting = getSystemAgentSetting(type)
      if (!setting) continue

      await this.inTransaction(async (tx) => {
        await tx.$queryRaw`SELECT id FROM teams WHERE id = ${teamId} FOR UPDATE`
        const existing = await tx.agent.findFirst({
          where: { teamId, type },
        })

        if (existing && existing.enabled !== setting.enabled) {
          await tx.agent.update({ where: { id: existing.id }, data: { enabled: setting.enabled } })
        } else if (!existing && setting.enabled) {
          await new AgentService(tx).createAgent({
            teamId,
            name: type === 'embedding' ? 'embedding-agent' : setting.name,
            type,
            avatar: setting.avatar,
            thinkingLevel: 'off',
            enabled: true,
          })
        }
      })
    }
  }
}

export const agentService = new AgentService()
