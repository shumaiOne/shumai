import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest'
import { Hono } from 'hono'
import authnRoute from './authn'
import { teamService } from '@shumai/core/src/team/team'
import { transcriptService } from '@shumai/core/src/transcript/transcript'

describe('authn api', () => {
  const signupSpy = () => vi.spyOn(teamService, 'getSignupInfo')
  let mockGetSignupInfo: ReturnType<typeof signupSpy>

  beforeEach(() => {
    mockGetSignupInfo = signupSpy()
  })

  afterEach(() => {
    vi.restoreAllMocks()
    vi.unstubAllEnvs()
  })

  it('GET /signup-info', async () => {
    vi.spyOn(transcriptService, 'isGenerationEnabled').mockResolvedValue(false)
    mockGetSignupInfo.mockResolvedValue({ userCount: 1, initialized: true, demoMode: false })

    const app = new Hono().route('/', authnRoute)
    const res = await app.request('/signup-info')

    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({
      initialized: true,
      demoMode: false,
      archiveStorageEnabled: false,
      transcriptionEnabled: false,
    })
  })

  it('advertises transcription when generation is enabled', async () => {
    vi.spyOn(transcriptService, 'isGenerationEnabled').mockResolvedValue(true)
    mockGetSignupInfo.mockResolvedValue({ userCount: 1, initialized: true, demoMode: false })

    const res = await new Hono().route('/', authnRoute).request('/signup-info')

    expect(await res.json()).toMatchObject({ transcriptionEnabled: true })
  })
})
