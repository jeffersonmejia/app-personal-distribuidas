import { useCallback, useEffect, useRef, useState } from 'react'
import { getOverview, getTopology } from '../../shared/api/client'
import type { ObservationState, ServiceNode } from '../../shared/api/contracts'
import { useResource } from '../../shared/api/useResource'
import { MetricChart } from '../../shared/ui/MetricChart'
import { EmptyState, ResourceMessage } from '../../shared/ui/ResourceMessage'
import { RefreshIntervalPicker, useSyncPulse } from '../../shared/ui/RefreshIntervalPicker'
import { SfIcon, type SfIconName } from '../../shared/ui/SfIcon'
import { OverviewSectionSkeleton, OverviewSkeleton } from '../../shared/ui/Skeleton'
import { useActiveApplication } from '../applications/ActiveApplicationContext'
import { useAuth } from '../auth/AuthContext'
import { useLiveEvents } from '../events/LiveEventsContext'

type HealthTone = 'accent' | 'blue' | 'red' | 'indigo' | 'cyan' | 'purple' | 'orange' | 'green' | 'teal' | 'pink'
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

const INTERNAL_CONTROL_PLANE_IDS = new Set(['aiops-app', 'aiops-postgres', 'aiops_db', 'prometheus'])

function getSupervisedMicroservices(nodes: ServiceNode[]): ServiceNode[] {
  return nodes.filter((n) => !INTERNAL_CONTROL_PLANE_IDS.has(n.id) && n.kind !== 'DATABASE')
}

function getUniformServicesSummary(services: ServiceNode[]): { label: string; tone: string; icon: SfIconName } | null {
  if (services.length === 0) return null
  const first = services[0].state
  if (!services.every((s) => s.state === first)) return null
  switch (first) {
    case 'UP':
      return { label: 'Todos saludables', tone: 'green', icon: 'checkmarkCircle' }
    case 'DEGRADED':
      return { label: 'Todos degradados', tone: 'amber', icon: 'exclamation' }
    case 'DOWN':
      return { label: 'Todos caídos', tone: 'red', icon: 'bolt' }
    default:
      return { label: 'Todos sin señal', tone: 'gray', icon: 'clock' }
  }
}

function stateTone(state: ObservationState): string {
  if (state === 'UP') return 'green'
  if (state === 'DEGRADED') return 'amber'
  if (state === 'DOWN') return 'red'
  return 'gray'
}

function formatCollectionStatus(status: string) {
  return TRAFFIC_LIGHT_STATES.find((item) => item.key === status) ?? TRAFFIC_LIGHT_STATES[3]
}

