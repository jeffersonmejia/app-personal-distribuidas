import type { AppModuleKey, ObservationState } from '../../../shared/api/contracts'
import type { SfIconName } from '../../../shared/ui/SfIcon'

export interface IslandTelemetrySnapshot {
  p95Ms: number | null
  http5xxRate: number | null
  activeIncidentCount: number | null
  metricsAgeSeconds: number | null
}

export interface IslandAlert {
  id: string
  tone: 'red' | 'amber' | 'green' | 'accent'
  icon: SfIconName
  title: string
  detail: string
  route?: string
  sticky?: boolean
}

export type GaugeTone = 'ok' | 'warn' | 'crit'
export type NavGroupKey = 'observability' | 'control' | 'admin'
export type BackendLinkState = 'online' | 'reconnecting' | 'offline'

export interface NavDestination {
  moduleKey: AppModuleKey
  to: string
  label: string
  icon: SfIconName
  group: NavGroupKey
  end?: boolean
}

export const ISLAND_REFRESH_PRESETS = [
  { label: '5 s', seconds: 5 },
  { label: '15 s', seconds: 15 },
  { label: '30 s', seconds: 30 },
  { label: '1 min', seconds: 60 },
] as const

export function detectMacPlatform(): boolean {
  if (typeof navigator === 'undefined') return false
  const nav = navigator as Navigator & { userAgentData?: { platform?: string } }
  const platform = nav.userAgentData?.platform ?? navigator.platform ?? ''
  return /mac/i.test(platform)
}

export const IS_MAC_PLATFORM = detectMacPlatform()
export const ISLAND_SHORTCUT_LABEL = IS_MAC_PLATFORM ? '⌘K' : 'Ctrl K'

export const NAV_GROUPS: ReadonlyArray<{ key: NavGroupKey; label: string }> = [
  { key: 'observability', label: 'Observabilidad' },
  { key: 'control', label: 'Control' },
  { key: 'admin', label: 'Administración' },
]

export const NAV_DESTINATIONS: NavDestination[] = [
  { moduleKey: 'overview', to: '/', label: 'Resumen', icon: 'waveform', group: 'observability', end: true },
  { moduleKey: 'topology', to: '/services', label: 'Topología', icon: 'server', group: 'observability' },
  { moduleKey: 'incidents', to: '/incidents', label: 'Incidentes', icon: 'clock', group: 'observability' },
  { moduleKey: 'logs', to: '/logs', label: 'Registros', icon: 'docText', group: 'observability' },
  { moduleKey: 'lab', to: '/lab', label: 'Laboratorio', icon: 'flask', group: 'control' },
  { moduleKey: 'audit', to: '/audit', label: 'Auditoría', icon: 'lock', group: 'control' },
  { moduleKey: 'management', to: '/management', label: 'Gestión', icon: 'shieldCheck', group: 'admin' },
  { moduleKey: 'model', to: '/model', label: 'Modelo', icon: 'cpu', group: 'admin' },
  { moduleKey: 'settings', to: '/settings', label: 'Ajustes', icon: 'gear', group: 'admin' },
]

export function formatIslandStatus(
  status: ObservationState,
): { label: string; tone: 'green' | 'amber' | 'red' | 'gray' } {
  if (status === 'UP') return { label: 'Saludable', tone: 'green' }
  if (status === 'DEGRADED') return { label: 'Degradado', tone: 'amber' }
  if (status === 'DOWN') return { label: 'Caído', tone: 'red' }
  return { label: 'Esperando métricas…', tone: 'gray' }
}

export function computeTelemetryGauge(
  value: number | null,
  threshold: number,
  warnRatio = 0.7,
): { pct: number; tone: GaugeTone } {
  if (value === null || !Number.isFinite(value) || threshold <= 0) {
    return { pct: 0, tone: 'ok' }
  }
  const ratio = value / threshold
  if (ratio >= 1) return { pct: 100, tone: 'crit' }
  if (ratio >= warnRatio) return { pct: Math.min(96, Math.max(22, Math.round(ratio * 100))), tone: 'warn' }
  if (value <= 0) return { pct: 10, tone: 'ok' }
  return { pct: Math.min(92, Math.max(14, Math.round(ratio * 100))), tone: 'ok' }
}

export function computeIncidentGauge(count: number | null): { pct: number; tone: GaugeTone } {
  if (count === null) return { pct: 0, tone: 'ok' }
  if (count <= 0) return { pct: 10, tone: 'ok' }
  if (count === 1) return { pct: 48, tone: 'warn' }
  return { pct: Math.min(100, Math.round((count / 3) * 100)), tone: 'crit' }
}

export function formatWsStatus(
  connection: 'offline' | 'connecting' | 'connected' | 'reconnecting',
): { label: string; tone: 'green' | 'amber' | 'gray' } {
  if (connection === 'connected') return { label: 'En vivo', tone: 'green' }
  if (connection === 'connecting') return { label: 'Conectando', tone: 'amber' }
  if (connection === 'reconnecting') return { label: 'Reconectando', tone: 'amber' }
  return { label: 'Sin conexión', tone: 'gray' }
}

export function getIslandIconAnimClass(icon: SfIconName): string {
  if (icon === 'sun' || icon === 'moon') return 'island-anim-theme'
  if (icon === 'refresh') return 'island-anim-spin'
  if (icon === 'sliders' || icon === 'eye') return 'island-anim-pulse'
  return 'island-anim-pop'
}

export function formatFreshness(lastPolledAt: number | null, nowMs: number): string {
  if (lastPolledAt === null) return 'Sin datos'
  const elapsed = Math.max(0, Math.floor((nowMs - lastPolledAt) / 1000))
  if (elapsed < 5) return 'Ahora'
  if (elapsed < 60) return `hace ${elapsed}s`
  const mins = Math.floor(elapsed / 60)
  if (mins < 60) return `hace ${mins}m`
  return `hace ${Math.floor(mins / 60)}h`
}

export function resolvePageTitle(pathname: string): string {
  const section =
    pathname === '/' || pathname === ''
      ? null
      : pathname.startsWith('/services')
        ? 'Topología'
        : pathname.startsWith('/incidents')
          ? 'Incidentes'
          : pathname.startsWith('/logs')
            ? 'Registros'
            : pathname.startsWith('/audit')
              ? 'Auditoría'
              : pathname.startsWith('/management')
                ? 'Gestión'
                : pathname.startsWith('/model')
                  ? 'Modelo'
                  : pathname.startsWith('/settings')
                    ? 'Ajustes'
                    : pathname.startsWith('/rules')
                      ? 'Reglas'
                      : pathname.startsWith('/profile')
                        ? 'Perfil'
                        : null
  return section ? `${section} · HealOps` : 'HealOps'
}

export function resolveCriticalFaultTitle(diagnosisLabel: string): string {
  if (diagnosisLabel === 'elevated_latency') return 'Latencia crítica'
  if (diagnosisLabel === 'http_5xx') return 'Errores 5xx críticos'
  if (diagnosisLabel === 'resource_saturation') return 'Recursos saturados'
  if (diagnosisLabel === 'db_pool_exhaustion') return 'Pool de BD agotado'
  if (diagnosisLabel === 'grpc_cascade_failure') return 'Cascada gRPC'
  if (diagnosisLabel === 'traffic_anomaly_abuse') return 'Tráfico anómalo'
  return 'Fallo crítico'
}
