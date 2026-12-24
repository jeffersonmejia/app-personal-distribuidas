import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Background, Controls, Handle, Position, ReactFlow, type Node, type NodeProps } from '@xyflow/react'
import '@xyflow/react/dist/style.css'
import { getTopology } from '../../shared/api/client'
import type { ObservationState, ServiceNode } from '../../shared/api/contracts'
import { useResource } from '../../shared/api/useResource'
import { EmptyState, ResourceMessage } from '../../shared/ui/ResourceMessage'
import { RefreshIntervalPicker, useSyncPulse } from '../../shared/ui/RefreshIntervalPicker'
import { SfIcon, type SfIconName } from '../../shared/ui/SfIcon'
import { OverviewSectionSkeleton, OverviewSkeleton, ServicesTopologySkeleton } from '../../shared/ui/Skeleton'
import { useActiveApplication } from '../applications/ActiveApplicationContext'
import { useAuth } from '../auth/AuthContext'
import { useLiveEvents } from '../events/LiveEventsContext'
import { TopologyTextAlternative } from './TopologyTextAlternative'
import { sourceHandleId, targetHandleId, toFlowEdges } from './topology'

type ServicesSection = 'summary' | 'topology' | 'dependencies'
type HealthTone = 'blue' | 'red' | 'indigo' | 'orange' | 'green' | 'teal' | 'pink'
type ServiceNodeData = Record<string, unknown> & { service: ServiceNode }
export type FlowNode = Node<ServiceNodeData, 'serviceNode'>

const SECTION_SKELETON_MS = 220

const TRAFFIC_LIGHT_STATES = [
  { key: 'UP', tone: 'green', label: 'Saludable', hint: 'Operación normal en todos los servicios.' },
  { key: 'DEGRADED', tone: 'amber', label: 'Degradado', hint: 'Respuesta lenta con fallos parciales.' },
  { key: 'DOWN', tone: 'red', label: 'Caído', hint: 'Servicios críticos sin respuesta.' },
  { key: 'UNKNOWN', tone: 'gray', label: 'Sin señal', hint: 'Sin métricas recientes disponibles.' },
] as const

function getTrafficState(state: ObservationState) {
  return TRAFFIC_LIGHT_STATES.find((item) => item.key === state) ?? TRAFFIC_LIGHT_STATES[3]
}

function deriveOverallServiceState(nodes: ServiceNode[]): ObservationState {
  if (nodes.length === 0) return 'UNKNOWN'
  if (nodes.some((n) => n.state === 'DOWN')) return 'DOWN'
  if (nodes.some((n) => n.state === 'DEGRADED')) return 'DEGRADED'
  if (nodes.every((n) => n.state === 'UP')) return 'UP'
  if (nodes.some((n) => n.state === 'UP')) return 'DEGRADED'
  return 'UNKNOWN'
}

function kindLabel(kind: ServiceNode['kind']): string {
  if (kind === 'DATABASE') return 'Base de datos'
  if (kind === 'APPLICATION') return 'Aplicación'
  return 'Microservicio'
}

function ServiceSummaryKpi({
  label,
  value,
  icon,
  tone,
}: {
  label: string
  value: number
  icon: SfIconName
  tone: HealthTone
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
        <span>{value}</span>
      </strong>
    </article>
  )
}

export function ServiceNodeCard({ data, selected }: NodeProps<FlowNode>) {
  const service = data.service
  const traffic = getTrafficState(service.state)
  return (
    <div className={`service-node${selected ? ' service-node-selected' : ''}`}>
      <Handle id={targetHandleId} type="target" position={Position.Left} className="service-flow-handle" />
      <div className="service-node-title">
        <span className="kind-dot">{service.kind === 'DATABASE' ? 'DB' : service.kind === 'APPLICATION' ? 'APP' : 'SVC'}</span>
        <strong>{service.name}</strong>
      </div>
      <span className={`status-traffic-pill service-node-pill tone-${traffic.tone}`}>
        <i className="traffic-dot" aria-hidden="true" />
        <span>{traffic.label}</span>
      </span>
      <dl className="node-metrics">
        <div><dt>RPS</dt><dd>{service.requestsPerSecond?.toFixed(2) ?? 'Desconocido'}</dd></div>
        <div><dt>p50</dt><dd>{service.httpP50Milliseconds === null ? 'Desconocido' : `${service.httpP50Milliseconds.toFixed(1)} ms`}</dd></div>
        <div><dt>p95</dt><dd>{service.httpP95Milliseconds === null ? 'Desconocido' : `${service.httpP95Milliseconds.toFixed(1)} ms`}</dd></div>
        <div><dt>p99</dt><dd>{service.httpP99Milliseconds === null ? 'Desconocido' : `${service.httpP99Milliseconds.toFixed(1)} ms`}</dd></div>
        <div><dt>5xx</dt><dd>{service.http5xxRate === null ? 'Desconocido' : `${(service.http5xxRate * 100).toFixed(2)}%`}</dd></div>
        <div><dt>RAM</dt><dd>{service.systemMemoryUsageRatio === null ? 'Desconocido' : `${(service.systemMemoryUsageRatio * 100).toFixed(1)}%`}</dd></div>
      </dl>
      <Handle id={sourceHandleId} type="source" position={Position.Right} className="service-flow-handle" />
    </div>
  )
}

