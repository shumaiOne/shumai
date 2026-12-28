// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { assetFixture } from '@/ui/test/asset-fixture'
import { VideoInfoCard } from './video-info-card'

describe('VideoInfoCard', () => {
  afterEach(() => {
    cleanup()
  })

  it('renders original summary with HDR badge and opens dialog with original, MP4, and HLS proxy details', () => {
    const file = assetFixture({
      name: 'hero-shot.mov',
      proxyType: 'video',
      sizeByte: 250_000_000,
      media: {
        proxyType: 'video',
        original: {
          key: 'files/hero-shot.mov',
          filesizeInBytes: 250_000_000,
          codec: 'hevc',
        },
        metadata: {
          originalWidth: 3840,
          originalHeight: 2160,
          duration: 42,
          bitRate: 48_000_000,
          videoBitRate: 46_500_000,
          videoBitDepth: 10,
          pixelFormat: 'yuv422p10le',
          frameRate: 23.976,
          startTimecode: '01:00:00:00',
          hasAudio: true,
          videoCodec: 'hevc',
          audioCodec: 'pcm_s24le',
          audioChannels: 2,
          audioSampleRate: 48000,
          audioBitDepth: 24,
          colorPrimaries: 'bt2020',
          colorTransfer: 'smpte2084',
          colorSpace: 'bt2020nc',
          colorRange: 'tv',
          isHdr: true,
          hdrType: 'pq',
          hdr10Metadata: {
            masterDisplay: 'G(13250,34500)B(7500,3000)R(34000,16000)WP(15635,16450)L(10000000,50)',
            maxCll: '1000,400',
          },
        },
        videoPreview: {
          key: 'files/hero-shot-180p.mp4',
          codec: 'h264',
        },
        videoTranscodes: [
          {
            key: 'files/hero-shot-180p.mp4',
            resolution: '180p',
            width: 320,
            height: 180,
            codec: 'h264',
            size: 500_000,
          },
          {
            key: 'files/hero-shot-1080p-hdr-hevc.mp4',
            resolution: '1080p',
            width: 1920,
            height: 1080,
            codec: 'hevc',
            codecString: 'hvc1.2.4.L120.B0',
            bitrate: 8_500_000,
            size: 44_600_000,
            bitDepth: 10,
            pixelFormat: 'yuv420p10le',
            hdr: true,
            videoRange: 'pq',
            colorPrimaries: 'bt2020',
            colorTransfer: 'smpte2084',
            colorSpace: 'bt2020nc',
            colorRange: 'tv',
          },
          {
            key: 'files/hero-shot-1080p.mp4',
            resolution: '1080p',
            width: 1920,
            height: 1080,
            codec: 'h264',
            codecString: 'avc1.640028',
            bitrate: 6_200_000,
            size: 32_500_000,
            bitDepth: 8,
            pixelFormat: 'yuv420p',
            hdr: false,
            videoRange: 'sdr',
            colorPrimaries: 'bt709',
            colorTransfer: 'bt709',
            colorSpace: 'bt709',
            colorRange: 'tv',
          },
        ],
        hls: {
          key: 'files/hls/master.m3u8',
          codec: 'h264',
          resolutions: [
            {
              resolution: '720p',
              width: 1280,
              height: 720,
              codec: 'h264',
              codecString: 'avc1.64001f',
              bitrate: 3_100_000,
              peakBitrate: 4_500_000,
              size: 16_300_000,
              bitDepth: 8,
              pixelFormat: 'yuv420p',
              hdr: false,
              videoRange: 'sdr',
              colorPrimaries: 'bt709',
              colorTransfer: 'bt709',
              colorSpace: 'bt709',
              colorRange: 'tv',
            },
          ],
        },
        hevcHls: {
          key: 'files/hls/hevc/master.m3u8',
          codec: 'hevc',
          resolutions: [
            {
              resolution: '1080p',
              width: 1920,
              height: 1080,
              codec: 'hevc',
              codecString: 'hvc1.2.4.L120.B0',
              bitrate: 7_400_000,
              peakBitrate: 7_400_000,
              size: 38_900_000,
              bitDepth: 10,
              pixelFormat: 'yuv420p10le',
              hdr: true,
              videoRange: 'pq',
              colorPrimaries: 'bt2020',
              colorTransfer: 'smpte2084',
              colorSpace: 'bt2020nc',
              colorRange: 'tv',
            },
          ],
        },
      },
    })

    render(<VideoInfoCard file={file} />)

    const cardButton = screen.getByRole('button', { name: /video info/i })
    expect(within(cardButton).getByText('HDR10')).toBeTruthy()
    expect(within(cardButton).getByText('250 MB')).toBeTruthy()
    expect(within(cardButton).getByText('HEVC')).toBeTruthy()
    expect(within(cardButton).getByText('3840 × 2160')).toBeTruthy()
    expect(within(cardButton).getByText('48 Mbps')).toBeTruthy()
    expect(within(cardButton).getByText(/click to show full details/i)).toBeTruthy()

    fireEvent.click(cardButton)

    const dialog = screen.getByRole('dialog')
    expect(within(dialog).getByText('hero-shot.mov')).toBeTruthy()
    expect(within(dialog).getByText('9-16-9 (BT.2020 / PQ)')).toBeTruthy()
    expect(within(dialog).getByText('Limited (TV)')).toBeTruthy()
    expect(within(dialog).getByText('23.976 fps')).toBeTruthy()
    expect(within(dialog).getByText('01:00:00:00')).toBeTruthy()
    expect(within(dialog).getByText('1000,400')).toBeTruthy()

    const valuesFor = (label: string) =>
      within(dialog)
        .getAllByText(label)
        .map((term) => term.nextElementSibling?.textContent)
    expect(valuesFor('Pixel Format')).toEqual([
      'yuv422p10le',
      'yuv420p10le',
      'yuv420p',
      'yuv420p',
      'yuv420p10le',
    ])
    expect(valuesFor('Bitrate')).toEqual(['48 Mbps', '8.5 Mbps', '6.2 Mbps'])
    expect(valuesFor('Average Stream Bandwidth')).toEqual(['3.1 Mbps', '7.4 Mbps'])
    expect(valuesFor('Peak Stream Bandwidth')).toEqual(['4.5 Mbps', '7.4 Mbps'])

    // MP4 and HLS proxies shown with color tags & sizes
    expect(within(dialog).getByText('MP4 Proxies')).toBeTruthy()
    expect(within(dialog).queryByText('Uses original')).toBeNull()
    expect(within(dialog).getByText('HLS Streams')).toBeTruthy()
    expect(within(dialog).getByText('44.6 MB')).toBeTruthy()
    expect(within(dialog).getByText('32.5 MB')).toBeTruthy()
    expect(within(dialog).getByText('16.3 MB')).toBeTruthy()
    expect(within(dialog).getByText('38.9 MB')).toBeTruthy()
    expect(within(dialog).getAllByText('1-1-1 (BT.709) · Limited (TV)').length).toBeGreaterThan(0)
    expect(
      within(dialog).getAllByText('9-16-9 (BT.2020 / PQ) · Limited (TV)').length,
    ).toBeGreaterThan(0)

    // 180p preview is never shown
    expect(within(dialog).queryByText('180p')).toBeNull()
    expect(within(dialog).queryByText('320 × 180')).toBeNull()
  })

  it('labels only the MP4 that reuses the original, even when other copies have the same resolution', () => {
    const key = 'files/review.mp4'
    const size = { resolution: '1080p', width: 1920, height: 1080 }
    const file = assetFixture({
      name: 'review.mp4',
      proxyType: 'video',
      media: {
        proxyType: 'video',
        original: { key },
        metadata: { originalWidth: 1920, originalHeight: 1080 },
        videoTranscodes: [
          { ...size, key, codec: 'hevc' },
          { ...size, key: 'files/avc.mp4', codec: 'h264' },
        ],
        hls: { key: 'files/master.m3u8', codec: 'h264', resolutions: [size] },
      },
    })
    render(<VideoInfoCard file={file} />)
    fireEvent.click(screen.getByRole('button', { name: /video info/i }))
    const dialog = within(screen.getByRole('dialog'))
    expect(dialog.getByText('HLS Streams')).toBeTruthy()
    expect(dialog.getByText('Uses original')).toBeTruthy()
  })

  it('omits HDR badge for SDR video and handles legacy assets with partial proxy metadata gracefully', () => {
    const file = assetFixture({
      name: 'legacy-clip.mp4',
      proxyType: 'video',
      sizeByte: 12_000_000,
      media: {
        proxyType: 'video',
        metadata: {
          originalWidth: 1920,
          originalHeight: 1080,
          duration: 15,
          bitRate: 0,
          videoBitRate: 6_400_000,
          videoCodec: 'h264',
          isHdr: false,
          hdrType: 'sdr',
        },
        videoTranscodes: [
          {
            key: 'files/legacy-720p.mp4',
            resolution: '720p',
            width: 1280,
            height: 720,
          },
        ],
      },
    })

    render(<VideoInfoCard file={file} />)

    const cardButton = screen.getByRole('button', { name: /video info/i })
    expect(within(cardButton).queryByText(/HDR|HLG|Dolby Vision/)).toBeNull()
    expect(within(cardButton).getByText('12 MB')).toBeTruthy()
    expect(within(cardButton).getByText('H.264')).toBeTruthy()
    expect(within(cardButton).getByText('6.4 Mbps')).toBeTruthy()

    fireEvent.click(cardButton)

    const dialog = screen.getByRole('dialog')
    expect(within(dialog).queryByText('Uses original')).toBeNull()
    expect(within(dialog).getByText('720p')).toBeTruthy()
    expect(within(dialog).getByText('1280 × 720')).toBeTruthy()
    const formats = within(dialog).getAllByText('Pixel Format')
    expect(formats.map((term) => term.nextElementSibling?.textContent)).toEqual(['—', '—'])
    // Should not render an empty dash badge when proxy codec is missing
    const badges = Array.from(dialog.querySelectorAll('[data-slot="badge"]'))
    expect(badges.some((b) => b.textContent?.trim() === '—')).toBe(false)
    expect(within(dialog).getAllByText('—').length).toBeGreaterThan(0)
  })

  it('shows Dolby Vision badge and profile for Dolby Vision Profile 8 HLG recordings', () => {
    const file = assetFixture({
      name: 'iphone-dv8.mov',
      proxyType: 'video',
      sizeByte: 80_000_000,
      media: {
        proxyType: 'video',
        metadata: {
          originalWidth: 3840,
          originalHeight: 2160,
          duration: 20,
          bitRate: 32_000_000,
          videoCodec: 'hevc',
          videoBitDepth: 10,
          pixelFormat: 'yuv422p10le',
          isHdr: true,
          hdrType: 'hlg',
          dvProfile: 8,
          colorPrimaries: 'bt2020',
          colorTransfer: 'arib-std-b67',
          colorSpace: 'bt2020nc',
          colorRange: 'tv',
        },
      },
    })

    render(<VideoInfoCard file={file} />)

    const cardButton = screen.getByRole('button', { name: /video info/i })
    expect(within(cardButton).getByText('Dolby Vision')).toBeTruthy()

    fireEvent.click(cardButton)

    const dialog = screen.getByRole('dialog')
    expect(within(dialog).getByText('Dolby Vision (Profile 8)')).toBeTruthy()
  })
})
