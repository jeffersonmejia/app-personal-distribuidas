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

function relationMeta(relation: string): { label: string; icon: SfIconName } {
  const upper = relation.toUpperCase()
  if (upper === 'CALLS') return { label: 'Llama a', icon: 'bolt' }
  if (upper === 'PERSISTS_TO') return { label: 'Persiste en', icon: 'memory' }
  if (upper === 'SCRAPES') return { label: 'Recolecta de', icon: 'waveform' }
  return { label: relation.replaceAll('_', ' ').toLowerCase(), icon: 'sliders' }
}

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
                const rel = relationMeta(edge.relation)
                return (
                  <li
                    key={`${edge.source}-${edge.relation}-${edge.target}-${index}`}
                    className="topology-edge-card"
                    onClick={() => { if (sourceNode) onSelect(sourceNode) }}
                  >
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
