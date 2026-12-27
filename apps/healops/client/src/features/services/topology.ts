import { MarkerType, type Edge } from '@xyflow/react'

export interface FlowTopologyEdge {
  source: string
  target: string
  relation: string
}

export const targetHandleId = 'dependency-target'
export const sourceHandleId = 'dependency-source'
export const sourceBottomHandleId = 'dependency-source-bottom'
export const targetTopHandleId = 'dependency-target-top'
export const sourceTopHandleId = 'dependency-source-top'
export const targetBottomHandleId = 'dependency-target-bottom'

export const NATS_NODE_ID = 'microservices-nats'

function edgeMeta(relation: string): {
  label: string
  sourceHandle: string
  targetHandle: string
  stroke: string
  strokeDasharray?: string
  animated: boolean
} {
  if (relation === 'PERSISTS_TO') {
    return {
      label: 'JDBC · TCP',
      sourceHandle: sourceBottomHandleId,
      targetHandle: targetTopHandleId,
      stroke: '#38BDF8',
      animated: true,
    }
  }
  if (relation === 'CALLS') {
    return {
      label: 'gRPC · HTTP/2',
      sourceHandle: sourceHandleId,
      targetHandle: targetHandleId,
      stroke: 'var(--app-accent, #007AFF)',
      animated: true,
    }
  }
  if (relation === 'JWT_STATELESS') {
    return {
      label: 'JWT RS256 · Stateless',
      sourceHandle: sourceHandleId,
      targetHandle: targetHandleId,
      stroke: '#AF52DE',
      strokeDasharray: '4 6',
      animated: true,
    }
  }
  if (relation === 'NATS_PUBLISH') {
    return {
      label: 'NATS · Eventos',
      sourceHandle: sourceTopHandleId,
      targetHandle: targetBottomHandleId,
      stroke: '#2DD4BF',
      animated: true,
    }
  }
  if (relation === 'NATS_SUBSCRIBE') {
    return {
      label: 'NATS · Eventos',
      sourceHandle: sourceBottomHandleId,
      targetHandle: targetTopHandleId,
      stroke: '#2DD4BF',
      animated: true,
    }
  }
  return {
    label: relation,
    sourceHandle: sourceHandleId,
    targetHandle: targetHandleId,
    stroke: 'var(--app-accent, #007AFF)',
    animated: true,
  }
}

export function toFlowEdges(serviceEdges: FlowTopologyEdge[]): Edge[] {
  return serviceEdges.map((edge, index) => {
    const meta = edgeMeta(edge.relation)
    return {
      id: `${edge.source}-${edge.relation}-${edge.target}-${index}`,
      source: edge.source,
      target: edge.target,
      sourceHandle: meta.sourceHandle,
      targetHandle: meta.targetHandle,
      type: 'smoothstep',
      label: meta.label,
      animated: meta.animated,
      style: {
        stroke: meta.stroke,
        strokeWidth: edge.relation === 'JWT_STATELESS' ? 1.8 : 2,
        ...(meta.strokeDasharray ? { strokeDasharray: meta.strokeDasharray } : {}),
      },
      markerEnd: {
        type: MarkerType.ArrowClosed,
        color: meta.stroke,
        width: 16,
        height: 16,
      },
      labelStyle: {
        fontSize: 10.5,
        fontWeight: 700,
        letterSpacing: '0.025em',
        fill: edge.relation === 'JWT_STATELESS'
          ? '#C084FC'
          : edge.relation.startsWith('NATS_')
            ? '#2DD4BF'
            : 'var(--md-sys-color-on-surface)',
      },
      labelBgStyle: {
        fill: 'var(--topology-edge-label-bg, #161A24)',
        stroke: edge.relation === 'JWT_STATELESS'
          ? 'rgba(175, 82, 222, 0.45)'
          : edge.relation.startsWith('NATS_')
            ? 'rgba(45, 212, 191, 0.4)'
            : 'var(--topology-edge-label-border, rgba(255,255,255,0.14))',
        strokeWidth: 1,
      },
      labelBgPadding: [8, 4] as [number, number],
      labelBgBorderRadius: 999,
    }
  })
}
