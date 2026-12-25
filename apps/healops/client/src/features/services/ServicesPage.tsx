import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Background, Controls, Handle, Position, ReactFlow, type Node, type NodeProps } from '@xyflow/react'
import '@xyflow/react/dist/style.css'
import { executeServiceAction, getServicesRuntimeInfo, getTopology, loadCsrfToken } from '../../shared/api/client'
import type { ObservationState, ServiceLifecycleAction, ServiceNode, ServiceRuntimeInfo } from '../../shared/api/contracts'
import { useResource } from '../../shared/api/useResource'
import { EmptyState, getApiErrorMessage, ResourceMessage } from '../../shared/ui/ResourceMessage'
import { RefreshIntervalPicker, useSyncPulse } from '../../shared/ui/RefreshIntervalPicker'
import { SfIcon, type SfIconName } from '../../shared/ui/SfIcon'
import { OverviewSectionSkeleton, OverviewSkeleton, ServicesTopologySkeleton } from '../../shared/ui/Skeleton'
import { useActiveApplication } from '../applications/ActiveApplicationContext'
import { useAuth } from '../auth/AuthContext'
import { useLiveEvents } from '../events/LiveEventsContext'
import { TopologyTextAlternative } from './TopologyTextAlternative'
import { sourceHandleId, targetHandleId, toFlowEdges } from './topology'

type ServicesSection = 'summary' | 'topology' | 'dependencies'
type ServiceStateFilter = 'ALL' | 'UP' | 'DEGRADED' | 'DOWN'
type HealthTone = 'accent' | 'blue' | 'red' | 'indigo' | 'orange' | 'green' | 'teal' | 'pink'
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
  active,
  onClick,
}: {
  label: string
  value: number
  icon: SfIconName
  tone: HealthTone
  active: boolean
  onClick: () => void
}) {
  return (
    <button
      type="button"
      aria-pressed={active}
      onClick={onClick}
      className={`metric-card health-card health-tone-${tone} kpi-filter-card${active ? ' is-selected' : ''}`}
    >
      <div className="health-card-top">
        <span className="health-icon-badge" aria-hidden="true">
          <SfIcon name={icon} size={15} />
        </span>
        <p>{label}</p>
      </div>
      <strong className="health-value">
        <span>{value}</span>
      </strong>
    </button>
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

interface ServiceActivityState {
  serviceId: string
  serviceName: string
  action: ServiceLifecycleAction
  phase: 'sending' | 'verifying' | 'done' | 'warning' | 'error'
  summary: string
  hint: string
  startedAtMs: number
  steps: Array<{ at: string; text: string }>
}

function nowTimeLabel(): string {
  return new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })
}

function actionVerbLabel(action: ServiceLifecycleAction): string {
  if (action === 'START') return 'Levantar'
  if (action === 'RESTART') return 'Reiniciar'
  return 'Apagar'
}

function genericActionHint(action: ServiceLifecycleAction, phase: ServiceActivityState['phase']): string {
  if (phase === 'error') {
    return 'Causas frecuentes: servicio protegido del plano de control, falta de permisos ADMIN, puerto ocupado o Docker detenido.'
  }
  if (phase === 'warning') {
    return 'El proceso sigue en marcha o puede estar bloqueado por arranque lento de JVM, base de datos detenida o intervalo de scrape de Prometheus.'
  }
  if (action === 'STOP') {
    return 'El plano de control libera el puerto del servicio. Prometheus reflejará el cambio en el próximo ciclo de recolección.'
  }
  return 'Los microservicios Java (Spring Boot / Quarkus) suelen tardar entre 10 y 25 segundos en iniciar la JVM, conectar a PostgreSQL y exponer /actuator/prometheus.'
}

function ServiceStackBadges({ info }: { info?: ServiceRuntimeInfo }) {
  if (!info) return null
  return (
    <div className="service-stack-badges" aria-label="Tecnologías y versiones detectadas">
      <span className="service-tech-pill">{info.runtime}</span>
      <span className="service-tech-pill">{info.framework}</span>
      {info.port !== null && <span className="service-tech-pill">:{info.port}</span>}
      <span className={`service-tech-source ${info.detectionSource === 'live' ? 'is-live' : ''}`}>
        {info.detectionSource === 'live' ? 'En vivo' : 'Manifiesto'}
      </span>
    </div>
  )
}

