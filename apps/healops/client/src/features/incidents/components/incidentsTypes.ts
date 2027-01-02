import type { IncidentSummary } from '../../../shared/api/contracts'
import type { SfIconName } from '../../../shared/ui/SfIcon'

export type DetectionOrigin = 'RULES' | 'MODEL' | 'MANUAL'
export type StatusFilter = 'ALL' | 'PENDING' | 'RESOLVED'
export type SortColumn = 'category' | 'service' | 'origin' | 'status' | 'time'
export type SortDirection = 'asc' | 'desc'

export interface OnnxPrediction {
  label: string
  confidence: number
  probabilities: Record<string, number>
  inferenceMicros: number
}

export interface ServiceOnnxInference {
  serviceId: string
  serviceName: string
  features: number[]
  diagnosis: OnnxPrediction
  incidentInNext60s: boolean
  incidentProbability60s: number
  predictionInferenceMicros: number
}

export interface OnnxDecisionItem {
  id: string
  serviceId: string
  serviceName: string
  diagnosisLabel: string
  confidence: number
  incidentProbability60s: number
  severity: 'CRITICAL' | 'WARNING' | string
  mode: 'auto_mitigated' | 'human_approval' | string
  source?: 'MODEL' | 'RULES' | string
  justification?: string
  proposedAction: string
  status: 'pending_approval' | 'auto_executed' | 'approved_executed' | 'rejected' | string
  summary: string
  decidedBy: string | null
  createdAt: string
  updatedAt: string
}

export interface LiveModelInferenceResponse {
  modelActive: boolean
  runId: string | null
  diagnosisTrees: number
  predictionTrees: number
  services: ServiceOnnxInference[]
  decisions: OnnxDecisionItem[]
}

export type IncidentCategoryKey = 'LAT' | 'DIS' | 'ERR' | 'REC' | 'BDD' | 'GRP' | 'SEG' | 'PRV'

export interface IncidentCategoryMeta {
  key: IncidentCategoryKey
  label: string
  icon: SfIconName
}

export interface GroupedIncidentDecision {
  hashId: string
  category: IncidentCategoryMeta
  key: string
  serviceId: string
  serviceName: string
  diagnosisLabel: string
  source: 'MODEL' | 'RULES'
  status: OnnxDecisionItem['status']
  pendingAction: OnnxDecisionItem | null
  latestAction: OnnxDecisionItem
  startedAt: string
  endedAt: string
  actions: OnnxDecisionItem[]
}

export type UnifiedIncidentRow =
  | {
      kind: 'decision'
      rowKey: string
      hashId: string
      rawId: string
      category: IncidentCategoryMeta
      serviceId: string
      serviceName: string
      origin: DetectionOrigin
      diagnosis: string
      statusText: string
      statusTone: 'green' | 'amber' | 'red' | 'gray'
      statusIcon: SfIconName
      isPending: boolean
      isResolved: boolean
      timestampIso: string
      timestampMs: number
      startedAt: string
      endedAt: string
      actionsCount: number
      group: GroupedIncidentDecision
    }
  | {
      kind: 'historical'
      rowKey: string
      hashId: string
      rawId: string
      category: IncidentCategoryMeta
      serviceId: string
      serviceName: string
      origin: DetectionOrigin
      diagnosis: string
      statusText: string
      statusTone: 'green' | 'amber' | 'red' | 'gray'
      statusIcon: SfIconName
      isPending: boolean
      isResolved: boolean
      timestampIso: string
      timestampMs: number
      startedAt: string
      endedAt: string
      incident: IncidentSummary
    }

export interface DrawerTimelineRow {
  key: string
  label: string
  detail: string | null
  detailSegments?: Array<string | { key: string; bold: string }>
  timestampIso: string
  tone: 'green' | 'amber' | 'red' | 'accent' | 'gray'
  count: number
}

export const SECTION_SKELETON_MS = 220
export const INTERNAL_CONTROL_PLANE_IDS = new Set(['aiops-app', 'aiops-postgres', 'aiops_db', 'prometheus'])
export const INCIDENT_GROUP_WINDOW_MS = 15 * 60 * 1000
export const INCIDENTS_SEEN_KEY = 'healops.incidents.lastSeenAtMs'

export const CATEGORY_LIST: ReadonlyArray<{ key: IncidentCategoryKey; label: string }> = [
  { key: 'LAT', label: 'Latencia' },
  { key: 'DIS', label: 'Disponibilidad' },
  { key: 'ERR', label: 'Errores 5xx' },
  { key: 'REC', label: 'Recursos' },
  { key: 'BDD', label: 'Base de datos' },
  { key: 'GRP', label: 'Cascada gRPC' },
  { key: 'SEG', label: 'Tráfico anómalo' },
  { key: 'PRV', label: 'Preventivo' },
]
