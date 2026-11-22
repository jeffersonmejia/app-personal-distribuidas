import { cleanup, render, screen } from '@testing-library/react'
import { ReactFlowProvider, type NodeProps } from '@xyflow/react'
import { afterEach, describe, expect, it } from 'vitest'
import type { ServiceEdge, ServiceNode } from '../../shared/api/contracts'
import { ServiceNodeCard, type FlowNode } from './ServicesPage'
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
      { sourceHandle: 'dependency-source', targetHandle: 'dependency-target', label: 'CALLS' },
      { sourceHandle: 'dependency-source', targetHandle: 'dependency-target', label: 'PERSISTS_TO' },
      { sourceHandle: 'dependency-source', targetHandle: 'dependency-target', label: 'SCRAPES' },
    ])
  })

  it('renders matching source and target handles on every service node', () => {
    const props = { id: service.id, type: 'serviceNode', data: { service }, selected: false } as NodeProps<FlowNode>
    render(<ReactFlowProvider><ServiceNodeCard {...props} /></ReactFlowProvider>)

    const handles = document.querySelectorAll('.react-flow__handle')
    expect(handles).toHaveLength(2)
    expect([...handles].map((handle) => handle.getAttribute('data-handleid')).sort()).toEqual([
      'dependency-source', 'dependency-target',
    ])
    expect(screen.getByText('AIOps API')).toBeTruthy()
  })
})
