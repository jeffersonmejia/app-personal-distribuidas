import type { MetricTimeRange, ServiceNode } from '../../../shared/api/contracts'

export type HealthTone =
  | 'accent'
  | 'blue'
  | 'red'
  | 'indigo'
  | 'cyan'
  | 'purple'
  | 'orange'
  | 'green'
  | 'teal'
  | 'pink'
  | 'gray'

export type OverviewScope = 'app' | 'service' | 'database'
export type TrafficTone = 'green' | 'amber' | 'red' | 'gray'
export type ResourceKey = 'cpu' | 'ram' | 'storage'

export interface CompareStatItem {
  id: string
  label: string
  color: string
  numericValue: number | null
  valueText: string
}

export interface MultiRingItem {
  id: string
  name: string
  color: string
  ratio: number | null
  display: string
}

export const INTERNAL_CONTROL_PLANE_IDS = new Set([
  'aiops-app',
  'aiops-postgres',
  'aiops_db',
  'prometheus',
])

export const COMPARE_COLORS = ['#0A84FF', '#34C759', '#FF9F0A', '#AF52DE'] as const

export const SECTION_SKELETON_MS = 220

export const OVERVIEW_TIME_RANGES: readonly MetricTimeRange[] = ['15m', '1h', '24h', '7d', '30d']

export function getSupervisedMicroservices(nodes: ServiceNode[]): ServiceNode[] {
  return nodes.filter((n) => !INTERNAL_CONTROL_PLANE_IDS.has(n.id) && n.kind !== 'DATABASE')
}

export function healthTrafficMeta(
  tone: HealthTone,
): { toneClass: 'green' | 'amber' | 'red' | 'gray'; label: string } | null {
  switch (tone) {
    case 'green':
      return { toneClass: 'green', label: 'Normal' }
    case 'orange':
      return { toneClass: 'amber', label: 'Alerta' }
    case 'red':
      return { toneClass: 'red', label: 'Crítico' }
    case 'gray':
      return { toneClass: 'gray', label: 'Sin señal' }
    default:
      return null
  }
}

export function worstTrafficTone(tones: TrafficTone[]): TrafficTone {
  if (tones.includes('red')) return 'red'
  if (tones.includes('amber')) return 'amber'
  if (tones.includes('green')) return 'green'
  return 'gray'
}

export function ratioToneWithThreshold(ratio: number | null, thresholdRatio: number): TrafficTone {
  if (ratio === null) return 'gray'
  if (ratio >= thresholdRatio) return 'red'
  if (ratio >= Math.max(0.1, thresholdRatio - 0.15)) return 'amber'
  return 'green'
}

export function readStoredThreshold(key: string, min: number, max: number, fallback: number): number {
  try {
    const raw = window.localStorage.getItem(key)
    if (raw === null || raw.trim() === '') return fallback
    const parsed = Number(raw)
    return Number.isFinite(parsed) && parsed >= min && parsed <= max ? parsed : fallback
  } catch {
    return fallback
  }
}

export function saveLocalThreshold(key: string, val: number): void {
  try {
    window.localStorage.setItem(key, String(val))
  } catch {
    /* ignore */
  }
}

export function statusDotInfo(state: string | undefined): { tone: TrafficTone; label: string } {
  if (state === 'UP') return { tone: 'green', label: 'Saludable' }
  if (state === 'DEGRADED') return { tone: 'amber', label: 'Degradado' }
  if (state === 'DOWN') return { tone: 'red', label: 'Caído' }
  return { tone: 'gray', label: 'Sin señal' }
}
