import { DEFAULT_ACCENT_COLOR } from '../../../shared/theme/initializeTheme'
import type {
  ApplicationEnvironment,
  RuleThresholds,
  SupervisedApplicationDetail,
  SupervisedServiceInput,
  SupervisedServiceKind,
  UpsertSupervisedApplicationRequest,
} from '../../../shared/api/contracts'

export type EditorSection = 'general' | 'thresholds' | 'services' | 'secrets'
export type SettingsTab = 'applications' | 'rules' | 'api'

export interface SettingsFeedback {
  kind: 'success' | 'error'
  text: string
}

export interface ServiceRowDraft {
  serviceKey: string
  displayName: string
  kind: SupervisedServiceKind
  baseUrl: string
  healthPath: string
  metricsPath: string
  dependsOnText: string
}

export interface ApplicationFormDraft {
  slug: string
  name: string
  description: string
  environment: ApplicationEnvironment
  enabled: boolean
  accentColor: string
  prometheusBaseUrl: string
  scrapeIntervalSeconds: string
  thresholds: {
    http5xxRateThreshold: string
    latencyP95MsThreshold: string
    cpuUsageThreshold: string
    memoryUsageThreshold: string
    staleAfterSeconds: string
  }
  services: ServiceRowDraft[]
}

export interface SecretFormDraft {
  secretKey: string
  value: string
  description: string
}

export const SERVICES_PER_PAGE = 5
export const SECRETS_PER_PAGE = 5

export const SETTINGS_TABS: Array<{ id: SettingsTab; label: string }> = [
  { id: 'applications', label: 'Aplicaciones' },
  { id: 'rules', label: 'Reglas' },
  { id: 'api', label: 'API' },
]

export function parseSettingsTab(raw: string | null): SettingsTab | null {
  if (raw === 'applications') return 'applications'
  if (raw === 'rules') return 'rules'
  if (raw === 'api') return 'api'
  return null
}

export function emptyServiceRow(): ServiceRowDraft {
  return {
    serviceKey: '',
    displayName: '',
    kind: 'SERVICE',
    baseUrl: 'http://127.0.0.1:8081',
    healthPath: '/actuator/health/readiness',
    metricsPath: '/actuator/prometheus',
    dependsOnText: '',
  }
}

export function emptyApplicationDraft(): ApplicationFormDraft {
  return {
    slug: '',
    name: '',
    description: '',
    environment: 'LOCAL',
    enabled: true,
    accentColor: DEFAULT_ACCENT_COLOR,
    prometheusBaseUrl: 'http://127.0.0.1:9090',
    scrapeIntervalSeconds: '3',
    thresholds: {
      http5xxRateThreshold: '0.01',
      latencyP95MsThreshold: '500',
      cpuUsageThreshold: '0.85',
      memoryUsageThreshold: '0.85',
      staleAfterSeconds: '15',
    },
    services: [],
  }
}

export function detailToDraft(detail: SupervisedApplicationDetail): ApplicationFormDraft {
  return {
    slug: detail.slug,
    name: detail.name,
    description: detail.description ?? '',
    environment: detail.environment,
    enabled: detail.enabled,
    accentColor: detail.accentColor || DEFAULT_ACCENT_COLOR,
    prometheusBaseUrl: detail.prometheusBaseUrl,
    scrapeIntervalSeconds: String(detail.scrapeIntervalSeconds),
    thresholds: {
      http5xxRateThreshold: String(detail.thresholds.http5xxRateThreshold),
      latencyP95MsThreshold: String(detail.thresholds.latencyP95MsThreshold),
      cpuUsageThreshold: String(detail.thresholds.cpuUsageThreshold),
      memoryUsageThreshold: String(detail.thresholds.memoryUsageThreshold),
      staleAfterSeconds: String(detail.thresholds.staleAfterSeconds),
    },
    services: detail.services.map((service) => ({
      serviceKey: service.serviceKey,
      displayName: service.displayName,
      kind: service.kind,
      baseUrl: service.baseUrl,
      healthPath: service.healthPath,
      metricsPath: service.metricsPath,
      dependsOnText: service.dependsOn.join(', '),
    })),
  }
}

export function draftToRequest(draft: ApplicationFormDraft): UpsertSupervisedApplicationRequest {
  const thresholds: RuleThresholds = {
    http5xxRateThreshold: Number(draft.thresholds.http5xxRateThreshold),
    latencyP95MsThreshold: Number(draft.thresholds.latencyP95MsThreshold),
    cpuUsageThreshold: Number(draft.thresholds.cpuUsageThreshold),
    memoryUsageThreshold: Number(draft.thresholds.memoryUsageThreshold),
    staleAfterSeconds: Number(draft.thresholds.staleAfterSeconds),
  }
  const services: SupervisedServiceInput[] = draft.services.map((row) => ({
    serviceKey: row.serviceKey.trim(),
    displayName: row.displayName.trim(),
    kind: row.kind,
    baseUrl: row.baseUrl.trim(),
    healthPath: row.healthPath.trim(),
    metricsPath: row.metricsPath.trim(),
    dependsOn: row.dependsOnText
      .split(',')
      .map((item) => item.trim())
      .filter(Boolean),
  }))

  return {
    slug: draft.slug.trim(),
    name: draft.name.trim(),
    description: draft.description.trim() || null,
    environment: draft.environment,
    enabled: draft.enabled,
    accentColor: draft.accentColor || DEFAULT_ACCENT_COLOR,
    prometheusBaseUrl: draft.prometheusBaseUrl.trim(),
    scrapeIntervalSeconds: Number(draft.scrapeIntervalSeconds),
    thresholds,
    services,
  }
}

export function formatRatioPercent(raw: string): string {
  const value = Number(raw)
  if (!Number.isFinite(value)) return 'valor inválido'
  return `${(value * 100).toFixed(value < 0.1 ? 1 : 0)}%`
}

const SPANISH_SHORT_MONTHS = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'] as const

function formatSpanishTime(date: Date): string {
  const hours = String(date.getHours()).padStart(2, '0')
  const minutes = String(date.getMinutes()).padStart(2, '0')
  return `${hours}:${minutes}`
}

export function formatSpanishRelativeDate(iso: string): { label: string; full: string } {
  const date = new Date(iso)
  const ts = date.getTime()
  if (!Number.isFinite(ts)) return { label: '—', full: iso }

  const full = new Intl.DateTimeFormat('es', {
    dateStyle: 'medium',
    timeStyle: 'medium',
  }).format(date)

  const now = new Date()
  const diffMs = now.getTime() - ts
  const diffSec = Math.floor(diffMs / 1000)

  if (diffSec >= 0 && diffSec < 60) {
    return { label: 'Ahora', full }
  }
  if (diffSec >= 60 && diffSec < 3600) {
    const mins = Math.floor(diffSec / 60)
    return { label: `Hace ${mins} min`, full }
  }

  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime()
  const startOfTarget = new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime()
  const dayDiff = Math.round((startOfToday - startOfTarget) / 86_400_000)
  const hhmm = formatSpanishTime(date)

  if (dayDiff === 0) {
    return { label: `Hoy, ${hhmm}`, full }
  }
  if (dayDiff === 1) {
    return { label: `Ayer, ${hhmm}`, full }
  }

  const day = date.getDate()
  const month = SPANISH_SHORT_MONTHS[date.getMonth()] ?? ''
  if (date.getFullYear() === now.getFullYear()) {
    return { label: `${day} ${month}, ${hhmm}`, full }
  }
  return { label: `${day} ${month} ${date.getFullYear()}, ${hhmm}`, full }
}

export function slugifyName(name: string): string {
  return name
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
}
