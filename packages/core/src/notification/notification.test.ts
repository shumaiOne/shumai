import { describe, expect, it } from 'vitest'
import { prisma } from '@shumai/db'
import { setupTestDbHooks } from '@shumai/db/test'
import { NotificationType } from '@shumai/db'
import { notificationService } from './notification'
import { userMetadataService } from '@shumai/core/src/user-metadata/user-metadata'

describe('NotificationService', () => {
  setupTestDbHooks()

  it('Create basic notification', async () => {
    const tm = await prisma.team.create({ data: { name: 'Team 1' } })
    const u1 = await prisma.user.create({
      data: { name: 'u1', email: `u1-${Date.now()}@example.com`, password: 'p' },
    })
    const p = await prisma.project.create({ data: { name: 'Project 1', teamId: tm.id } })

    const svc = notificationService

    await svc['createAsync']({
      type: NotificationType.comment_created,
      teamId: tm.id,
      projectId: p.id,
      creatorId: u1.id,
    })

    const count = await prisma.notification.count()
    expect(count).toBe(1)

    const n = await prisma.notification.findFirst()
    expect(n?.type).toBe(NotificationType.comment_created)
    expect(n?.teamId).toBe(tm.id)
    expect(n?.projectId).toBe(p.id)
    expect(n?.creatorId).toBe(u1.id)
  })

  it('Create mention notification', async () => {
    const tm = await prisma.team.create({ data: { name: 'Team 1' } })
    const u1 = await prisma.user.create({
      data: { name: 'u1', email: 'u1-mention@example.com', password: 'p' },
    })
    const u2 = await prisma.user.create({
      data: { name: 'u2', email: 'u2-mention@example.com', password: 'p' },
    })
    const p = await prisma.project.create({ data: { name: 'Project 1', teamId: tm.id } })

    const svc = notificationService
    const msg = `Hello <@${u2.id}>`

    await svc['createAsync']({
      type: NotificationType.comment_created,
      teamId: tm.id,
      projectId: p.id,
      creatorId: u1.id,
      commentMessage: msg,
    })

    const count = await prisma.notification.count()
    expect(count).toBe(2) // 1 comment, 1 mention

    const mentions = await prisma.notification.findMany({
      where: { type: NotificationType.mention },
    })
    expect(mentions).toHaveLength(1)
    expect(mentions[0].userId).toBe(u2.id)
  })

  it('Disabled project notification', async () => {
    const tm = await prisma.team.create({ data: { name: 'Team 1' } })
    const u1 = await prisma.user.create({
      data: { name: 'u1', email: 'u1-disabled@example.com', password: 'p' },
    })
    const p2 = await prisma.project.create({
      data: { name: 'Project 2', teamId: tm.id, enableNotification: false },
    })

    const svc = notificationService

    await svc['createAsync']({
      type: NotificationType.comment_created,
      teamId: tm.id,
      projectId: p2.id,
      creatorId: u1.id,
    })

    const count = await prisma.notification.count({ where: { projectId: p2.id } })
    expect(count).toBe(0)
  })

  it('List all and Mark Read', async () => {
    const tm = await prisma.team.create({ data: { name: 'Team 1' } })
    const u1 = await prisma.user.create({
      data: { name: 'u1', email: 'u1-list@example.com', password: 'p' },
    })
    const member = await prisma.teamMember.create({
      data: { teamId: tm.id, userId: u1.id, role: 'owner' },
    })

    // Create notifications directly
    // Using string IDs that are sorted correctly
    const n1 = await prisma.notification.create({
      data: {
        id: '001',
        teamId: tm.id,
        type: NotificationType.comment_created,
        createdAt: new Date(Date.now() - 3000),
      },
    })
    const n2 = await prisma.notification.create({
      data: {
        id: '002',
        teamId: tm.id,
        type: NotificationType.reply_created,
        createdAt: new Date(Date.now() - 2000),
      },
    })
    const n3 = await prisma.notification.create({
      data: {
        id: '003',
        teamId: tm.id,
        type: NotificationType.mention,
        userId: u1.id,
        createdAt: new Date(Date.now() - 1000),
      },
    })

    const svc = notificationService

    // List all
    const resAll = await svc.list(tm.id, u1.id, {})
    expect(resAll.data).toHaveLength(3)
    // Ordered by desc createdAt
    expect(resAll.data[0].id).toBe(n3.id)
    expect(resAll.data[1].id).toBe(n2.id)
    expect(resAll.data[2].id).toBe(n1.id)
    expect(resAll.data[0].isRead).toBe(false)

    // Mark Read
    await svc.markRead(tm.id, u1.id, n2.id)

    const m = await prisma.teamMember.findUnique({
      where: { id: member.id },
      include: { lastReadNotification: true },
    })
    expect(m?.lastReadNotification?.id).toBe(n2.id)

    // List again
    const resRead = await svc.list(tm.id, u1.id, {})
    expect(resRead.data[0].isRead).toBe(false) // n3
    expect(resRead.data[1].isRead).toBe(true) // n2
    expect(resRead.data[2].isRead).toBe(true) // n1 (read because n2 is newer)
  })

  it('List Unread Only', async () => {
    const tm = await prisma.team.create({ data: { name: 'Team 1' } })
    const u1 = await prisma.user.create({
      data: { name: 'u1', email: `u1-${Date.now()}@example.com`, password: 'p' },
    })
    await prisma.teamMember.create({
      data: { teamId: tm.id, userId: u1.id, role: 'owner' },
    })

    await prisma.notification.create({
      data: {
        id: '001',
        teamId: tm.id,
        type: NotificationType.comment_created,
        createdAt: new Date(Date.now() - 3000),
      },
    })
    const n2 = await prisma.notification.create({
      data: {
        id: '002',
        teamId: tm.id,
        type: NotificationType.reply_created,
        createdAt: new Date(Date.now() - 2000),
      },
    })
    const n3 = await prisma.notification.create({
      data: {
        id: '003',
        teamId: tm.id,
        type: NotificationType.mention,
        userId: u1.id,
        createdAt: new Date(Date.now() - 1000),
      },
    })

    const svc = notificationService
    await svc.markRead(tm.id, u1.id, n2.id)

    const resUnread = await svc.list(tm.id, u1.id, { unreadOnly: true })
    expect(resUnread.data).toHaveLength(1)
    expect(resUnread.data[0].id).toBe(n3.id)
  })

  it('Filter Self Notifications', async () => {
    const tm = await prisma.team.create({ data: { name: 'Team 1' } })
    const u1 = await prisma.user.create({
      data: { name: 'u1', email: `u1-${Date.now()}@example.com`, password: 'p' },
    })
    await prisma.teamMember.create({
      data: { teamId: tm.id, userId: u1.id, role: 'owner' },
    })

    const nSelf = await prisma.notification.create({
      data: { id: '004', teamId: tm.id, type: NotificationType.comment_created, creatorId: u1.id },
    })

    const svc = notificationService
    const res = await svc.list(tm.id, u1.id, {})

    const containsSelf = res.data.some((n) => n.id === nSelf.id)
    expect(containsSelf).toBe(false)
  })

  it('Project Member scoping', async () => {
    const tm = await prisma.team.create({ data: { name: 'Team 1' } })
    const p1 = await prisma.project.create({ data: { name: 'p1', teamId: tm.id } })
    const p2 = await prisma.project.create({ data: { name: 'p2', teamId: tm.id } })
    const u1 = await prisma.user.create({
      data: { name: 'u1', email: `u1-${Date.now()}@example.com`, password: 'p' },
    })

    const member = await prisma.teamMember.create({
      data: { teamId: tm.id, userId: u1.id, role: 'reviewer', scope: 'project' },
    })

    await prisma.projectMember.create({
      data: { projectId: p1.id, teamMemberId: member.id, role: 'editor' },
    })

    await prisma.notification.create({
      data: { id: '001', teamId: tm.id, projectId: p1.id, type: NotificationType.comment_created },
    })
    await prisma.notification.create({
      data: { id: '002', teamId: tm.id, projectId: p2.id, type: NotificationType.comment_created },
    })
    await prisma.notification.create({
      data: { id: '003', teamId: tm.id, type: NotificationType.mention, userId: u1.id },
    })

    const svc = notificationService
    const res = await svc.list(tm.id, u1.id, {})

    // Should see p1 and the targeted mention, but not p2
    expect(res.data).toHaveLength(2)
    const p2Notification = res.data.find((n) => n.id === '002')
    expect(p2Notification).toBeUndefined()
  })

  it('Respects user metadata notification settings', async () => {
    const tm = await prisma.team.create({ data: { name: 'Team 1' } })
    const u1 = await prisma.user.create({
      data: { name: 'u1', email: `u1-${Date.now()}@example.com`, password: 'p' },
    })
    const u2 = await prisma.user.create({
      data: { name: 'u2', email: `u2-${Date.now()}@example.com`, password: 'p' },
    })
    await prisma.teamMember.create({
      data: { teamId: tm.id, userId: u1.id, role: 'owner' },
    })

    // Create comments, replies, mentions, uploads, etc.
    const commentNotif = await prisma.notification.create({
      data: { id: '001', teamId: tm.id, type: NotificationType.comment_created },
    })
    const replyNotif = await prisma.notification.create({
      data: { id: '002', teamId: tm.id, type: NotificationType.reply_created, userId: u1.id },
    })
    const uploadNotifOther = await prisma.notification.create({
      data: {
        id: '003',
        teamId: tm.id,
        type: NotificationType.successful_file_uploaded,
        creatorId: u2.id,
      },
    })
    const uploadNotifSelf = await prisma.notification.create({
      data: {
        id: '004',
        teamId: tm.id,
        type: NotificationType.successful_file_uploaded,
        creatorId: u1.id,
      },
    })

    const svc = notificationService

    // Default settings: comments=true, replies=true, mentions=true, yourUploads=false, otherUploads=true
    const resDefault = await svc.list(tm.id, u1.id, {})
    expect(resDefault.data.some((n) => n.id === commentNotif.id)).toBe(true)
    expect(resDefault.data.some((n) => n.id === replyNotif.id)).toBe(true)
    expect(resDefault.data.some((n) => n.id === uploadNotifOther.id)).toBe(true)
    expect(resDefault.data.some((n) => n.id === uploadNotifSelf.id)).toBe(false) // yourUploads is false by default

    // Disable comments and replies, but enable yourUploads
    await userMetadataService.upsertMetadata(u1.id, tm.id, 'notification_settings', {
      comments: false,
      replies: false,
      mentions: true,
      yourUploads: true,
      otherUploads: false,
      statusUpdates: true,
    })

    const resCustom = await svc.list(tm.id, u1.id, {})
    expect(resCustom.data.some((n) => n.id === commentNotif.id)).toBe(false)
    expect(resCustom.data.some((n) => n.id === replyNotif.id)).toBe(false)
    expect(resCustom.data.some((n) => n.id === uploadNotifOther.id)).toBe(false) // otherUploads is now false
    expect(resCustom.data.some((n) => n.id === uploadNotifSelf.id)).toBe(true) // yourUploads is now true
  })

  it('getUnreadCount retrieves correct count of unread notifications', async () => {
    const tm = await prisma.team.create({ data: { name: 'Team 2' } })
    const u1 = await prisma.user.create({
      data: { name: 'u3', email: `u3-${Date.now()}@example.com`, password: 'p' },
    })
    const u2 = await prisma.user.create({
      data: { name: 'u4', email: `u4-${Date.now()}@example.com`, password: 'p' },
    })
    const member = await prisma.teamMember.create({
      data: { teamId: tm.id, userId: u1.id, role: 'owner' },
    })

    // No notifications initially
    let count = await notificationService.getUnreadCount(tm.id, u1.id)
    expect(count).toBe(0)

    // Create unread notifications from other user
    const n1 = await prisma.notification.create({
      data: { id: '101', teamId: tm.id, type: NotificationType.comment_created, creatorId: u2.id },
    })
    const n2 = await prisma.notification.create({
      data: {
        id: '102',
        teamId: tm.id,
        type: NotificationType.reply_created,
        userId: u1.id,
        creatorId: u2.id,
      },
    })

    count = await notificationService.getUnreadCount(tm.id, u1.id)
    expect(count).toBe(2)

    // Mark up to n1 as read
    await prisma.teamMember.update({
      where: { id: member.id },
      data: { lastReadNotificationId: n1.id },
    })

    count = await notificationService.getUnreadCount(tm.id, u1.id)
    expect(count).toBe(1) // n2 is still unread

    // Mark all as read (up to n2)
    await prisma.teamMember.update({
      where: { id: member.id },
      data: { lastReadNotificationId: n2.id },
    })

    count = await notificationService.getUnreadCount(tm.id, u1.id)
    expect(count).toBe(0)
  })

  it('toNotificationInfo maps video sprite and poster urls', async () => {
    const tm = await prisma.team.create({ data: { name: 'Team 1' } })

    const asset = await prisma.asset.create({
      data: {
        name: 'test-video.mp4',
        type: 'file',
        mediaType: 'video/mp4',
        status: 'processed',
        media: {
          duration: 10,
          filesize: 1024,
          fps: 24,
          frames: 240,
          videoPreview: { width: 640, height: 360 },
          videoTranscodes: [],
          imageTranscodes: [],
          sprite: { key: 'sprites/test-video.jpg', tileX: 10, tileY: 10, frames: 100 },
          poster: { key: 'posters/test-video.jpg' },
          thumbnail: {
            key: 'thumbnails/test-video.jpg',
            width: 120,
            height: 90,
            format: 'jpg',
            quality: 80,
          },
          metadata: {
            originalWidth: 1280,
            originalHeight: 720,
            duration: 10,
            bitRate: 1000,
            frameRate: 24,
            totalFrames: 240,
            startTimecode: '00:00:00:00',
            hasAudio: false,
            format: {},
          },
          finishedAt: new Date().toISOString(),
          mimeType: 'video/mp4',
          original: null,
        },
      },
    })

    const n = await prisma.notification.create({
      data: {
        teamId: tm.id,
        type: NotificationType.comment_created,
        assetId: asset.id,
      },
    })

    const svc = notificationService
    const info = await svc['toNotificationInfo'](
      await prisma.notification.findUniqueOrThrow({
        where: { id: n.id },
        include: {
          creator: true,
          team: true,
          project: true,
          asset: true,
          user: true,
          kanbanTask: { include: { project: { select: { id: true, name: true } } } },
        },
      }),
      null,
    )

    expect(info.asset?.preview).toBeDefined()
    expect(info.asset?.thumbnailUrl).toBeDefined()
    expect(info.asset?.thumbnailUrl).toContain('posters/test-video.jpg')
    expect(info.asset?.originalWidth).toBe(1280)
    expect(info.asset?.originalHeight).toBe(720)
  })

  it('notifyKanbanTaskEvent broadcasts to stakeholders excluding actor and parses mentions', async () => {
    const tm = await prisma.team.create({ data: { name: 'Team Kanban' } })
    const u1 = await prisma.user.create({
      data: { name: 'Actor', email: `actor-${Date.now()}@example.com`, password: 'p' },
    })
    const u2 = await prisma.user.create({
      data: { name: 'Assignee', email: `assignee-${Date.now()}@example.com`, password: 'p' },
    })
    const u3 = await prisma.user.create({
      data: { name: 'Mentioned', email: `mentioned-${Date.now()}@example.com`, password: 'p' },
    })
    const task = await prisma.kanbanTask.create({
      data: {
        teamId: tm.id,
        creatorId: u1.id,
        title: 'Important task',
      },
    })

    const svc = notificationService
    await svc.notifyKanbanTaskEvent({
      type: NotificationType.kanban_task_comment_created,
      teamId: tm.id,
      creatorId: u1.id,
      kanbanTaskId: task.id,
      stakeholderIds: [u1.id, u2.id],
      commentMessage: `Hey <@${u3.id}> please check this`,
    })

    const notifications = await prisma.notification.findMany({
      where: { kanbanTaskId: task.id },
      orderBy: { id: 'asc' },
    })

    // u1 is actor, should not get notification.
    // u2 is stakeholder, gets kanban_task_comment_created.
    // u3 is mentioned, gets mention.
    expect(notifications).toHaveLength(2)

    const commentNotif = notifications.find(
      (n) => n.type === NotificationType.kanban_task_comment_created,
    )
    expect(commentNotif?.userId).toBe(u2.id)

    const mentionNotif = notifications.find((n) => n.type === NotificationType.mention)
    expect(mentionNotif?.userId).toBe(u3.id)
  })

  it('keeps new project mentions unread for team members without explicit project membership', async () => {
    const team = await prisma.team.create({ data: { name: 'Team' } })
    const user = await prisma.user.create({ data: { name: 'Member', email: 'member@example.com' } })
    await prisma.teamMember.create({
      data: { teamId: team.id, userId: user.id, role: 'reviewer', scope: 'team' },
    })
    const project = await prisma.project.create({ data: { name: 'Project', teamId: team.id } })
    const task = await prisma.kanbanTask.create({
      data: { teamId: team.id, projectId: project.id, title: 'Project task', creatorId: user.id },
    })
    const mention = () =>
      prisma.notification.create({
        data: {
          teamId: team.id,
          userId: user.id,
          projectId: project.id,
          kanbanTaskId: task.id,
          type: NotificationType.mention,
        },
      })
    const first = await mention()
    await notificationService.markRead(team.id, user.id, first.id)
    const next = await mention()
    expect(await notificationService.getUnreadCount(team.id, user.id)).toBe(1)
    const unread = await notificationService.list(team.id, user.id, { unreadOnly: true })
    expect(unread.data.map((n) => n.id)).toEqual([next.id])
  })

  it('checks current task access for targeted notifications after a scope change', async () => {
    const team = await prisma.team.create({ data: { name: 'Team' } })
    const user = await prisma.user.create({ data: { name: 'Client', email: 'client@example.com' } })
    const member = await prisma.teamMember.create({
      data: { teamId: team.id, userId: user.id, role: 'reviewer', scope: 'project' },
    })
    const project = await prisma.project.create({ data: { name: 'Private', teamId: team.id } })
    const task = await prisma.kanbanTask.create({
      data: { title: 'Task', teamId: team.id, creatorId: user.id },
    })
    await prisma.notification.create({
      data: {
        teamId: team.id,
        userId: user.id,
        kanbanTaskId: task.id,
        type: NotificationType.mention,
      },
    })
    const count = () => notificationService.getUnreadCount(team.id, user.id)
    expect(await count()).toBe(1)
    await prisma.kanbanTask.update({ where: { id: task.id }, data: { projectId: project.id } })
    expect(await count()).toBe(0)
    expect((await notificationService.list(team.id, user.id, {})).data).toEqual([])
    await prisma.projectMember.create({
      data: { teamMemberId: member.id, projectId: project.id, role: 'reviewer' },
    })
    expect(await count()).toBe(1)
    const visible = await notificationService.list(team.id, user.id, {})
    expect(visible.data[0]?.project).toEqual({ id: project.id, name: project.name })
  })

  it('filters kanban notifications based on user preferences', async () => {
    const tm = await prisma.team.create({ data: { name: 'Team Settings' } })
    const u1 = await prisma.user.create({
      data: { name: 'U1', email: `u1-set-${Date.now()}@example.com`, password: 'p' },
    })
    await prisma.teamMember.create({
      data: { teamId: tm.id, userId: u1.id, role: 'owner' },
    })
    const task = await prisma.kanbanTask.create({
      data: { teamId: tm.id, creatorId: u1.id, title: 'Task' },
    })

    await prisma.notification.create({
      data: {
        teamId: tm.id,
        type: NotificationType.kanban_task_created,
        userId: u1.id,
        kanbanTaskId: task.id,
      },
    })
    await prisma.notification.create({
      data: {
        teamId: tm.id,
        type: NotificationType.kanban_task_comment_created,
        userId: u1.id,
        kanbanTaskId: task.id,
      },
    })

    const svc = notificationService
    // By default both are enabled
    const listDefault = await svc.list(tm.id, u1.id, {})
    expect(listDefault.data).toHaveLength(2)

    // Disable kanbanTasks
    await userMetadataService.upsertMetadata(u1.id, tm.id, 'notification_settings', {
      comments: true,
      replies: true,
      mentions: true,
      yourUploads: false,
      otherUploads: true,
      statusUpdates: true,
      kanbanTasks: false,
      kanbanComments: true,
    })

    const listWithoutTasks = await svc.list(tm.id, u1.id, {})
    expect(listWithoutTasks.data).toHaveLength(1)
    expect(listWithoutTasks.data[0].type).toBe(NotificationType.kanban_task_comment_created)
  })
})
