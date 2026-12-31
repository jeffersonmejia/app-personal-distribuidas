import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Background, Controls, Handle, Position, ReactFlow, type Edge, type Node, type NodeProps } from '@xyflow/react'
import '@xyflow/react/dist/style.css'
import { executeServiceAction, getApplication, getTopology, listActiveSessions, loadCsrfToken, probeService } from '../../shared/api/client'
import type { AppFeedbackItem, ObservationState, ServiceLifecycleAction, ServiceNode, SupervisedApplicationDetail } from '../../shared/api/contracts'
import { readStoredLocation } from '../../shared/security/useDeviceLocation'
import { FeedbackMapView } from '../settings/FeedbackMapView'
import { useResource } from '../../shared/api/useResource'
import { EmptyState, ResourceMessage } from '../../shared/ui/ResourceMessage'
import { SfIcon, type SfIconName } from '../../shared/ui/SfIcon'
import { ServicesTopologySkeleton } from '../../shared/ui/Skeleton'
import { useActiveApplication } from '../applications/ActiveApplicationContext'
import { isAdminOrDev, useAuth } from '../auth/AuthContext'
import { useLiveEvents } from '../events/LiveEventsContext'
import {
  NATS_NODE_ID,
  sourceBottomHandleId,
  sourceHandleId,
  sourceTopHandleId,
  targetBottomHandleId,
  targetHandleId,
  targetTopHandleId,
  toFlowEdges,
} from './topology'

type ServiceNodeData = Record<string, unknown> & {
  service: ServiceNode
  isAdmin: boolean
  busyKey: string | null
  onAction: (service: ServiceNode, action: ServiceLifecycleAction) => void
  onProbe: (service: ServiceNode) => void
}
export type FlowNode = Node<ServiceNodeData, 'serviceNode'>

const SECTION_SKELETON_MS = 220
const INTERNAL_CONTROL_PLANE_IDS = new Set(['aiops-app', 'aiops-postgres', 'aiops_db', 'prometheus'])

function isSupervisedNode(node: ServiceNode): boolean {
  return !INTERNAL_CONTROL_PLANE_IDS.has(node.id)
}

