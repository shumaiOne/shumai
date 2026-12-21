import { apiCreateProject, uniqueProjectName } from '../../helpers/project'
import type { Page } from '@playwright/test'
import { expect, test } from '../../fixtures'

async function setKeyboardViewport(
  page: Page,
  bounds?: { height: number; offsetTop: number },
  event: 'resize' | 'scroll' = 'resize',
) {
  await page.evaluate(
    ({ bounds, event }) => {
      const viewport = window.visualViewport!
      if (bounds) {
        Object.defineProperty(viewport, 'height', { configurable: true, value: bounds.height })
        Object.defineProperty(viewport, 'offsetTop', {
          configurable: true,
          value: bounds.offsetTop,
        })
      } else {
        Reflect.deleteProperty(viewport, 'height')
        Reflect.deleteProperty(viewport, 'offsetTop')
      }
      viewport.dispatchEvent(new Event(event))
    },
    { bounds, event },
  )
}

test('phone task editor preserves edits and comment drafts across tabs', async ({ owner }) => {
  const { page, context, teamId } = owner
  const title = 'Review the mobile layout'
  const updatedTitle = `${title} on a phone`
  const taskUrl = `/api/teams/${teamId}/kanban/tasks`
  const response = await context.request.post(taskUrl, { data: { title } })
  await expect(response).toBeOK()
  const { id } = (await response.json()) as { id: string }

  await page.setViewportSize({ width: 390, height: 640 })
  await page.goto(`/teams/${teamId}/kanban`)
  const card = page.getByRole('button', { name: title, exact: true })
  await card.press('Enter')

  const editor = page.getByRole('dialog', { name: new RegExp(title) })
  const details = editor.getByRole('tab', { name: 'Details' })
  const comments = editor.getByRole('tab', { name: 'Comments' })
  const activity = editor.getByRole('tab', { name: 'Activity' })
  const titleInput = editor.getByRole('textbox', { name: 'Task Title' })
  const description = editor.getByRole('textbox', { name: 'Description' })
  const composer = editor.getByRole('tabpanel', { name: 'Comments' }).getByRole('textbox')

  await expect(details).toHaveAttribute('aria-selected', 'true')
  await expect(editor.getByRole('button', { name: 'Close' })).toBeFocused()
  await expect
    .poll(async () => {
      const bounds = await editor.boundingBox()
      return bounds && bounds.width === 390 && Math.round(bounds.y + bounds.height) === 640
    })
    .toBe(true)
  await expect(composer).toBeHidden()

  const updatedDescription = 'Keep the composer visible on a phone.'
  const saved = page.waitForResponse(
    (result) => result.url().endsWith(`${taskUrl}/${id}`) && result.request().method() === 'PATCH',
  )
  await titleInput.fill(updatedTitle)
  await description.fill(updatedDescription)
  await comments.click()
  await expect(description).toBeHidden()
  const update = await saved
  expect(update.ok()).toBe(true)
  expect(update.request().postDataJSON()).toEqual({
    title: updatedTitle,
    description: updatedDescription,
  })

  const firstLine = 'The mobile layout is ready for review.'
  const draft = [firstLine, ...Array<string>(10).fill('More notes for the reviewer.')].join('\n')
  await composer.fill(draft)
  await activity.click()
  await expect(editor.getByRole('tabpanel', { name: 'Activity' })).toContainText('Created task')
  await expect(composer).toBeHidden()
  await details.click()
  await expect(titleInput).toHaveValue(updatedTitle)
  await expect(description).toHaveValue(updatedDescription)
  await comments.click()
  await expect(composer).toHaveValue(draft)

  // Emulate the visible area left by a phone keyboard without resizing the layout viewport.
  await composer.focus()
  await setKeyboardViewport(page, { height: 215, offsetTop: 10 })
  const send = editor.getByRole('button', { name: 'Send comment' })
  await expect
    .poll(() =>
      send.evaluate((button) => {
        const bounds = button.getBoundingClientRect()
        const hit = document.elementFromPoint(
          bounds.x + bounds.width / 2,
          bounds.y + bounds.height / 2,
        )
        return bounds.top >= 10 && bounds.bottom <= 225 && button.contains(hit)
      }),
    )
    .toBe(true)
  await send.click()
  await setKeyboardViewport(page)
  await expect(editor.getByText(firstLine, { exact: false })).toBeVisible()

  await editor.getByRole('button', { name: 'Close' }).click()
  await expect(editor).toBeHidden()
  const updatedCard = page.getByRole('button', { name: updatedTitle, exact: true })
  await expect(updatedCard).toBeFocused()
  await updatedCard.press('Enter')
  await expect(details).toHaveAttribute('aria-selected', 'true')
  await page.keyboard.press('Escape')
  await expect(editor).toBeHidden()

  await page.setViewportSize({ width: 1280, height: 800 })
  await updatedCard.click()
  await expect(editor.getByRole('tab', { name: 'Comments' })).toHaveAttribute(
    'aria-selected',
    'true',
  )
  await expect(details).toHaveCount(0)
  await expect(description).toHaveValue(updatedDescription)
  await expect(editor.getByText(firstLine, { exact: false })).toBeVisible()
})

