import type { SfIconName } from '../../shared/ui/SfIcon'

export type IslandActivityState = 'running' | 'success' | 'error' | 'clear'
export type IslandActivityTone = 'accent' | 'green' | 'amber' | 'red'

export interface IslandActivityPayload {
  id: string
  icon: SfIconName
  title: string
  detail?: string
  progress?: number | null
  tone?: IslandActivityTone
  state: IslandActivityState
}

export const ISLAND_ACTIVITY_EVENT = 'healops:island-activity'

export function dispatchIslandActivity(payload: IslandActivityPayload): void {
  if (typeof window === 'undefined') return
  window.dispatchEvent(
    new CustomEvent<IslandActivityPayload>(ISLAND_ACTIVITY_EVENT, {
      detail: payload,
    }),
  )
}
