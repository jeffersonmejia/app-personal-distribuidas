import { useState } from 'react'
import type { ObservationState, ServiceEdge, ServiceNode } from '../../shared/api/contracts'
import { SfIcon, type SfIconName } from '../../shared/ui/SfIcon'

type DependenciesTab = 'nodes' | 'relations' | 'protocols'

interface TopologyTextAlternativeProps {
  nodes: ServiceNode[]
  edges: ServiceEdge[]
  selectedId: string | null
  onSelect: (node: ServiceNode) => void
}

function stateBadge(state: ObservationState): { label: string; tone: string } {
  switch (state) {
    case 'UP':
      return { label: 'Saludable', tone: 'green' }
    case 'DEGRADED':
      return { label: 'Degradado', tone: 'amber' }
    case 'DOWN':
      return { label: 'Caído', tone: 'red' }
    default:
      return { label: 'Sin señal', tone: 'gray' }
  }
}

function kindMeta(kind: ServiceNode['kind']): { label: string; icon: SfIconName } {
  if (kind === 'DATABASE') return { label: 'Base de datos', icon: 'memory' }
  if (kind === 'APPLICATION') return { label: 'Aplicación', icon: 'shieldCheck' }
  return { label: 'Microservicio', icon: 'server' }
}

function relationMeta(edge: ServiceEdge): {
  label: string
  icon: SfIconName
  transports: string[]
  detail: string
} {
  const upper = edge.relation.toUpperCase()
  if (edge.source === 'microservices-orders' && edge.target === 'microservices-products') {
    return {
      label: 'Llama a',
      icon: 'bolt',
      transports: ['gRPC HTTP/2 (:19082)', 'NATS JetStream (lab.orders.created)'],
      detail: 'Consulta Protobuf síncrona con Resilience4j y eventos durables en HEALOPS_EVENTS.',
    }
  }
  if (upper === 'CALLS') {
    return {
      label: 'Llama a',
      icon: 'bolt',
      transports: ['gRPC / HTTP'],
      detail: 'Comunicación directa entre servicios.',
    }
  }
  if (upper === 'PERSISTS_TO') {
    return {
      label: 'Persiste en',
      icon: 'memory',
      transports: ['JDBC PostgreSQL (:55433)'],
      detail: 'Conexión transaccional aislada por esquema.',
    }
  }
  if (upper === 'SCRAPES') {
    return {
      label: 'Recolecta de',
      icon: 'waveform',
      transports: ['HTTP Prometheus'],
      detail: 'Scraping periódico de métricas.',
    }
  }
  return {
    label: edge.relation.replaceAll('_', ' ').toLowerCase(),
    icon: 'sliders',
    transports: ['Interno'],
    detail: 'Relación observada en topología.',
  }
}

const COMMUNICATION_CHANNELS: Array<{
  title: string
  transport: string
  icon: SfIconName
  flow: string
}> = [
  {
    title: 'gRPC (Protobuf)',
    transport: 'HTTP/2 :19082',
    icon: 'bolt',
    flow: 'Pedidos consulta catálogo activo en Productos de forma síncrona.',
  },
  {
    title: 'NATS JetStream',
    transport: 'Bus :4222',
    icon: 'waveform',
    flow: 'Stream HEALOPS_EVENTS (lab.orders.created y lab.auth.events) con ACK durable.',
  },
  {
    title: 'JWT RS256',
    transport: 'Clave pública',
    icon: 'shieldCheck',
    flow: 'Auth firma tokens; Productos y Pedidos validan localmente sin llamada por red.',
  },
  {
    title: 'JDBC PostgreSQL',
    transport: 'TCP :55433',
    icon: 'memory',
    flow: 'Auth, Productos y Pedidos persisten en esquemas aislados.',
  },
]

