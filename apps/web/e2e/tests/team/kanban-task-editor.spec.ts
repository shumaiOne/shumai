import { expect, test } from '../../fixtures'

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
  await card.click()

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
  await page.evaluate(() => {
    const viewport = window.visualViewport!
    Object.defineProperty(viewport, 'height', { configurable: true, value: 215 })
    Object.defineProperty(viewport, 'offsetTop', { configurable: true, value: 10 })
    viewport.dispatchEvent(new Event('resize'))
  })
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
  await page.evaluate(() => {
    const viewport = window.visualViewport!
    Reflect.deleteProperty(viewport, 'height')
    Reflect.deleteProperty(viewport, 'offsetTop')
    viewport.dispatchEvent(new Event('resize'))
  })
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
  await editor.getByRole('button', { name: 'Select Target Folder' }).click()
  const picker = page.getByRole('dialog', { name: 'Select Target Folder' })
  await expect(picker).toBeVisible()
  await picker.getByRole('button', { name: 'Cancel' }).click()
  await expect(editor.getByRole('tab', { name: 'Details' })).toBeVisible()

  await editor.getByRole('button', { name: 'Close' }).click()
  await expect(editor).toBeHidden()
  await expect(task).toBeFocused()
})
