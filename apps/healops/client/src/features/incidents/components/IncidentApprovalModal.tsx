import { actionPlanDetails } from './incidentsHelpers'
import type { GroupedIncidentDecision } from './incidentsTypes'

interface IncidentApprovalModalProps {
  approveGroup: GroupedIncidentDecision | null
  isAdmin: boolean
  decidingId: string | null
  onClose: () => void
  onDecision: (decisionId: string, action: 'approve' | 'reject') => Promise<void>
}

export function IncidentApprovalModal({
  approveGroup,
  isAdmin,
  decidingId,
  onClose,
  onDecision,
}: IncidentApprovalModalProps) {
  if (!approveGroup || !approveGroup.pendingAction) return null

  const item = approveGroup.pendingAction
  const plan = actionPlanDetails(item)
  const isBusy = decidingId === item.id
  const actionSummary = (item.proposedAction || plan.title).trim()

  return (
    <div
      className="incident-approve-backdrop"
      role="presentation"
      onClick={() => { if (!decidingId) onClose() }}
    >
      <div
        className="incident-approve-card"
        role="dialog"
        aria-modal="true"
        aria-labelledby="incident-approve-title"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="incident-approve-meta">
          <span>{item.serviceName}</span>
          <span className="incident-approve-sep" aria-hidden="true">/</span>
          <span>{approveGroup.category.label}</span>
          <span className="incident-approve-sep" aria-hidden="true">/</span>
          <span>{Math.round(item.confidence * 100)}%</span>
        </div>

        <h3 id="incident-approve-title" className="incident-approve-title">
          ¿Aprobar remediación en {item.serviceName}?
        </h3>

        <p className="incident-approve-body">
          Se aplicará: <strong>{actionSummary}</strong> y quedará registrado en auditoría.
        </p>

        {isAdmin && (
          <div className="incident-approve-actions">
            <button
              type="button"
              className="incident-approve-btn is-reject"
              disabled={isBusy}
              onClick={async () => {
                await onDecision(item.id, 'reject')
                onClose()
              }}
            >
              Rechazar
            </button>
            <button
              type="button"
              className="incident-approve-btn is-confirm"
              disabled={isBusy}
              onClick={async () => {
                await onDecision(item.id, 'approve')
                onClose()
              }}
            >
              {isBusy ? 'Aprobando…' : 'Aprobar'}
            </button>
          </div>
        )}
      </div>
    </div>
  )
}
