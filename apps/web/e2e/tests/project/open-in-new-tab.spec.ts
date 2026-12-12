import { expect, test } from '../../fixtures'
import { seedFolder } from '../../helpers/assets'
import { fileCard } from '../../helpers/files'

test('project cards open in a new tab with middle-click and modifier-click', async ({
  project,
}) => {
  const { page, context, teamId, projectId, projectName } = project
  await page.goto(`/teams/${teamId}`)
  const projectLink = page.getByRole('link', { name: projectName, exact: true })

  const [middleClickTab] = await Promise.all([
    context.waitForEvent('page'),
    projectLink.click({ button: 'middle' }),
  ])
  await expect(middleClickTab).toHaveURL(`/projects/${projectId}`)
  await expect(page).toHaveURL(`/teams/${teamId}`)
  await middleClickTab.close()

  const [modifierClickTab] = await Promise.all([
    context.waitForEvent('page'),
    projectLink.click({ modifiers: ['ControlOrMeta'] }),
  ])
  await expect(modifierClickTab).toHaveURL(`/projects/${projectId}`)
  await expect(page).toHaveURL(`/teams/${teamId}`)
  await modifierClickTab.close()

  await page.getByRole('button', { name: 'More options' }).click()
  await expect(page.getByRole('menuitem', { name: 'Project Settings' })).toBeVisible()
  await expect(page).toHaveURL(`/teams/${teamId}`)
  await page.keyboard.press('Escape')

  await projectLink.click()
  await expect(page).toHaveURL(`/projects/${projectId}`)
})

test('the context menu opens a folder card and a file row in new tabs', async ({
  file,
  prisma,
}) => {
  const { page, context, projectId, rootFolderId, fileId, fileName } = file
  const projectPath = `/projects/${projectId}`
  const folder = await seedFolder(prisma, projectId, rootFolderId, 'Test folder')
  await page.goto(projectPath)

  const openInNewTab = page.getByRole('menuitem', { name: 'Open in new tab' })
  await fileCard(page, folder.name).click({ button: 'right' })
  await expect(openInNewTab).toBeVisible()
  expect(context.pages()).toHaveLength(1)
  const [folderTab] = await Promise.all([context.waitForEvent('page'), openInNewTab.click()])
  await expect(folderTab).toHaveURL(`${projectPath}/folders/${folder.id}`)
  await expect(page).toHaveURL(projectPath)
  await folderTab.close()

  await page.getByRole('button', { name: 'List View' }).click()
  const fileRow = fileCard(page, fileName)
  const fileLabel = fileRow.getByText(fileName, { exact: true })
  const selected = fileRow.getByRole('checkbox')
  await fileLabel.click()
  await expect(selected).toBeChecked()
  await expect(page).toHaveURL(projectPath)

  await fileLabel.click({ button: 'right' })
  const [fileTab] = await Promise.all([context.waitForEvent('page'), openInNewTab.press('Enter')])
  await expect(fileTab).toHaveURL(`${projectPath}/files/${fileId}`)
  await expect(page).toHaveURL(projectPath)
  await expect(selected).toBeChecked()
})