function healthTrafficMeta(tone: HealthTone): { toneClass: 'green' | 'amber' | 'red' | 'gray'; label: string } | null {
  switch (tone) {
    case 'green':
      return { toneClass: 'green', label: 'Normal' }
    case 'orange':
      return { toneClass: 'amber', label: 'Alerta' }
    case 'red':
      return { toneClass: 'red', label: 'Crítico' }
    default:
      return null
  }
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
  const traffic = value === null && !unavailableText
    ? { toneClass: 'gray' as const, label: 'Sin señal' }
    : healthTrafficMeta(tone)
  return (
    <article className="metric-card health-card health-tone-accent">
      <div className="health-card-top">
        <span className="health-icon-badge" aria-hidden="true">
          <SfIcon name={icon} size={15} />
        </span>
        <p>{label}</p>
        {traffic && (
          <span className={`status-traffic-pill service-node-pill tone-${traffic.toneClass}`}>
            <i className="traffic-dot" aria-hidden="true" />
            <span>{traffic.label}</span>
          </span>
        )}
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

function resourceTone(ratio: number | null): 'green' | 'amber' | 'red' | 'gray' {
  if (ratio === null) return 'gray'
  if (ratio >= 0.85) return 'red'
  if (ratio >= 0.7) return 'amber'
  return 'green'
}

function ResourceRingGauge({
  label,
  ratio,
  icon,
}: {
  label: string
  ratio: number | null
  icon: SfIconName
}) {
  const pct = ratio === null ? null : Math.min(100, Math.max(0, ratio * 100))
  const tone = resourceTone(ratio)
  const radius = 34
  const circumference = 2 * Math.PI * radius
  const dashOffset = pct === null ? circumference : circumference * (1 - pct / 100)
  const freePct = pct === null ? null : Math.max(0, 100 - pct)

  return (
    <article className="resource-gauge-card">
      <div className="resource-ring-wrap">
        <svg viewBox="0 0 84 84" className="resource-ring-svg" aria-hidden="true">
          <circle cx="42" cy="42" r={radius} className="resource-ring-track" />
          <circle
            cx="42"
            cy="42"
            r={radius}
            className={`resource-ring-fill tone-${tone}`}
            strokeDasharray={circumference}
            strokeDashoffset={dashOffset}
          />
        </svg>
        <div className="resource-ring-center">
          <SfIcon name={icon} size={14} />
          <strong>{pct === null ? 'N/D' : `${pct.toFixed(1)}%`}</strong>
        </div>
      </div>
      <div className="resource-gauge-copy">
        <strong>{label}</strong>
        <span>{freePct === null ? 'Sin muestra reciente' : `${freePct.toFixed(1)}% libre`}</span>
        <small>Umbral alerta: 85%</small>
      </div>
    </article>
  )
}

function ServiceResourceBar({ label, ratio }: { label: string; ratio: number | null }) {
  const pct = ratio === null ? null : Math.min(100, Math.max(0, ratio * 100))
  const tone = resourceTone(ratio)
  return (
    <div className="service-res-bar-row">
      <div className="service-res-bar-head">
        <span>{label}</span>
        <strong>{pct === null ? 'N/D' : `${pct.toFixed(1)}%`}</strong>
      </div>
      <div className="service-res-bar-track" role="progressbar" aria-valuenow={pct ?? 0} aria-valuemin={0} aria-valuemax={100}>
        <div className={`service-res-bar-fill tone-${tone}`} style={{ width: `${pct ?? 0}%` }} />
      </div>
    </div>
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

  const [serviceNodes, setServiceNodes] = useState<ServiceNode[]>([])

  const load = useCallback(async () => {
    const [data, topo] = await Promise.all([
      getOverview(session!.accessToken),
      getTopology(session!.accessToken).catch(() => null),
    ])
    if (topo) setServiceNodes(topo.nodes)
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
            const supervisedServices = getSupervisedMicroservices(serviceNodes)
            const uniformSummary = getUniformServicesSummary(supervisedServices)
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
                      {supervisedServices.length > 0 && (
                        <>
                          <div className="ios-app-menu-divider" />
                          <div className="status-tooltip-services">
                            <span className="status-tooltip-section-label">Servicios</span>
                            {uniformSummary ? (
                              <span className={`status-service-chip tone-${uniformSummary.tone}`}>
                                <SfIcon name={uniformSummary.icon} size={13} />
                                <strong>{uniformSummary.label}</strong>
                              </span>
                            ) : (
                              <div className="status-service-chips">
                                {supervisedServices.map((svc) => (
                                  <span key={svc.id} className={`status-service-chip tone-${stateTone(svc.state)}`}>
                                    <i className={`traffic-dot tone-${stateTone(svc.state)}`} aria-hidden="true" />
                                    <SfIcon name="server" size={12} />
                                    <strong>{svc.name}</strong>
                                  </span>
                                ))}
                              </div>
                            )}
                          </div>
                        </>
                      )}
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
                          <HealthMetric label="Solicitudes por segundo" value={overview.requestsPerSecond} unit=" / s" icon="waveform" tone="accent" />
                          <HealthMetric label="Respuestas HTTP 5xx" value={overview.http5xxRate === null ? null : overview.http5xxRate * 100} unit="%" icon="exclamation" tone="red" />
                          <HealthMetric label="Latencia p95" value={overview.httpP95Milliseconds} unit=" ms" icon="clock" tone="accent" />
                          <HealthMetric label="CPU del proceso" value={overview.processCpuUsageRatio === null ? null : overview.processCpuUsageRatio * 100} unit="%" icon="cpu" tone="accent" />
                          <HealthMetric label="RAM del sistema" value={overview.systemMemoryUsageRatio === null ? null : overview.systemMemoryUsageRatio * 100} unit="%" icon="memory" tone="accent" />
                          <HealthMetric label="Incidentes activos" value={overview.activeIncidentCount} unit="" icon="bolt" tone="red" />
                        </div>
                      </section>

                      <section className="health-section" aria-label="Tendencias principales">
                        <div className="chart-grid chart-grid-2">
                          <MetricChart title="Solicitudes" points={overview.requestHistory} suffix=" req/s" />
                          <MetricChart title="Latencia p95" points={overview.latencyHistory} suffix=" ms" />
                        </div>
                      </section>
                    </>
                  )}

                  {section === 'traffic' && (
                    <>
                      <section className="health-section" aria-label="Tráfico y latencia">
                        <div className="metric-grid">
                          <HealthMetric label="Solicitudes por segundo" value={overview.requestsPerSecond} unit=" / s" icon="waveform" tone="accent" />
                          <HealthMetric label="Respuestas HTTP 5xx" value={overview.http5xxRate === null ? null : overview.http5xxRate * 100} unit="%" icon="exclamation" tone="red" />
                          <HealthMetric label="Latencia p95" value={overview.httpP95Milliseconds} unit=" ms" icon="clock" tone="accent" />
                          <HealthMetric label="Latencia p50" value={overview.httpP50Milliseconds} unit=" ms" icon="clock" tone="accent" />
                          <HealthMetric label="Latencia p99" value={overview.httpP99Milliseconds} unit=" ms" icon="clock" tone="accent" />
                        </div>
                      </section>

                      <section className="health-section" aria-label="Historial de tráfico y latencia">
                        <div className="chart-grid">
                          <MetricChart title="Solicitudes" points={overview.requestHistory} suffix=" req/s" />
                          <MetricChart title="Errores HTTP 5xx" points={overview.errorHistory.map((point) => ({ ...point, value: point.value * 100 }))} suffix="%" />
                          <MetricChart title="Latencia p95" points={overview.latencyHistory} suffix=" ms" />
                          <MetricChart title="Latencia p50" points={overview.latencyP50History} suffix=" ms" />
                          <MetricChart title="Latencia p99" points={overview.latencyP99History} suffix=" ms" />
                        </div>
                      </section>
                    </>
                  )}

                  {section === 'resources' && (
                    <div className="page-stack">
                      <section className="health-section" aria-label="Recursos del sistema">
                        <div className="metric-grid">
                          <HealthMetric label="CPU del proceso" value={overview.processCpuUsageRatio === null ? null : overview.processCpuUsageRatio * 100} unit="%" icon="cpu" tone="accent" />
                          <HealthMetric label="RAM del sistema" value={overview.systemMemoryUsageRatio === null ? null : overview.systemMemoryUsageRatio * 100} unit="%" icon="memory" tone="accent" />
                          <HealthMetric label="Heap JVM" value={overview.jvmHeapUsageRatio === null ? null : overview.jvmHeapUsageRatio * 100} unit="%" icon="server" tone="accent" />
                        </div>
                      </section>

                      <div className="resources-visual-grid">
                        <section className="detail-card resources-panel" aria-label="Capacidad y márgenes">
                          <div className="dependencies-panel-title">
                            <span className="health-icon-badge" aria-hidden="true">
                              <SfIcon name="cpu" size={14} />
                            </span>
                            <div>
                              <h3>Capacidad y márgenes</h3>
                              <p>Uso actual frente al umbral operativo del 85%.</p>
                            </div>
                          </div>
                          <div className="resource-gauges-grid">
                            <ResourceRingGauge label="CPU del proceso" ratio={overview.processCpuUsageRatio} icon="cpu" />
                            <ResourceRingGauge label="RAM del sistema" ratio={overview.systemMemoryUsageRatio} icon="memory" />
                            <ResourceRingGauge label="Heap JVM" ratio={overview.jvmHeapUsageRatio} icon="server" />
                          </div>
                        </section>

                        <section className="detail-card resources-panel" aria-label="Consumo por microservicio">
                          <div className="dependencies-panel-title">
                            <span className="health-icon-badge" aria-hidden="true">
                              <SfIcon name="server" size={14} />
                            </span>
                            <div>
                              <h3>Consumo por microservicio</h3>
                              <p>Comparativa de CPU, RAM y memoria JVM por nodo.</p>
                            </div>
                          </div>
                          {supervisedServices.length === 0 ? (
                            <EmptyState>Sin datos individuales de microservicios.</EmptyState>
                          ) : (
                            <div className="service-res-list">
                              {supervisedServices.map((svc) => (
                                <article key={svc.id} className="service-res-item">
                                  <div className="service-res-item-head">
                                    <strong>{svc.name}</strong>
                                    <span className={`status-traffic-pill service-node-pill tone-${stateTone(svc.state)}`}>
                                      <i className="traffic-dot" aria-hidden="true" />
                                      <span>{formatCollectionStatus(svc.state).label}</span>
                                    </span>
                                  </div>
                                  <div className="service-res-bars">
                                    <ServiceResourceBar label="CPU" ratio={svc.processCpuUsageRatio} />
                                    <ServiceResourceBar label="RAM" ratio={svc.systemMemoryUsageRatio} />
                                    <ServiceResourceBar label="Heap JVM" ratio={svc.jvmHeapUsageRatio} />
                                  </div>
                                </article>
                              ))}
                            </div>
                          )}
                        </section>
                      </div>
                    </div>
                  )}

                  {section === 'operations' && (
                    <>
                      <section className="health-section" aria-label="Operación e incidentes">
                        <div className="metric-grid">
                          <HealthMetric label="Incidentes activos" value={overview.activeIncidentCount} unit="" icon="bolt" tone="pink" />
                          <HealthMetric label="Incidentes resueltos (24 h)" value={overview.resolvedIncidentCount24h} unit="" icon="checkmarkCircle" tone="green" />
                          <HealthMetric label="Recuperaciones (24 h)" value={overview.recoveryCount24h} unit="" icon="shieldCheck" tone="accent" unavailableText={overview.recoveryDataStatus === 'NOT_IMPLEMENTED' ? 'No implementado' : undefined} />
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