function ServiceLifecycleControls({
  service,
  isAdmin,
  busyKey,
  onAction,
}: {
  service: ServiceNode
  isAdmin: boolean
  busyKey: string | null
  onAction: (service: ServiceNode, action: ServiceLifecycleAction) => void
}) {
  const isBusy = busyKey?.startsWith(`${service.id}:`) ?? false
  const actions: Array<{ action: ServiceLifecycleAction; label: string; icon: SfIconName; toneClass: string }> = [
    { action: 'START', label: 'Levantar', icon: 'play', toneClass: 'svc-action-start' },
    { action: 'RESTART', label: 'Reiniciar', icon: 'refresh', toneClass: 'svc-action-restart' },
    { action: 'STOP', label: 'Apagar', icon: 'power', toneClass: 'svc-action-stop' },
  ]

  return (
    <div className="service-action-bar" role="group" aria-label={`Acciones de ${service.name}`}>
      {actions.map((item) => {
        const currentBusy = busyKey === `${service.id}:${item.action}`
        return (
          <button
            key={item.action}
            type="button"
            className={`service-action-btn service-action-icon-btn ${item.toneClass}${currentBusy ? ' is-busy' : ''}`}
            disabled={!isAdmin || isBusy}
            aria-label={`${item.label} ${service.name}`}
            title={!isAdmin ? 'Solo un administrador puede controlar servicios' : `${item.label} ${service.name}`}
            onClick={() => onAction(service, item.action)}
          >
            <SfIcon name={item.icon} size={15} className={currentBusy && item.icon === 'refresh' ? 'icon-spin' : undefined} />
          </button>
        )
      })}
    </div>
  )
}

