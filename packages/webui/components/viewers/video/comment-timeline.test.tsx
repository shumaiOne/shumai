import type { CommentTimelineMarker } from '@shumai/dtos'
import { describe, expect, it } from 'vitest'
import { groupTimelineComments } from './comment-timeline'

function marker(id: string, second: number): CommentTimelineMarker {
  return { id, threadId: id, second, creator: { id: 'author', name: 'Author' }, preview: null }
}

describe('groupTimelineComments', () => {
  it('uses the rendered width and video duration to measure the gap between markers', () => {
    const markers = [marker('first', 10), marker('second', 15)]
    expect(groupTimelineComments(markers, 600, 60)).toHaveLength(2)
    expect(groupTimelineComments(markers, 600, 7200)).toHaveLength(1)
    expect(groupTimelineComments(markers, 300, 60)).toHaveLength(1)
  })

  it('keeps comments in time order and prevents long chains of overlapping comments', () => {
    const markers = [marker('last', 10), marker('b', 5), marker('middle', 7.5), marker('a', 5)]
    const groups = groupTimelineComments(markers, 600, 60)
    expect(groups.map(({ comments }) => comments.map(({ id }) => id))).toEqual([
      ['a', 'b', 'middle'],
      ['last'],
    ])
    expect(groups[0]?.x).toBeCloseTo(50)
    expect(groups[1]?.x).toBeCloseTo(100)
  })

  it('fits the first and last markers and ignores positions outside the playable range', () => {
    const markers = [
      marker('before-start', -1),
      marker('first-frame', 0),
      marker('end', 60),
      marker('past-end', 61),
      marker('invalid', Number.NaN),
    ]
    const groups = groupTimelineComments(markers, 600, 60)
    expect(groups.map(({ x, comments }) => [x, comments[0].id])).toEqual([
      [12, 'first-frame'],
      [588, 'end'],
    ])
    expect(groupTimelineComments(markers, 0, 60)).toEqual([])
    expect(groupTimelineComments(markers, 600, 0)).toEqual([])
  })
})
