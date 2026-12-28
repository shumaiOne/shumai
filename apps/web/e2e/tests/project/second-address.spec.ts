import { readFile } from 'node:fs/promises'
import type { BrowserContext, Page } from '@playwright/test'
import { expect, test } from '../../fixtures'
import { E2E_APP_URL } from '../../helpers/auth'
import { apiAddAssetsToShare, apiCreateShare, fileCard } from '../../helpers/files'

// The same server under another host. Storage URLs are configured for E2E_APP_URL.
const SECOND_URL = E2E_APP_URL.replace('localhost', '127.0.0.1')
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAUAAAAFCAIAAAACDbGyAAAAEElEQVR4nGNgmHkGBVHIBwBfNyLesMZaCgAAAABJRU5ErkJggg==',
  'base64',
)

/** Blocks the configured address and records what still tries to reach it. */
async function blockConfiguredAddress(context: BrowserContext): Promise<string[]> {
  const requests: string[] = []
  await context.route(`${E2E_APP_URL}/**`, (route) => {
    requests.push(route.request().url())
    return route.abort()
  })
  return requests
}

async function expectThumbnailFrom(page: Page, name: string, origin: string): Promise<void> {
  const image = fileCard(page, name).locator('img').first()
  await expect
    .poll(() =>
      image.evaluate((img: HTMLImageElement) => (img.naturalWidth > 0 ? img.currentSrc : '')),
    )
    .toContain(`${origin}/files/`)
}

test('uploads and share pages work from an address other than the configured one', async ({
  project,
  prisma,
  browser,
  browserName,
}) => {
  const { page, context, projectId, teamId } = project
  const name = `second-address-${Date.now()}.png`
  const cookies = await context.cookies(E2E_APP_URL)
  await context.addCookies(cookies.map((cookie) => ({ ...cookie, domain: '127.0.0.1' })))
  const share = await apiCreateShare(context.request, projectId, 'Second address')
  const ownerRequests = await blockConfiguredAddress(context)

  await page.goto(`${SECOND_URL}/projects/${projectId}`)
  await page.getByText('This folder is empty').click({ button: 'right' })
  const chooser = page.waitForEvent('filechooser')
  await page.getByRole('menuitem', { name: 'Upload File' }).click()
  await (await chooser).setFiles({ name, mimeType: 'image/png', buffer: PNG })
  await expect
    .poll(async () => (await prisma.asset.findFirst({ where: { name, projectId } }))?.status, {
      timeout: 30_000,
    })
    .toBe('processed')
  await expectThumbnailFrom(page, name, SECOND_URL)

  if (browserName === 'chromium') {
    // Copied download links leave the page, so they keep the configured address
    await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: SECOND_URL })
    await fileCard(page, name).click({ button: 'right' })
    await page.getByRole('menuitem', { name: 'Copy', exact: true }).click()
    await page.getByRole('menuitem', { name: 'Download link' }).click()
    await expect
      .poll(() => page.evaluate(() => navigator.clipboard.readText()))
      .toMatch(new RegExp(`^${E2E_APP_URL}/files/.*Signature=`))
  }

  // So do avatars in comment exports, for the comment and its reply
  const asset = await prisma.asset.findFirstOrThrow({ where: { name, projectId } })
  const author = await prisma.user.findFirstOrThrow({
    where: { teamMembers: { some: { teamId } } },
  })
  await prisma.user.update({ where: { id: author.id }, data: { image: 'avatars/e2e.png' } })
  const comment = await prisma.assetComment.create({
    data: { assetId: asset.id, creatorId: author.id, message: 'Comment' },
  })
  await prisma.assetComment.create({
    data: { assetId: asset.id, creatorId: author.id, message: 'Reply', replyToId: comment.id },
  })
  await page.goto(`${SECOND_URL}/projects/${projectId}/files/${asset.id}`)
  await page.getByRole('button', { name: 'More options' }).click()
  await page.getByRole('menuitem', { name: 'Export Comments' }).click()
  const download = page.waitForEvent('download')
  await page.getByRole('menuitem', { name: 'FCP 10.4.0+' }).click()
  const exported = await readFile(await (await download).path(), 'utf8')
  const avatars = [...exported.matchAll(/"profile_image":\s*"([^"]*)"/g)].map((match) => match[1])
  expect(avatars).toHaveLength(2)
  for (const avatar of avatars) {
    expect(avatar).toMatch(new RegExp(`^${E2E_APP_URL}/files/.*avatars/e2e\\.png`))
  }
  expect(ownerRequests).toEqual([])

  await apiAddAssetsToShare(context.request, share.id, [asset.id])
  const guestContext = await browser.newContext()
  try {
    const guestRequests = await blockConfiguredAddress(guestContext)
    const guestPage = await guestContext.newPage()
    await guestPage.goto(`${SECOND_URL}/share/${share.id}`)
    await expectThumbnailFrom(guestPage, name, SECOND_URL)

    await guestPage.goto(`${SECOND_URL}/print/comments/${asset.id}?shareId=${share.id}`)
    await expect(guestPage.locator(`img[src^="/files/"]`).first()).toBeVisible()
    expect(guestRequests).toEqual([])
  } finally {
    await guestContext.close()
  }
})