test('a long task description stays editable above the phone keyboard', async ({ owner }) => {
  const { page, context, teamId } = owner
  const title = 'Review the task description on a phone'
  const descriptionText = Array<string>(15).fill('Notes from the design review.').join('\n')
  const response = await context.request.post(`/api/teams/${teamId}/kanban/tasks`, {
    data: { title, description: descriptionText },
  })
  await expect(response).toBeOK()
  const { id } = (await response.json()) as { id: string }

  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto(`/teams/${teamId}/kanban`)
  await page.getByRole('button', { name: title, exact: true }).click()

  const editor = page.getByRole('dialog', { name: title })
  const description = editor.getByRole('textbox', { name: 'Description' })
  await description.evaluate((element) => element.focus({ preventScroll: true }))

  for (const [keyboardViewport, event] of [
    [{ height: 288, offsetTop: 84 }, 'resize'],
    [{ height: 288, offsetTop: 122 }, 'scroll'],
    [{ height: 150, offsetTop: 104 }, 'resize'],
  ] as const) {
    await setKeyboardViewport(page, keyboardViewport, event)
    await expect(async () => {
      const sheet = await editor.boundingBox()
      expect(sheet?.y).toBeCloseTo(keyboardViewport.offsetTop, 0)
      expect(sheet?.height).toBeCloseTo(keyboardViewport.height, 0)

      const { topSpace, bottomSpace, textOverflow } = await description.evaluate(
        (field, { height, offsetTop }) => {
          const bounds = field.getBoundingClientRect()
          const scrollArea = field.closest('[data-slot="scroll-area-viewport"]')!
          const scrollBounds = scrollArea.getBoundingClientRect()
          return {
            topSpace: bounds.top - Math.max(offsetTop, scrollBounds.top),
            bottomSpace: Math.min(offsetTop + height, scrollBounds.bottom) - bounds.bottom,
            textOverflow: field.scrollHeight - field.clientHeight,
          }
        },
        keyboardViewport,
      )
      expect(topSpace).toBeGreaterThanOrEqual(-1)
      expect(bottomSpace).toBeGreaterThanOrEqual(-1)
      expect(textOverflow).toBeGreaterThan(0)
    }).toPass({ timeout: 5000 })
  }
  await expect(description).toBeFocused()
  await expect(editor.getByRole('tab', { name: 'Details' })).toBeVisible()

  // Some browser configurations resize both viewports when the keyboard opens.
  await setKeyboardViewport(page)
  await page.setViewportSize({ width: 390, height: 340 })
  await expect(async () => {
    const sheet = await editor.boundingBox()
    expect(sheet?.y).toBeCloseTo(0, 0)
    expect(sheet?.height).toBeCloseTo(340, 0)
  }).toPass({ timeout: 5000 })

  const saved = page.waitForResponse(
    (result) =>
      result.url().endsWith(`/api/teams/${teamId}/kanban/tasks/${id}`) &&
      result.request().method() === 'PATCH',
  )
  await description.press('End')
  await page.keyboard.insertText(' Updated on mobile.')
  expect((await saved).ok()).toBe(true)
  await expect(description).toBeFocused()
  await expect(description).toHaveValue(new RegExp('Updated on mobile\\.'))

  await page.setViewportSize({ width: 667, height: 375 })
  await description.blur()
  await expect(async () => {
    const sheet = await editor.boundingBox()
    expect(sheet?.y).toBeGreaterThanOrEqual(0)
    await expect(description).toBeInViewport()
    expect(sheet && sheet.y + sheet.height).toBeCloseTo(375, 0)
  }).toPass({ timeout: 5000 })
})

