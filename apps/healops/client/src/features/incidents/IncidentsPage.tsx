import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link } from 'react-router'
import { getIncidents } from '../../shared/api/client'
import type { IncidentStatus } from '../../shared/api/contracts'
import { useResource } from '../../shared/api/useResource'
import { IosSelect, type IosSelectOption } from '../../shared/ui/IosSelect'
import { EmptyState, ResourceMessage } from '../../shared/ui/ResourceMessage'
import { RefreshIntervalPicker, useSyncPulse } from '../../shared/ui/RefreshIntervalPicker'
import { SfIcon } from '../../shared/ui/SfIcon'
import { OverviewSectionSkeleton, OverviewSkeleton } from '../../shared/ui/Skeleton'
import { useActiveApplication } from '../applications/ActiveApplicationContext'
import { useAuth } from '../auth/AuthContext'
import { useLiveEvents } from '../events/LiveEventsContext'

type IncidentGroup = 'all' | 'active' | 'closed'
type SeverityFilter = 'ALL' | 'CRITICAL' | 'WARNING'

const SECTION_SKELETON_MS = 220

const ACTIVE_STATUSES: IncidentStatus[] = [
  'DETECTADO',
  'EN_DIAGNOSTICO',
  'PENDIENTE_APROBACION',
  'EN_RECUPERACION',
]

const CLOSED_STATUSES: IncidentStatus[] = ['RESUELTO', 'FALLIDO']

const ACTIVE_SUBOPTIONS: Array<IosSelectOption<'' | IncidentStatus>> = [
  { value: '', label: 'Todos los activos' },
  { value: 'DETECTADO', label: 'Detectados' },
  { value: 'EN_DIAGNOSTICO', label: 'En diagnóstico' },
  { value: 'PENDIENTE_APROBACION', label: 'Pendientes' },
  { value: 'EN_RECUPERACION', label: 'En recuperación' },
]

const CLOSED_SUBOPTIONS: Array<IosSelectOption<'' | IncidentStatus>> = [
  { value: '', label: 'Todos los cerrados' },
  { value: 'RESUELTO', label: 'Resueltos' },
  { value: 'FALLIDO', label: 'Fallidos' },
]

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