export function TopologyTextAlternative({ nodes, edges, selectedId, onSelect }: TopologyTextAlternativeProps) {
  const [activeTab, setActiveTab] = useState<DependenciesTab>('nodes')
  const nodeMap = new Map(nodes.map((node) => [node.id, node]))

  return (
    <section className="topology-text-alternative" aria-labelledby="topology-text-heading">
      <div className="topology-alt-header">
        <div>
          <h3 id="topology-text-heading">Mapa de dependencias</h3>
          <p>Selecciona un nodo para abrir su estado, stack y controles operativos.</p>
        </div>
        <div className="ios-segmented-control ios-segmented-control-sub" role="tablist" aria-label="Subsecciones de dependencias">
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'nodes'}
            className={`ios-segment${activeTab === 'nodes' ? ' is-active' : ''}`}
            onClick={() => setActiveTab('nodes')}
          >
            Nodos ({nodes.length})
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'relations'}
            className={`ios-segment${activeTab === 'relations' ? ' is-active' : ''}`}
            onClick={() => setActiveTab('relations')}
          >
            Relaciones ({edges.length})
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'protocols'}
            className={`ios-segment${activeTab === 'protocols' ? ' is-active' : ''}`}
            onClick={() => setActiveTab('protocols')}
          >
            Protocolos ({COMMUNICATION_CHANNELS.length})
          </button>
        </div>
      </div>

      {activeTab === 'nodes' && (
        <div className="dependencies-panel section-fade-in">
          <div className="dependencies-panel-title">
            <span className="health-icon-badge" aria-hidden="true">
              <SfIcon name="server" size={14} />
            </span>
            <h4>Servicios y bases de datos</h4>
          </div>
          {nodes.length === 0 ? (
            <p className="field-hint">No hay servicios disponibles.</p>
          ) : (
            <ul className="topology-node-list">
              {nodes.map((node) => {
                const traffic = stateBadge(node.state)
                const meta = kindMeta(node.kind)
                return (
                  <li key={node.id}>
                    <button
                      type="button"
                      className="topology-node-button"
                      aria-label={`${node.name} — ${node.state}`}
                      aria-pressed={selectedId === node.id}
                      onClick={() => onSelect(node)}
                    >
                      <span className="topology-node-main">
                        <span className="topology-node-icon" aria-hidden="true">
                          <SfIcon name={meta.icon} size={15} />
                        </span>
                        <span className="topology-node-text">
                          <strong>{node.name}</strong>
                          <small>{meta.label}</small>
                        </span>
                      </span>
                      <span className={`status-traffic-pill service-node-pill tone-${traffic.tone}`}>
                        <i className="traffic-dot" aria-hidden="true" />
                        <span>{traffic.label}</span>
                      </span>
                    </button>
                  </li>
                )
              })}
            </ul>
          )}
        </div>
      )}

      {activeTab === 'relations' && (
        <div className="dependencies-panel section-fade-in">
          <div className="dependencies-panel-title">
            <span className="health-icon-badge" aria-hidden="true">
              <SfIcon name="bolt" size={14} />
            </span>
            <h4>Relaciones observadas</h4>
          </div>
          {edges.length === 0 ? (
            <p className="field-hint">No hay relaciones observadas.</p>
          ) : (
            <ul className="topology-edge-list">
              {edges.map((edge, index) => {
                const sourceNode = nodeMap.get(edge.source)
                const targetNode = nodeMap.get(edge.target)
                const sourceMeta = kindMeta(sourceNode?.kind ?? 'SERVICE')
                const targetMeta = kindMeta(targetNode?.kind ?? 'SERVICE')
                const rel = relationMeta(edge)
                return (
                  <li
                    key={`${edge.source}-${edge.relation}-${edge.target}-${index}`}
                    className="topology-edge-card"
                    onClick={() => { if (sourceNode) onSelect(sourceNode) }}
                  >
                    <div className="topology-edge-top">
                      <span className="topology-edge-endpoint">
                        <SfIcon name={sourceMeta.icon} size={13} />
                        <strong>{sourceNode?.name ?? edge.source}</strong>
                      </span>
                      <span className="topology-edge-relation">
                        <SfIcon name={rel.icon} size={12} />
                        <span>{rel.label}</span>
                      </span>
                      <span className="topology-edge-endpoint is-target">
                        <SfIcon name={targetMeta.icon} size={13} />
                        <strong>{targetNode?.name ?? edge.target}</strong>
                      </span>
                    </div>
                    <div className="topology-edge-transports">
                      {rel.transports.map((label) => (
                        <span key={label} className="transport-badge">
                          {label}
                        </span>
                      ))}
                    </div>
                    <p className="topology-edge-detail">{rel.detail}</p>
                  </li>
                )
              })}
            </ul>
          )}
        </div>
      )}

      {activeTab === 'protocols' && (
        <div className="dependencies-panel section-fade-in">
          <div className="dependencies-panel-title">
            <span className="health-icon-badge" aria-hidden="true">
              <SfIcon name="waveform" size={14} />
            </span>
            <h4>Protocolos y canales de comunicación</h4>
          </div>
          <div className="comm-channels-grid">
            {COMMUNICATION_CHANNELS.map((ch) => (
              <article key={ch.title} className="comm-channel-card">
                <div className="comm-channel-top">
                  <span className="comm-channel-icon" aria-hidden="true">
                    <SfIcon name={ch.icon} size={14} />
                  </span>
                  <strong>{ch.title}</strong>
                  <span className="transport-badge">{ch.transport}</span>
                </div>
                <p>{ch.flow}</p>
              </article>
            ))}
          </div>
        </div>
      )}
    </section>
  )
}
