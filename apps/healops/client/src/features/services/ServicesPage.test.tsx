import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { ReactFlowProvider, type NodeProps } from '@xyflow/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ServiceEdge, ServiceNode } from '../../shared/api/contracts'
import { ServiceNodeCard, type FlowNode } from './ServicesPage'
import { TopologyTextAlternative } from './TopologyTextAlternative'
import { toFlowEdges } from './topology'

afterEach(cleanup)

const service: ServiceNode = {
  id: 'api', name: 'AIOps API', kind: 'APPLICATION', state: 'UP', observedAt: null,
  requestsPerSecond: 1, httpP50Milliseconds: 10, httpP95Milliseconds: 20, httpP99Milliseconds: 30,
  http5xxRate: 0, processCpuUsageRatio: null, systemMemoryUsageRatio: null, jvmHeapUsageRatio: null,
}

describe('read-only service topology', () => {
  it('maps each contract relation to the custom node handles', () => {
    const relationships: ServiceEdge[] = [
      { source: 'api', target: 'orders', relation: 'CALLS' },
      { source: 'orders', target: 'database', relation: 'PERSISTS_TO' },
      { source: 'prometheus', target: 'api', relation: 'SCRAPES' },
    ]
    const edges = toFlowEdges(relationships)

    expect(edges.map(({ sourceHandle, targetHandle, label }) => ({ sourceHandle, targetHandle, label }))).toEqual([
      { sourceHandle: 'dependency-source', targetHandle: 'dependency-target', label: 'gRPC · HTTP/2' },
      { sourceHandle: 'dependency-source-bottom', targetHandle: 'dependency-target-top', label: 'JDBC · TCP' },
      { sourceHandle: 'dependency-source', targetHandle: 'dependency-target', label: 'SCRAPES' },
    ])
  })

  it('renders matching source and target handles on every service node', () => {
    const props = {
      id: service.id,
      type: 'serviceNode',
      data: { service, isAdmin: false, busyKey: null, onAction: vi.fn(), onProbe: vi.fn() },
      selected: false,
    } as unknown as NodeProps<FlowNode>
    render(<ReactFlowProvider><ServiceNodeCard {...props} /></ReactFlowProvider>)

    const handles = document.querySelectorAll('.react-flow__handle')
    expect(handles).toHaveLength(5)
    expect([...handles].map((handle) => handle.getAttribute('data-handleid')).sort()).toEqual([
      'dependency-source',
      'dependency-source-bottom',
      'dependency-source-top',
      'dependency-target',
      'dependency-target-top',
    ])
    expect(screen.getByText('AIOps API')).toBeTruthy()
  })

  it('provides a keyboard-operable textual traversal of nodes and relationships', () => {
    const database: ServiceNode = { ...service, id: 'db', name: 'AIOps DB', kind: 'DATABASE', state: 'UNKNOWN' }
    const onSelect = vi.fn()
    const view = render(<TopologyTextAlternative
      nodes={[service, database]}
      edges={[{ source: 'api', target: 'db', relation: 'PERSISTS_TO' }]}
      selectedId={null}
      onSelect={onSelect}
    />)

    expect(screen.getByRole('heading', { name: 'Mapa de dependencias' })).toBeTruthy()
    expect(screen.getAllByText('AIOps API').length).toBeGreaterThanOrEqual(1)
    const nodeButton = screen.getByRole('button', { name: 'AIOps DB — UNKNOWN' })
    fireEvent.click(nodeButton)
    expect(onSelect).toHaveBeenCalledWith(database)
    view.rerender(<TopologyTextAlternative nodes={[service, database]} edges={[{ source: 'api', target: 'db', relation: 'PERSISTS_TO' }]} selectedId="db" onSelect={onSelect} />)
    expect(screen.getByRole('button', { name: 'AIOps DB — UNKNOWN' }).getAttribute('aria-pressed')).toBe('true')
    fireEvent.click(screen.getByRole('tab', { name: /Relaciones/ }))
    expect(screen.getByRole('heading', { name: 'Relaciones observadas' })).toBeTruthy()
  })
})
