export function getGemmaOpenAiBaseUrl(): string {
  const baseUrl = process.env.GEMMA_EMBEDDING_OPENAI_BASE_URL || 'http://localhost:9379/v1'
  const url = baseUrl.replace(/\/+$/, '').replace(/\/embeddings$/, '')
  return url.endsWith('/v1') ? url : `${url}/v1`
}

export function getGemmaEmbeddingEndpoint(): string {
  const baseUrl = process.env.GEMMA_EMBEDDING_OPENAI_BASE_URL?.replace(/\/+$/, '')
  return baseUrl?.endsWith('/embeddings') ? baseUrl : `${getGemmaOpenAiBaseUrl()}/embeddings`
}
