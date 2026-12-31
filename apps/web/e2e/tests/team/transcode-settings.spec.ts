import { expect, test } from '../../fixtures'

test('owner can select and save the 10-bit proxy mode using the cards', async ({ owner }) => {
  const { page, teamId } = owner
  await page.goto(`/teams/${teamId}/settings#transcode`)

  await expect(page.getByRole('main').getByRole('heading', { level: 3 })).toHaveText([
    'MP4 Transcoding',
    '10-bit video proxies',
    'Proxy quality',
    'Reuse original video as proxy',
    'HLS Streaming',
    'Hardware Acceleration',
    'FFmpeg Threads',
  ])

  const heading = page.getByRole('heading', { name: 'Video Transcoding', exact: true })
  await expect(heading).toBeInViewport()
  await page.getByRole('heading', { name: 'FFmpeg Threads' }).scrollIntoViewIfNeeded()
  await expect(heading).not.toBeInViewport()
  await page.getByRole('button', { name: 'Operations', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Operations', exact: true })).toBeInViewport()
  await page.getByRole('button', { name: 'Video Transcoding', exact: true }).click()
  await expect(heading).toBeInViewport()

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

test('owner can opt in to original video reuse and disable it again', async ({ owner }) => {
  const { page, teamId } = owner
  await page.goto(`/teams/${teamId}/settings#transcode`)
  const toggle = page.getByRole('switch', { name: 'Reuse original video as proxy' })
  await expect(toggle).not.toBeChecked()
  await expect(toggle).toHaveAccessibleDescription(
    /only to the MP4 proxy.*resolution and codec.*HLS streams/,
  )
  await expect(page.getByRole('link', { name: 'View compatibility requirements' })).toHaveAttribute(
    'href',
    'https://docs.shumai.one/using-shumai/transcode-settings#reuse-original-video-as-proxy',
  )
  for (const enabled of [true, false]) {
    await toggle.click()
    await expect(toggle).toBeChecked({ checked: enabled })
    await page.reload()
    await expect(toggle).toBeChecked({ checked: enabled })
  }
})

test('owner can change and persist proxy quality', async ({ owner }) => {
  const { page, teamId } = owner
  await page.goto(`/teams/${teamId}/settings#transcode`)
  const quality = page.getByRole('radiogroup', { name: 'Proxy quality' })
  await expect(quality.getByRole('radio')).toHaveCount(3)
  await expect(quality.getByRole('radio', { name: 'Balanced' })).toBeChecked()
  await expect(page.getByText('Encoding speed', { exact: true })).toHaveCount(0)
  const saved = page.waitForResponse((response) => {
    const req = response.request()
    return (
      req.method() === 'PATCH' &&
      response.url().endsWith('/settings') &&
      req.postDataJSON().key === 'transcode.profile' &&
      req.postDataJSON().value.quality === 'high'
    )
  })
  await quality.getByText('Compact', { exact: true }).click()
  await quality.getByText('High', { exact: true }).click()
  const response = await saved
  expect(response.ok()).toBe(true)
  expect(response.request().postDataJSON().value).toEqual({ quality: 'high' })
  await page.reload()
  await expect(quality.getByRole('radio', { name: 'High' })).toBeChecked()
})

test('owner can save hardware acceleration independently for each codec', async ({ owner }) => {
  const { page, teamId } = owner
  await page.goto(`/teams/${teamId}/settings#transcode`)
  const avc = page.getByRole('group', { name: 'H.264 (AVC)' })
  const hevc = page.getByRole('group', { name: 'H.265 (HEVC)' })
  const save = async (codec: typeof avc, name: string) => {
    const saved = page.waitForResponse(
      (response) =>
        response.url().endsWith(`/api/teams/${teamId}/settings`) &&
        response.request().method() === 'PATCH',
    )
    const radio = codec.getByRole('radio', { name })
    await codec.getByText(name, { exact: true }).click()
    expect((await saved).ok()).toBe(true)
    await expect(radio).toBeChecked()
  }
  const disabled = 'Disabled (Software)'
  const auto = 'Auto Detect'
  await expect(avc.getByRole('radio', { name: disabled })).toBeChecked()
  await expect(hevc.getByRole('radio', { name: disabled })).toBeChecked()

  await save(hevc, auto)
  await page.reload()
  await expect(hevc.getByRole('radio', { name: auto })).toBeChecked()
  await expect(avc.getByRole('radio', { name: disabled })).toBeChecked()

  await save(avc, auto)
  await save(hevc, disabled)
  await page.reload()
  await expect(avc.getByRole('radio', { name: auto })).toBeChecked()
  await expect(hevc.getByRole('radio', { name: disabled })).toBeChecked()
})

test('owner can reverse a pending acceleration change without losing the other codec', async ({
  owner,
}) => {
  const { page, teamId } = owner
  await page.goto(`/teams/${teamId}/settings#transcode`)
  const avcGroup = page.getByRole('group', { name: 'H.264 (AVC)' })
  const avc = avcGroup.getByRole('radio', { name: 'Auto Detect' })
  const hevc = page.getByRole('group', { name: 'H.265 (HEVC)' })
  const auto = hevc.getByRole('radio', { name: 'Auto Detect' })
  const off = hevc.getByRole('radio', { name: 'Disabled (Software)' })
  await expect(off).toBeChecked()
  const firstSave = Promise.withResolvers<void>()
  const started = Promise.withResolvers<void>()
  await page.route(`**/api/teams/${teamId}/settings`, async (route) => {
    if (route.request().method() === 'PATCH') {
      started.resolve()
      await firstSave.promise
    }
    await route.continue()
  })
  try {
    await hevc.getByText('Auto Detect').click()
    await started.promise
    await avcGroup.getByText('Auto Detect').click()
    await expect(auto).toBeChecked()
    await auto.press('ArrowLeft')
    await expect(off).toBeFocused()
    await expect(off).toBeChecked()
    await expect(avc).toBeChecked()
    const saved = page.waitForResponse((response) => {
      const req = response.request()
      return (
        req.method() === 'PATCH' &&
        response.url().endsWith('/settings') &&
        req.postDataJSON().key === 'transcode.hevcHardwareAcceleration' &&
        req.postDataJSON().value === 'off'
      )
    })
    firstSave.resolve()
    expect((await saved).ok()).toBe(true)
  } finally {
    firstSave.resolve()
  }
  await page.reload()
  await expect(avc).toBeChecked()
  await expect(off).toBeChecked()
})
