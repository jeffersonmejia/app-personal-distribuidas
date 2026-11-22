import type { ServiceEdge, ServiceNode } from '../../shared/api/contracts'

interface TopologyTextAlternativeProps {
  nodes: ServiceNode[]
  edges: ServiceEdge[]
  selectedId: string | null
  onSelect: (node: ServiceNode) => void
}

export function TopologyTextAlternative({ nodes, edges, selectedId, onSelect }: TopologyTextAlternativeProps) {
  const names = new Map(nodes.map((node) => [node.id, node.name]))

  return <section className="topology-text-alternative" aria-labelledby="topology-text-heading">
    <h3 id="topology-text-heading">Exploración accesible</h3>
    <p>Usa los botones para recorrer los servicios por teclado y abrir sus métricas.</p>
    <h4>Servicios</h4>
    {nodes.length === 0 ? <p>No hay servicios disponibles.</p> : <ul className="topology-node-list">
      {nodes.map((node) => <li key={node.id}>
        <button type="button" className="topology-node-button" aria-label={`${node.name} — ${node.state}`} aria-pressed={selectedId === node.id} onClick={() => onSelect(node)}>
          <span>{node.name}</span><span>{node.state}</span>
        </button>
      </li>)}
    </ul>}
    <h4>Relaciones observadas</h4>
    {edges.length === 0 ? <p>No hay relaciones observadas.</p> : <ul className="topology-edge-list">
      {edges.map((edge, index) => <li key={`${edge.source}-${edge.relation}-${edge.target}-${index}`}>
        <span>{names.get(edge.source) ?? edge.source}</span>
        <span>{edge.relation.replaceAll('_', ' ').toLowerCase()}</span>
        <span>{names.get(edge.target) ?? edge.target}</span>
      </li>)}
    </ul>}
  </section>
}