const TRAFFIC_LIGHT_STATES = [
  { key: 'UP', tone: 'green', label: 'Saludable' },
  { key: 'DEGRADED', tone: 'amber', label: 'Degradado' },
  { key: 'DOWN', tone: 'red', label: 'Caído' },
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

function kindLabel(kind: ServiceNode['kind'], nodeId?: string): string {
  if (nodeId === NATS_NODE_ID) return 'Bus de eventos'
  if (kind === 'DATABASE') return 'Base de datos'
  if (kind === 'APPLICATION') return 'Aplicación'
  return 'Microservicio'
}

function nodeTechName(service: ServiceNode): string {
  if (service.id === NATS_NODE_ID) return 'NATS'
  if (service.kind === 'DATABASE') return 'PostgreSQL'
  if (service.id.includes('auth')) return 'Quarkus'
  if (service.id.includes('product') || service.id.includes('order')) return 'Spring Boot'
  return service.name
}

function nodeTechList(service: ServiceNode): Array<{ name: string; label: string }> {
  if (service.id === NATS_NODE_ID) {
    return [
      { name: 'NATS', label: 'JetStream' },
      { name: 'Docker', label: 'Docker' },
    ]
  }
  if (service.kind === 'DATABASE') {
    return [
      { name: 'PostgreSQL', label: 'PostgreSQL 18' },
      { name: 'Docker', label: 'Docker' },
    ]
  }
  if (service.id.includes('auth')) {
    return [
      { name: 'Java', label: 'Java 21' },
      { name: 'Quarkus', label: 'Quarkus 3.40' },
    ]
  }
  return [
    { name: 'Java', label: 'Java 21' },
    { name: 'Spring Boot', label: 'Spring Boot 4.1' },
  ]
}

export function ServiceNodeCard({ data, selected }: NodeProps<FlowNode>) {
  const { service, isAdmin, busyKey, onAction, onProbe } = data
  const traffic = getTrafficState(service.state)
  const isNats = service.id === NATS_NODE_ID
  const isDb = service.kind === 'DATABASE'
  const memRatio = service.jvmHeapUsageRatio ?? service.systemMemoryUsageRatio
  const techItems = nodeTechList(service)
  return (
    <div className={`service-node topo-node${isDb ? ' is-db' : ''}${isNats ? ' is-nats' : ''}${selected ? ' service-node-selected' : ''}`}>
      {isNats && (
        <>
          <Handle id={targetBottomHandleId} type="target" position={Position.Bottom} className="service-flow-handle is-nats-handle" style={{ left: '38%' }} />
          <Handle id={sourceBottomHandleId} type="source" position={Position.Bottom} className="service-flow-handle is-nats-handle" style={{ left: '62%' }} />
        </>
      )}
      {!isDb && !isNats && (
        <>
          <Handle id={sourceTopHandleId} type="source" position={Position.Top} className="service-flow-handle is-nats-handle" />
          <Handle id={targetTopHandleId} type="target" position={Position.Top} className="service-flow-handle is-nats-handle" />
          <Handle id={targetHandleId} type="target" position={Position.Left} className="service-flow-handle" />
          <Handle id={sourceHandleId} type="source" position={Position.Right} className="service-flow-handle" />
          <Handle id={sourceBottomHandleId} type="source" position={Position.Bottom} className="service-flow-handle is-db-handle" />
        </>
      )}
      {isDb && (
        <Handle id={targetTopHandleId} type="target" position={Position.Top} className="service-flow-handle is-db-handle" />
      )}
      <div className="topo-node-head">
        <span className={`topo-node-icon${isDb ? ' is-db' : ''}${isNats ? ' is-nats' : ''}`} aria-hidden="true">
          <TechLogo name={nodeTechName(service)} />
        </span>
        <div className="topo-node-ident">
          <strong>{service.name}</strong>
          <span>{kindLabel(service.kind, service.id)}</span>
        </div>
        <span
          className={`topo-node-dot tone-${traffic.tone}${service.state === 'UP' ? ' is-live' : ''}`}
          title={traffic.label}
          aria-label={traffic.label}
        />
      </div>
      <div className="topo-node-tech-row" aria-label="Tecnologías">
        {techItems.map((tech) => (
          <span key={tech.name} className="topo-tech-chip" title={tech.label}>
            <TechLogo name={tech.name} />
            <span>{tech.label}</span>
          </span>
        ))}
      </div>
      {isNats ? (
        <div className="topo-node-stats">
          <div><small>Puerto</small><strong>:4222</strong></div>
          <div><small>Protocolo</small><strong>NATS TCP</strong></div>
          <div><small>Modo</small><strong>Async</strong></div>
        </div>
      ) : isDb ? (
        <div className="topo-node-stats">
          <div><small>Motor</small><strong>PG 18</strong></div>
          <div><small>Puerto</small><strong>:55433</strong></div>
          <div><small>Esquema</small><strong>{databaseSchemaLabel(service.id)}</strong></div>
        </div>
      ) : (
        <div className="topo-node-stats">
          <div><small>RPS</small><strong>{service.requestsPerSecond === null ? '—' : service.requestsPerSecond.toFixed(2)}</strong></div>
          <div><small>p95</small><strong>{service.httpP95Milliseconds === null ? '—' : `${Math.round(service.httpP95Milliseconds)} ms`}</strong></div>
          <div><small>RAM</small><strong>{memRatio === null ? '—' : `${memRatio * 100 >= 10 ? Math.round(memRatio * 100) : (memRatio * 100).toFixed(1)}%`}</strong></div>
        </div>
      )}
      {!isNats && (
        <div
          className="topo-node-controls nodrag nopan"
          onClick={(e) => e.stopPropagation()}
          onPointerDown={(e) => e.stopPropagation()}
        >
          <ServiceLifecycleControls
            service={service}
            isAdmin={isAdmin}
            busyKey={busyKey}
            onAction={onAction}
            onProbe={onProbe}
          />
        </div>
      )}
    </div>
  )
}

const nodeTypes = { serviceNode: ServiceNodeCard }

function actionVerbLabel(action: ServiceLifecycleAction): string {
  if (action === 'START') return 'Levantar'
  if (action === 'RESTART') return 'Reiniciar'
  return 'Apagar'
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
  if (lower.includes('nats')) {
    return (
      <svg {...baseProps} style={{ color: '#2DD4BF' }} fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
        <path d="M4 7.5 12 3l8 4.5v9L12 21l-8-4.5v-9Z" />
        <path d="m8.5 14.5 7-5" />
        <path d="M12.5 9.5h3v3" />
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
  const isRestarting = busyKey === `${service.id}:RESTART`
  const isRunning = service.state !== 'DOWN'

  return (
    <div className="overview-service-controls" role="group" aria-label={`Controles de ${service.name}`}>
      <button
        type="button"
        role="switch"
        aria-checked={isRunning}
        aria-label={isRunning ? `Apagar ${service.name}` : `Encender ${service.name}`}
        title={!isAdmin ? 'Solo un administrador puede controlar servicios' : isRunning ? `Apagar ${service.name}` : `Encender ${service.name}`}
        disabled={!isAdmin || isBusy}
        className={`overview-power-switch${isRunning ? ' is-on' : ''}`}
        onClick={() => onAction(service, isRunning ? 'STOP' : 'START')}
      >
        <span className="overview-power-thumb" aria-hidden="true">
          <SfIcon name="power" size={11} />
        </span>
      </button>
      <button
        type="button"
        className="overview-ctrl-icon-btn"
        aria-label={`Reiniciar ${service.name}`}
        title={!isAdmin ? 'Solo un administrador puede controlar servicios' : `Reiniciar ${service.name}`}
        disabled={!isAdmin || isBusy}
        onClick={() => onAction(service, 'RESTART')}
      >
        <SfIcon name="refresh" size={14} className={isRestarting ? 'icon-spin' : undefined} />
      </button>
      <button
        type="button"
        className="overview-ctrl-icon-btn"
        aria-label={`Probar salud de ${service.name}`}
        title={`Probar salud de ${service.name}`}
        disabled={isBusy}
        onClick={() => onProbe(service)}
      >
        <SfIcon name="waveform" size={14} />
      </button>
    </div>
  )
}

interface HoveredEdgeInfo {
  x: number
  y: number
  title: string
  body: string
  icon: SfIconName
  color: string
}

function edgeTooltipDetails(edge: Edge): { title: string; body: string; icon: SfIconName; color: string } {
  const id = edge.id
  if (id.includes('JWT_STATELESS')) {
    return {
      title: 'Validación sin estado',
      body: 'Auth firma cada token con llave privada RS256 y los demás servicios lo verifican localmente con la llave pública sin llamadas de red.',
      icon: 'lock',
      color: '#AF52DE',
    }
  }
  if (id.includes('CALLS')) {
    return {
      title: 'Comunicación gRPC',
      body: 'Pedidos consulta disponibilidad y precios de Productos por conexión binaria directa en el puerto 19082 con reintentos automáticos.',
      icon: 'bolt',
      color: 'var(--app-accent, #007AFF)',
    }
  }
  if (id.includes('NATS_SUBSCRIBE')) {
    return {
      title: 'Consumo de eventos',
      body: 'Productos escucha de forma continua los eventos de NATS JetStream para mantenerse sincronizado de manera asíncrona.',
      icon: 'waveform',
      color: '#2DD4BF',
    }
  }
  if (id.includes('NATS_PUBLISH')) {
    const isAuth = edge.source.includes('auth')
    return {
      title: 'Publicación de eventos',
      body: isAuth
        ? 'Auth envía eventos de identidad hacia NATS JetStream por el puerto 4222 sin bloquear la respuesta al usuario.'
        : 'Pedidos publica cada orden creada en NATS JetStream por el puerto 4222 para desacoplar el flujo principal.',
      icon: 'waveform',
      color: '#2DD4BF',
    }
  }
  return {
    title: 'Persistencia relacional',
    body: 'El microservicio mantiene un pool de conexiones JDBC sobre TCP hacia su esquema aislado en PostgreSQL 18 por el puerto 55433.',
    icon: 'memory',
    color: '#38BDF8',
  }
}

export function ServicesPage() {
  const { session } = useAuth()
  const { refreshMs, activeApp } = useActiveApplication()
  const { lastEvent } = useLiveEvents()
  const [initialSkeleton, setInitialSkeleton] = useState(true)
  const [topologyView, setTopologyView] = useState<'architecture' | 'map'>('architecture')
  const [appDetail, setAppDetail] = useState<SupervisedApplicationDetail | null>(null)
  const [hostPublicIp, setHostPublicIp] = useState<string | null>(null)
  const [busyActionKey, setBusyActionKey] = useState<string | null>(null)
  const [hoveredEdge, setHoveredEdge] = useState<HoveredEdgeInfo | null>(null)
  const flowWrapRef = useRef<HTMLDivElement>(null)
  const verifyTimersRef = useRef<Record<string, number>>({})
  const isAdmin = isAdminOrDev(session?.role)

  const load = useCallback(async () => {
    const data = await getTopology(session!.accessToken)
    return data
  }, [session])
  const resource = useResource(load, lastEvent, refreshMs)

  useEffect(() => {
    const initialTimer = window.setTimeout(() => setInitialSkeleton(false), SECTION_SKELETON_MS)
    return () => {
      window.clearTimeout(initialTimer)
      for (const id of Object.values(verifyTimersRef.current)) {
        window.clearInterval(id)
      }
      verifyTimersRef.current = {}
    }
  }, [])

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

    try {
      const csrf = await loadCsrfToken()
      await executeServiceAction(session.accessToken, csrf, service.id, action)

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

          if (reachedTarget || attempts >= 18) {
            if (verifyTimersRef.current[service.id] !== undefined) {
              window.clearInterval(verifyTimersRef.current[service.id])
              delete verifyTimersRef.current[service.id]
            }
            setBusyActionKey(null)
            resource.reload()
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
          }
        }).catch(() => { /* retry on next tick */ })
      }, 2_500)
    } catch {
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
    }
  }

  const handleServiceProbe = async (service: ServiceNode) => {
    if (!session || busyActionKey) return
    const startedAtMs = Date.now()
    setBusyActionKey(`${service.id}:PROBE`)
    try {
      const csrf = await loadCsrfToken()
      const res = await probeService(session.accessToken, csrf, service.id)
      const remainingMs = Math.max(0, 700 - (Date.now() - startedAtMs))
      if (remainingMs > 0) {
        await new Promise((resolve) => window.setTimeout(resolve, remainingMs))
      }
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
    } catch {
      window.dispatchEvent(new CustomEvent('healops:island', {
        detail: {
          id: `svc-probe-err-${service.id}-${Date.now()}`,
          tone: 'amber',
          icon: 'exclamation',
          title: `Sonda en ${service.name}`,
          detail: 'Sin respuesta directa',
          route: '/services',
        },
      }))
    } finally {
      setBusyActionKey(null)
    }
  }

  const nodes = useMemo<FlowNode[]>(() => {
    if (resource.status !== 'ready') return []
    const visible = resource.data.nodes.filter(isSupervisedNode)
    const serviceOrder: Record<string, number> = {
      'microservices-auth': 0,
      'microservices-orders': 1,
      'microservices-products': 2,
    }
    const services = visible
      .filter((n) => n.kind !== 'DATABASE')
      .sort((a, b) => (serviceOrder[a.id] ?? 99) - (serviceOrder[b.id] ?? 99))
    const databases = visible.filter((n) => n.kind === 'DATABASE')
    const colWidth = 420
    const onAction = (svc: ServiceNode, act: ServiceLifecycleAction) => { void handleServiceAction(svc, act) }
    const onProbe = (svc: ServiceNode) => { void handleServiceProbe(svc) }
    const anyServiceUp = services.some((s) => s.state === 'UP')
    const natsNode: ServiceNode = {
      id: NATS_NODE_ID,
      name: 'NATS JetStream',
      kind: 'SERVICE',
      state: anyServiceUp ? 'UP' : 'UNKNOWN',
      requestsPerSecond: null,
      http5xxRate: null,
      httpP50Milliseconds: null,
      httpP95Milliseconds: null,
      httpP99Milliseconds: null,
      processCpuUsageRatio: null,
      systemMemoryUsageRatio: null,
      jvmHeapUsageRatio: null,
      observedAt: null,
    }
    const positioned: FlowNode[] = [
      {
        id: NATS_NODE_ID,
        type: 'serviceNode',
        position: { x: colWidth, y: -200 },
        data: { service: natsNode, isAdmin, busyKey: busyActionKey, onAction, onProbe },
      },
      ...services.map((service, idx) => ({
        id: service.id,
        type: 'serviceNode' as const,
        position: { x: idx * colWidth, y: 24 },
        data: { service, isAdmin, busyKey: busyActionKey, onAction, onProbe },
      })),
    ]
    databases.forEach((db, idx) => {
      const schema = databaseSchemaLabel(db.id)
      const ownerIdx = services.findIndex((svc) => svc.id.toLowerCase().includes(schema))
      const col = ownerIdx >= 0 ? ownerIdx : idx
      positioned.push({
        id: db.id,
        type: 'serviceNode',
        position: { x: col * colWidth, y: 325 },
        data: { service: db, isAdmin, busyKey: busyActionKey, onAction, onProbe },
      })
    })
    return positioned
  }, [resource, isAdmin, busyActionKey])
  const edges = useMemo(() => {
    if (resource.status !== 'ready') return []
    const visibleIds = new Set(resource.data.nodes.filter(isSupervisedNode).map((n) => n.id))
    const baseEdges = resource.data.edges.filter((edge) => visibleIds.has(edge.source) && visibleIds.has(edge.target))
    const extraEdges = [
      ...(visibleIds.has('microservices-auth') && visibleIds.has('microservices-orders')
        ? [{ source: 'microservices-auth', target: 'microservices-orders', relation: 'JWT_STATELESS' }]
        : []),
      ...(visibleIds.has('microservices-auth')
        ? [{ source: 'microservices-auth', target: NATS_NODE_ID, relation: 'NATS_PUBLISH' }]
        : []),
      ...(visibleIds.has('microservices-orders')
        ? [{ source: 'microservices-orders', target: NATS_NODE_ID, relation: 'NATS_PUBLISH' }]
        : []),
      ...(visibleIds.has('microservices-products')
        ? [{ source: NATS_NODE_ID, target: 'microservices-products', relation: 'NATS_SUBSCRIBE' }]
        : []),
    ]
    return toFlowEdges([...baseEdges, ...extraEdges])
  }, [resource])

  useEffect(() => {
    if (!session || !activeApp?.id) {
      setAppDetail(null)
      return
    }
    let active = true
    void getApplication(session.accessToken, activeApp.id)
      .then((detail) => {
        if (active) setAppDetail(detail)
      })
      .catch(() => undefined)
    return () => {
      active = false
    }
  }, [session, activeApp?.id])

  useEffect(() => {
    if (topologyView !== 'map' || !session || hostPublicIp) return
    let active = true
    void listActiveSessions(session.accessToken)
      .then((res) => {
        if (!active) return
        const current = res.items.find((it) => it.current) ?? res.items[0]
        const resolved = current?.publicIp || current?.clientIp || null
        if (resolved && resolved !== '127.0.0.1' && resolved !== '::1') {
          setHostPublicIp(resolved)
        }
      })
      .catch(() => undefined)
    return () => {
      active = false
    }
  }, [topologyView, session, hostPublicIp])

  const serviceMapItems = useMemo<AppFeedbackItem[]>(() => {
    if (resource.status !== 'ready') return []
    const cachedLoc = readStoredLocation()
    const defaultLocalLabel = cachedLoc?.label || 'Santo Domingo, Ecuador'
    const envLabel = (appDetail?.environment || activeApp?.environment || 'LOCAL').toUpperCase()
    const appName = appDetail?.name || activeApp?.name || 'HealOps'
    const configuredByKey = new Map(
      (appDetail?.services ?? []).map((svc) => [svc.serviceKey.toLowerCase(), svc]),
    )

    const formatShortIp = (ip: string): string => {
      if (ip.includes(':') && ip.length > 22) {
        const parts = ip.split(':').filter(Boolean)
        if (parts.length >= 3) {
          return `${parts[0]}:${parts[1]}:…:${parts[parts.length - 1]}`
        }
      }
      return ip
    }

    const formatPublicEndpoint = (url: string | undefined, isDb: boolean): string => {
      const publicLabel = hostPublicIp ? formatShortIp(hostPublicIp) : null
      if (!url) {
        if (publicLabel) return isDb ? `${publicLabel} · PostgreSQL` : publicLabel
        return isDb ? 'PostgreSQL' : 'Red de servicios'
      }
      try {
        const parsed = new URL(url)
        const host = parsed.hostname.toLowerCase()
        const isLocalHost =
          host === '127.0.0.1'
          || host === 'localhost'
          || host === '::1'
          || host.startsWith('192.168.')
          || host.startsWith('10.')
        if (isLocalHost) {
          if (publicLabel) {
            return parsed.port ? `${publicLabel} · Puerto ${parsed.port}` : publicLabel
          }
          return parsed.port ? `Puerto ${parsed.port}` : 'IP pública pendiente'
        }
        return parsed.port ? `${parsed.hostname}:${parsed.port}` : parsed.hostname
      } catch {
        return publicLabel || url
      }
    }

    const inferRegionLocation = (url: string | undefined): { label: string; lat: number | null; lon: number | null } => {
      const lower = (url || '').toLowerCase()
      if (!lower || lower.includes('127.0.0.1') || lower.includes('localhost') || envLabel === 'LOCAL') {
        return {
          label: defaultLocalLabel,
          lat: cachedLoc?.latitude ?? null,
          lon: cachedLoc?.longitude ?? null,
        }
      }
      if (lower.includes('eastus') || lower.includes('westus') || lower.includes('centralus') || lower.includes('us-east') || lower.includes('us-west')) {
        return { label: 'Estados Unidos', lat: null, lon: null }
      }
      if (lower.includes('brazilsouth') || lower.includes('sa-east')) {
        return { label: 'Brasil', lat: null, lon: null }
      }
      if (lower.includes('spaincentral')) {
        return { label: 'España', lat: null, lon: null }
      }
      if (lower.includes('mexicocentral')) {
        return { label: 'México', lat: null, lon: null }
      }
      if (lower.includes('chilecentral')) {
        return { label: 'Chile', lat: null, lon: null }
      }
      if (lower.includes('canadacentral')) {
        return { label: 'Canadá', lat: null, lon: null }
      }
      if (lower.includes('westeurope') || lower.includes('eu-west')) {
        return { label: 'Alemania', lat: null, lon: null }
      }
      return {
        label: defaultLocalLabel,
        lat: cachedLoc?.latitude ?? null,
        lon: cachedLoc?.longitude ?? null,
      }
    }

    const envFriendly = envLabel === 'LOCAL' ? 'Local' : envLabel === 'PRODUCTION' ? 'Producción' : envLabel === 'STAGING' ? 'Staging' : envLabel

    return resource.data.nodes
      .filter(isSupervisedNode)
      .map((node) => {
        const cfg = configuredByKey.get(node.id.toLowerCase())
        const loc = inferRegionLocation(cfg?.baseUrl)
        const endpoint = formatPublicEndpoint(cfg?.baseUrl, node.kind === 'DATABASE')
        const kindLabel = node.kind === 'DATABASE' ? 'Base de datos' : node.kind === 'APPLICATION' ? 'Aplicación' : 'Microservicio'
        const mappedStatus =
          node.state === 'UP'
            ? 'Resuelto'
            : node.state === 'DEGRADED'
              ? 'En revisión'
              : 'Nuevo'

        return {
          id: node.id,
          userId: '',
          authorName: kindLabel,
          authorUsername: `${appName} · ${envFriendly}`,
          type: 'Sugerencia',
          category: node.name,
          message: endpoint,
          screenshot: null,
          locationLabel: loc.label,
          latitude: loc.lat,
          longitude: loc.lon,
          route: '/services',
          theme: 'dark',
          accentColor: '#007AFF',
          viewport: '',
          status: mappedStatus,
          createdAt: node.observedAt || new Date().toISOString(),
        }
      })
  }, [resource, appDetail, activeApp?.environment, activeApp?.name, hostPublicIp])

  return (
    <div className="page-stack page-top-rhythm">
      <h2 className="sr-only">Topología</h2>

      <div className="overview-toolbar">
        <div className="ios-segmented-control" role="tablist" aria-label="Vistas de topología">
          <button
            type="button"
            role="tab"
            aria-selected={topologyView === 'architecture'}
            className={`ios-segment${topologyView === 'architecture' ? ' is-active' : ''}`}
            onClick={() => setTopologyView('architecture')}
          >
            Arquitectura
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={topologyView === 'map'}
            className={`ios-segment${topologyView === 'map' ? ' is-active' : ''}`}
            onClick={() => setTopologyView('map')}
          >
            Mapa
          </button>
        </div>
      </div>

      {topologyView === 'map' ? (
        initialSkeleton ? (
          <ServicesTopologySkeleton />
        ) : (
          <div className="section-fade-in">
            <FeedbackMapView
              mode="services"
              items={serviceMapItems}
              onSelectItem={() => setTopologyView('architecture')}
              onOpenQuickLook={() => undefined}
            />
          </div>
        )
      ) : initialSkeleton ? (
        <ServicesTopologySkeleton />
      ) : (
        <ResourceMessage state={resource} onRetry={resource.reload} loadingFallback={<ServicesTopologySkeleton />}>
          {(topology) => {
            const supervisedNodes = topology.nodes.filter(isSupervisedNode)

            return supervisedNodes.length === 0 ? (
              <EmptyState>No hay servicios observados. La ausencia de datos no significa que estén saludables.</EmptyState>
            ) : (
              <section className="topology-layout topology-layout-full section-fade-in" aria-label="Grafo interactivo de dependencias">
                <div className="flow-wrap flow-wrap-full" ref={flowWrapRef}>
                  <ReactFlow
                    nodes={nodes}
                    edges={edges}
                    nodeTypes={nodeTypes}
                    nodesDraggable={false}
                    nodesConnectable={false}
                    elementsSelectable={false}
                    edgesFocusable={false}
                    fitView
                    fitViewOptions={{ padding: 0.18, maxZoom: 0.92 }}
                    minZoom={0.35}
                    maxZoom={1.5}
                    onEdgeMouseEnter={(event, edge) => {
                      const rect = flowWrapRef.current?.getBoundingClientRect()
                      if (!rect) return
                      const details = edgeTooltipDetails(edge)
                      const rawX = event.clientX - rect.left
                      const rawY = event.clientY - rect.top
                      const clampedX = Math.max(150, Math.min(rect.width - 150, rawX))
                      const clampedY = rawY < 130 ? rawY + 20 : rawY - 18
                      setHoveredEdge({ x: clampedX, y: clampedY, ...details })
                    }}
                    onEdgeClick={(event, edge) => {
                      const rect = flowWrapRef.current?.getBoundingClientRect()
                      if (!rect) return
                      const details = edgeTooltipDetails(edge)
                      const rawX = event.clientX - rect.left
                      const rawY = event.clientY - rect.top
                      const clampedX = Math.max(150, Math.min(rect.width - 150, rawX))
                      const clampedY = rawY < 130 ? rawY + 20 : rawY - 18
                      setHoveredEdge({ x: clampedX, y: clampedY, ...details })
                    }}
                    onPaneClick={() => setHoveredEdge(null)}
                    aria-label="Grafo de dependencias de servicios"
                  >
                    <Background gap={22} size={1.2} />
                    <Controls showInteractive={false} />
                  </ReactFlow>
                  {hoveredEdge && (
                    <div
                      className="topo-edge-popover"
                      role="dialog"
                      aria-label={hoveredEdge.title}
                      style={{
                        left: `${hoveredEdge.x}px`,
                        top: `${hoveredEdge.y}px`,
                        transform: hoveredEdge.y < 150 ? 'translate(-50%, 0)' : 'translate(-50%, -100%)',
                      }}
                    >
                      <div className="topo-edge-popover-head">
                        <span className="topo-edge-popover-icon" style={{ color: hoveredEdge.color }} aria-hidden="true">
                          <SfIcon name={hoveredEdge.icon} size={14} />
                        </span>
                        <strong>{hoveredEdge.title}</strong>
                        <button
                          type="button"
                          className="topo-edge-popover-close"
                          aria-label="Cerrar"
                          onClick={() => setHoveredEdge(null)}
                        >
                          ×
                        </button>
                      </div>
                      <p>{hoveredEdge.body}</p>
                    </div>
                  )}
                </div>
              </section>
            )
          }}
        </ResourceMessage>
      )}
    </div>
  )
}