test('a linked task opens in the phone sheet above the asset dialog', async ({ file }) => {
  const { page, context, teamId, projectId, fileId } = file
  const title = 'Review the linked asset'
  const response = await context.request.post(`/api/teams/${teamId}/kanban/tasks`, {
    data: { title, isAgentTask: true, projectId, assetIds: [fileId] },
  })
  await expect(response).toBeOK()

  await page.setViewportSize({ width: 390, height: 640 })
  await page.goto(`/projects/${projectId}/files/${fileId}`)
  await page.getByRole('button', { name: 'More options' }).click()
  await page.getByRole('menuitem', { name: /Linked Tasks/ }).click()

  const linkedTasks = page.getByRole('dialog', { name: 'Linked Tasks' })
  const task = linkedTasks.getByRole('button', { name: title })
  await task.focus()
  await task.press('Enter')

  const editor = page.getByRole('dialog', { name: title })
  await expect(editor.getByRole('tab', { name: 'Details' })).toHaveAttribute(
    'aria-selected',
    'true',
  )
  await editor.getByRole('button', { name: 'Select Delivery Folder' }).click()
  const picker = page.getByRole('dialog', { name: 'Select Delivery Folder' })
  await expect(picker).toBeVisible()
  await expect(picker.getByRole('combobox', { name: 'Select Project' })).toHaveCount(0)
  await picker.getByRole('button', { name: 'Cancel' }).click()
  await editor.getByRole('button', { name: 'Select Delivery Folder' }).click()
  const saved = page.waitForResponse(
    (r) => r.request().method() === 'PATCH' && r.url().includes('/kanban/tasks/'),
  )
  await picker.getByRole('button', { name: 'Confirm' }).click()
  expect(await (await saved).json()).toMatchObject({ projectId, targetFolderId: file.rootFolderId })
  await expect(editor.getByRole('tab', { name: 'Details' })).toBeVisible()

  await editor.getByRole('button', { name: 'Close' }).click()
  await expect(editor).toBeHidden()
  await expect(task).toBeFocused()
})

test('a project task can be created without a folder and moved back to team scope', async ({
  project,
}) => {
  const { page, teamId, projectName, projectId, context } = project
  const url = `/api/teams/${teamId}/kanban/tasks`
  const title = 'Plan the first cut'
  await page.goto(`/teams/${teamId}/kanban`)
  await page.getByRole('button', { name: 'Create Task' }).first().click()
  const form = page.getByRole('dialog', { name: 'Create Task' })
  await form.getByLabel('Task Title').fill(title)
  await form.getByRole('combobox', { name: 'Task project' }).click()
  await page.getByRole('option', { name: projectName }).click()
  const created = page.waitForResponse(
    (r) => r.url().endsWith(url) && r.request().method() === 'POST',
  )
  await form.getByRole('button', { name: 'Create', exact: true }).click()
  const task = await (await created).json()
  expect(task).toMatchObject({ projectId, targetFolderId: null })
  await page.getByRole('combobox', { name: 'Filter by project' }).click()
  await page.getByRole('option', { name: projectName }).click()
  const card = page.getByRole('button', { name: title, exact: true })
  await card.click()
  const editor = page.getByRole('dialog', { name: title })
  await editor.getByRole('combobox', { name: 'Task project' }).click()
  await page.getByRole('option', { name: 'Team-wide' }).click()
  await expect
    .poll(async () => (await (await context.request.get(`${url}/${task.id}`)).json()).projectId)
    .toBeNull()
  await editor.getByRole('button', { name: 'Close', exact: true }).click()
  await expect(card).toHaveCount(0)
  await page.getByRole('combobox', { name: 'Filter by project' }).click()
  await page.getByRole('option', { name: 'All Projects' }).click()
  await expect(card).toBeVisible()
})