export function ServicesPage() {
  const { session } = useAuth()
  const { refreshMs } = useActiveApplication()
  const { lastEvent } = useLiveEvents()
  const { lastSyncedAt, justUpdated, markSynced } = useSyncPulse()
  const [section, setSection] = useState<ServicesSection>('summary')
  const [stateFilter, setStateFilter] = useState<ServiceStateFilter>('ALL')
  const [sectionLoading, setSectionLoading] = useState(false)
  const [initialSkeleton, setInitialSkeleton] = useState(true)
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [busyActionKey, setBusyActionKey] = useState<string | null>(null)
  const [activity, setActivity] = useState<ServiceActivityState | null>(null)
  const [runtimeMap, setRuntimeMap] = useState<Record<string, ServiceRuntimeInfo>>({})
  const sectionTimerRef = useRef<number | null>(null)
  const verifyTimerRef = useRef<number | null>(null)
  const isAdmin = session?.role === 'ADMIN'

  const loadRuntimeInfo = useCallback(async () => {
    if (!session) return
    try {
      const res = await getServicesRuntimeInfo(session.accessToken)
      const next: Record<string, ServiceRuntimeInfo> = {}
      for (const item of res.items) next[item.serviceId] = item
      setRuntimeMap(next)
    } catch {
      // Non-blocking if runtime-info is temporarily unavailable.
    }
  }, [session])

  useEffect(() => {
    void loadRuntimeInfo()
  }, [loadRuntimeInfo])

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
      if (verifyTimerRef.current !== null) window.clearInterval(verifyTimerRef.current)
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

  const handleServiceAction = async (service: ServiceNode, action: ServiceLifecycleAction) => {
    if (!session || !isAdmin || busyActionKey) return
    if (verifyTimerRef.current !== null) {
      window.clearInterval(verifyTimerRef.current)
      verifyTimerRef.current = null
    }
    const key = `${service.id}:${action}`
    const verb = actionVerbLabel(action)
    const startedAtMs = Date.now()
    setBusyActionKey(key)
    setActivity({
      serviceId: service.id,
      serviceName: service.name,
      action,
      phase: 'sending',
      summary: `Enviando orden «${verb}» a ${service.name}…`,
      hint: genericActionHint(action, 'sending'),
      startedAtMs,
      steps: [{ at: nowTimeLabel(), text: `Solicitud enviada: ${verb} ${service.name} (${service.id}).` }],
    })

    try {
      const csrf = await loadCsrfToken()
      const res = await executeServiceAction(session.accessToken, csrf, service.id, action)
      setActivity((prev) => prev ? {
        ...prev,
        phase: 'verifying',
        summary: `${res.message} Verificando estado en vivo…`,
        hint: genericActionHint(action, 'verifying'),
        steps: [
          ...prev.steps,
          { at: nowTimeLabel(), text: `Plano de control respondió: ${res.message}` },
          { at: nowTimeLabel(), text: action === 'STOP' ? 'Esperando confirmación de apagado en telemetría…' : 'Esperando arranque del proceso y respuesta de salud…' },
        ],
      } : null)

      let attempts = 0
      verifyTimerRef.current = window.setInterval(() => {
        attempts += 1
        void getTopology(session.accessToken).then((topo) => {
          const target = topo.nodes.find((n) => n.id === service.id)
          const elapsedSec = Math.max(1, Math.round((Date.now() - startedAtMs) / 1_000))
          const reachedTarget = action === 'STOP'
            ? (target?.state === 'DOWN' || target?.state === 'UNKNOWN')
            : target?.state === 'UP'

          if (reachedTarget) {
            if (verifyTimerRef.current !== null) {
              window.clearInterval(verifyTimerRef.current)
              verifyTimerRef.current = null
            }
            setBusyActionKey(null)
            resource.reload()
            void loadRuntimeInfo()
            setActivity((prev) => prev ? {
              ...prev,
              phase: 'done',
              summary: action === 'STOP'
                ? `${service.name} detenido y confirmado en ${elapsedSec} s.`
                : `${service.name} ya está en línea y respondiendo (${elapsedSec} s).`,
              hint: action === 'STOP'
                ? 'El servicio ya no escucha en su puerto. Puedes levantarlo de nuevo cuando lo necesites.'
                : 'Las métricas y el estado del servicio ya se están actualizando con normalidad.',
              steps: [
                ...prev.steps,
                { at: nowTimeLabel(), text: `Estado confirmado en telemetría: ${target?.state ?? 'ACTUALIZADO'} (${elapsedSec} s).` },
              ],
            } : null)
          } else if (attempts >= 18) {
            if (verifyTimerRef.current !== null) {
              window.clearInterval(verifyTimerRef.current)
              verifyTimerRef.current = null
            }
            setBusyActionKey(null)
            resource.reload()
            void loadRuntimeInfo()
            setActivity((prev) => prev ? {
              ...prev,
              phase: 'warning',
              summary: `${service.name} aún figura como ${target?.state ?? 'SIN SEÑAL'} tras ${elapsedSec} s.`,
              hint: genericActionHint(action, 'warning'),
              steps: [
                ...prev.steps,
                { at: nowTimeLabel(), text: `Tiempo de espera alcanzado (${elapsedSec} s); estado observado: ${target?.state ?? 'DESCONOCIDO'}.` },
              ],
            } : null)
          } else {
            setActivity((prev) => prev ? {
              ...prev,
              summary: `${res.message} Verificando estado (${elapsedSec} s, actual: ${target?.state ?? '…'})…`,
            } : null)
          }
        }).catch(() => { /* retry on next tick */ })
      }, 2_500)
    } catch (error) {
      const errText = getApiErrorMessage(error)
      setBusyActionKey(null)
      setActivity((prev) => prev ? {
        ...prev,
        phase: 'error',
        summary: `No se pudo ${verb.toLowerCase()} ${service.name}: ${errText}`,
        hint: genericActionHint(action, 'error'),
        steps: [...prev.steps, { at: nowTimeLabel(), text: `Error: ${errText}` }],
      } : null)
    }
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

                {activity && (
                  <section
                    className={`detail-card service-activity-card phase-${activity.phase}`}
                    role={activity.phase === 'error' ? 'alert' : 'status'}
                    aria-live="polite"
                  >
                    <div className="matched-rule-header">
                      <div className="health-card-top">
                        <span className={`status-traffic-pill service-node-pill tone-${
                          activity.phase === 'done' ? 'green'
                            : activity.phase === 'error' ? 'red'
                              : activity.phase === 'warning' ? 'amber' : 'gray'
                        }`}>
                          <i className="traffic-dot" aria-hidden="true" />
                          <span>{actionVerbLabel(activity.action)} {activity.serviceName}</span>
                        </span>
                        <strong>{activity.summary}</strong>
                      </div>
                      <button
                        type="button"
                        className="button button-secondary service-activity-close"
                        onClick={() => setActivity(null)}
                      >
                        Cerrar
                      </button>
                    </div>
                    <p className="settings-helper">{activity.hint}</p>
                    <ul className="service-activity-steps">
                      {activity.steps.map((step, idx) => (
                        <li key={`${step.at}-${idx}`}>
                          <time>{step.at}</time>
                          <span>{step.text}</span>
                        </li>
                      ))}
                    </ul>
                  </section>
                )}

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
                    {section === 'summary' && (() => {
                      const filteredNodes = stateFilter === 'ALL'
                        ? topology.nodes
                        : topology.nodes.filter((item) => item.state === stateFilter)
                      const toggleFilter = (next: ServiceStateFilter) => {
                        setStateFilter((current) => (current === next && next !== 'ALL' ? 'ALL' : next))
                      }
                      return (
                        <>
                          <section className="health-section" aria-label="Filtrar servicios por estado">
                            <div className="metric-grid services-kpi-grid">
                              <ServiceSummaryKpi
                                label="Total observados"
                                value={topology.nodes.length}
                                icon="server"
                                tone="accent"
                                active={stateFilter === 'ALL'}
                                onClick={() => toggleFilter('ALL')}
                              />
                              <ServiceSummaryKpi
                                label="Saludables"
                                value={healthyCount}
                                icon="checkmarkCircle"
                                tone="green"
                                active={stateFilter === 'UP'}
                                onClick={() => toggleFilter('UP')}
                              />
                              <ServiceSummaryKpi
                                label="Degradados"
                                value={degradedCount}
                                icon="exclamation"
                                tone="orange"
                                active={stateFilter === 'DEGRADED'}
                                onClick={() => toggleFilter('DEGRADED')}
                              />
                              <ServiceSummaryKpi
                                label="Caídos"
                                value={downCount}
                                icon="bolt"
                                tone="red"
                                active={stateFilter === 'DOWN'}
                                onClick={() => toggleFilter('DOWN')}
                              />
                            </div>
                          </section>

                          <section className="health-section" aria-label="Servicios monitoreados">
                            {filteredNodes.length === 0 ? (
                              <EmptyState>No hay servicios en este estado.</EmptyState>
                            ) : (
                              <div className="services-card-grid">
                                {filteredNodes.map((service) => {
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

                                      <ServiceStackBadges info={runtimeMap[service.id]} />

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

                                      <ServiceLifecycleControls
                                        service={service}
                                        isAdmin={isAdmin}
                                        busyKey={busyActionKey}
                                        onAction={(svc, act) => void handleServiceAction(svc, act)}
                                      />
                                    </article>
                                  )
                                })}
                              </div>
                            )}
                          </section>
                        </>
                      )
                    })()}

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
                                <ServiceStackBadges info={runtimeMap[selected.id]} />
                                <dl className="service-health-metrics service-detail-metrics">
                                  <div><dt>CPU</dt><dd>{selected.processCpuUsageRatio === null ? 'Desconocido' : `${(selected.processCpuUsageRatio * 100).toFixed(1)}%`}</dd></div>
                                  <div><dt>RAM</dt><dd>{selected.systemMemoryUsageRatio === null ? 'Desconocido' : `${(selected.systemMemoryUsageRatio * 100).toFixed(1)}%`}</dd></div>
                                  <div><dt>Heap JVM</dt><dd>{selected.jvmHeapUsageRatio === null ? 'Desconocido' : `${(selected.jvmHeapUsageRatio * 100).toFixed(1)}%`}</dd></div>
                                  <div><dt>Latencia p95</dt><dd>{selected.httpP95Milliseconds === null ? 'Desconocido' : `${selected.httpP95Milliseconds.toFixed(1)} ms`}</dd></div>
                                </dl>
                                <ServiceLifecycleControls
                                  service={selected}
                                  isAdmin={isAdmin}
                                  busyKey={busyActionKey}
                                  onAction={(svc, act) => void handleServiceAction(svc, act)}
                                />
                              </>
                            )
                          })() : (
                            <p>Selecciona un nodo para ver su estado y métricas reales.</p>
                          )}
                        </aside>
                      </section>
                    )}

                    {section === 'dependencies' && (
                      <div className="page-stack">
                        {selected && (
                          <section className="detail-card">
                            <div className="matched-rule-header">
                              <h3>{selected.name}</h3>
                              <span className={`status-traffic-pill service-node-pill tone-${getTrafficState(selected.state).tone}`}>
                                <i className="traffic-dot" aria-hidden="true" />
                                <span>{getTrafficState(selected.state).label}</span>
                              </span>
                            </div>
                            <ServiceStackBadges info={runtimeMap[selected.id]} />
                            <ServiceLifecycleControls
                              service={selected}
                              isAdmin={isAdmin}
                              busyKey={busyActionKey}
                              onAction={(svc, act) => void handleServiceAction(svc, act)}
                            />
                          </section>
                        )}
                        <TopologyTextAlternative
                          nodes={topology.nodes}
                          edges={topology.edges}
                          selectedId={selected?.id ?? null}
                          onSelect={(node) => setSelectedId(node.id)}
                        />
                      </div>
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
