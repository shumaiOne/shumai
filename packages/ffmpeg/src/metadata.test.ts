import { expect, it } from 'vitest'
import { getVideoBitDepth, readHdr10Metadata, readMp4VideoCodec } from './metadata'

it.each([
  { format: 'yuv420p', reported: '10', depth: 10 },
  { format: 'yuv420p10le', reported: '0', depth: 10 },
  { format: 'p012be', depth: 12 },
  { format: 'nv12', depth: 8 },
  { format: 'unknown', depth: undefined },
])('reads the reported depth or infers it from $format', ({ format, reported, depth }) => {
  expect(getVideoBitDepth(reported, format)).toBe(depth)
})

/* eslint-disable @typescript-eslint/naming-convention -- FFprobe JSON fields */
const mastering = {
  side_data_type: 'Mastering display metadata',
  green_x: '1/2',
  green_y: '3/5',
  blue_x: '1/10',
  blue_y: '1/5',
  red_x: '2/5',
  red_y: '1/4',
  white_point_x: '3/10',
  white_point_y: '1/3',
  max_luminance: '1000',
  min_luminance: '1/10000',
}
const light = {
  side_data_type: 'Content light level metadata',
  max_content: 1200,
  max_average: 400,
}
it('scales and orders mastering coordinates and luminance for x265', () => {
  expect(readHdr10Metadata([light, mastering])).toEqual({
    masterDisplay: 'G(25000,30000)B(5000,10000)R(20000,12500)WP(15000,16667)L(10000000,1)',
    maxCll: '1200,400',
  })
})

it('drops malformed mastering data without dropping usable light levels', () => {
  expect(readHdr10Metadata([{ ...mastering, green_x: '1/0' }, light])).toEqual({
    maxCll: '1200,400',
  })
  expect(readHdr10Metadata([{ ...light, max_average: 65536 }])).toEqual({})
})
/* eslint-enable @typescript-eslint/naming-convention */

it('derives a Main10 codec identifier across multiple hex dump lines', () => {
  expect(
    readMp4VideoCodec(
      'hvc1',
      '00000000: 0102 2000 0000 b000 0000 0000 7800 0000  ..\n00000010: 0000 0000 0000 00  ..',
    ),
  ).toBe('hvc1.2.4.L120.B0')
})

it.each(['avc1', 'hvc1', 'unknown'])(
  'rejects incomplete or unsupported %s configuration',
  (tag) => {
    expect(() => readMp4VideoCodec(tag, '00000000: 0102  ..')).toThrow(
      'Invalid MP4 codec configuration',
    )
  },
)