const nodeTypes = { serviceNode: ServiceNodeCard }

export function ServicesPage() {
  const { session } = useAuth()
  const { refreshMs } = useActiveApplication()
  const { lastEvent } = useLiveEvents()
  const { lastSyncedAt, justUpdated, markSynced } = useSyncPulse()
  const [section, setSection] = useState<ServicesSection>('summary')
  const [sectionLoading, setSectionLoading] = useState(false)
  const [initialSkeleton, setInitialSkeleton] = useState(true)
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const sectionTimerRef = useRef<number | null>(null)

  const load = useCallback(async () => {
    const data = await getTopology(session!.accessToken)
    markSynced()
    return data
  }, [session, markSynced])
  const resource = useResource(load, lastEvent, refreshMs)

  useEffect(() => {
    const initialTimer = window.setTimeout(() => setInitialSkeleton(false), SECTION_SKELETON_MS)
    return () => {
      window.clearTimeout(initialTimer)
      if (sectionTimerRef.current !== null) window.clearTimeout(sectionTimerRef.current)
    }
  }, [])

  const selectSection = (next: ServicesSection) => {
    if (next === section) return
    setSection(next)
    setSectionLoading(true)
    if (sectionTimerRef.current !== null) window.clearTimeout(sectionTimerRef.current)
    sectionTimerRef.current = window.setTimeout(() => {
      setSectionLoading(false)
      sectionTimerRef.current = null
    }, SECTION_SKELETON_MS)
  }

  const nodes = useMemo<FlowNode[]>(() => resource.status !== 'ready' ? [] : resource.data.nodes.map((service, index) => ({
    id: service.id,
    type: 'serviceNode',
    position: { x: (index % 3) * 300, y: Math.floor(index / 3) * 230 },
    data: { service },
  })), [resource])
  const edges = useMemo(() => resource.status !== 'ready' ? [] : toFlowEdges(resource.data.edges), [resource])

  return (
    <div className="page-stack">
      <div className="page-heading">
        <div>
          <h2>Servicios</h2>
          <p>Estado, topología y dependencias observadas en vivo.</p>
        </div>
      </div>

      {initialSkeleton ? (
        <OverviewSkeleton label="Cargando servicios…" />
      ) : (
        <ResourceMessage state={resource} onRetry={resource.reload} loadingFallback={<OverviewSkeleton label="Cargando servicios…" />}>
          {(topology) => {
            const overallState = deriveOverallServiceState(topology.nodes)
            const statusInfo = getTrafficState(overallState)
            const selected = topology.nodes.find((item) => item.id === selectedId) ?? topology.nodes[0] ?? null
            const healthyCount = topology.nodes.filter((item) => item.state === 'UP').length
            const degradedCount = topology.nodes.filter((item) => item.state === 'DEGRADED').length
            const downCount = topology.nodes.filter((item) => item.state === 'DOWN').length

            return (
              <>
                <div className="overview-toolbar">
                  <div className="ios-segmented-control" role="tablist" aria-label="Subsecciones de servicios">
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
                      aria-selected={section === 'topology'}
                      className={`ios-segment${section === 'topology' ? ' is-active' : ''}`}
                      onClick={() => selectSection('topology')}
                    >
                      Topología
                    </button>
                    <button
                      type="button"
                      role="tab"
                      aria-selected={section === 'dependencies'}
                      className={`ios-segment${section === 'dependencies' ? ' is-active' : ''}`}
                      onClick={() => selectSection('dependencies')}
                    >
                      Dependencias
                    </button>
                  </div>

                  <div className="overview-inline-status" aria-label="Estado y actualización">
                    <div className="status-popover-wrap" tabIndex={0} aria-describedby="services-traffic-tooltip">
                      <span className={`status-traffic-pill tone-${statusInfo.tone}`}>
                        <i className="traffic-dot" aria-hidden="true" />
                        <span>{statusInfo.label}</span>
                      </span>
                      <div id="services-traffic-tooltip" className="status-tooltip-card" role="tooltip">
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

                {topology.nodes.length === 0 ? (
                  <EmptyState>No hay servicios observados. La ausencia de datos no significa que estén saludables.</EmptyState>
                ) : sectionLoading ? (
                  section === 'topology' ? (
                    <ServicesTopologySkeleton />
                  ) : (
                    <OverviewSectionSkeleton cards={section === 'summary' ? 4 : 3} charts={0} label="Cargando servicios…" />
                  )
                ) : (
                  <div key={section} className="section-fade-in">
                    {section === 'summary' && (
                      <>
                        <section className="health-section" aria-label="Resumen de estado">
                          <div className="metric-grid services-kpi-grid">
                            <ServiceSummaryKpi label="Total observados" value={topology.nodes.length} icon="server" tone="blue" />
                            <ServiceSummaryKpi label="Saludables" value={healthyCount} icon="checkmarkCircle" tone="green" />
                            <ServiceSummaryKpi label="Degradados" value={degradedCount} icon="exclamation" tone="orange" />
                            <ServiceSummaryKpi label="Caídos" value={downCount} icon="bolt" tone="red" />
                          </div>
                        </section>

                        <section className="health-section" aria-label="Servicios monitoreados">
                          <div className="services-card-grid">
                            {topology.nodes.map((service) => {
                              const traffic = getTrafficState(service.state)
                              const tone: HealthTone =
                                service.state === 'UP' ? 'green'
                                  : service.state === 'DEGRADED' ? 'orange'
                                    : service.state === 'DOWN' ? 'red'
                                      : 'indigo'
                              return (
                                <article key={service.id} className={`metric-card health-card health-tone-${tone} service-health-card`}>
                                  <div className="service-health-head">
                                    <div className="health-card-top">
                                      <span className="health-icon-badge" aria-hidden="true">
                                        <SfIcon name="server" size={15} />
                                      </span>
                                      <div>
                                        <p>{service.name}</p>
                                        <small className="service-kind-caption">{kindLabel(service.kind)}</small>
                                      </div>
                                    </div>
                                    <span className={`status-traffic-pill service-node-pill tone-${traffic.tone}`}>
                                      <i className="traffic-dot" aria-hidden="true" />
                                      <span>{traffic.label}</span>
                                    </span>
                                  </div>

                                  <dl className="service-health-metrics">
                                    <div>
                                      <dt>Solicitudes</dt>
                                      <dd>{service.requestsPerSecond === null ? 'Desconocido' : `${service.requestsPerSecond.toFixed(2)} / s`}</dd>
                                    </div>
                                    <div>
                                      <dt>Latencia p95</dt>
                                      <dd>{service.httpP95Milliseconds === null ? 'Desconocido' : `${service.httpP95Milliseconds.toFixed(1)} ms`}</dd>
                                    </div>
                                    <div>
                                      <dt>Errores 5xx</dt>
                                      <dd>{service.http5xxRate === null ? 'Desconocido' : `${(service.http5xxRate * 100).toFixed(2)}%`}</dd>
                                    </div>
                                    <div>
                                      <dt>RAM</dt>
                                      <dd>{service.systemMemoryUsageRatio === null ? 'Desconocido' : `${(service.systemMemoryUsageRatio * 100).toFixed(1)}%`}</dd>
                                    </div>
                                  </dl>
                                </article>
                              )
                            })}
                          </div>
                        </section>
                      </>
                    )}

                    {section === 'topology' && (
                      <section className="topology-layout" aria-label="Grafo interactivo de dependencias">
                        <div className="flow-wrap">
                          <ReactFlow
                            nodes={nodes}
                            edges={edges}
                            nodeTypes={nodeTypes}
                            nodesDraggable={false}
                            nodesConnectable={false}
                            elementsSelectable
                            fitView
                            minZoom={0.35}
                            maxZoom={1.5}
                            onNodeClick={(_, node) => setSelectedId(node.data.service.id)}
                            onPaneClick={() => setSelectedId(null)}
                            aria-label="Grafo de dependencias de servicios"
                          >
                            <Background />
                            <Controls showInteractive={false} />
                          </ReactFlow>
                        </div>
                        <aside className="service-detail" aria-live="polite">
                          <h3>{selected?.name ?? 'Detalle del servicio'}</h3>
                          {selected ? (() => {
                            const selectedTraffic = getTrafficState(selected.state)
                            return (
                              <>
                                <span className={`status-traffic-pill service-node-pill tone-${selectedTraffic.tone}`}>
                                  <i className="traffic-dot" aria-hidden="true" />
                                  <span>{selectedTraffic.label}</span>
                                </span>
                                <p>{kindLabel(selected.kind)}</p>
                                <p>ID <code>{selected.id}</code></p>
                                <dl className="service-health-metrics service-detail-metrics">
                                  <div><dt>CPU</dt><dd>{selected.processCpuUsageRatio === null ? 'Desconocido' : `${(selected.processCpuUsageRatio * 100).toFixed(1)}%`}</dd></div>
                                  <div><dt>RAM</dt><dd>{selected.systemMemoryUsageRatio === null ? 'Desconocido' : `${(selected.systemMemoryUsageRatio * 100).toFixed(1)}%`}</dd></div>
                                  <div><dt>Heap JVM</dt><dd>{selected.jvmHeapUsageRatio === null ? 'Desconocido' : `${(selected.jvmHeapUsageRatio * 100).toFixed(1)}%`}</dd></div>
                                  <div><dt>Latencia p95</dt><dd>{selected.httpP95Milliseconds === null ? 'Desconocido' : `${selected.httpP95Milliseconds.toFixed(1)} ms`}</dd></div>
                                </dl>
                              </>
                            )
                          })() : (
                            <p>Selecciona un nodo para ver su estado y métricas reales.</p>
                          )}
                        </aside>
                      </section>
                    )}

                    {section === 'dependencies' && (
                      <TopologyTextAlternative
                        nodes={topology.nodes}
                        edges={topology.edges}
                        selectedId={selected?.id ?? null}
                        onSelect={(node) => setSelectedId(node.id)}
                      />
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
