import { useCallback, useEffect, useRef, useState } from 'react'
import { getOverview } from '../../shared/api/client'
import { useResource } from '../../shared/api/useResource'
import { MetricChart } from '../../shared/ui/MetricChart'
import { EmptyState, ResourceMessage } from '../../shared/ui/ResourceMessage'
import { RefreshIntervalPicker, useSyncPulse } from '../../shared/ui/RefreshIntervalPicker'
import { SfIcon, type SfIconName } from '../../shared/ui/SfIcon'
import { OverviewSectionSkeleton, OverviewSkeleton } from '../../shared/ui/Skeleton'
import { useActiveApplication } from '../applications/ActiveApplicationContext'
import { useAuth } from '../auth/AuthContext'
import { useLiveEvents } from '../events/LiveEventsContext'

type HealthTone = 'blue' | 'red' | 'indigo' | 'cyan' | 'purple' | 'orange' | 'green' | 'teal' | 'pink'
type OverviewSection = 'summary' | 'traffic' | 'resources' | 'operations'

const TRAFFIC_LIGHT_STATES = [
  {
    key: 'UP',
    tone: 'green',
    label: 'Saludable',
    hint: 'Operación normal en todos los servicios.',
  },
  {
    key: 'DEGRADED',
    tone: 'amber',
    label: 'Degradado',
    hint: 'Respuesta lenta con fallos parciales.',
  },
  {
    key: 'DOWN',
    tone: 'red',
    label: 'Caído',
    hint: 'Servicios críticos sin respuesta.',
  },
  {
    key: 'UNKNOWN',
    tone: 'gray',
    label: 'Sin señal',
    hint: 'Sin métricas recientes disponibles.',
  },
] as const

function formatCollectionStatus(status: string) {
  return TRAFFIC_LIGHT_STATES.find((item) => item.key === status) ?? TRAFFIC_LIGHT_STATES[3]
}

function HealthMetric({
  label,
  value,
  unit,
  icon,
  tone,
  unavailableText,
}: {
  label: string
  value: number | null
  unit: string
  icon: SfIconName
  tone: HealthTone
  unavailableText?: string
}) {
  return (
    <article className={`metric-card health-card health-tone-${tone}`}>
      <div className="health-card-top">
        <span className="health-icon-badge" aria-hidden="true">
          <SfIcon name={icon} size={15} />
        </span>
        <p>{label}</p>
      </div>
      <strong className="health-value">
        {unavailableText ? (
          <span className="health-unavailable">{unavailableText}</span>
        ) : value === null ? (
          <span className="health-unavailable">Desconocido</span>
        ) : (
          <>
            <span>{value.toLocaleString(undefined, { maximumFractionDigits: 2 })}</span>
            {unit && <span className="health-unit">{unit.trim()}</span>}
          </>
        )}
      </strong>
    </article>
  )
}

const SECTION_SKELETON_CONFIG: Record<OverviewSection, { cards: number; charts: number }> = {
  summary: { cards: 6, charts: 2 },
  traffic: { cards: 5, charts: 3 },
  resources: { cards: 3, charts: 0 },
  operations: { cards: 3, charts: 0 },
}

const SECTION_SKELETON_MS = 220

