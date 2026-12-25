import type { ObservationState, ServiceEdge, ServiceNode } from '../../shared/api/contracts'
import { SfIcon, type SfIconName } from '../../shared/ui/SfIcon'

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
  transports: Array<{ label: string; tone: 'grpc' | 'nats' | 'sql' | 'http' }>
  detail: string
} {
  const upper = edge.relation.toUpperCase()
  if (edge.source === 'microservices-orders' && edge.target === 'microservices-products') {
    return {
      label: 'Llama a',
      icon: 'bolt',
      transports: [
        { label: 'gRPC HTTP/2 (:19082)', tone: 'grpc' },
        { label: 'NATS JetStream (lab.orders.created)', tone: 'nats' },
      ],
      detail: 'Consulta Protobuf síncrona con Resilience4j y eventos durables en HEALOPS_EVENTS.',
    }
  }
  if (upper === 'CALLS') {
    return {
      label: 'Llama a',
      icon: 'bolt',
      transports: [{ label: 'gRPC / HTTP', tone: 'grpc' }],
      detail: 'Comunicación directa entre servicios.',
    }
  }
  if (upper === 'PERSISTS_TO') {
    return {
      label: 'Persiste en',
      icon: 'memory',
      transports: [{ label: 'JDBC PostgreSQL (:55433)', tone: 'sql' }],
      detail: 'Conexión transaccional aislada por esquema.',
    }
  }
  if (upper === 'SCRAPES') {
    return {
      label: 'Recolecta de',
      icon: 'waveform',
      transports: [{ label: 'HTTP Prometheus', tone: 'http' }],
      detail: 'Scraping periódico de métricas en vivo.',
    }
  }
  return {
    label: edge.relation.replaceAll('_', ' ').toLowerCase(),
    icon: 'sliders',
    transports: [{ label: 'Interno', tone: 'http' }],
    detail: 'Relación observada en topología.',
  }
}

const COMMUNICATION_CHANNELS: Array<{
  title: string
  transport: string
  tone: 'grpc' | 'nats' | 'sql' | 'http'
  icon: SfIconName
  flow: string
}> = [
  {
    title: 'gRPC (Protobuf)',
    transport: 'HTTP/2 :19082',
    tone: 'grpc',
    icon: 'bolt',
    flow: 'Pedidos consulta catálogo activo en Productos de forma síncrona.',
  },
  {
    title: 'NATS JetStream',
    transport: 'Bus :4222',
    tone: 'nats',
    icon: 'waveform',
    flow: 'Stream HEALOPS_EVENTS (lab.orders.created y lab.auth.events) con ACK durable.',
  },
  {
    title: 'JWT RS256',
    transport: 'Clave pública',
    tone: 'http',
    icon: 'shieldCheck',
    flow: 'Auth firma tokens; Productos y Pedidos validan localmente sin llamada por red.',
  },
  {
    title: 'JDBC PostgreSQL',
    transport: 'TCP :55433',
    tone: 'sql',
    icon: 'memory',
    flow: 'Auth, Productos y Pedidos persisten en esquemas aislados.',
  },
]

export function TopologyTextAlternative({ nodes, edges, selectedId, onSelect }: TopologyTextAlternativeProps) {
  const nodeMap = new Map(nodes.map((node) => [node.id, node]))

  return (
    <section className="topology-text-alternative" aria-labelledby="topology-text-heading">
      <div className="topology-alt-header">
        <div>
          <h3 id="topology-text-heading">Mapa de dependencias</h3>
          <p>Selecciona un nodo para abrir su estado, stack y controles operativos.</p>
        </div>
        <div className="topology-alt-counts">
          <span className="pill-badge">
            <SfIcon name="server" size={12} />
            {nodes.length} nodos
          </span>
          <span className="pill-badge">
            <SfIcon name="bolt" size={12} />
            {edges.length} relaciones
          </span>
        </div>
      </div>

      <div className="dependencies-split-grid">
        <div className="dependencies-left-col">
          <div className="dependencies-panel">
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

          <div className="dependencies-panel">
            <div className="dependencies-panel-title">
              <span className="health-icon-badge" aria-hidden="true">
                <SfIcon name="waveform" size={14} />
              </span>
              <h4>Protocolos y canales de comunicación</h4>
            </div>
            <div className="comm-channels-grid">
              {COMMUNICATION_CHANNELS.map((ch) => (
                <article key={ch.title} className={`comm-channel-card comm-tone-${ch.tone}`}>
                  <div className="comm-channel-top">
                    <span className={`comm-channel-icon tone-${ch.tone}`} aria-hidden="true">
                      <SfIcon name={ch.icon} size={14} />
                    </span>
                    <strong>{ch.title}</strong>
                    <span className={`transport-badge tone-${ch.tone}`}>{ch.transport}</span>
                  </div>
                  <p>{ch.flow}</p>
                </article>
              ))}
            </div>
          </div>
        </div>

        <div className="dependencies-panel">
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
                      {rel.transports.map((t) => (
                        <span key={t.label} className={`transport-badge tone-${t.tone}`}>
                          {t.label}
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
      </div>
    </section>
  )
}
