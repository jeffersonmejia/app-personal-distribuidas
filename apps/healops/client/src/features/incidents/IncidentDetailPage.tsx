import { useCallback, useMemo } from 'react'
import { Link, useParams } from 'react-router'
import { getIncident } from '../../shared/api/client'
import type { IncidentStatus, IncidentTimelineEntry } from '../../shared/api/contracts'
import { useResource } from '../../shared/api/useResource'
import { EmptyState, ResourceMessage } from '../../shared/ui/ResourceMessage'
import { SfIcon, type SfIconName } from '../../shared/ui/SfIcon'
import { OverviewSkeleton } from '../../shared/ui/Skeleton'
import { useActiveApplication } from '../applications/ActiveApplicationContext'
import { useAuth } from '../auth/AuthContext'
import { useLiveEvents } from '../events/LiveEventsContext'

function statusTone(status: IncidentStatus): 'green' | 'amber' | 'red' | 'gray' {
  if (status === 'RESUELTO') return 'green'
  if (status === 'FALLIDO' || status === 'DETECTADO') return 'red'
  if (status === 'EN_DIAGNOSTICO' || status === 'PENDIENTE_APROBACION' || status === 'EN_RECUPERACION') return 'amber'
  return 'gray'
}

function statusLabel(status: IncidentStatus): string {
  switch (status) {
    case 'DETECTADO': return 'Detectado'
    case 'EN_DIAGNOSTICO': return 'En diagnóstico'
    case 'PENDIENTE_APROBACION': return 'Pendiente'
    case 'EN_RECUPERACION': return 'En recuperación'
    case 'RESUELTO': return 'Resuelto'
    case 'FALLIDO': return 'Fallido'
  }
}

function severityTone(severity: 'INFO' | 'WARNING' | 'CRITICAL'): 'red' | 'amber' | 'gray' {
  if (severity === 'CRITICAL') return 'red'
  if (severity === 'WARNING') return 'amber'
  return 'gray'
}

function timelineKindMeta(kind: IncidentTimelineEntry['kind']): {
  label: string
  icon: SfIconName
  toneClass: string
} {
  switch (kind) {
    case 'OBSERVATION':
      return { label: 'Observación', icon: 'waveform', toneClass: 'tone-accent' }
    case 'STATE_CHANGE':
      return { label: 'Cambio de estado', icon: 'refresh', toneClass: 'tone-amber' }
    case 'DIAGNOSIS':
      return { label: 'Diagnóstico', icon: 'bolt', toneClass: 'tone-red' }
  }
}

export function IncidentDetailPage() {
  const { incidentId = '' } = useParams()
  const { session } = useAuth()
  const { refreshMs } = useActiveApplication()
  const { lastEvent, connection } = useLiveEvents()
  const load = useCallback(() => getIncident(session!.accessToken, incidentId), [session, incidentId])
  const refreshKey = useMemo(() => ({ lastEvent, connection }), [lastEvent, connection])
  const resource = useResource(load, refreshKey, refreshMs)

  return (
    <div className="page-stack">
      <div className="page-heading">
        <div>
          <h2>Detalle del incidente</h2>
          <p>Evidencia observada, servicios afectados y cronología completa.</p>
        </div>
        <Link className="button button-secondary back-pill-btn" to="/incidents">
          <SfIcon name="chevronLeft" size={15} />
          <span>Volver</span>
        </Link>
      </div>

      <ResourceMessage state={resource} onRetry={resource.reload} loadingFallback={<OverviewSkeleton label="Cargando incidente…" />}>
        {(incident) => (
          <div className="section-fade-in">
            <section className="detail-card">
              <div className="incident-topline">
                <span className={`status-traffic-pill service-node-pill tone-${severityTone(incident.severity)}`}>
                  <i className="traffic-dot" aria-hidden="true" />
                  <span>{incident.severity}</span>
                </span>
                <span className={`status-traffic-pill service-node-pill tone-${statusTone(incident.status)}`}>
                  <i className="traffic-dot" aria-hidden="true" />
                  <span>{statusLabel(incident.status)}</span>
                </span>
              </div>
              <h3>{incident.title}</h3>
              <div className="incident-meta-row">
                <span><SfIcon name="server" size={13} className="service-metric-icon" /> <strong>{incident.serviceId}</strong></span>
                <span><SfIcon name="clock" size={13} className="service-metric-icon" /> Inicio: {new Date(incident.firstObservedAt).toLocaleString()}</span>
                <span><SfIcon name="clock" size={13} className="service-metric-icon" /> Última: {new Date(incident.lastObservedAt).toLocaleString()}</span>
                <span className="correlation-label"><SfIcon name="sliders" size={13} className="service-metric-icon" /> <code>{incident.correlationId}</code></span>
              </div>

              <div className="probable-cause-card">
                <div className="health-card-top">
                  <span className="health-icon-badge" aria-hidden="true">
                    <SfIcon name="bolt" size={15} />
                  </span>
                  <strong>Causa probable</strong>
                  {incident.confidence !== null && (
                    <span className="pill-tag">Confianza {(incident.confidence * 100).toFixed(0)}%</span>
                  )}
                </div>
                <p>{incident.probableCause ?? 'Aún no se dispone de una causa probable para este incidente.'}</p>
              </div>

              <div className="incident-affected-block">
                <h4>Servicios afectados</h4>
                {incident.affectedServices.length > 0 ? (
                  <div className="service-stack-badges">
                    {incident.affectedServices.map((id) => (
                      <span key={id} className="service-tech-pill">
                        <SfIcon name="server" size={13} className="service-metric-icon" />
                        {id}
                      </span>
                    ))}
                  </div>
                ) : (
                  <EmptyState>Sin servicios afectados observados.</EmptyState>
                )}
              </div>
            </section>

            <section className="detail-card">
              <div className="health-card-top">
                <span className="health-icon-badge" aria-hidden="true">
                  <SfIcon name="clock" size={15} />
                </span>
                <h3>Cronología ({incident.timeline.length})</h3>
              </div>

              {incident.timeline.length === 0 ? (
                <EmptyState>No hay eventos cronológicos registrados para este incidente.</EmptyState>
              ) : (
                <ol className="timeline-modern">
                  {incident.timeline.map((entry, index) => {
                    const meta = timelineKindMeta(entry.kind)
                    return (
                      <li key={`${entry.at}-${index}`} className="timeline-item">
                        <span className={`timeline-node ${meta.toneClass}`} aria-hidden="true">
                          <SfIcon name={meta.icon} size={14} />
                        </span>
                        <div className="timeline-card">
                          <div className="timeline-card-head">
                            <strong>{meta.label}</strong>
                            <time dateTime={entry.at}>
                              {new Date(entry.at).toLocaleString()}
                            </time>
                          </div>
                          <p>{entry.summary}</p>
                        </div>
                      </li>
                    )
                  })}
                </ol>
              )}
            </section>
          </div>
        )}
      </ResourceMessage>
    </div>
  )
}
