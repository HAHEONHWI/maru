import { useEffect, useSyncExternalStore } from 'react'
import {
  artifactTabNamesVersion,
  setArtifactPageTitle,
  subscribeToArtifactTabNames,
} from './artifactTabNames'

export function useArtifactTabNames(): void {
  useSyncExternalStore(
    subscribeToArtifactTabNames,
    artifactTabNamesVersion,
    artifactTabNamesVersion,
  )
}

export function useArtifactPageTitle(paneId: string, pageTitle: string): void {
  useEffect(() => {
    setArtifactPageTitle(paneId, pageTitle)
  }, [paneId, pageTitle])
}
