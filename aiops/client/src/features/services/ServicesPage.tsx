import { useCallback, useMemo, useState } from 'react'
import { Background, Controls, Handle, Position, ReactFlow, type Node, type NodeProps } from '@xyflow/react'
import '@xyflow/react/dist/style.css'
import { getTopology } from '../../shared/api/client'
import type { ServiceNode } from '../../shared/api/contracts'
import { useResource } from '../../shared/api/useResource'
import { EmptyState, ResourceMessage, StatePill } from '../../shared/ui/ResourceMessage'
import { useAuth } from '../auth/AuthContext'
import { TopologyTextAlternative } from './TopologyTextAlternative'
import { sourceHandleId, targetHandleId, toFlowEdges } from './topology'

type ServiceNodeData = Record<string, unknown> & { service: ServiceNode }
export type FlowNode = Node<ServiceNodeData, 'serviceNode'>

export function ServiceNodeCard({ data, selected }: NodeProps<FlowNode>) {
  const service = data.service
  return <div className={`service-node${selected ? ' service-node-selected' : ''}`}>
    <Handle id={targetHandleId} type="target" position={Position.Left} className="service-flow-handle" />
    <div className="service-node-title"><span className="kind-dot">{service.kind === 'DATABASE' ? 'DB' : service.kind === 'APPLICATION' ? 'APP' : 'SVC'}</span><strong>{service.name}</strong></div>
    <StatePill state={service.state} />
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
}

const nodeTypes = { serviceNode: ServiceNodeCard }

export function ServicesPage() {
  const { session } = useAuth()
  const [selected, setSelected] = useState<ServiceNode | null>(null)
  const load = useCallback(() => getTopology(session!.accessToken), [session])
  const resource = useResource(load, undefined, 3_000)
  const nodes = useMemo<FlowNode[]>(() => resource.status !== 'ready' ? [] : resource.data.nodes.map((service, index) => ({
    id: service.id,
    type: 'serviceNode',
    position: { x: (index % 3) * 300, y: Math.floor(index / 3) * 210 },
    data: { service },
  })), [resource])
  const edges = useMemo(() => resource.status !== 'ready' ? [] : toFlowEdges(resource.data.edges), [resource])

  return <div className="page-stack">
    <div className="page-heading"><div><p className="eyebrow">Mapa de dependencias</p><h2>Servicios</h2><p>Relaciones observadas; este grafo es de solo lectura.</p></div><button className="button button-secondary" type="button" onClick={resource.reload}>Actualizar</button></div>
    <ResourceMessage state={resource} onRetry={resource.reload}>{(topology) => topology.nodes.length === 0
      ? <EmptyState>No hay servicios observados. La ausencia de datos no significa que estén saludables.</EmptyState>
      : <>
        <div className="topology-meta">{topology.observedAt ? `Observado ${new Date(topology.observedAt).toLocaleString()}` : 'Hora de observación desconocida'}</div>
        <section className="topology-layout" aria-label="Grafo interactivo de dependencias">
          <div className="flow-wrap">
            <ReactFlow nodes={nodes} edges={edges} nodeTypes={nodeTypes} nodesDraggable={false} nodesConnectable={false} elementsSelectable fitView minZoom={0.35} maxZoom={1.5} onNodeClick={(_, node) => setSelected(node.data.service)} onPaneClick={() => setSelected(null)} aria-label="Grafo de dependencias de servicios">
              <Background />
              <Controls showInteractive={false} />
            </ReactFlow>
          </div>
          <aside className="service-detail" aria-live="polite">
            <h3>{selected?.name ?? 'Detalle del servicio'}</h3>
            {selected ? <>
              <StatePill state={selected.state} />
              <p>{selected.kind} · ID <code>{selected.id}</code></p>
              <p>CPU: {selected.processCpuUsageRatio === null ? 'Desconocido' : `${(selected.processCpuUsageRatio * 100).toFixed(1)}%`}</p>
              <p>Heap JVM: {selected.jvmHeapUsageRatio === null ? 'Desconocido' : `${(selected.jvmHeapUsageRatio * 100).toFixed(1)}%`}</p>
              <p>Última observación: {selected.observedAt ? new Date(selected.observedAt).toLocaleString() : 'Desconocida'}</p>
            </> : <p>Selecciona un nodo para ver su estado y métricas reales.</p>}
          </aside>
        </section>
        <TopologyTextAlternative nodes={topology.nodes} edges={topology.edges} selectedId={selected?.id ?? null} onSelect={setSelected} />
      </>}
    </ResourceMessage>
  </div>
}
