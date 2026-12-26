import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Background, Controls, Handle, Position, ReactFlow, type Node, type NodeProps } from '@xyflow/react'
import '@xyflow/react/dist/style.css'
import { executeServiceAction, getServicesRuntimeInfo, getTopology, loadCsrfToken, probeService } from '../../shared/api/client'
import type { ObservationState, ServiceLifecycleAction, ServiceNode, ServiceRuntimeInfo } from '../../shared/api/contracts'
import { useResource } from '../../shared/api/useResource'
import { EmptyState, getApiErrorMessage, ResourceMessage } from '../../shared/ui/ResourceMessage'
import { IosSelect } from '../../shared/ui/IosSelect'
import { RefreshIntervalPicker, useSyncPulse } from '../../shared/ui/RefreshIntervalPicker'
import { SfIcon, type SfIconName } from '../../shared/ui/SfIcon'
import { OverviewSectionSkeleton, ServicesSkeleton, ServicesTopologySkeleton } from '../../shared/ui/Skeleton'
import { useActiveApplication } from '../applications/ActiveApplicationContext'
import { useAuth } from '../auth/AuthContext'
import { useLiveEvents } from '../events/LiveEventsContext'
import { TopologyTextAlternative } from './TopologyTextAlternative'
import { sourceHandleId, targetHandleId, toFlowEdges } from './topology'

type ServicesSection = 'summary' | 'topology' | 'dependencies'
type ServiceCardTab = 'metrics' | 'tech' | 'control'
type ServiceStateFilter = 'ALL' | 'UP' | 'DEGRADED' | 'DOWN' | 'UNKNOWN'
type ServiceKindFilter = 'ALL' | ServiceNode['kind']
type HealthTone = 'accent' | 'blue' | 'red' | 'indigo' | 'orange' | 'green' | 'teal' | 'pink'
type ServiceNodeData = Record<string, unknown> & { service: ServiceNode }
export type FlowNode = Node<ServiceNodeData, 'serviceNode'>

const SECTION_SKELETON_MS = 220
const INTERNAL_CONTROL_PLANE_IDS = new Set(['aiops-app', 'aiops-postgres', 'aiops_db', 'prometheus'])

function isSupervisedNode(node: ServiceNode): boolean {
  return !INTERNAL_CONTROL_PLANE_IDS.has(node.id)
}

const TRAFFIC_LIGHT_STATES = [
  { key: 'UP', tone: 'green', label: 'Saludables' },
  { key: 'DEGRADED', tone: 'amber', label: 'Degradados' },
  { key: 'DOWN', tone: 'red', label: 'Caídos' },
  { key: 'UNKNOWN', tone: 'gray', label: 'Sin señal' },
] as const

function getTrafficState(state: ObservationState) {
  return TRAFFIC_LIGHT_STATES.find((item) => item.key === state) ?? TRAFFIC_LIGHT_STATES[3]
}

function databaseSchemaLabel(nodeId: string): string {
  const lower = nodeId.toLowerCase()
  if (lower.includes('auth')) return 'auth'
  if (lower.includes('product')) return 'products'
  if (lower.includes('order')) return 'orders'
  return 'public'
}

