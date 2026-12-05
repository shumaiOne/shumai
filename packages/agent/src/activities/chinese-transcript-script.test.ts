import { describe, expect, it } from 'vitest'
import { inferChineseTranscriptScript } from './chinese-transcript-script'

describe('inferChineseTranscriptScript', () => {
  it.each([
    { segments: ['你好。', '这是转录。'], expected: 'zh-Hans' },
    { segments: ['你好。', '這是轉錄。'], expected: 'zh-Hant' },
    { segments: ['了解這件事。', '這是台灣。'], expected: 'zh-Hant' },
    { segments: ['這是神。'], expected: 'zh-Hant' },
    { segments: ['你好。', 'Hello.'], expected: null },
    { segments: ['这是轉錄。'], expected: null },
    { segments: ['这是转录。', '下一段轉錄。'], expected: null },
    { segments: ['下一段轉錄。', '这是转录。'], expected: null },
  ])('infers $expected from $segments', ({ segments, expected }) => {
    expect(inferChineseTranscriptScript(segments.map((text) => ({ text })))).toBe(expected)
  })
})
