import { prisma, type User, type Team, type Project } from '@shumai/db'
import { setupTestDbHooks } from '@shumai/db/test'
import { inviteService } from '@shumai/core/src/invite/invite'
import { beforeEach, describe, expect, it } from 'vitest'

describe('Invite Service', () => {
  setupTestDbHooks()

  let admin: User

  let team: Team

  let project: Project

  beforeEach(async () => {
    admin = await prisma.user.create({
      data: { name: 'admin', email: 'admin-invite@example.com', password: 'pass' },
    })

    team = await prisma.team.create({
      data: { name: 'Team A' },
    })

    await prisma.teamMember.create({
      data: {
        teamId: team.id,
        userId: admin.id,
        role: 'owner',
        scope: 'team',
      },
    })

    project = await prisma.project.create({
      data: { name: 'Project A', teamId: team.id },
    })
  })

  it.each(['team', 'project'])(
    'rejects a %s invite without a role before claiming it',
    async (scope) => {
      const invite = await prisma.invite.create({
        data: {
          code: 'missing-role',
          teamId: team.id,
          inviterId: admin.id,
          projectId: scope === 'project' ? project.id : null,
          role: null,
        },
      })
      const user = await prisma.user.create({
        data: { email: 'missing-role@example.com', name: 'New user' },
      })
      expect(await inviteService.validateInvite(invite.code)).toBe(false)
      await expect(inviteService.consumeInvite(invite.code, user.id)).rejects.toThrow(
        'missing role',
      )
      expect(await prisma.invite.findUniqueOrThrow({ where: { id: invite.id } })).toMatchObject({
        used: false,
      })
      expect(await prisma.teamMember.count({ where: { userId: user.id } })).toBe(0)
    },
  )

  it('handles Team Invite', async () => {
    const inv = await inviteService.createTeamInvite({
      teamId: team.id,
      role: 'editor',
      inviterId: admin.id,
    })

    expect(inv.code).toBeDefined()
    expect(inv.teamId).toBe(team.id)

    const newUser = await prisma.user.create({
      data: { name: 'user1', email: 'user1-invite@example.com', password: 'password' },
    })

    await inviteService.consumeInvite(inv.code, newUser.id)

    const tm = await prisma.teamMember.findUnique({
      where: {
        teamIdUserId: { teamId: team.id, userId: newUser.id },
      },
    })

    expect(tm).toBeDefined()
    expect(tm?.role).toBe('editor')
    expect(tm?.scope).toBe('team')

    const dbInv = await prisma.invite.findUnique({ where: { code: inv.code } })
    expect(dbInv?.used).toBe(true)

    await expect(inviteService.consumeInvite(inv.code, newUser.id)).rejects.toThrow(
      'invite code already used',
    )
  })

  it('handles Project Invite', async () => {
    const inv = await inviteService.createProjectInvite({
      projectId: project.id,
      role: 'editor',
      inviterId: admin.id,
    })

    expect(inv.code).toBeDefined()
    expect(inv.projectId).toBe(project.id)

    const newUser = await prisma.user.create({
      data: { name: 'user2', email: 'user2-invite@example.com', password: 'password' },
    })

    await inviteService.consumeInvite(inv.code, newUser.id)

    const tm = await prisma.teamMember.findUnique({
      where: {
        teamIdUserId: { teamId: team.id, userId: newUser.id },
      },
      include: { projectMembers: true },
    })

    expect(tm).toBeDefined()
    expect(tm?.role).toBe('reviewer')
    expect(tm?.scope).toBe('project')
    expect(tm?.projectMembers.length).toBe(1)
    expect(tm?.projectMembers[0].projectId).toBe(project.id)
    expect(tm?.projectMembers[0].role).toBe('editor')

    const dbInv = await prisma.invite.findUnique({ where: { code: inv.code } })
    expect(dbInv?.used).toBe(true)
  })

  it('handles Upgrade Scope', async () => {
    const user3 = await prisma.user.create({
      data: { name: 'user3', email: 'user3-invite@example.com', password: 'pass' },
    })

    const tm = await prisma.teamMember.create({
      data: {
        teamId: team.id,
        userId: user3.id,
        role: 'reviewer',
        scope: 'project',
      },
    })

    await prisma.projectMember.create({
      data: {
        projectId: project.id,
        teamMemberId: tm.id,
        role: 'editor',
      },
    })

    const inv = await inviteService.createTeamInvite({
      teamId: team.id,
      role: 'editor',
      inviterId: admin.id,
    })

    await inviteService.consumeInvite(inv.code, user3.id)

    const updatedTm = await prisma.teamMember.findUnique({
      where: { id: tm.id },
    })

    expect(updatedTm?.scope).toBe('team')
    expect(updatedTm?.role).toBe('editor')
  })

  it('atomically claims invite and rejects concurrent redemptions', async () => {
    const inv = await inviteService.createTeamInvite({
      teamId: team.id,
      role: 'editor',
      inviterId: admin.id,
    })

    const userA = await prisma.user.create({
      data: { name: 'userA', email: 'userA-invite@example.com', password: 'pass' },
    })
    const userB = await prisma.user.create({
      data: { name: 'userB', email: 'userB-invite@example.com', password: 'pass' },
    })

    const results = await Promise.allSettled([
      inviteService.consumeInvite(inv.code, userA.id),
      inviteService.consumeInvite(inv.code, userB.id),
    ])

    const fulfilled = results.filter((r) => r.status === 'fulfilled')
    const rejected = results.filter((r) => r.status === 'rejected')

    expect(fulfilled.length).toBe(1)
    expect(rejected.length).toBe(1)
    if (rejected[0].status === 'rejected') {
      expect(rejected[0].reason.message).toContain('invite code already used')
    }
  })
})
