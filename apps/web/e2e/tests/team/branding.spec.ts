import { apiCreateShare, apiAddAssetsToShare, fileCard } from '../../helpers/files'
import { expect, test } from '../../fixtures'

test('owner crops, publishes and resets branding', async ({ file, browser }) => {
  const { page, teamId } = file
  await page.goto(`/teams/${teamId}/settings#appearance`)
  const name = page.getByLabel('Display name', { exact: true })
  await expect(name).toHaveValue('')
  const save = page.getByRole('button', { name: 'Save Changes' })
  await name.fill('Studio Draft')
  await page.getByRole('button', { name: 'Discard' }).click()
  await expect(name).toHaveValue('')
  await name.fill('Acme Studio')
  await save.click()
  await expect(page).toHaveTitle('Acme Studio')
  const manifest = await page.request.get('/api/branding/manifest')
  const { icons } = (await manifest.json()) as { icons: { src: string }[] }
  expect(icons).toHaveLength(2)
  for (const icon of icons)
    expect((await page.request.get(icon.src)).headers()['content-type']).toBe('image/png')
  for (const label of ['Logo', 'Sign-in image']) {
    await page.getByLabel(label, { exact: true }).setInputFiles('packages/e2e/fixtures/small.png')
    const dialog = page.getByRole('dialog')
    await dialog.getByRole('slider').press('ArrowRight')
    await dialog.getByRole('button', { name: 'Apply' }).click()
    await expect(dialog).toBeHidden()
  }
  await expect(page.locator('link[rel="icon"][sizes="32x32"]')).not.toHaveAttribute(
    'href',
    /branding/,
  )
  await save.click()
  await expect(page.locator('link[rel="icon"][sizes="32x32"]')).toHaveAttribute('href', /branding/)
  await expect(page).toHaveTitle('Acme Studio')
  await page.reload()
  await expect(name).toHaveValue('Acme Studio')
  const guest = await browser.newPage()
  await guest.goto(new URL('/login', page.url()).href)
  await expect(guest.locator('img[src*="/branding/sign-in-image"]')).toBeVisible()
  await expect(guest.getByText('Acme Studio', { exact: true })).toHaveCount(0)
  await expect(guest.getByRole('img', { name: 'Acme Studio' })).toHaveCount(0)
  await expect
    .poll(() =>
      guest
        .locator('img[src*="/branding/sign-in-image"]')
        .evaluate((img: HTMLImageElement) => [img.naturalWidth, img.naturalHeight]),
    )
    .toEqual([1200, 1600])
  const icon = await guest.locator('link[rel="icon"][sizes="32x32"]').getAttribute('href')
  expect(icon).toContain('/api/branding/icon/32')
  expect((await guest.request.get(new URL(icon!, page.url()).href)).headers()['content-type']).toBe(
    'image/png',
  )
  await guest.setViewportSize({ width: 390, height: 844 })
  await expect(guest.getByRole('heading', { name: 'Welcome Back' })).toBeVisible()
  await expect(guest.getByText('Acme Studio', { exact: true })).toHaveCount(0)
  await expect(guest.locator('img[src*="/branding/sign-in-image"]')).toBeHidden()
  const share = await apiCreateShare(file.context.request, file.projectId, 'Client Review')
  await apiAddAssetsToShare(file.context.request, share.id, [file.fileId])
  expect(
    (
      await file.context.request.put(`/api/shares/${share.id}`, { data: { password: 'secret123' } })
    ).ok(),
  ).toBe(true)
  await guest.goto(`/share/${share.id}`)
  await expect(guest.getByText('Password Protected')).toBeVisible()
  await expect(guest.getByText('Acme Studio', { exact: true })).toHaveCount(0)
  await guest.getByPlaceholder('Enter password').fill('secret123')
  await guest.getByRole('button', { name: 'Access Share' }).click()
  await expect(fileCard(guest, file.fileName)).toBeVisible()
  await expect(guest.getByText('Acme Studio', { exact: true })).toHaveCount(0)
  await expect(guest.getByText(share.name, { exact: true })).toBeVisible()
  await expect(guest.getByRole('img', { name: 'Acme Studio' })).toHaveCount(0)
  await guest.goto(`/print/comments/${file.fileId}?shareId=${share.id}`)
  await expect(guest.getByRole('img', { name: 'Acme Studio' })).toBeVisible()
  await guest.close()
  await name.clear()
  const reset = page.getByRole('button', { name: 'Reset to default' })
  await reset.first().click()
  await reset.first().click()
  await save.click()
  await expect(page).toHaveTitle('Shumai')
  await expect(reset).toHaveCount(0)
})