test('a normal team task can deliver into a different project without changing scope', async ({
  project,
}) => {
  const { teamId, page, context, projectName, projectId, rootFolderId } = project
  const other = await apiCreateProject(context.request, teamId, uniqueProjectName())
  const title = 'Deliver final footage'
  await page.goto(`/teams/${teamId}/kanban`)
  await page.getByRole('button', { name: 'Create Task' }).first().click()
  const form = page.getByRole('dialog', { name: 'Create Task' })
  await form.getByLabel('Task Title').fill(title)
  await form.getByRole('button', { name: 'Select Delivery Folder' }).click()
  const picker = page.getByRole('dialog', { name: 'Select Delivery Folder' })
  for (const name of [other.name, projectName]) {
    await picker.getByRole('combobox', { name: 'Select Project' }).click()
    await page.getByRole('option', { name }).click()
    await expect(picker.getByRole('button', { name: 'Confirm' })).toBeEnabled()
  }
  await expect(picker.getByText('Recently Viewed')).toHaveCount(0)
  await picker.getByRole('button', { name: 'Confirm' }).click()
  const toggle = form.getByRole('switch', { name: 'Agent Task' })
  await toggle.click()
  await toggle.click()
  await expect(form.getByRole('combobox', { name: 'Task project' })).toHaveText('Team-wide')
  const href = `/projects/${projectId}/folders/${rootFolderId}`
  await expect(form.getByRole('link', { name: projectName })).toHaveAttribute('href', href)
  const created = page.waitForResponse(
    (r) => r.request().method() === 'POST' && r.url().endsWith('/kanban/tasks'),
  )
  await form.getByRole('button', { name: 'Create', exact: true }).click()
  expect(await (await created).json()).toMatchObject({
    isAgentTask: false,
    projectId: null,
    targetFolderId: rootFolderId,
  })
  await page.getByRole('button', { name: title, exact: true }).click()
  const editor = page.getByRole('dialog', { name: title })
  await expect(editor.getByRole('link', { name: projectName })).toHaveAttribute('href', href)
  const cleared = page.waitForResponse(
    (r) => r.request().method() === 'PATCH' && r.url().includes('/kanban/tasks/'),
  )
  await editor.getByRole('button', { name: 'Clear', exact: true }).click()
  expect(await (await cleared).json()).toMatchObject({ projectId: null, targetFolderId: null })
  await expect(editor.getByRole('button', { name: 'Select Delivery Folder' })).toBeEnabled()
})

test('a concurrent assignment cannot bypass delivery folder access checks', async ({
  project,
  prisma,
}) => {
  const { teamId, context, rootFolderId } = project
  const restricted = await prisma.user.create({
    data: { name: 'Project reviewer', email: `reviewer-${crypto.randomUUID()}@example.com` },
  })
  await prisma.teamMember.create({
    data: { teamId, userId: restricted.id, scope: 'project', role: 'reviewer' },
  })
  const url = `/api/teams/${teamId}/kanban/tasks`
  const response = await context.request.post(url, { data: { title: 'Concurrent delivery' } })
  await expect(response).toBeOK()
  const { id } = (await response.json()) as { id: string }
  let pending: Promise<number> | undefined
  // Hold the assignment uncommitted until the folder change reaches the same row.
  await prisma.$transaction(
    async (tx) => {
      await tx.kanbanTask.update({ where: { id }, data: { assigneeId: restricted.id } })
      pending = context.request
        .patch(`${url}/${id}`, { data: { targetFolderId: rootFolderId } })
        .then((r) => r.status())
      await expect
        .poll(
          async () => {
            const [row] = await tx.$queryRaw<{ blocked: boolean }[]>`
              SELECT EXISTS (
                SELECT FROM pg_locks
                WHERE NOT granted AND pg_backend_pid() = ANY(pg_blocking_pids(pid))
              ) AS blocked
            `
            return row.blocked
          },
          { timeout: 5000 },
        )
        .toBe(true)
    },
    { timeout: 10000 },
  )
  expect(await pending).toBe(400)
  const stored = await prisma.kanbanTask.findUniqueOrThrow({ where: { id } })
  expect(stored).toMatchObject({ assigneeId: restricted.id, targetFolderId: null, projectId: null })
})
