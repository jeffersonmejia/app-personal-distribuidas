import { useCallback, useMemo, useState } from 'react'
import { Link } from 'react-router'
import { getIncidents } from '../../shared/api/client'
import type { IncidentStatus } from '../../shared/api/contracts'
import { useResource } from '../../shared/api/useResource'
import { EmptyState, ResourceMessage, StatePill } from '../../shared/ui/ResourceMessage'
import { useAuth } from '../auth/AuthContext'
import { useLiveEvents } from '../events/LiveEventsContext'

const statuses: IncidentStatus[] = ['DETECTADO', 'EN_DIAGNOSTICO', 'PENDIENTE_APROBACION', 'EN_RECUPERACION', 'RESUELTO', 'FALLIDO']

export function IncidentsPage() {
  const { session } = useAuth()
  const { lastEvent, connection } = useLiveEvents()
  const [page, setPage] = useState(0)
  const [status, setStatus] = useState<IncidentStatus | ''>('')
  const load = useCallback(() => getIncidents(session!.accessToken, page, status || undefined), [session, page, status])
  const refreshKey = useMemo(() => ({ lastEvent, connection }), [lastEvent, connection])
  const resource = useResource(load, refreshKey)

  return <div className="page-stack">
    <div className="page-heading"><div><p className="eyebrow">Registro operacional</p><h2>Incidentes</h2><p>Incidentes deduplicados con su cronología y causa probable.</p></div></div>
    <div className="filter-row"><label htmlFor="incident-status">Filtrar por estado</label><select id="incident-status" value={status} onChange={(event) => { setStatus(event.target.value as IncidentStatus | ''); setPage(0) }}>
      <option value="">Todos</option>{statuses.map((value) => <option key={value} value={value}>{value.replaceAll('_', ' ')}</option>)}
    </select></div>
    <ResourceMessage state={resource} onRetry={resource.reload}>{(result) => result.items.length === 0
      ? <EmptyState>No hay incidentes para este filtro.</EmptyState>
      : <>
        <ul className="incident-list">
          {result.items.map((incident) => <li key={incident.id} className="incident-card">
            <div className="incident-topline"><span className={`severity severity-${incident.severity.toLowerCase()}`}>{incident.severity}</span><StatePill state={incident.status} /></div>
            <h3><Link to={`/incidents/${incident.id}`}>{incident.title}</Link></h3>
            <p>{incident.serviceId} · primera observación {new Date(incident.firstObservedAt).toLocaleString()}</p>
            <p className="correlation-label">Correlación <code>{incident.correlationId}</code></p>
          </li>)}
        </ul>
        <div className="pagination"><span>{result.totalElements} incidentes · página {result.page + 1} de {Math.max(result.totalPages, 1)}</span>
          <div><button className="button button-secondary" disabled={result.page === 0} onClick={() => setPage((value) => Math.max(value - 1, 0))}>Anterior</button><button className="button button-secondary" disabled={result.page + 1 >= result.totalPages} onClick={() => setPage((value) => value + 1)}>Siguiente</button></div>
        </div>
      </>}
    </ResourceMessage>
  </div>
}
