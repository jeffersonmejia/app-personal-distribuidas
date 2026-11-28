import type { Edge } from '@xyflow/react'
import type { ServiceEdge } from '../../shared/api/contracts'

export const targetHandleId = 'dependency-target'
export const sourceHandleId = 'dependency-source'

export function toFlowEdges(serviceEdges: ServiceEdge[]): Edge[] {
  return serviceEdges.map((edge, index) => ({
    id: `${edge.source}-${edge.relation}-${edge.target}-${index}`,
    source: edge.source,
    target: edge.target,
    sourceHandle: sourceHandleId,
    targetHandle: targetHandleId,
    label: edge.relation,
    animated: false,
  }))
}
