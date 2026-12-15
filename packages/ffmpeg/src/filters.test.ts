import { describe, it, expect } from 'vitest'
import { buildSdrToneMapFilterChain } from './filters'

describe('HDR tone mapping', () => {
  it('buildSdrToneMapFilterChain constructs zscale + tonemap filter chain for PQ and HLG', () => {
    const available = new Set(['zscale', 'tonemap'])
    const pqChain = buildSdrToneMapFilterChain({
      hdrType: 'pq',
      availableFilters: available,
    })
    expect(pqChain).toContain(
      'setparams=color_primaries=bt2020:color_trc=smpte2084:colorspace=bt2020nc',
    )
    expect(pqChain).toContain('zscale=tin=smpte2084:pin=bt2020:min=bt2020nc')
    expect(pqChain).toContain('tonemap=tonemap=hable:desat=0:peak=100')
    expect(pqChain).toContain('format=yuv420p')

    const hlgChain = buildSdrToneMapFilterChain({
      hdrType: 'hlg',
      availableFilters: available,
    })
    expect(hlgChain).toContain(
      'setparams=color_primaries=bt2020:color_trc=arib-std-b67:colorspace=bt2020nc',
    )
    expect(hlgChain).toContain('zscale=tin=arib-std-b67:pin=bt2020:min=bt2020nc')
    expect(hlgChain).toContain('tonemap=tonemap=hable')
  })

  it('buildSdrToneMapFilterChain throws error if zscale or tonemap is missing for PQ/HLG', () => {
    expect(() =>
      buildSdrToneMapFilterChain({
        hdrType: 'pq',
        availableFilters: new Set(['zscale']),
      }),
    ).toThrow(/zscale and tonemap filters are required for HDR tone mapping/)

    expect(() =>
      buildSdrToneMapFilterChain({
        hdrType: 'hlg',
        availableFilters: new Set(['tonemap']),
      }),
    ).toThrow(/zscale and tonemap filters are required for HDR tone mapping/)
  })

  it('buildSdrToneMapFilterChain constructs zscale + tonemap filter chain for Dolby Vision Profile 5', () => {
    const chain = buildSdrToneMapFilterChain({
      hdrType: 'dovi_p5',
      availableFilters: new Set(['zscale', 'tonemap']),
    })
    expect(chain).toContain(
      'setparams=color_primaries=bt2020:color_trc=smpte2084:colorspace=bt2020nc',
    )
    expect(chain).toContain('tin=smpte2084')
    expect(chain).toContain('tonemap=tonemap=hable')
    expect(chain).toContain('m=bt709')
  })

  it('buildSdrToneMapFilterChain throws error if zscale or tonemap is missing for Dolby Vision Profile 5', () => {
    expect(() =>
      buildSdrToneMapFilterChain({
        hdrType: 'dovi_p5',
        availableFilters: new Set(['tonemap']),
      }),
    ).toThrow(/zscale and tonemap filters are required for HDR tone mapping/)
  })
})
