import type { IncidentDetail } from '../../../shared/api/contracts'
import { SfIcon } from '../../../shared/ui/SfIcon'
import {
  actionPlanDetails,
  buildHistoricalDrawerTimeline,
  decisionStatusLabel,
  decisionStatusTone,
  formatDrawerTimestamp,
  formatResolutionDuration,
  formatServiceShort,
  normalizeTextForCompare,
  originMeta,
  renderDecisionDetail,
  sanitizeDrawerCopy,
} from './incidentsHelpers'
import type { DrawerTimelineRow, UnifiedIncidentRow } from './incidentsTypes'

interface IncidentDrawerProps {
  activeDrawerRow: UnifiedIncidentRow | null
  drawerDetail: IncidentDetail | null
  drawerDetailLoading: boolean
  drawerDetailError: boolean
  approverName: string
  isAdmin: boolean
  decidingId: string | null
  onClose: () => void
  onDecision: (decisionId: string, action: 'approve' | 'reject') => Promise<void>
}

export function IncidentDrawer({
  activeDrawerRow,
  drawerDetail,
  drawerDetailLoading,
  drawerDetailError,
  approverName,
  isAdmin,
  decidingId,
  onClose,
  onDecision,
}: IncidentDrawerProps) {
  if (!activeDrawerRow) return null

  const originInfo = originMeta(activeDrawerRow.origin)
  const pendingAction =
    activeDrawerRow.kind === 'decision' ? activeDrawerRow.group.pendingAction : null
  const isPendingBusy = Boolean(pendingAction && decidingId === pendingAction.id)

  const resolvedServices = (() => {
    if (activeDrawerRow.kind === 'historical' && drawerDetail?.affectedServices?.length) {
      const names: string[] = []
      const seen = new Set<string>()
      for (const svcId of drawerDetail.affectedServices) {
        const label = formatServiceShort(svcId)
        const key = label.toLowerCase()
        if (!seen.has(key)) {
          seen.add(key)
          names.push(label)
        }
      }
      if (names.length > 0) return names
    }
    return [activeDrawerRow.serviceName]
  })()

  const rawTimeline: DrawerTimelineRow[] = (() => {
    if (activeDrawerRow.kind === 'decision') {
      return activeDrawerRow.group.actions.map((act) => {
        const tone = decisionStatusTone(act.status)
        return {
          key: `dec-tl-${act.id}`,
          label: decisionStatusLabel(act.status),
          detail: sanitizeDrawerCopy(act.summary),
          detailSegments: renderDecisionDetail(act, approverName),
          timestampIso: act.updatedAt || act.createdAt,
          tone,
          count: 1,
        }
      })
    }
    if (drawerDetail && drawerDetail.timeline.length > 0) {
      return buildHistoricalDrawerTimeline(drawerDetail.timeline)
    }
    const fallbackEntries: DrawerTimelineRow[] = [
      {
        key: `hist-fb-start-${activeDrawerRow.rawId}`,
        label: 'Detección inicial',
        detail: sanitizeDrawerCopy(activeDrawerRow.diagnosis),
        timestampIso: activeDrawerRow.startedAt,
        tone: activeDrawerRow.statusTone === 'green' ? 'accent' : activeDrawerRow.statusTone,
        count: 1,
      },
    ]
    if (
      activeDrawerRow.endedAt
      && activeDrawerRow.endedAt !== activeDrawerRow.startedAt
    ) {
      fallbackEntries.push({
        key: `hist-fb-end-${activeDrawerRow.rawId}`,
        label: activeDrawerRow.isResolved ? 'Incidente resuelto' : 'Última actualización',
        detail: activeDrawerRow.isResolved
          ? 'Servicio verificado y marcado como resuelto.'
          : `Estado actual: ${activeDrawerRow.statusText}.`,
        timestampIso: activeDrawerRow.endedAt,
        tone: activeDrawerRow.statusTone,
        count: 1,
      })
    }
    return fallbackEntries
  })()

  const rawDiagnosisText = (() => {
    if (activeDrawerRow.kind === 'decision') {
      const latest = activeDrawerRow.group.latestAction
      const justification = latest.justification?.trim()
      if (justification) return sanitizeDrawerCopy(justification)
      const proposed = latest.proposedAction?.trim()
      if (proposed) return sanitizeDrawerCopy(proposed)
      return sanitizeDrawerCopy(actionPlanDetails(latest).title)
    }
    if (drawerDetail?.probableCause?.trim()) {
      return sanitizeDrawerCopy(drawerDetail.probableCause)
    }
    if (activeDrawerRow.incident.severity === 'CRITICAL') {
      return 'Interrupción o degradación crítica registrada por el monitor de telemetría.'
    }
    return 'Anomalía operativa registrada por las reglas de observabilidad.'
  })()

  const firstTimelineText = rawTimeline[0]?.detail ?? ''
  const diagnosisMatchesFirstTimeline =
    Boolean(rawDiagnosisText)
    && normalizeTextForCompare(rawDiagnosisText) === normalizeTextForCompare(firstTimelineText)

  const timelineItems: DrawerTimelineRow[] = rawTimeline.map((entry, idx) => {
    if (idx === 0 && diagnosisMatchesFirstTimeline) {
      return { ...entry, detail: null, detailSegments: undefined }
    }
    return entry
  })

  const confidencePercent = (() => {
    if (activeDrawerRow.kind === 'decision') {
      const c = activeDrawerRow.group.latestAction.confidence
      return Number.isFinite(c) && c > 0 ? Math.round(c * 100) : null
    }
    if (drawerDetail && drawerDetail.confidence !== null && Number.isFinite(drawerDetail.confidence)) {
      return Math.round(drawerDetail.confidence * 100)
    }
    return null
  })()

  const resolutionDuration = formatResolutionDuration(
    activeDrawerRow.startedAt,
    activeDrawerRow.endedAt,
    activeDrawerRow.isPending,
  )

  return (
    <div
      className="incident-drawer-backdrop"
      role="presentation"
      onClick={() => {
        if (!decidingId) onClose()
      }}
    >
      <aside
        className="incident-drawer-panel"
        role="dialog"
        aria-modal="true"
        aria-labelledby="incident-drawer-title"
        onClick={(e) => e.stopPropagation()}
      >
        <header className="incident-drawer-header">
          <div className="incident-drawer-header-top">
            <span className={`incidents-status-pill tone-${activeDrawerRow.statusTone}`}>
              <SfIcon
                name={activeDrawerRow.statusIcon}
                size={13}
                className="incidents-status-icon"
              />
              <span>{activeDrawerRow.statusText}</span>
            </span>
            <button
              type="button"
              className="incident-drawer-close"
              aria-label="Cerrar detalle"
              onClick={() => {
                if (!decidingId) onClose()
              }}
            >
              <svg
                width="12"
                height="12"
                viewBox="0 0 12 12"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.8"
                strokeLinecap="round"
                aria-hidden="true"
              >
                <path d="M2.5 2.5 9.5 9.5" />
                <path d="M9.5 2.5 2.5 9.5" />
              </svg>
            </button>
          </div>

          <h3 id="incident-drawer-title" className="incident-drawer-title">
            {sanitizeDrawerCopy(activeDrawerRow.diagnosis)}
          </h3>

          <div className="incident-drawer-meta">
            <span className="incident-drawer-meta-item">
              <SfIcon name={originInfo.icon} size={12} />
              <span>{originInfo.label}</span>
            </span>
            <code className="incident-drawer-id" title={activeDrawerRow.rawId}>
              {activeDrawerRow.hashId}
            </code>
            <span className="incident-drawer-meta-item is-time">
              <span>Detectado</span>
              <time dateTime={activeDrawerRow.startedAt}>
                {formatDrawerTimestamp(activeDrawerRow.startedAt)}
              </time>
            </span>
            {activeDrawerRow.isResolved && (
              <span className="incident-drawer-meta-item is-time">
                <span>Resuelto</span>
                <time dateTime={activeDrawerRow.endedAt}>
                  {formatDrawerTimestamp(activeDrawerRow.endedAt)}
                </time>
              </span>
            )}
          </div>
        </header>

        <div className="incident-drawer-body">
          {drawerDetailLoading ? (
            <div className="incident-drawer-skeleton" role="status" aria-label="Cargando detalle del incidente">
              <div className="incident-drawer-section">
                <span className="incident-drawer-skeleton-line is-label" />
                <span className="incident-drawer-skeleton-line is-wide" />
                <span className="incident-drawer-skeleton-line is-medium" />
              </div>
              <div className="incident-drawer-section">
                <span className="incident-drawer-skeleton-line is-label" />
                <span className="incident-drawer-skeleton-line is-wide" />
                <span className="incident-drawer-skeleton-line is-wide" />
                <span className="incident-drawer-skeleton-line is-medium" />
              </div>
            </div>
          ) : (
            <>
              <section className="incident-drawer-section" aria-label="Diagnóstico y servicio afectado">
                <h4 className="incident-drawer-section-title">Diagnóstico</h4>

                <dl className="incident-drawer-kv">
                  <div className="incident-drawer-kv-row">
                    <dt>{resolvedServices.length > 1 ? 'Servicios' : 'Servicio'}</dt>
                    <dd className="is-strong">{resolvedServices.join(', ')}</dd>
                  </div>
                  <div className="incident-drawer-kv-row">
                    <dt>Tipo</dt>
                    <dd>
                      <span className="incident-drawer-inline-val">
                        <SfIcon name={activeDrawerRow.category.icon} size={13} />
                        <span>{activeDrawerRow.category.label}</span>
                      </span>
                    </dd>
                  </div>
                  {confidencePercent !== null && (
                    <div className="incident-drawer-kv-row">
                      <dt>Confianza</dt>
                      <dd className="is-tabular">{confidencePercent}%</dd>
                    </div>
                  )}
                  {!activeDrawerRow.isPending && resolutionDuration !== '—' && (
                    <div className="incident-drawer-kv-row">
                      <dt>Resolución</dt>
                      <dd className="is-tabular">{resolutionDuration}</dd>
                    </div>
                  )}
                </dl>

                {rawDiagnosisText && (
                  <p className="incident-drawer-diagnosis">{rawDiagnosisText}</p>
                )}

                {drawerDetailError && (
                  <p className="incident-drawer-fallback-note">
                    Mostrando resumen local por indisponibilidad temporal del detalle completo.
                  </p>
                )}

                {pendingAction && isAdmin && (
                  <div className="incident-drawer-approval">
                    <div className="incident-drawer-approval-copy">
                      <span className="incident-drawer-approval-label">Acción propuesta</span>
                      <p className="incident-drawer-approval-text">
                        {sanitizeDrawerCopy(
                          pendingAction.proposedAction || actionPlanDetails(pendingAction).title,
                        )}
                      </p>
                    </div>
                    <div className="incident-drawer-approval-actions">
                      <button
                        type="button"
                        className="incident-approve-btn is-reject"
                        disabled={isPendingBusy}
                        onClick={() => void onDecision(pendingAction.id, 'reject')}
                      >
                        Rechazar
                      </button>
                      <button
                        type="button"
                        className="incident-approve-btn is-confirm"
                        disabled={isPendingBusy}
                        onClick={() => void onDecision(pendingAction.id, 'approve')}
                      >
                        {isPendingBusy ? 'Aprobando…' : 'Aprobar'}
                      </button>
                    </div>
                  </div>
                )}
              </section>

              <section className="incident-drawer-section" aria-label="Cronología del incidente">
                <div className="incident-drawer-section-head">
                  <h4 className="incident-drawer-section-title">Cronología</h4>
                  <span className="incident-drawer-count">{timelineItems.length}</span>
                </div>

                {timelineItems.length === 0 ? (
                  <p className="incident-drawer-empty">
                    Sin eventos registrados para este incidente.
                  </p>
                ) : (
                  <ol className="incident-drawer-timeline">
                    {timelineItems.map((entry) => (
                      <li key={entry.key} className="incident-drawer-timeline-item">
                        <span
                          className={`incident-drawer-timeline-node tone-${entry.tone}`}
                          aria-hidden="true"
                        />
                        <div className="incident-drawer-timeline-content">
                          <div className="incident-drawer-timeline-head">
                            <span className="incident-drawer-timeline-label">
                              <span>{entry.label}</span>
                              {entry.count > 1 && (
                                <span className="incident-drawer-timeline-repeat">
                                  ×{entry.count}
                                </span>
                              )}
                            </span>
                            <time
                              className="incident-drawer-timeline-time"
                              dateTime={entry.timestampIso}
                            >
                              {formatDrawerTimestamp(entry.timestampIso)}
                            </time>
                          </div>
                          {entry.detailSegments ? (
                            <p className="incident-drawer-timeline-detail">
                              {entry.detailSegments.map((segment, segIdx) =>
                                typeof segment === 'string'
                                  ? <span key={`d-${segIdx}`}>{sanitizeDrawerCopy(segment)}</span>
                                  : <strong key={segment.key}>{sanitizeDrawerCopy(segment.bold)}</strong>,
                              )}
                            </p>
                          ) : entry.detail ? (
                            <p className="incident-drawer-timeline-detail">{entry.detail}</p>
                          ) : null}
                        </div>
                      </li>
                    ))}
                  </ol>
                )}
              </section>
            </>
          )}
        </div>
      </aside>
    </div>
  )
}