function kindLabel(kind: ServiceNode['kind']): string {
  if (kind === 'DATABASE') return 'Base de datos'
  if (kind === 'APPLICATION') return 'Aplicación'
  return 'Microservicio'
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

function TechLogo({ name }: { name: string }) {
  const lower = name.toLowerCase()
  const baseProps = {
    width: 15,
    height: 15,
    viewBox: '0 0 24 24',
    'aria-hidden': true as const,
    className: 'tech-logo-svg',
  }

  if (lower.includes('java')) {
    return (
      <svg {...baseProps} style={{ color: '#EA580C' }} fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
        <path d="M17 8h1.5a2.5 2.5 0 0 1 0 5H17" />
        <path d="M5 8h12v5a5 5 0 0 1-5 5h-2a5 5 0 0 1-5-5V8Z" />
        <path d="M8.5 3.5c0 1.2 1 1.8 1 2.8M12.5 3.5c0 1.2 1 1.8 1 2.8" />
        <path d="M4 21h14" />
      </svg>
    )
  }
  if (lower.includes('spring')) {
    return (
      <svg {...baseProps} style={{ color: '#6DB33F' }} fill="currentColor">
        <path d="M20.2 3.8c-5.9-.6-11.5 2.2-14.2 7.2-1.8 3.3-1.7 6.8-.4 9.1l1.7-1.7c2.9.8 6.4-.2 9-2.8 3.2-3.2 4.6-7.8 3.9-11.8Zm-4.9 9.7c-2 2-4.8 2.8-7.2 2.4 2.3-2.1 5.1-4.2 8.4-5.7-3.4.9-6.6 2.7-9.1 4.9-.5-1.7-.2-3.8 1-5.6 2-3 5.8-4.7 9.9-4.5.3 3.2-.8 6.5-3 8.5Z" />
      </svg>
    )
  }
  if (lower.includes('quarkus')) {
    return (
      <svg {...baseProps} style={{ color: '#4695EB' }} fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <polygon points="12 2.5 20.5 7.5 20.5 16.5 12 21.5 3.5 16.5 3.5 7.5" />
        <path d="M8.5 9.5 12 12l3.5-2.5M12 12v5" />
      </svg>
    )
  }
  if (lower.includes('rust')) {
    return (
      <svg {...baseProps} style={{ color: '#CE412B' }} fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
        <circle cx="12" cy="12" r="4.5" />
        <path d="M12 2.5v2.2M12 19.3v2.2M4.9 4.9l1.6 1.6M17.5 17.5l1.6 1.6M2.5 12h2.2M19.3 12h2.2M4.9 19.1l1.6-1.6M17.5 6.5l1.6-1.6" />
      </svg>
    )
  }
  if (lower.includes('axum')) {
    return (
      <svg {...baseProps} style={{ color: '#F97316' }} fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <path d="M12 3 4 19h4.2l1.6-3.6h4.4L15.8 19H20L12 3Z" />
        <path d="M10.7 12.2h2.6" />
      </svg>
    )
  }
  if (lower.includes('postgres')) {
    return (
      <svg {...baseProps} style={{ color: '#4169E1' }} fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
        <ellipse cx="12" cy="5.5" rx="7.5" ry="3" />
        <path d="M4.5 5.5v13c0 1.66 3.36 3 7.5 3s7.5-1.34 7.5-3v-13" />
        <path d="M4.5 12c0 1.66 3.36 3 7.5 3s7.5-1.34 7.5-3" />
      </svg>
    )
  }
  if (lower.includes('docker')) {
    return (
      <svg {...baseProps} style={{ color: '#2496ED' }} fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
        <rect x="4" y="10" width="3.5" height="3.2" rx="0.5" />
        <rect x="8.5" y="10" width="3.5" height="3.2" rx="0.5" />
        <rect x="13" y="10" width="3.5" height="3.2" rx="0.5" />
        <rect x="8.5" y="6" width="3.5" height="3.2" rx="0.5" />
        <path d="M2.5 14.5h17.5c-.6 3.2-3.2 5-7.8 5-5.1 0-8.6-1.8-9.7-5Z" />
      </svg>
    )
  }
  return <SfIcon name="server" size={14} />
}

function ServiceStackBadges({ info, detailed = false }: { info?: ServiceRuntimeInfo; detailed?: boolean }) {
  if (!info) return null
  if (detailed) {
    return (
      <div className="service-tech-grid" aria-label="Tecnologías y versiones">
        <div className="service-tech-item">
          <span className="service-tech-icon-wrap"><TechLogo name={info.runtime} /></span>
          <div>
            <small>Runtime</small>
            <strong>{info.runtime}</strong>
          </div>
        </div>
        <div className="service-tech-item">
          <span className="service-tech-icon-wrap"><TechLogo name={info.framework} /></span>
          <div>
            <small>Framework</small>
            <strong>{info.framework}</strong>
          </div>
        </div>
        {info.port !== null && (
          <div className="service-tech-item">
            <span className="service-tech-icon-wrap"><SfIcon name="server" size={14} /></span>
            <div>
              <small>Puerto</small>
              <strong>{info.port}</strong>
            </div>
          </div>
        )}
      </div>
    )
  }
  return (
    <div className="service-stack-badges" aria-label="Tecnologías y versiones">
      <span className="service-tech-pill"><TechLogo name={info.runtime} /> {info.runtime}</span>
      <span className="service-tech-pill"><TechLogo name={info.framework} /> {info.framework}</span>
      {info.port !== null && <span className="service-tech-pill">:{info.port}</span>}
    </div>
  )
}

function ServiceLifecycleControls({
  service,
  isAdmin,
  busyKey,
  onAction,
  onProbe,
}: {
  service: ServiceNode
  isAdmin: boolean
  busyKey: string | null
  onAction: (service: ServiceNode, action: ServiceLifecycleAction) => void
  onProbe: (service: ServiceNode) => void
}) {
  const isBusy = busyKey?.startsWith(`${service.id}:`) ?? false
  const isProbing = busyKey === `${service.id}:PROBE`
  const actions: Array<{ action: ServiceLifecycleAction; label: string; busyWord: string; icon: SfIconName; toneClass: string }> = [
    { action: 'START', label: 'Levantar', busyWord: 'Iniciando…', icon: 'play', toneClass: 'svc-action-start service-action-start' },
    { action: 'RESTART', label: 'Reiniciar', busyWord: 'Reiniciando…', icon: 'refresh', toneClass: 'svc-action-restart service-action-restart' },
    { action: 'STOP', label: 'Apagar', busyWord: 'Apagando…', icon: 'power', toneClass: 'svc-action-stop service-action-stop' },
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
            <span className="service-action-live-label" aria-hidden={!currentBusy}>{item.busyWord}</span>
          </button>
        )
      })}
      <button
        type="button"
        className={`service-action-btn service-action-icon-btn service-action-probe${isProbing ? ' is-busy' : ''}`}
        disabled={isBusy}
        aria-label={`Probar conexión de ${service.name}`}
        title={`Probar conexión de ${service.name}`}
        onClick={() => onProbe(service)}
      >
        <SfIcon name="waveform" size={15} />
        <span className="service-action-live-label" aria-hidden={!isProbing}>Probando…</span>
      </button>
    </div>
  )
}

