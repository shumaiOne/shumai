import { createApiTokenResponseSchema } from '@shumai/dtos'
import { expect, test } from '../../fixtures'

test('owner configures team operations and restores defaults', async ({ owner }) => {
  const { page, teamId } = owner
  await page.goto(`/teams/${teamId}/settings`)
  await page.getByRole('button', { name: 'Operations', exact: true }).click()
  await expect(page.getByText(/built-in agents and MCP server.*CLI/)).toBeVisible()
  const toggle = page.getByRole('switch', { name: 'Delete Asset' })
  await expect(toggle).toBeChecked()
  const heading = page.getByRole('heading', { name: 'Operations', exact: true })
  await expect(heading).toBeInViewport()
  const catalog = await page.request.get(`/api/teams/${teamId}/operations`)
  expect(catalog.ok()).toBe(true)
  const operations: { surfaces: string[] }[] = await catalog.json()
  const configurable = operations.filter((op) =>
    op.surfaces.some((s) => s === 'agent' || s === 'mcp'),
  )
  await expect(page.getByRole('switch')).toHaveCount(configurable.length)
  await expect(page.getByRole('heading', { level: 3 }).last()).toHaveText('Kanban')
  await expect(page.getByRole('checkbox')).toHaveCount(0)
  await page.getByRole('switch').last().scrollIntoViewIfNeeded()
  await expect(heading).not.toBeInViewport()
  await toggle.click()
  await expect(toggle).not.toBeChecked()
  await page.reload()
  await expect(toggle).not.toBeChecked()
  const search = page.getByRole('searchbox', { name: 'Search operations' })
  await search.fill('kanban')
  const listTasks = page.getByRole('switch', { name: 'List Kanban Tasks', exact: true })
  await expect(listTasks).not.toBeChecked()
  await listTasks.click()
  await expect(listTasks).toBeChecked()
  await expect(page.getByRole('switch', { name: 'Create Kanban Task' })).not.toBeChecked()
  await search.fill('complete_upload')
  await expect(page.getByRole('switch', { name: 'Complete Upload' })).toBeVisible()
  await expect(toggle).toHaveCount(0)
  await search.clear()
  const projects = page.getByRole('switch', { name: 'List Projects' })
  await projects.click()
  await expect(projects).not.toBeChecked()
  await expect(page.getByRole('switch', { name: 'Create Project' })).toBeChecked()
  const created = await page.request.post(`/api/teams/${teamId}/api-tokens`, {
    data: { name: 'operations-cli' },
  })
  expect(created.ok()).toBe(true)
  const { token } = createApiTokenResponseSchema.parse(await created.json())
  const cli = await page.request.post('/api/ops/list_projects', {
    headers: { Authorization: `Bearer ${token}`, 'x-shumai-client': 'cli' },
    data: {},
  })
  expect(cli.status()).toBe(200)
  await page.getByRole('button', { name: 'Reset to defaults' }).click()
  await expect(projects).toBeChecked()
  await expect(listTasks).not.toBeChecked()
  await expect(toggle).toBeChecked()
})
