import { expect, test } from '../../fixtures'

test('owner can select and save the 10-bit proxy mode using the cards', async ({ owner }) => {
  const { page, teamId } = owner
  await page.goto(`/teams/${teamId}/settings#transcode`)

  await expect(page.getByRole('main').getByRole('heading', { level: 3 })).toHaveText([
    'MP4 Transcoding',
    '10-bit video proxies',
    'Proxy encoding',
    'HLS Streaming',
    'Hardware Acceleration',
    'FFmpeg Threads',
  ])

  const cards = page.getByRole('radiogroup', { name: '10-bit video proxies' })
  const avc = cards.getByRole('radio', { name: 'H.264 only (default)' })
  const dual = cards.getByRole('radio', { name: 'H.264 + HEVC Main10' })
  const main10 = cards.getByRole('radio', { name: 'HEVC Main10 only' })

  await expect(cards.getByRole('radio')).toHaveCount(3)
  await expect(avc).toBeChecked()
  await expect(dual).not.toBeChecked()
  await expect(main10).not.toBeChecked()

  const savedModes: unknown[] = []
  const firstSave = Promise.withResolvers<void>()
  await page.route(`**/api/teams/${teamId}/settings`, async (route) => {
    if (route.request().method() === 'PATCH') {
      savedModes.push(route.request().postDataJSON().value)
      if (savedModes.length === 1) await firstSave.promise
    }
    await route.continue()
  })

  await page.setViewportSize({ width: 390, height: 844 })
  await expect
    .poll(() => cards.evaluate((group) => group.scrollWidth <= group.clientWidth))
    .toBe(true)

  try {
    await cards.getByText('Create both copies.', { exact: false }).click()
    await expect(dual).toBeChecked()
    await expect.poll(() => savedModes).toEqual(['h264_hevc'])

    await dual.press('ArrowDown')
    await expect(main10).toBeFocused()
    await expect(main10).toBeChecked()
    await main10.press('ArrowUp')
    await expect(dual).toBeFocused()
    await expect(dual).toBeChecked()

    expect(savedModes).toEqual(['h264_hevc'])
    const lastSave = page.waitForResponse(
      (response) =>
        response.url().endsWith(`/api/teams/${teamId}/settings`) &&
        response.request().method() === 'PATCH' &&
        savedModes.length === 3 &&
        response.request().postDataJSON().value === 'h264_hevc',
    )
    firstSave.resolve()
    expect((await lastSave).ok()).toBe(true)
    expect(savedModes).toEqual(['h264_hevc', 'hevc', 'h264_hevc'])
  } finally {
    firstSave.resolve()
  }

  await page.reload()
  await expect(dual).toBeChecked()
  await expect(main10).not.toBeChecked()

  await page.emulateMedia({ forcedColors: 'active' })
  // The chosen mode must remain visually distinct in forced colors.
  const borderWidth = (text: string) =>
    cards
      .locator('label')
      .filter({ hasText: text })
      .evaluate((element) => parseFloat(getComputedStyle(element).borderTopWidth))
  await expect
    .poll(
      async () =>
        (await borderWidth('H.264 + HEVC Main10')) - (await borderWidth('HEVC Main10 only')),
    )
    .toBeGreaterThan(0)
})

test('owner can change proxy quality and encoding speed together', async ({ owner }) => {
  const { page, teamId } = owner
  await page.goto(`/teams/${teamId}/settings#transcode`)
  const quality = page.getByRole('group', { name: 'Quality', exact: true })
  const speed = page.getByRole('group', { name: 'Encoding speed' })
  await expect(quality.getByRole('radio', { name: 'Balanced' })).toBeChecked()
  await expect(speed.getByRole('radio', { name: 'Balanced' })).toBeChecked()
  const saved = page.waitForResponse((response) => {
    const req = response.request()
    return (
      req.method() === 'PATCH' &&
      response.url().endsWith('/settings') &&
      req.postDataJSON().value.speed === 'faster'
    )
  })
  await quality.getByText('High', { exact: true }).click()
  await speed.getByText('Faster', { exact: true }).click()
  expect((await saved).ok()).toBe(true)
  await page.reload()
  await expect(quality.getByRole('radio', { name: 'High' })).toBeChecked()
  await expect(speed.getByRole('radio', { name: 'Faster' })).toBeChecked()
})
