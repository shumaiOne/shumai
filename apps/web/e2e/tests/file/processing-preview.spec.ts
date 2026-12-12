import { expect, test } from '../../fixtures'
import { fileCard } from '../../helpers/files'

// Uploaded as a binary file so no real transcode task races with the simulated mid-transcode
// state we set up directly in the database.
test.use({ fileOptions: { mediaType: 'binary' } })

test('shows preparing cards with and without a video poster', async ({ file, prisma }) => {
  const { page, projectId, fileId, fileName } = file

  // Simulate a video that is mid-transcode: the poster/sprite preview already exists, but the
  // asset is still marked as processing.
  const assetDir = `files/e2e/${fileId}`
  await prisma.asset.update({
    where: { id: fileId },
    data: {
      status: 'processing',
      mediaType: 'video/mp4',
      media: {
        duration: 10,
        filesize: 0,
        frames: 300,
        proxyType: 'video',
        imageTranscodes: [],
        videoTranscodes: [],
        sprite: { key: `${assetDir}/sprite.webp`, frames: 100, tileX: 10, tileY: 10 },
        poster: { key: `${assetDir}/poster.webp` },
        finishedAt: new Date().toISOString(),
        metadata: {
          originalWidth: 1920,
          originalHeight: 1080,
          hasAudio: false,
          duration: 10,
          bitRate: 0,
          frameRate: 30,
          totalFrames: 300,
          startTimecode: '00:00:00:00',
          format: {},
        },
        original: { key: `${assetDir}/original.mp4`, filesizeInBytes: 0, codec: '' },
      },
    },
  })

  const pending = await prisma.asset.create({
    data: {
      parentId: file.rootFolderId,
      projectId,
      name: 'waiting-for-poster.mp4',
      type: 'file',
      status: 'processing',
      mediaType: 'video/mp4',
    },
  })

  await page.goto(`/projects/${projectId}`)

  await test.step('show a poster without a duration until processing finishes', async () => {
    const card = fileCard(page, fileName)
    await expect(card.locator('img[alt="Thumbnail"]')).toBeVisible()
    await expect(card.getByText(/Preparing|准备中/i)).toBeVisible()
    await expect(card.getByText('00:10')).toHaveCount(0)
  })

  await test.step('show a placeholder while the poster is pending', async () => {
    const card = fileCard(page, pending.name)
    await expect(card.getByTestId('file-card-preparing-circle')).toBeVisible()
    await expect(card.getByText(/Preparing|准备中/i)).toBeVisible()
  })
})
