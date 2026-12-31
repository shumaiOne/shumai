import * as path from 'path'
import { prisma } from '@shumai/db'
import { setupTestDbHooks } from '@shumai/db/test'
import { teamService } from '@shumai/core/src/team/team'
import { describe, expect, it, vi } from 'vitest'
import type { TeamSettingsResponse } from '@shumai/dtos'

describe('TeamService', () => {
  setupTestDbHooks()

  it('merges team operation changes, hides overrides and restores defaults', async () => {
    const team = await teamService.ensureDefaultTeam()
    expect(await teamService.getOperationOverrides(team.id)).toEqual({})
    await Promise.all(
      ['delete_asset', 'list_assets'].map((name) =>
        teamService.updateSettings(team.id, 'operationOverrides', { [name]: false }),
      ),
    )
    expect(await teamService.getOperationOverrides()).toEqual({
      ['delete_asset']: false,
      ['list_assets']: false,
    })
    for (const isAdmin of [false, true]) {
      expect(await teamService.getSettings(team.id, { isAdmin })).not.toHaveProperty(
        'operationOverrides',
      )
    }
    await teamService.updateSettings(team.id, 'operationOverrides', { ['list_assets']: true })
    expect(await teamService.getOperationOverrides(team.id)).toEqual({ ['delete_asset']: false })
    for (const value of [
      { ['delete_asset']: true, ['unknown_tool']: false },
      { ['delete_asset']: 1 },
    ]) {
      await expect(
        teamService.updateSettings(team.id, 'operationOverrides', value),
      ).rejects.toMatchObject({ status: 400 })
    }
    expect(await teamService.getOperationOverrides(team.id)).toEqual({ ['delete_asset']: false })
    await teamService.updateSettings(team.id, 'operationOverrides', null)
    const saved = await prisma.team.findUniqueOrThrow({ where: { id: team.id } })
    expect(saved.settings).toEqual(team.settings)
    await expect(teamService.getOperationOverrides('missing')).rejects.toMatchObject({
      status: 404,
    })
  })

  it('rejects invalid transcode settings before changing the team', async () => {
    const team = await teamService.ensureDefaultTeam()
    await expect(
      teamService.updateSettings(team.id, 'transcode.threads', 'invalid'),
    ).rejects.toMatchObject({ status: 400 })
    for (const profile of [{}, { speed: 'faster', quality: 'high' }, { quality: 'ultra' }]) {
      await expect(
        teamService.updateSettings(team.id, 'transcode.profile', profile),
      ).rejects.toMatchObject({ status: 400 })
    }
    const after = await prisma.team.findUniqueOrThrow({ where: { id: team.id } })
    expect(after.settings).toEqual(team.settings)
  })

  it('keeps overlapping quality, MP4 and HLS resolution updates', async () => {
    const team = await teamService.ensureDefaultTeam()
    await Promise.all([
      teamService.updateSettings(team.id, 'transcode.profile', { quality: 'high' }),
      teamService.updateSettings(team.id, 'transcode.videoResolutions', ['1080p']),
      teamService.updateSettings(team.id, 'transcode.hlsResolutions', ['720p']),
    ])
    const saved = await teamService.getSettings(team.id)
    expect(saved.transcode).toMatchObject({
      profile: { quality: 'high' },
      videoResolutions: ['1080p'],
      hlsResolutions: ['720p'],
    })
  })

  it('reports a conflict if repeated concurrent writes prevent saving', async () => {
    const team = await teamService.ensureDefaultTeam()
    const conflict = vi.spyOn(prisma.team, 'updateMany').mockResolvedValue({ count: 0 })
    try {
      await expect(
        teamService.updateSettings(team.id, 'transcode.profile', { quality: 'high' }),
      ).rejects.toMatchObject({ status: 409 })
      const saved = await prisma.team.findUniqueOrThrow({ where: { id: team.id } })
      expect(saved.settings).toEqual(team.settings)
    } finally {
      conflict.mockRestore()
    }
  })

  it('should ensure default team', async () => {
    const team = await teamService.ensureDefaultTeam()
    expect(team).toBeDefined()
    expect(team.name).toBe('Default Team')
    expect((team.settings as TeamSettingsResponse | null)?.transcode?.threads).toBe(0)
  })

  it('should create team', async () => {
    const user = await prisma.user.create({
      data: { name: 'Test User', email: 'test-user@example.com', password: 'pw' },
    })

    const team = await teamService.createTeam(user, {
      name: 'Test Team',
    })

    expect(team.id).toBeDefined()
    expect(team.name).toBe('Test Team')
    expect(team.rootFolder).toBeDefined()

    // Test that the team member is created
    const members = await prisma.teamMember.findMany({
      where: { teamId: team.id },
    })
    expect(members).toHaveLength(1)
    expect(members[0].userId).toBe(user.id)
    expect(members[0].role).toBe('owner')
  })

  it('should get user teams', async () => {
    const user = await prisma.user.create({
      data: { name: 'Test User', email: 'test-user-2@example.com', password: 'pw' },
    })
    const team = await teamService.createTeam(user, {
      name: 'Test Team',
    })

    const teams = await teamService.getUserTeams({
      userId: user.id,
      pagination: { first: 10 },
    })

    expect(teams.data).toHaveLength(1)
    expect(teams.data[0].id).toBe(team.id)
  })

  it('should join team', async () => {
    const owner = await prisma.user.create({
      data: { name: 'Owner', email: 'owner@example.com', password: 'pw' },
    })
    const user = await prisma.user.create({
      data: { name: 'Joiner', email: 'joiner@example.com', password: 'pw' },
    })

    const team = await teamService.createTeam(owner, {
      name: 'Test Team',
    })

    await teamService.joinTeam({
      teamId: team.id,
      userId: user.id,
    })

    const members = await prisma.teamMember.findMany({
      where: { teamId: team.id },
    })
    expect(members).toHaveLength(2)
  })

  it('should get me', async () => {
    const user = await prisma.user.create({
      data: { name: 'Test User', email: `test-${Date.now()}@example.com`, password: 'pw' },
    })
    const team = await teamService.createTeam(user, {
      name: 'Test Team',
    })

    const me = await teamService.getMe({
      teamId: team.id,
      user,
    })

    expect(me.id).toBe(user.id)
    expect(me.name).toBe('Test User')
    expect(me.role).toBe('owner')
    expect(me.scope).toBe('team')
    expect(me.projectRoles).toEqual([])
  })

  it('should update me', async () => {
    const user = await prisma.user.create({
      data: { name: 'Old Name', email: `test-${Date.now()}@example.com`, password: 'pw' },
    })
    await teamService.updateMe(user.id, {
      name: 'New Name',
      imageKey: 'avatar-s3-key',
    })

    const updatedUser = await prisma.user.findUnique({
      where: { id: user.id },
    })
    expect(updatedUser?.name).toBe('New Name')
    expect(updatedUser?.image).toBe('avatar-s3-key')
  })

  it('should get team members', async () => {
    const user1 = await prisma.user.create({
      data: { name: 'Test User 1', email: `test1-${Date.now()}@example.com`, password: 'pw' },
    })
    const user2 = await prisma.user.create({
      data: { name: 'Test User 2', email: `test2-${Date.now()}@example.com`, password: 'pw' },
    })

    const team = await teamService.createTeam(user1, {
      name: 'Test Team',
    })

    await teamService.joinTeam({
      teamId: team.id,
      userId: user2.id,
    })

    const members = await teamService.getTeamMembers({
      teamId: team.id,
      userId: user1.id,
    })

    expect(members).toHaveLength(2)
  })

  it('should filter bots in team members', async () => {
    const user = await prisma.user.create({
      data: { name: 'Human', email: `human-${Date.now()}@example.com`, password: 'pw' },
    })

    const team = await teamService.createTeam(user, {
      name: 'Test Team',
    })

    const bot = await prisma.user.create({
      data: {
        name: 'Bot',
        email: `bot-${Date.now()}@example.com`,
        password: 'pw',
        type: 'agent',
        agent: {
          create: {
            teamId: team.id,
            type: 'chat',
            enabled: true,
            config: {
              provider: 'google',
              model: 'gemini',
            },
          },
        },
      },
    })

    await teamService.joinTeam({
      teamId: team.id,
      userId: bot.id,
    })

    // Should hide bots by default
    const members = await teamService.getTeamMembers({
      teamId: team.id,
      userId: user.id,
    })
    expect(members).toHaveLength(1)
    expect(members[0].id).toBe(user.id)

    // Should include bots if requested
    const allMembers = await teamService.getTeamMembers({
      teamId: team.id,
      userId: user.id,
      includeAgents: true,
    })
    expect(allMembers).toHaveLength(2)
  })

  it('should filter included agents by agent permission and requester role', async () => {
    const owner = await prisma.user.create({
      data: { name: 'Owner', email: `owner-${Date.now()}@example.com`, password: 'pw' },
    })
    const team = await teamService.createTeam(owner, { name: 'Permission Team' })

    const editor = await prisma.user.create({
      data: { name: 'Editor', email: `editor-${Date.now()}@example.com`, password: 'pw' },
    })
    await prisma.teamMember.create({
      data: { teamId: team.id, userId: editor.id, role: 'editor' },
    })

    const reviewer = await prisma.user.create({
      data: { name: 'Reviewer', email: `reviewer-${Date.now()}@example.com`, password: 'pw' },
    })
    await prisma.teamMember.create({
      data: { teamId: team.id, userId: reviewer.id, role: 'reviewer' },
    })

    // Create 3 agents with different permissions
    const botReviewer = await prisma.user.create({
      data: {
        name: 'Bot All Users',
        email: `bot-rev-${Date.now()}@shumai.ai`,
        type: 'agent',
        agent: {
          create: {
            teamId: team.id,
            type: 'chat',
            permission: 'reviewer',
            enabled: true,
            config: { provider: 'p', model: 'm' },
          },
        },
      },
    })
    await teamService.joinTeam({ teamId: team.id, userId: botReviewer.id })

    const botEditor = await prisma.user.create({
      data: {
        name: 'Bot Editor Only',
        email: `bot-ed-${Date.now()}@shumai.ai`,
        type: 'agent',
        agent: {
          create: {
            teamId: team.id,
            type: 'chat',
            permission: 'editor',
            enabled: true,
            config: { provider: 'p', model: 'm' },
          },
        },
      },
    })
    await teamService.joinTeam({ teamId: team.id, userId: botEditor.id })

    const botOwner = await prisma.user.create({
      data: {
        name: 'Bot Owner Only',
        email: `bot-own-${Date.now()}@shumai.ai`,
        type: 'agent',
        agent: {
          create: {
            teamId: team.id,
            type: 'chat',
            permission: 'owner',
            enabled: true,
            config: { provider: 'p', model: 'm' },
          },
        },
      },
    })
    await teamService.joinTeam({ teamId: team.id, userId: botOwner.id })

    // Reviewer should only see botReviewer among agents
    const reviewerMembers = await teamService.getTeamMembers({
      teamId: team.id,
      userId: reviewer.id,
      includeAgents: true,
    })
    const reviewerAgentIds = reviewerMembers.filter((m) => m.type === 'agent').map((m) => m.id)
    expect(reviewerAgentIds).toEqual([botReviewer.id])

    // Editor should see botReviewer and botEditor
    const editorMembers = await teamService.getTeamMembers({
      teamId: team.id,
      userId: editor.id,
      includeAgents: true,
    })
    const editorAgentIds = editorMembers.filter((m) => m.type === 'agent').map((m) => m.id)
    expect(editorAgentIds).toHaveLength(2)
    expect(editorAgentIds).toContain(botReviewer.id)
    expect(editorAgentIds).toContain(botEditor.id)
    expect(editorAgentIds).not.toContain(botOwner.id)

    // Owner should see all 3 agents
    const ownerMembers = await teamService.getTeamMembers({
      teamId: team.id,
      userId: owner.id,
      includeAgents: true,
    })
    const ownerAgentIds = ownerMembers.filter((m) => m.type === 'agent').map((m) => m.id)
    expect(ownerAgentIds).toHaveLength(3)
    expect(ownerAgentIds).toContain(botReviewer.id)
    expect(ownerAgentIds).toContain(botEditor.id)
    expect(ownerAgentIds).toContain(botOwner.id)
  })

  it('should filter members for project-scoped members', async () => {
    const owner = await prisma.user.create({
      data: { name: 'Owner', email: `owner-${Date.now()}@example.com`, password: 'pw' },
    })
    const team = await teamService.createTeam(owner, { name: 'Test Team' })

    const teamMember = await prisma.user.create({
      data: { name: 'Team Member', email: `tm-${Date.now()}@example.com`, password: 'pw' },
    })
    await teamService.joinTeam({ teamId: team.id, userId: teamMember.id })

    const projectMember1 = await prisma.user.create({
      data: { name: 'Proj Member 1', email: `pm1-${Date.now()}@example.com`, password: 'pw' },
    })
    const tm1 = await prisma.teamMember.create({
      data: { teamId: team.id, userId: projectMember1.id, scope: 'project', role: 'editor' },
    })

    const projectMember2 = await prisma.user.create({
      data: { name: 'Proj Member 2', email: `pm2-${Date.now()}@example.com`, password: 'pw' },
    })
    const tm2 = await prisma.teamMember.create({
      data: { teamId: team.id, userId: projectMember2.id, scope: 'project', role: 'editor' },
    })

    const project = await prisma.project.create({
      data: { name: 'Shared Project', teamId: team.id },
    })

    await prisma.projectMember.createMany({
      data: [
        { projectId: project.id, teamMemberId: tm1.id, role: 'editor' },
        { projectId: project.id, teamMemberId: tm2.id, role: 'editor' },
      ],
    })

    const projectMember3 = await prisma.user.create({
      data: { name: 'Proj Member 3', email: `pm3-${Date.now()}@example.com`, password: 'pw' },
    })
    await prisma.teamMember.create({
      data: { teamId: team.id, userId: projectMember3.id, scope: 'project', role: 'editor' },
    })

    // Owner (team scope) should see everyone (4 users)
    const ownerView = await teamService.getTeamMembers({ teamId: team.id, userId: owner.id })
    expect(ownerView).toHaveLength(5) // Owner, Team Member, PM1, PM2, PM3

    // PM1 (project scope) should see: Owner, Team Member, PM2 (shares project), but NOT PM3
    const pm1View = await teamService.getTeamMembers({ teamId: team.id, userId: projectMember1.id })
    const pm1ViewIds = pm1View.map((m) => m.id)
    expect(pm1View).toHaveLength(4)
    expect(pm1ViewIds).toContain(owner.id)
    expect(pm1ViewIds).toContain(teamMember.id)
    expect(pm1ViewIds).toContain(projectMember2.id)
    expect(pm1ViewIds).not.toContain(projectMember3.id)

    // Check scopes are returned
    expect(pm1View.find((m) => m.id === owner.id)?.scope).toBe('team')
    expect(pm1View.find((m) => m.id === projectMember2.id)?.scope).toBe('project')
  })

  it('reports whether the effective embedding provider supports the Transcript Agent', async () => {
    const team = await prisma.team.create({
      data: {
        name: 'Embedding settings',
        settings: { embeddingServer: { url: 'http://embedding:9379/v1' } },
      },
    })
    vi.stubEnv('GEMMA_EMBEDDING_OPENAI_BASE_URL', undefined)
    vi.stubEnv('EMBEDDING_PROVIDER', undefined)
    try {
      await expect(teamService.getSettings(team.id)).resolves.toMatchObject({
        localEmbeddingProviderConfigured: true,
        transcriptionAgentManagedByEnv: false,
      })

      vi.stubEnv('EMBEDDING_PROVIDER', 'gemini-embedding-2')
      await expect(teamService.getSettings(team.id)).resolves.toMatchObject({
        localEmbeddingProviderConfigured: false,
      })
    } finally {
      vi.unstubAllEnvs()
    }
  })

  it('requires an explicit embedding server URL to configure the Transcript Agent', async () => {
    const team = await prisma.team.create({ data: { name: 'Embedding setup' } })
    vi.stubEnv('EMBEDDING_PROVIDER', 'gemma-embedding-2-openai')
    vi.stubEnv('GEMMA_EMBEDDING_OPENAI_BASE_URL', undefined)
    try {
      await expect(teamService.getSettings(team.id)).resolves.toMatchObject({
        localEmbeddingProviderConfigured: false,
      })

      vi.stubEnv('GEMMA_EMBEDDING_OPENAI_BASE_URL', 'http://embedding:9379/v1')
      await expect(teamService.getSettings(team.id)).resolves.toMatchObject({
        localEmbeddingProviderConfigured: true,
      })
    } finally {
      vi.unstubAllEnvs()
    }
  })

  it('inherits the legacy setting until each codec is changed independently', async () => {
    const team = await prisma.team.create({
      data: {
        name: 'Legacy',
        settings: {
          transcode: { videoStrategy: 'best_match', hardwareAcceleration: 'auto' },
        },
      },
    })
    expect((await teamService.getSettings(team.id)).transcode).toMatchObject({
      hardwareAcceleration: 'auto',
      h264HardwareAcceleration: 'auto',
      hevcHardwareAcceleration: 'auto',
    })
    await teamService.updateSettings(team.id, 'transcode.hevcHardwareAcceleration', 'off')
    const split = (await teamService.getSettings(team.id)).transcode
    expect(split).not.toHaveProperty('hardwareAcceleration')
    expect(split).toMatchObject({
      h264HardwareAcceleration: 'auto',
      hevcHardwareAcceleration: 'off',
    })
    await teamService.updateSettings(team.id, 'transcode.h264HardwareAcceleration', 'off')
    await expect(
      teamService.updateSettings(team.id, 'transcode.hevcHardwareAcceleration', 'invalid'),
    ).rejects.toThrow()
    expect((await teamService.getSettings(team.id)).transcode).toMatchObject({
      hardwareAcceleration: 'off',
      h264HardwareAcceleration: 'off',
      hevcHardwareAcceleration: 'off',
    })
  })

  it('should get and update settings', async () => {
    const user = await prisma.user.create({
      data: { name: 'Test User', email: `test-${Date.now()}@example.com`, password: 'pw' },
    })
    const team = await teamService.createTeam(user, {
      name: 'Test Team',
    })

    const settings = await teamService.getSettings(team.id)
    expect(settings).toEqual({
      semanticSearchEnabled: false,
      localEmbeddingProviderConfigured: false,
      transcriptionAgentManagedByEnv: false,
      embeddingServer: { url: undefined, isEnvConfigured: false },
      transcode: {
        videoStrategy: 'best_match',
        videoResolutions: ['480p', '720p', '1080p', '1440p', '2160p'],
        hardwareAcceleration: 'off',
        h264HardwareAcceleration: 'off',
        hevcHardwareAcceleration: 'off',
        profile: { quality: 'balanced' },
        videoProxyMode: 'h264',
        reuseOriginalVideo: false,
        threads: 0,
        hlsEnabled: false,
        hlsResolutions: ['480p', '720p', '1080p'],
      },
      turntable: {
        hasPassword: false,
        isEnvConfigured: false,
        url: undefined,
        username: undefined,
      },
      gotenberg: {
        hasPassword: false,
        isEnvConfigured: false,
        url: undefined,
        username: undefined,
      },
      appearance: { hideAgent: false },
      archiveStorage: { enabled: false },
      autoArchive: {
        enabled: false,
        method: 'not_updated',
        days: 30,
        postRestoreGraceDays: 30,
      },
    })

    await teamService.updateSettings(team.id, 'theme', 'dark')

    const newSettings = await teamService.getSettings(team.id)
    expect(newSettings).toEqual({
      theme: 'dark',
      semanticSearchEnabled: false,
      localEmbeddingProviderConfigured: false,
      transcriptionAgentManagedByEnv: false,
      embeddingServer: { url: undefined, isEnvConfigured: false },
      transcode: {
        videoStrategy: 'best_match',
        videoResolutions: ['480p', '720p', '1080p', '1440p', '2160p'],
        hardwareAcceleration: 'off',
        h264HardwareAcceleration: 'off',
        hevcHardwareAcceleration: 'off',
        profile: { quality: 'balanced' },
        videoProxyMode: 'h264',
        reuseOriginalVideo: false,
        threads: 0,
        hlsEnabled: false,
        hlsResolutions: ['480p', '720p', '1080p'],
      },
      turntable: {
        hasPassword: false,
        isEnvConfigured: false,
        url: undefined,
        username: undefined,
      },
      gotenberg: {
        hasPassword: false,
        isEnvConfigured: false,
        url: undefined,
        username: undefined,
      },
      appearance: { hideAgent: false },
      archiveStorage: { enabled: false },
      autoArchive: {
        enabled: false,
        method: 'not_updated',
        days: 30,
        postRestoreGraceDays: 30,
      },
    })

    await teamService.updateSettings(team.id, 'transcode.videoStrategy', 'multi')
    await teamService.updateSettings(team.id, 'transcode.videoResolutions', ['720p', '1080p'])
    await teamService.updateSettings(team.id, 'transcode.hardwareAcceleration', 'auto')
    await teamService.updateSettings(team.id, 'transcode.profile', {
      quality: 'compact',
    })
    await teamService.updateSettings(team.id, 'transcode.reuseOriginalVideo', true)
    await teamService.updateSettings(team.id, 'transcode.videoProxyMode', 'h264_hevc')
    await teamService.updateSettings(team.id, 'transcode.threads', 4)
    await teamService.updateSettings(team.id, 'transcode.hlsEnabled', true)
    await teamService.updateSettings(team.id, 'transcode.hlsResolutions', [
      '720p',
      '1080p',
      '2160p',
    ])
    await teamService.updateSettings(team.id, 'appearance.hideAgent', true)

    const finalSettings = await teamService.getSettings(team.id)
    expect(finalSettings).toEqual({
      theme: 'dark',
      localEmbeddingProviderConfigured: false,
      transcriptionAgentManagedByEnv: false,
      embeddingServer: { url: undefined, isEnvConfigured: false },
      transcode: {
        videoStrategy: 'multi',
        videoResolutions: ['720p', '1080p'],
        hardwareAcceleration: 'auto',
        h264HardwareAcceleration: 'auto',
        hevcHardwareAcceleration: 'auto',
        profile: { quality: 'compact' },
        videoProxyMode: 'h264_hevc',
        reuseOriginalVideo: true,
        threads: 4,
        hlsEnabled: true,
        hlsResolutions: ['720p', '1080p', '2160p'],
      },
      turntable: {
        hasPassword: false,
        isEnvConfigured: false,
        url: undefined,
        username: undefined,
      },
      gotenberg: {
        hasPassword: false,
        isEnvConfigured: false,
        url: undefined,
        username: undefined,
      },
      appearance: { hideAgent: true },
      semanticSearchEnabled: false,
      archiveStorage: { enabled: false },
      autoArchive: {
        enabled: false,
        method: 'not_updated',
        days: 30,
        postRestoreGraceDays: 30,
      },
    })
  })

  describe('hasWritableRoleInAnyTeam', () => {
    it('should return true for user with owner role', async () => {
      const user = await prisma.user.create({
        data: { name: 'Owner User', email: 'hwt-owner@example.com', password: 'pw' },
      })
      const team = await prisma.team.create({
        data: { name: 'Owner Team' },
      })
      await prisma.teamMember.create({
        data: { teamId: team.id, userId: user.id, role: 'owner' },
      })

      const result = await teamService.hasWritableRoleInAnyTeam(user.id)
      expect(result).toBe(true)
    })

    it('should return true for user with editor role', async () => {
      const user = await prisma.user.create({
        data: { name: 'Editor User', email: 'hwt-editor@example.com', password: 'pw' },
      })
      const team = await prisma.team.create({
        data: { name: 'Editor Team' },
      })
      await prisma.teamMember.create({
        data: { teamId: team.id, userId: user.id, role: 'editor' },
      })

      const result = await teamService.hasWritableRoleInAnyTeam(user.id)
      expect(result).toBe(true)
    })

    it('should return false for user with only reviewer role', async () => {
      const user = await prisma.user.create({
        data: { name: 'Reviewer User', email: 'hwt-reviewer@example.com', password: 'pw' },
      })
      const team = await prisma.team.create({
        data: { name: 'Reviewer Team' },
      })
      await prisma.teamMember.create({
        data: { teamId: team.id, userId: user.id, role: 'reviewer' },
      })

      const result = await teamService.hasWritableRoleInAnyTeam(user.id)
      expect(result).toBe(false)
    })

    it('should return false for user with no team membership', async () => {
      const user = await prisma.user.create({
        data: { name: 'No Team User', email: 'hwt-noteam@example.com', password: 'pw' },
      })

      const result = await teamService.hasWritableRoleInAnyTeam(user.id)
      expect(result).toBe(false)
    })
  })

  it('should not leak emailNotification or credentials in getSettings', async () => {
    const team = await prisma.team.create({
      data: {
        name: 'Team With Credentials',
        settings: {
          transcode: {
            videoStrategy: 'best_match',
            hardwareAcceleration: 'off',
            threads: 4,
          },
          appearance: {
            hideAgent: true,
          },
          emailNotification: {
            enabled: true,
            host: 'smtp.secret.com',
            port: 587,
            password: 'super-secret-smtp-password',
            from: 'noreply@secret.com',
          },
        },
      },
    })

    const settings = await teamService.getSettings(team.id)

    expect(settings).toBeDefined()
    expect(settings.transcode?.threads).toBe(4)
    expect(settings.appearance?.hideAgent).toBe(true)
    expect((settings as Record<string, unknown>).emailNotification).toBeUndefined()
  })

  it('should report semanticSearchEnabled false when ENABLE_EMBEDDING_AGENT is false even if agent is enabled in db', async () => {
    const owner = await prisma.user.create({
      data: { name: 'Owner', email: 'owner-emb-false@example.com', password: 'pw' },
    })
    const team = await teamService.createTeam(owner, { name: 'Emb False Team' })

    const bot = await prisma.user.create({
      data: { name: 'Bot', email: 'bot-emb-false@example.com', password: 'pw', type: 'agent' },
    })
    await prisma.agent.create({
      data: {
        id: bot.id,
        teamId: team.id,
        type: 'embedding',
        enabled: true,
        config: { provider: '', model: '' },
      },
    })

    process.env.ENABLE_EMBEDDING_AGENT = 'false'
    try {
      const settings = await teamService.getSettings(team.id)
      expect(settings.semanticSearchEnabled).toBe(false)
    } finally {
      delete process.env.ENABLE_EMBEDDING_AGENT
    }
  })

  it('rejects enabling auto-archive when archive storage is not configured', async () => {
    delete process.env.ARCHIVE_STORAGE_BACKEND
    const owner = await prisma.user.create({
      data: { name: 'Owner AA', email: 'owner-aa@example.com', password: 'pw' },
    })
    const team = await teamService.createTeam(owner, { name: 'AA Team' })

    await expect(
      teamService.updateSettings(team.id, 'autoArchive', {
        enabled: true,
        method: 'not_updated',
        days: 30,
        postRestoreGraceDays: 30,
      }),
    ).rejects.toThrow('Cannot enable auto archive when archive storage is not configured')

    await expect(teamService.updateSettings(team.id, 'autoArchive.enabled', true)).rejects.toThrow(
      'Cannot enable auto archive when archive storage is not configured',
    )
  })

  it('allows updating auto-archive settings when archive storage is configured', async () => {
    const saved = { ...process.env }
    process.env.ARCHIVE_STORAGE_BACKEND = 'local'
    process.env.ARCHIVE_LOCAL_ROOT = '/tmp/shumai-archive-test-team'

    try {
      const owner = await prisma.user.create({
        data: { name: 'Owner AA 2', email: 'owner-aa2@example.com', password: 'pw' },
      })
      const team = await teamService.createTeam(owner, { name: 'AA Team 2' })

      await teamService.updateSettings(team.id, 'autoArchive', {
        enabled: true,
        method: 'after_created',
        days: 45,
        postRestoreGraceDays: 15,
      })

      const settings = await teamService.getSettings(team.id)
      expect(settings.autoArchive).toEqual({
        enabled: true,
        method: 'after_created',
        days: 45,
        postRestoreGraceDays: 15,
      })
      expect(settings.archiveStorage).toEqual({
        enabled: true,
        backend: 'local',
        localRoot: path.resolve('/tmp/shumai-archive-test-team'),
      })

      // Non-admin call should mask backend/root details
      const readerSettings = await teamService.getSettings(team.id, { isAdmin: false })
      expect(readerSettings.archiveStorage).toEqual({
        enabled: true,
      })
    } finally {
      process.env = saved
    }
  })
})