export function IncidentsPage() {
  const { session } = useAuth()
  const { refreshMs } = useActiveApplication()
  const { lastEvent, connection } = useLiveEvents()
  const { lastSyncedAt, justUpdated, markSynced } = useSyncPulse()
  const [page, setPage] = useState(0)
  const [group, setGroup] = useState<IncidentGroup>('all')
  const [subStatus, setSubStatus] = useState<'' | IncidentStatus>('')
  const [severityFilter, setSeverityFilter] = useState<SeverityFilter>('ALL')
  const [sectionLoading, setSectionLoading] = useState(false)
  const [initialSkeleton, setInitialSkeleton] = useState(true)
  const timerRef = useRef<number | null>(null)

  const load = useCallback(async () => {
    const data = await getIncidents(session!.accessToken, page, subStatus || undefined)
    markSynced()
    return data
  }, [session, page, subStatus, markSynced])
  const refreshKey = useMemo(() => ({ lastEvent, connection }), [lastEvent, connection])
  const resource = useResource(load, refreshKey, refreshMs)

  useEffect(() => {
    const t = window.setTimeout(() => setInitialSkeleton(false), SECTION_SKELETON_MS)
    return () => {
      window.clearTimeout(t)
      if (timerRef.current !== null) window.clearTimeout(timerRef.current)
    }
  }, [])

  const triggerSectionSkeleton = () => {
    setSectionLoading(true)
    if (timerRef.current !== null) window.clearTimeout(timerRef.current)
    timerRef.current = window.setTimeout(() => {
      setSectionLoading(false)
      timerRef.current = null
    }, SECTION_SKELETON_MS)
  }

  const selectGroup = (next: IncidentGroup) => {
    if (next === group) return
    setGroup(next)
    setSubStatus('')
    setSeverityFilter('ALL')
    setPage(0)
    triggerSectionSkeleton()
  }

  const selectSubStatus = (next: '' | IncidentStatus) => {
    setSubStatus(next)
    setPage(0)
    triggerSectionSkeleton()
  }

  return (
    <div className="page-stack">
      <div className="page-heading">
        <div>
          <h2>Incidentes</h2>
          <p>Incidentes deduplicados con su cronología y causa probable.</p>
        </div>
      </div>

      {initialSkeleton ? (
        <OverviewSkeleton label="Cargando incidentes…" />
      ) : (
        <>
          <div className="overview-toolbar">
            <div className="overview-inline-status">
              <div className="ios-segmented-control" role="tablist" aria-label="Secciones de incidentes">
                <button
                  type="button"
                  role="tab"
                  aria-selected={group === 'all'}
                  className={`ios-segment${group === 'all' ? ' is-active' : ''}`}
                  onClick={() => selectGroup('all')}
                >
                  Todos
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={group === 'active'}
                  className={`ios-segment${group === 'active' ? ' is-active' : ''}`}
                  onClick={() => selectGroup('active')}
                >
                  Activos
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={group === 'closed'}
                  className={`ios-segment${group === 'closed' ? ' is-active' : ''}`}
                  onClick={() => selectGroup('closed')}
                >
                  Cerrados
                </button>
              </div>

              {group !== 'all' && (
                <IosSelect
                  ariaLabel="Subfiltro de estado"
                  icon="sliders"
                  value={subStatus}
                  options={group === 'active' ? ACTIVE_SUBOPTIONS : CLOSED_SUBOPTIONS}
                  onChange={selectSubStatus}
                />
              )}
            </div>

            <div className="overview-inline-status">
              <RefreshIntervalPicker lastSyncedAt={lastSyncedAt} justUpdated={justUpdated} />
            </div>
          </div>

          {sectionLoading ? (
            <OverviewSectionSkeleton cards={3} charts={0} label="Cargando incidentes…" />
          ) : (
            <ResourceMessage state={resource} onRetry={resource.reload} loadingFallback={<OverviewSectionSkeleton cards={3} charts={0} label="Cargando incidentes…" />}>
              {(result) => {
                const groupFiltered = subStatus
                  ? result.items
                  : group === 'active'
                    ? result.items.filter((i) => ACTIVE_STATUSES.includes(i.status))
                    : group === 'closed'
                      ? result.items.filter((i) => CLOSED_STATUSES.includes(i.status))
                      : result.items

                const criticalCount = groupFiltered.filter((i) => i.severity === 'CRITICAL').length
                const warningCount = groupFiltered.filter((i) => i.severity === 'WARNING').length
                const visibleItems = severityFilter === 'ALL'
                  ? groupFiltered
                  : groupFiltered.filter((i) => i.severity === severityFilter)

                const toggleSeverity = (next: SeverityFilter) => {
                  setSeverityFilter((current) => (current === next && next !== 'ALL' ? 'ALL' : next))
                }

                return (
                  <div key={`${group}-${subStatus}-${page}`} className="section-fade-in">
                    <section className="health-section" aria-label="Filtrar incidentes por severidad">
                      <div className="metric-grid">
                        <button
                          type="button"
                          aria-pressed={severityFilter === 'ALL'}
                          onClick={() => toggleSeverity('ALL')}
                          className={`metric-card health-card health-tone-accent kpi-filter-card${severityFilter === 'ALL' ? ' is-selected' : ''}`}
                        >
                          <div className="health-card-top">
                            <span className="health-icon-badge" aria-hidden="true"><SfIcon name="clock" size={15} /></span>
                            <p>Total en vista</p>
                          </div>
                          <strong className="health-value"><span>{groupFiltered.length}</span></strong>
                        </button>
                        <button
                          type="button"
                          aria-pressed={severityFilter === 'CRITICAL'}
                          onClick={() => toggleSeverity('CRITICAL')}
                          className={`metric-card health-card health-tone-red kpi-filter-card${severityFilter === 'CRITICAL' ? ' is-selected' : ''}`}
                        >
                          <div className="health-card-top">
                            <span className="health-icon-badge" aria-hidden="true"><SfIcon name="bolt" size={15} /></span>
                            <p>Críticos</p>
                          </div>
                          <strong className="health-value"><span>{criticalCount}</span></strong>
                        </button>
                        <button
                          type="button"
                          aria-pressed={severityFilter === 'WARNING'}
                          onClick={() => toggleSeverity('WARNING')}
                          className={`metric-card health-card health-tone-orange kpi-filter-card${severityFilter === 'WARNING' ? ' is-selected' : ''}`}
                        >
                          <div className="health-card-top">
                            <span className="health-icon-badge" aria-hidden="true"><SfIcon name="exclamation" size={15} /></span>
                            <p>Advertencias</p>
                          </div>
                          <strong className="health-value"><span>{warningCount}</span></strong>
                        </button>
                      </div>
                    </section>

                    {visibleItems.length === 0 ? (
                      <EmptyState>No hay incidentes para este filtro.</EmptyState>
                    ) : (
                      <>
                        <ul className="incident-list">
                          {visibleItems.map((incident) => (
                            <li key={incident.id} className="incident-card">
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
                              <h3><Link to={`/incidents/${incident.id}`}>{incident.title}</Link></h3>
                              <div className="incident-meta-row">
                                <span><SfIcon name="server" size={13} className="service-metric-icon" /> <strong>{incident.serviceId}</strong></span>
                                <span><SfIcon name="clock" size={13} className="service-metric-icon" /> {new Date(incident.firstObservedAt).toLocaleString()}</span>
                                <span className="correlation-label"><SfIcon name="sliders" size={13} className="service-metric-icon" /> <code>{incident.correlationId}</code></span>
                              </div>
                            </li>
                          ))}
                        </ul>

                        <div className="pagination">
                          <span>{result.totalElements} incidentes, página {result.page + 1} de {Math.max(result.totalPages, 1)}</span>
                          <div>
                            <button
                              className="button button-secondary"
                              disabled={result.page === 0}
                              onClick={() => setPage((value) => Math.max(value - 1, 0))}
                            >
                              Anterior
                            </button>
                            <button
                              className="button button-secondary"
                              disabled={result.page + 1 >= result.totalPages}
                              onClick={() => setPage((value) => value + 1)}
                            >
                              Siguiente
                            </button>
                          </div>
                        </div>
                      </>
                    )}
                  </div>
                )
              }}
            </ResourceMessage>
          )}
        </>
      )}
    </div>
  )
}
