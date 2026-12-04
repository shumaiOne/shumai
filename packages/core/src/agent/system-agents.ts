import type { AgentType } from '@shumai/dtos'

const systemAgentSettings = {
  embedding: { envKey: 'ENABLE_EMBEDDING_AGENT', name: 'Embedding agent' },
  transcription: { envKey: 'ENABLE_TRANSCRIPTION_AGENT', name: 'Transcript Agent' },
} as const

export function getSystemAgentSetting(type: AgentType) {
  if (type !== 'embedding' && type !== 'transcription') return undefined

  const { envKey, name } = systemAgentSettings[type]
  const value = process.env[envKey]
  if (value !== 'true' && value !== 'false') return undefined

  return { name, enabled: value === 'true' }
}