function ServiceInlineActivity({
  activity,
  onClose,
}: {
  activity?: ServiceActivityState
  onClose: () => void
}) {
  if (!activity) return null
  return (
    <div
      className={`service-inline-activity phase-${activity.phase}`}
      role={activity.phase === 'error' ? 'alert' : 'status'}
      aria-live="polite"
    >
      <div className="service-inline-activity-head">
        <strong>{activity.summary}</strong>
        <button
          type="button"
          className="service-inline-close"
          aria-label="Cerrar aviso"
          title="Cerrar"
          onClick={onClose}
        >
          ×
        </button>
      </div>
      <p className="service-inline-hint">{activity.hint}</p>
      <ul className="service-activity-steps">
        {activity.steps.map((step, idx) => (
          <li key={`${step.at}-${idx}`}>
            <time>{step.at}</time>
            <span>{step.text}</span>
          </li>
        ))}
      </ul>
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
  const [kindFilter, setKindFilter] = useState<ServiceKindFilter>('ALL')
  const [cardTabs, setCardTabs] = useState<Record<string, ServiceCardTab>>({})
  const [sectionLoading, setSectionLoading] = useState(false)
  const [initialSkeleton, setInitialSkeleton] = useState(true)
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [busyActionKey, setBusyActionKey] = useState<string | null>(null)
  const [activities, setActivities] = useState<Record<string, ServiceActivityState>>({})
  const [runtimeMap, setRuntimeMap] = useState<Record<string, ServiceRuntimeInfo>>({})
  const sectionTimerRef = useRef<number | null>(null)
  const verifyTimersRef = useRef<Record<string, number>>({})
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
      for (const id of Object.values(verifyTimersRef.current)) {
        window.clearInterval(id)
      }
      verifyTimersRef.current = {}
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

  const dismissActivity = (serviceId: string) => {
    setActivities((prev) => {
      const next = { ...prev }
      delete next[serviceId]
      return next
    })
  }

  const handleServiceAction = async (service: ServiceNode, action: ServiceLifecycleAction) => {
    if (!session || !isAdmin || busyActionKey) return
    if (verifyTimersRef.current[service.id] !== undefined) {
      window.clearInterval(verifyTimersRef.current[service.id])
      delete verifyTimersRef.current[service.id]
    }
    const key = `${service.id}:${action}`
    const verb = actionVerbLabel(action)
    const startedAtMs = Date.now()
    setBusyActionKey(key)
    setActivities((prev) => ({
      ...prev,
      [service.id]: {
        serviceId: service.id,
        serviceName: service.name,
        action,
        phase: 'sending',
        summary: `Enviando orden «${verb}»…`,
        hint: genericActionHint(action, 'sending'),
        startedAtMs,
        steps: [{ at: nowTimeLabel(), text: `Solicitud enviada: ${verb} ${service.name}.` }],
      },
    }))

    try {
      const csrf = await loadCsrfToken()
      const res = await executeServiceAction(session.accessToken, csrf, service.id, action)
      setActivities((prev) => {
        const current = prev[service.id]
        if (!current) return prev
        return {
          ...prev,
          [service.id]: {
            ...current,
            phase: 'verifying',
            summary: `${res.message} Verificando…`,
            hint: genericActionHint(action, 'verifying'),
            steps: [
              ...current.steps,
              { at: nowTimeLabel(), text: res.message },
              { at: nowTimeLabel(), text: action === 'STOP' ? 'Esperando confirmación de apagado…' : 'Esperando arranque y respuesta de salud…' },
            ],
          },
        }
      })

      window.dispatchEvent(new CustomEvent('healops:island', {
        detail: {
          id: `svc-action-${service.id}`,
          tone: action === 'STOP' ? 'amber' : 'accent',
          icon: 'server',
          title: `${action === 'STOP' ? 'Deteniendo' : action === 'RESTART' ? 'Reiniciando' : 'Iniciando'} ${service.name}`,
          detail: 'Verificando estado',
          route: '/services',
          sticky: true,
        },
      }))

      let attempts = 0
      verifyTimersRef.current[service.id] = window.setInterval(() => {
        attempts += 1
        void getTopology(session.accessToken).then((topo) => {
          const target = topo.nodes.find((n) => n.id === service.id)
          const elapsedSec = Math.max(1, Math.round((Date.now() - startedAtMs) / 1_000))
          const reachedTarget = action === 'STOP'
            ? (target?.state === 'DOWN' || target?.state === 'UNKNOWN')
            : target?.state === 'UP'

          if (reachedTarget) {
            if (verifyTimersRef.current[service.id] !== undefined) {
              window.clearInterval(verifyTimersRef.current[service.id])
              delete verifyTimersRef.current[service.id]
            }
            setBusyActionKey(null)
            resource.reload()
            void loadRuntimeInfo()
            window.dispatchEvent(new CustomEvent('healops:island', {
              detail: {
                id: `svc-done-${service.id}-${Date.now()}`,
                tone: action === 'STOP' ? 'amber' : 'green',
                icon: 'checkmarkCircle',
                title: `${service.name} ${action === 'STOP' ? 'detenido' : 'en línea'}`,
                detail: `Confirmado en ${elapsedSec} s`,
                route: '/services',
              },
            }))
            setActivities((prev) => {
              const current = prev[service.id]
              if (!current) return prev
              return {
                ...prev,
                [service.id]: {
                  ...current,
                  phase: 'done',
                  summary: action === 'STOP'
                    ? `Detenido y confirmado (${elapsedSec} s).`
                    : `En línea y respondiendo (${elapsedSec} s).`,
                  hint: action === 'STOP'
                    ? 'Puerto liberado. Puedes levantarlo cuando lo necesites.'
                    : 'Métricas y estado actualizándose con normalidad.',
                  steps: [
                    ...current.steps,
                    { at: nowTimeLabel(), text: `Confirmado: ${target?.state ?? 'ACTUALIZADO'} (${elapsedSec} s).` },
                  ],
                },
              }
            })
          } else if (attempts >= 18) {
            if (verifyTimersRef.current[service.id] !== undefined) {
              window.clearInterval(verifyTimersRef.current[service.id])
              delete verifyTimersRef.current[service.id]
            }
            setBusyActionKey(null)
            resource.reload()
            void loadRuntimeInfo()
            window.dispatchEvent(new CustomEvent('healops:island', {
              detail: {
                id: `svc-done-${service.id}-${Date.now()}`,
                tone: action === 'STOP' ? 'amber' : 'green',
                icon: 'checkmarkCircle',
                title: `${service.name} ${action === 'STOP' ? 'detenido' : 'en línea'}`,
                detail: `Confirmado en ${elapsedSec} s`,
                route: '/services',
              },
            }))
            setActivities((prev) => {
              const current = prev[service.id]
              if (!current) return prev
              return {
                ...prev,
                [service.id]: {
                  ...current,
                  phase: 'warning',
                  summary: `Aún figura como ${target?.state ?? 'SIN SEÑAL'} tras ${elapsedSec} s.`,
                  hint: genericActionHint(action, 'warning'),
                  steps: [
                    ...current.steps,
                    { at: nowTimeLabel(), text: `Espera agotada (${elapsedSec} s); estado: ${target?.state ?? 'DESCONOCIDO'}.` },
                  ],
                },
              }
            })
          } else {
            setActivities((prev) => {
              const current = prev[service.id]
              if (!current) return prev
              return {
                ...prev,
                [service.id]: {
                  ...current,
                  summary: `Verificando estado (${elapsedSec} s, actual: ${target?.state ?? '…'})…`,
                },
              }
            })
          }
        }).catch(() => { /* retry on next tick */ })
      }, 2_500)
    } catch (error) {
      const errText = getApiErrorMessage(error)
      setBusyActionKey(null)
      window.dispatchEvent(new CustomEvent('healops:island', {
        detail: {
          id: `svc-err-${service.id}-${Date.now()}`,
          tone: 'red',
          icon: 'exclamation',
          title: `Error en ${service.name}`,
          detail: `No se pudo ${verb.toLowerCase()}`,
          route: '/services',
        },
      }))
      setActivities((prev) => {
        const current = prev[service.id]
        if (!current) return prev
        return {
          ...prev,
          [service.id]: {
            ...current,
            phase: 'error',
            summary: `No se pudo ${verb.toLowerCase()}: ${errText}`,
            hint: genericActionHint(action, 'error'),
            steps: [...current.steps, { at: nowTimeLabel(), text: `Error: ${errText}` }],
          },
        }
      })
    }
  }

  const handleServiceProbe = async (service: ServiceNode) => {
    if (!session || busyActionKey) return
    const startedAtMs = Date.now()
    setBusyActionKey(`${service.id}:PROBE`)
    setActivities((prev) => ({
      ...prev,
      [service.id]: {
        serviceId: service.id,
        serviceName: service.name,
        action: 'START',
        phase: 'verifying',
        summary: `Probando conexión con ${service.name}…`,
        hint: 'Ejecutando sondeo directo desde el backend…',
        startedAtMs,
        steps: [{ at: nowTimeLabel(), text: `Enviando sondeo directo a ${service.id}…` }],
      },
    }))
    try {
      const csrf = await loadCsrfToken()
      const res = await probeService(session.accessToken, csrf, service.id)
      const remainingMs = Math.max(0, 700 - (Date.now() - startedAtMs))
      if (remainingMs > 0) {
        await new Promise((resolve) => window.setTimeout(resolve, remainingMs))
      }
      setActivities((prev) => {
        const current = prev[service.id]
        return {
          ...prev,
          [service.id]: {
            serviceId: service.id,
            serviceName: service.name,
            action: 'START',
            phase: res.reachable ? 'done' : 'error',
            summary: res.reachable
              ? `Responde correctamente: ${res.message}`
              : `Sin respuesta: ${res.message}`,
            hint: `${res.protocol} ${res.target}`,
            startedAtMs: current?.startedAtMs ?? startedAtMs,
            steps: [
              ...(current?.steps ?? []),
              { at: nowTimeLabel(), text: `${res.protocol} ${res.target} — ${res.message}` },
            ],
          },
        }
      })
      window.dispatchEvent(new CustomEvent('healops:island', {
        detail: {
          id: `svc-probe-${service.id}-${Date.now()}`,
          tone: res.reachable ? 'green' : 'red',
          icon: res.reachable ? 'checkmarkCircle' : 'exclamation',
          title: `${service.name}: ${res.reachable ? 'en línea' : 'sin respuesta'}`,
          detail: res.message,
          route: '/services',
        },
      }))
      resource.reload()
    } catch (error) {
      const errText = getApiErrorMessage(error)
      setActivities((prev) => ({
        ...prev,
        [service.id]: {
          serviceId: service.id,
          serviceName: service.name,
          action: 'START',
          phase: 'error',
          summary: `Error al probar ${service.name}: ${errText}`,
          hint: 'Verifica que el backend esté en línea e intenta nuevamente.',
          startedAtMs,
          steps: [{ at: nowTimeLabel(), text: `Error: ${errText}` }],
        },
      }))
    } finally {
      setBusyActionKey(null)
    }
  }

  const nodes = useMemo<FlowNode[]>(() => {
    if (resource.status !== 'ready') return []
    const visible = resource.data.nodes.filter(isSupervisedNode)
    return visible.map((service, index) => ({
      id: service.id,
      type: 'serviceNode',
      position: { x: (index % 3) * 300, y: Math.floor(index / 3) * 230 },
      data: { service },
    }))
  }, [resource])
  const edges = useMemo(() => {
    if (resource.status !== 'ready') return []
    const visibleIds = new Set(resource.data.nodes.filter(isSupervisedNode).map((n) => n.id))
    return toFlowEdges(
      resource.data.edges.filter((edge) => visibleIds.has(edge.source) && visibleIds.has(edge.target)),
    )
  }, [resource])

  return (
    <div className="page-stack">
      <div className="page-heading">
        <div>
          <h2>Servicios</h2>
          <p>Estado, topología y dependencias observadas.</p>
        </div>
      </div>

      {initialSkeleton ? (
        <ServicesSkeleton label="Cargando servicios…" />
      ) : (
        <ResourceMessage state={resource} onRetry={resource.reload} loadingFallback={<ServicesSkeleton label="Cargando servicios…" />}>
          {(topology) => {
            const supervisedNodes = topology.nodes.filter(isSupervisedNode)
            const supervisedIds = new Set(supervisedNodes.map((n) => n.id))
            const supervisedEdges = topology.edges.filter(
              (edge) => supervisedIds.has(edge.source) && supervisedIds.has(edge.target),
            )
            const selected = supervisedNodes.find((item) => item.id === selectedId) ?? supervisedNodes[0] ?? null
            const hasApps = supervisedNodes.some((item) => item.kind === 'APPLICATION')
            const svcCount = supervisedNodes.filter((item) => item.kind === 'SERVICE').length
            const dbCount = supervisedNodes.filter((item) => item.kind === 'DATABASE').length
            const appCount = supervisedNodes.filter((item) => item.kind === 'APPLICATION').length
            const kindFiltered = kindFilter === 'ALL'
              ? supervisedNodes
              : supervisedNodes.filter((item) => item.kind === kindFilter)
            const countByState: Record<ObservationState, number> = {
              UP: kindFiltered.filter((item) => item.state === 'UP').length,
              DEGRADED: kindFiltered.filter((item) => item.state === 'DEGRADED').length,
              DOWN: kindFiltered.filter((item) => item.state === 'DOWN').length,
              UNKNOWN: kindFiltered.filter((item) => item.state === 'UNKNOWN').length,
            }
            const kindOptions: Array<{ value: ServiceKindFilter; label: string }> = [
              { value: 'ALL', label: `Todos (${supervisedNodes.length})` },
              { value: 'SERVICE', label: `Microservicios (${svcCount})` },
              { value: 'DATABASE', label: `Bases de datos (${dbCount})` },
              ...(hasApps ? [{ value: 'APPLICATION' as const, label: `Aplicaciones (${appCount})` }] : []),
            ]
            const stateOptions = [
              {
                value: 'ALL' as const,
                label: `Todos (${kindFiltered.length})`,
                leading: <i className="traffic-dot tone-accent" aria-hidden="true" />,
              },
              ...TRAFFIC_LIGHT_STATES
                .filter((item) => countByState[item.key] > 0 || stateFilter === item.key)
                .map((item) => ({
                  value: item.key,
                  label: `${item.label} (${countByState[item.key]})`,
                  leading: <i className={`traffic-dot tone-${item.tone}`} aria-hidden="true" />,
                })),
            ]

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

                  <div className="overview-inline-status" aria-label="Filtros anidados y actualización">
                    {section === 'summary' && (
                      <>
                        <IosSelect
                          ariaLabel="Categoría de servicio"
                          icon="sliders"
                          value={kindFilter}
                          options={kindOptions}
                          onChange={(nextKind) => {
                            setKindFilter(nextKind)
                            setStateFilter('ALL')
                          }}
                        />
                        <IosSelect
                          ariaLabel="Estado del servicio"
                          value={stateFilter}
                          options={stateOptions}
                          onChange={(nextState) => setStateFilter(nextState)}
                        />
                      </>
                    )}
                    <RefreshIntervalPicker lastSyncedAt={lastSyncedAt} justUpdated={justUpdated} />
                  </div>
                </div>

                {supervisedNodes.length === 0 ? (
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
                        ? kindFiltered
                        : kindFiltered.filter((item) => item.state === stateFilter)
                      return (
                        <>
                          <section className="health-section" aria-label="Servicios monitoreados">
                            {filteredNodes.length === 0 ? (
                              <EmptyState>No hay elementos que coincidan con los filtros seleccionados.</EmptyState>
                            ) : (
                              <div className="services-card-grid">
                                {filteredNodes.map((service) => {
                                  const traffic = getTrafficState(service.state)
                                  const tone: HealthTone =
                                    service.state === 'UP' ? 'green'
                                      : service.state === 'DEGRADED' ? 'orange'
                                        : service.state === 'DOWN' ? 'red'
                                          : 'indigo'
                                      const activeCardTab: ServiceCardTab = cardTabs[service.id] ?? 'metrics'
                                      const isDb = service.kind === 'DATABASE'
                                      return (
                                        <article key={service.id} className={`metric-card health-card health-tone-${tone} service-health-card`}>
                                          <div className="service-health-head">
                                            <div className="health-card-top">
                                              <span className="health-icon-badge" aria-hidden="true">
                                                <SfIcon name={isDb ? 'memory' : 'server'} size={15} />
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

                                          <div className="service-card-tabs" role="tablist" aria-label={`Secciones de ${service.name}`}>
                                            <button
                                              type="button"
                                              role="tab"
                                              aria-selected={activeCardTab === 'metrics'}
                                              className={`service-card-tab${activeCardTab === 'metrics' ? ' is-active' : ''}`}
                                              onClick={() => setCardTabs((prev) => ({ ...prev, [service.id]: 'metrics' }))}
                                            >
                                              {isDb ? 'Conexión' : 'Métricas'}
                                            </button>
                                            <button
                                              type="button"
                                              role="tab"
                                              aria-selected={activeCardTab === 'tech'}
                                              className={`service-card-tab${activeCardTab === 'tech' ? ' is-active' : ''}`}
                                              onClick={() => setCardTabs((prev) => ({ ...prev, [service.id]: 'tech' }))}
                                            >
                                              Tecnologías
                                            </button>
                                            <button
                                              type="button"
                                              role="tab"
                                              aria-selected={activeCardTab === 'control'}
                                              className={`service-card-tab${activeCardTab === 'control' ? ' is-active' : ''}`}
                                              onClick={() => setCardTabs((prev) => ({ ...prev, [service.id]: 'control' }))}
                                            >
                                              Control
                                            </button>
                                          </div>

                                          {activeCardTab === 'metrics' ? (
                                            isDb ? (
                                              <dl className="service-health-metrics">
                                                <div className="service-metric-tile">
                                                  <span className="service-tech-icon-wrap" aria-hidden="true">
                                                    <SfIcon name="memory" size={14} className="service-metric-icon" />
                                                  </span>
                                                  <div>
                                                    <dt>Motor</dt>
                                                    <dd>PostgreSQL 18</dd>
                                                  </div>
                                                </div>
                                                <div className="service-metric-tile">
                                                  <span className="service-tech-icon-wrap" aria-hidden="true">
                                                    <SfIcon name="server" size={14} className="service-metric-icon" />
                                                  </span>
                                                  <div>
                                                    <dt>Puerto</dt>
                                                    <dd>:55433</dd>
                                                  </div>
                                                </div>
                                                <div className="service-metric-tile">
                                                  <span className="service-tech-icon-wrap" aria-hidden="true">
                                                    <SfIcon name="bolt" size={14} className="service-metric-icon" />
                                                  </span>
                                                  <div>
                                                    <dt>Protocolo</dt>
                                                    <dd>JDBC TCP</dd>
                                                  </div>
                                                </div>
                                                <div className="service-metric-tile">
                                                  <span className="service-tech-icon-wrap" aria-hidden="true">
                                                    <SfIcon name="sliders" size={14} className="service-metric-icon" />
                                                  </span>
                                                  <div>
                                                    <dt>Esquema</dt>
                                                    <dd>{databaseSchemaLabel(service.id)}</dd>
                                                  </div>
                                                </div>
                                              </dl>
                                            ) : (
                                              <dl className="service-health-metrics">
                                                <div className="service-metric-tile">
                                                  <span className="service-tech-icon-wrap" aria-hidden="true">
                                                    <SfIcon name="waveform" size={14} className="service-metric-icon" />
                                                  </span>
                                                  <div>
                                                    <dt>Solicitudes</dt>
                                                    <dd>{service.requestsPerSecond === null ? 'Sin dato' : `${service.requestsPerSecond.toFixed(2)} / s`}</dd>
                                                  </div>
                                                </div>
                                                <div className="service-metric-tile">
                                                  <span className="service-tech-icon-wrap" aria-hidden="true">
                                                    <SfIcon name="clock" size={14} className="service-metric-icon" />
                                                  </span>
                                                  <div>
                                                    <dt>Latencia p95</dt>
                                                    <dd>{service.httpP95Milliseconds === null ? 'Sin dato' : `${service.httpP95Milliseconds.toFixed(1)} ms`}</dd>
                                                  </div>
                                                </div>
                                                <div className="service-metric-tile">
                                                  <span className="service-tech-icon-wrap" aria-hidden="true">
                                                    <SfIcon name="exclamation" size={14} className="service-metric-icon is-error" />
                                                  </span>
                                                  <div>
                                                    <dt>Errores 5xx</dt>
                                                    <dd>{service.http5xxRate === null ? 'Sin dato' : `${(service.http5xxRate * 100).toFixed(2)}%`}</dd>
                                                  </div>
                                                </div>
                                                <div className="service-metric-tile">
                                                  <span className="service-tech-icon-wrap" aria-hidden="true">
                                                    <SfIcon name="memory" size={14} className="service-metric-icon" />
                                                  </span>
                                                  <div>
                                                    <dt>RAM</dt>
                                                    <dd>{service.systemMemoryUsageRatio === null ? 'Sin dato' : `${(service.systemMemoryUsageRatio * 100).toFixed(1)}%`}</dd>
                                                  </div>
                                                </div>
                                              </dl>
                                            )
                                          ) : activeCardTab === 'tech' ? (
                                            <ServiceStackBadges info={runtimeMap[service.id]} detailed />
                                          ) : (
                                            <div className="service-control-panel">
                                              <ServiceLifecycleControls
                                                service={service}
                                                isAdmin={isAdmin}
                                                busyKey={busyActionKey}
                                                onAction={(svc, act) => void handleServiceAction(svc, act)}
                                                onProbe={(svc) => void handleServiceProbe(svc)}
                                              />
                                              <ServiceInlineActivity
                                                activity={activities[service.id]}
                                                onClose={() => dismissActivity(service.id)}
                                              />
                                            </div>
                                          )}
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
                                  <div><dt><SfIcon name="cpu" size={13} className="service-metric-icon" /> CPU</dt><dd>{selected.processCpuUsageRatio === null ? 'Desconocido' : `${(selected.processCpuUsageRatio * 100).toFixed(1)}%`}</dd></div>
                                  <div><dt><SfIcon name="memory" size={13} className="service-metric-icon" /> RAM</dt><dd>{selected.systemMemoryUsageRatio === null ? 'Desconocido' : `${(selected.systemMemoryUsageRatio * 100).toFixed(1)}%`}</dd></div>
                                  <div><dt><SfIcon name="server" size={13} className="service-metric-icon" /> Heap JVM</dt><dd>{selected.jvmHeapUsageRatio === null ? 'Desconocido' : `${(selected.jvmHeapUsageRatio * 100).toFixed(1)}%`}</dd></div>
                                  <div><dt><SfIcon name="clock" size={13} className="service-metric-icon" /> Latencia p95</dt><dd>{selected.httpP95Milliseconds === null ? 'Desconocido' : `${selected.httpP95Milliseconds.toFixed(1)} ms`}</dd></div>
                                </dl>
                                <ServiceLifecycleControls
                                  service={selected}
                                  isAdmin={isAdmin}
                                  busyKey={busyActionKey}
                                  onAction={(svc, act) => void handleServiceAction(svc, act)}
                                  onProbe={(svc) => void handleServiceProbe(svc)}
                                />
                                <ServiceInlineActivity
                                  activity={activities[selected.id]}
                                  onClose={() => dismissActivity(selected.id)}
                                />
                              </>
                            )
                          })() : (
                            <p>Selecciona un nodo para ver su estado y métricas.</p>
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
                              onProbe={(svc) => void handleServiceProbe(svc)}
                            />
                            <ServiceInlineActivity
                              activity={activities[selected.id]}
                              onClose={() => dismissActivity(selected.id)}
                            />
                          </section>
                        )}
                        <TopologyTextAlternative
                          nodes={supervisedNodes}
                          edges={supervisedEdges}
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
