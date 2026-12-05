import type { chineseTranscriptLanguageSchema } from '@shumai/dtos'
import { Converter } from 'opencc-js'

type ChineseTranscriptScript = (typeof chineseTranscriptLanguageSchema.options)[number]

// OpenCC's STCharacters and TSCharacters, opencc-data 1.4.2 (Apache-2.0).
// These characters have themselves as an alternative even though the default conversion changes them.
// https://github.com/nk2028/opencc-data/tree/4bcdc1064a298884d673dee8bbe91b2508cac6f5/data
const sharedScriptCharacters = new Set(
  '㐹万丑丰于云亘仆价伙余佣党准几凶划占厂厘台叶吁吃后咨咸唇夸尸岩岳帘干广征愿挂据斗朴杠杰极柜涂涌淀游熏皂确种筑胜腊腌膻苹范荐虫蚝蜡蝎跖辟适郁采里雇乾剋劄吒夥徵扞於昇氾祕脩蒐薹袷谿釐陞麽',
)

export function createChineseTranscriptConverter(script: ChineseTranscriptScript) {
  return script === 'zh-Hans'
    ? Converter({ from: 't', to: 'cn' })
    : Converter({ from: 'cn', to: 't' })
}

export function inferChineseTranscriptScript(
  segments: readonly { text: string }[],
): ChineseTranscriptScript | null {
  const toSimplified = createChineseTranscriptConverter('zh-Hans')
  const toTraditional = createChineseTranscriptConverter('zh-Hant')
  let hasSimplifiedEvidence = false
  let hasTraditionalEvidence = false

  for (const { text } of segments) {
    // Compare characters so phrase-level spelling changes do not count as script evidence.
    for (const character of text.normalize('NFC')) {
      if (sharedScriptCharacters.has(character)) continue
      hasSimplifiedEvidence ||= toTraditional(character) !== character
      hasTraditionalEvidence ||= toSimplified(character) !== character
      if (hasSimplifiedEvidence && hasTraditionalEvidence) return null
    }
  }

  if (hasSimplifiedEvidence) return 'zh-Hans'
  return hasTraditionalEvidence ? 'zh-Hant' : null
}