export function OverviewPage() {
  const { session } = useAuth()
  const { refreshMs } = useActiveApplication()
  const { lastEvent } = useLiveEvents()
  const { lastSyncedAt, justUpdated, markSynced } = useSyncPulse()
  const [section, setSection] = useState<OverviewSection>('summary')
  const [sectionLoading, setSectionLoading] = useState(false)
  const [initialSkeleton, setInitialSkeleton] = useState(true)
  const sectionTimerRef = useRef<number | null>(null)

  const load = useCallback(async () => {
    const data = await getOverview(session!.accessToken)
    markSynced()
    return data
  }, [session, markSynced])
  const resource = useResource(load, lastEvent, refreshMs)

  useEffect(() => {
    const timer = window.setTimeout(() => setInitialSkeleton(false), SECTION_SKELETON_MS)
    return () => {
      window.clearTimeout(timer)
      if (sectionTimerRef.current !== null) window.clearTimeout(sectionTimerRef.current)
    }
  }, [])

  const selectSection = (next: OverviewSection) => {
    if (next === section) return
    setSection(next)
    setSectionLoading(true)
    if (sectionTimerRef.current !== null) window.clearTimeout(sectionTimerRef.current)
    sectionTimerRef.current = window.setTimeout(() => {
      setSectionLoading(false)
      sectionTimerRef.current = null
    }, SECTION_SKELETON_MS)
  }

  return (
    <div className="page-stack">
      <div className="page-heading">
        <div>
          <h2>Inicio</h2>
          <p>Resumen de salud y telemetría de tus servicios.</p>
        </div>
      </div>

      {initialSkeleton ? (
        <OverviewSkeleton />
      ) : (
        <ResourceMessage state={resource} onRetry={resource.reload} loadingFallback={<OverviewSkeleton />}>
          {(overview) => {
            const statusInfo = formatCollectionStatus(overview.collectionStatus)
            const skeletonConfig = SECTION_SKELETON_CONFIG[section]
            return (
              <>
                <div className="overview-toolbar">
                  <div className="ios-segmented-control" role="tablist" aria-label="Subsecciones de inicio">
                    <button
                      type="button"
                      role="tab"
                      aria-selected={section === 'summary'}
                      className={`ios-segment${section === 'summary' ? ' is-active' : ''}`}
                      onClick={() => selectSection('summary')}
                    >
                      Resumen
                    </button>
                    <button
                      type="button"
                      role="tab"
                      aria-selected={section === 'traffic'}
                      className={`ios-segment${section === 'traffic' ? ' is-active' : ''}`}
                      onClick={() => selectSection('traffic')}
                    >
                      Tráfico y latencia
                    </button>
                    <button
                      type="button"
                      role="tab"
                      aria-selected={section === 'resources'}
                      className={`ios-segment${section === 'resources' ? ' is-active' : ''}`}
                      onClick={() => selectSection('resources')}
                    >
                      Recursos
                    </button>
                    <button
                      type="button"
                      role="tab"
                      aria-selected={section === 'operations'}
                      className={`ios-segment${section === 'operations' ? ' is-active' : ''}`}
                      onClick={() => selectSection('operations')}
                    >
                      Operación
                    </button>
                  </div>

                <div className="overview-inline-status" aria-label="Estado y actualización">
                  <div className="status-popover-wrap" tabIndex={0} aria-describedby="traffic-light-tooltip">
                    <span className={`status-traffic-pill tone-${statusInfo.tone}`}>
                      <i className="traffic-dot" aria-hidden="true" />
                      <span>{statusInfo.label}</span>
                    </span>
                    <div id="traffic-light-tooltip" className="status-tooltip-card" role="tooltip">
                      <div className="status-tooltip-current">
                        <strong>Estado actual: {statusInfo.label}</strong>
                        <p>{statusInfo.hint}</p>
                      </div>
                      <div className="ios-app-menu-divider" />
                      <ul className="traffic-legend">
                        {TRAFFIC_LIGHT_STATES.map((item) => (
                          <li key={item.key} className={item.key === statusInfo.key ? 'is-current' : ''}>
                            <i className={`traffic-dot tone-${item.tone}`} aria-hidden="true" />
                            <div>
                              <strong>{item.label}</strong>
                              <span>{item.hint}</span>
                            </div>
                          </li>
                        ))}
                      </ul>
                    </div>
                  </div>

                  <RefreshIntervalPicker lastSyncedAt={lastSyncedAt} justUpdated={justUpdated} />
                </div>
              </div>

              {overview.collectionStatus === 'UNKNOWN' && (
                <EmptyState>
                  La fuente de métricas aún no tiene una observación confiable. No se interpreta como saludable.
                </EmptyState>
              )}

              {sectionLoading ? (
                <OverviewSectionSkeleton cards={skeletonConfig.cards} charts={skeletonConfig.charts} />
              ) : (
                <div key={section} className="section-fade-in">
                  {section === 'summary' && (
                    <>
                      <section className="health-section" aria-label="Indicadores clave">
                        <div className="metric-grid">
                          <HealthMetric label="Solicitudes por segundo" value={overview.requestsPerSecond} unit=" / s" icon="waveform" tone="blue" />
                          <HealthMetric label="Respuestas HTTP 5xx" value={overview.http5xxRate === null ? null : overview.http5xxRate * 100} unit="%" icon="exclamation" tone="red" />
                          <HealthMetric label="Latencia p95" value={overview.httpP95Milliseconds} unit=" ms" icon="clock" tone="indigo" />
                          <HealthMetric label="CPU del proceso" value={overview.processCpuUsageRatio === null ? null : overview.processCpuUsageRatio * 100} unit="%" icon="cpu" tone="orange" />
                          <HealthMetric label="RAM del sistema" value={overview.systemMemoryUsageRatio === null ? null : overview.systemMemoryUsageRatio * 100} unit="%" icon="memory" tone="green" />
                          <HealthMetric label="Incidentes activos" value={overview.activeIncidentCount} unit="" icon="bolt" tone="pink" />
                        </div>
                      </section>

                      <section className="health-section" aria-label="Tendencias principales">
                        <div className="chart-grid chart-grid-2">
                          <MetricChart title="Solicitudes" points={overview.requestHistory} suffix=" req/s" accentColor="#007AFF" />
                          <MetricChart title="Latencia p95" points={overview.latencyHistory} suffix=" ms" accentColor="#5856D6" />
                        </div>
                      </section>
                    </>
                  )}

                  {section === 'traffic' && (
                    <>
                      <section className="health-section" aria-label="Tráfico y latencia">
                        <div className="metric-grid">
                          <HealthMetric label="Solicitudes por segundo" value={overview.requestsPerSecond} unit=" / s" icon="waveform" tone="blue" />
                          <HealthMetric label="Respuestas HTTP 5xx" value={overview.http5xxRate === null ? null : overview.http5xxRate * 100} unit="%" icon="exclamation" tone="red" />
                          <HealthMetric label="Latencia p95" value={overview.httpP95Milliseconds} unit=" ms" icon="clock" tone="indigo" />
                          <HealthMetric label="Latencia p50" value={overview.httpP50Milliseconds} unit=" ms" icon="clock" tone="cyan" />
                          <HealthMetric label="Latencia p99" value={overview.httpP99Milliseconds} unit=" ms" icon="clock" tone="purple" />
                        </div>
                      </section>

                      <section className="health-section" aria-label="Historial de tráfico y latencia">
                        <div className="chart-grid">
                          <MetricChart title="Solicitudes" points={overview.requestHistory} suffix=" req/s" accentColor="#007AFF" />
                          <MetricChart title="Errores HTTP 5xx" points={overview.errorHistory.map((point) => ({ ...point, value: point.value * 100 }))} suffix="%" accentColor="#FF3B30" />
                          <MetricChart title="Latencia p95" points={overview.latencyHistory} suffix=" ms" accentColor="#5856D6" />
                          <MetricChart title="Latencia p50" points={overview.latencyP50History} suffix=" ms" accentColor="#30B0C7" />
                          <MetricChart title="Latencia p99" points={overview.latencyP99History} suffix=" ms" accentColor="#AF52DE" />
                        </div>
                      </section>
                    </>
                  )}

                  {section === 'resources' && (
                    <section className="health-section" aria-label="Recursos del sistema">
                      <div className="metric-grid">
                        <HealthMetric label="CPU del proceso" value={overview.processCpuUsageRatio === null ? null : overview.processCpuUsageRatio * 100} unit="%" icon="cpu" tone="orange" />
                        <HealthMetric label="RAM del sistema" value={overview.systemMemoryUsageRatio === null ? null : overview.systemMemoryUsageRatio * 100} unit="%" icon="memory" tone="green" />
                        <HealthMetric label="Heap JVM" value={overview.jvmHeapUsageRatio === null ? null : overview.jvmHeapUsageRatio * 100} unit="%" icon="server" tone="teal" />
                      </div>
                    </section>
                  )}

                  {section === 'operations' && (
                    <>
                      <section className="health-section" aria-label="Operación e incidentes">
                        <div className="metric-grid">
                          <HealthMetric label="Incidentes activos" value={overview.activeIncidentCount} unit="" icon="bolt" tone="pink" />
                          <HealthMetric label="Incidentes resueltos (24 h)" value={overview.resolvedIncidentCount24h} unit="" icon="checkmarkCircle" tone="green" />
                          <HealthMetric label="Recuperaciones (24 h)" value={overview.recoveryCount24h} unit="" icon="shieldCheck" tone="blue" unavailableText={overview.recoveryDataStatus === 'NOT_IMPLEMENTED' ? 'No implementado' : undefined} />
                        </div>
                      </section>
                      {overview.recoveryDataStatus === 'NOT_IMPLEMENTED' && (
                        <p className="data-limit">
                          El conteo de recuperaciones todavía no está implementado. Este valor se muestra como “No implementado”, nunca como cero.
                        </p>
                      )}
                    </>
                  )}
                </div>
              )}
            </>
          )
        }}
      </ResourceMessage>
      )}
    </div>
  )
}
