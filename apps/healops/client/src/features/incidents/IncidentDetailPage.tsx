import { useCallback, useMemo } from 'react'
import { Link, useParams } from 'react-router'
import { getIncident } from '../../shared/api/client'
import { useResource } from '../../shared/api/useResource'
import { EmptyState, ResourceMessage, StatePill } from '../../shared/ui/ResourceMessage'
import { useAuth } from '../auth/AuthContext'
import { useLiveEvents } from '../events/LiveEventsContext'

export function IncidentDetailPage() {
  const { incidentId = '' } = useParams()
  const { session } = useAuth()
  const { lastEvent, connection } = useLiveEvents()
  const load = useCallback(() => getIncident(session!.accessToken, incidentId), [session, incidentId])
  const refreshKey = useMemo(() => ({ lastEvent, connection }), [lastEvent, connection])
  const resource = useResource(load, refreshKey, 3_000)
  return <div className="page-stack">
    <div className="page-heading"><div><p className="eyebrow">Detalle</p><h2>Incidente</h2><p>La causa probable resume evidencia; no demuestra causalidad.</p></div><Link className="button button-secondary" to="/incidents">Volver a incidentes</Link></div>
    <ResourceMessage state={resource} onRetry={resource.reload}>{(incident) => <>
      <section className="detail-card">
        <div className="incident-topline"><span className={`severity severity-${incident.severity.toLowerCase()}`}>{incident.severity}</span><StatePill state={incident.status} /></div>
        <h3>{incident.title}</h3>
        <p>{incident.serviceId}. Correlación: <code>{incident.correlationId}</code></p>
        <p>Primera observación: {new Date(incident.firstObservedAt).toLocaleString()}. Última: {new Date(incident.lastObservedAt).toLocaleString()}</p>
        <div className="probable-cause"><strong>Causa probable</strong><p>{incident.probableCause ?? 'Desconocida: el diagnóstico aún no aporta una causa probable.'}</p>
          {incident.confidence !== null && <span>Confianza reportada: {(incident.confidence * 100).toFixed(0)}%</span>}
        </div>
        <h4>Servicios afectados</h4>
        {incident.affectedServices.length ? <ul>{incident.affectedServices.map((id) => <li key={id}>{id}</li>)}</ul> : <EmptyState>Sin servicios afectados observados.</EmptyState>}
      </section>
      <section className="detail-card"><h3>Cronología</h3>
        {incident.timeline.length === 0 ? <EmptyState>El contrato no registra eventos cronológicos para este incidente.</EmptyState> : <ol className="timeline">{incident.timeline.map((entry, index) => <li key={`${entry.at}-${index}`}><time dateTime={entry.at}>{new Date(entry.at).toLocaleString()}</time><strong>{entry.kind.replaceAll('_', ' ')}</strong><p>{entry.summary}</p></li>)}</ol>}
      </section>
    </>}</ResourceMessage>
  </div>
}
