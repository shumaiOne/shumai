import { useServerFeatures } from './use-server-features'

export interface ArchiveConfig {
  archiveStorageEnabled: boolean
  isLoading: boolean
}

export function useArchiveConfig(): ArchiveConfig {
  const { data, isLoading } = useServerFeatures()

  return {
    archiveStorageEnabled: Boolean(data?.archiveStorageEnabled),
    isLoading,
  }
}
