import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link } from 'react-router'
import { getIncidents } from '../../shared/api/client'
import type { IncidentStatus } from '../../shared/api/contracts'
import { useResource } from '../../shared/api/useResource'
import { EmptyState, ResourceMessage } from '../../shared/ui/ResourceMessage'
import { RefreshIntervalPicker, useSyncPulse } from '../../shared/ui/RefreshIntervalPicker'
import { SfIcon } from '../../shared/ui/SfIcon'
import { OverviewSectionSkeleton, OverviewSkeleton } from '../../shared/ui/Skeleton'
import { useActiveApplication } from '../applications/ActiveApplicationContext'
import { useAuth } from '../auth/AuthContext'
import { useLiveEvents } from '../events/LiveEventsContext'

type IncidentTab = '' | 'DETECTADO' | 'EN_DIAGNOSTICO' | 'PENDIENTE_APROBACION' | 'EN_RECUPERACION' | 'RESUELTO' | 'FALLIDO'

const SECTION_SKELETON_MS = 220

const INCIDENT_TABS: Array<{ key: IncidentTab; label: string }> = [
  { key: '', label: 'Todos' },
  { key: 'DETECTADO', label: 'Detectados' },
  { key: 'EN_DIAGNOSTICO', label: 'Diagnóstico' },
  { key: 'PENDIENTE_APROBACION', label: 'Pendientes' },
  { key: 'EN_RECUPERACION', label: 'Recuperación' },
  { key: 'RESUELTO', label: 'Resueltos' },
  { key: 'FALLIDO', label: 'Fallidos' },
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
  const [status, setStatus] = useState<IncidentTab>('')
  const [sectionLoading, setSectionLoading] = useState(false)
  const [initialSkeleton, setInitialSkeleton] = useState(true)
  const timerRef = useRef<number | null>(null)

  const load = useCallback(async () => {
    const data = await getIncidents(session!.accessToken, page, status ? (status as IncidentStatus) : undefined)
    markSynced()
    return data
  }, [session, page, status, markSynced])
  const refreshKey = useMemo(() => ({ lastEvent, connection }), [lastEvent, connection])
  const resource = useResource(load, refreshKey, refreshMs)

  useEffect(() => {
    const t = window.setTimeout(() => setInitialSkeleton(false), SECTION_SKELETON_MS)
    return () => {
      window.clearTimeout(t)
      if (timerRef.current !== null) window.clearTimeout(timerRef.current)
    }
  }, [])

  const selectTab = (next: IncidentTab) => {
    if (next === status) return
    setStatus(next)
    setPage(0)
    setSectionLoading(true)
    if (timerRef.current !== null) window.clearTimeout(timerRef.current)
    timerRef.current = window.setTimeout(() => {
      setSectionLoading(false)
      timerRef.current = null
    }, SECTION_SKELETON_MS)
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
            <div className="ios-segmented-control" role="tablist" aria-label="Filtrar incidentes por estado">
              {INCIDENT_TABS.map((tab) => (
                <button
                  key={tab.key || 'all'}
                  type="button"
                  role="tab"
                  aria-selected={status === tab.key}
                  className={`ios-segment${status === tab.key ? ' is-active' : ''}`}
                  onClick={() => selectTab(tab.key)}
                >
                  {tab.label}
                </button>
              ))}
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
                const criticalCount = result.items.filter((i) => i.severity === 'CRITICAL').length
                const warningCount = result.items.filter((i) => i.severity === 'WARNING').length
                return (
                  <div key={`${status}-${page}`} className="section-fade-in">
                    <section className="health-section" aria-label="Resumen de incidentes">
                      <div className="metric-grid">
                        <article className="metric-card health-card health-tone-accent">
                          <div className="health-card-top">
                            <span className="health-icon-badge" aria-hidden="true"><SfIcon name="clock" size={15} /></span>
                            <p>Total en vista</p>
                          </div>
                          <strong className="health-value"><span>{result.totalElements}</span></strong>
                        </article>
                        <article className="metric-card health-card health-tone-red">
                          <div className="health-card-top">
                            <span className="health-icon-badge" aria-hidden="true"><SfIcon name="bolt" size={15} /></span>
                            <p>Críticos</p>
                          </div>
                          <strong className="health-value"><span>{criticalCount}</span></strong>
                        </article>
                        <article className="metric-card health-card health-tone-orange">
                          <div className="health-card-top">
                            <span className="health-icon-badge" aria-hidden="true"><SfIcon name="exclamation" size={15} /></span>
                            <p>Advertencias</p>
                          </div>
                          <strong className="health-value"><span>{warningCount}</span></strong>
                        </article>
                      </div>
                    </section>

                    {result.items.length === 0 ? (
                      <EmptyState>No hay incidentes para este filtro.</EmptyState>
                    ) : (
                      <>
                        <ul className="incident-list">
                          {result.items.map((incident) => (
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
                                <span>Servicio: <strong>{incident.serviceId}</strong></span>
                                <span>Primera observación: {new Date(incident.firstObservedAt).toLocaleString()}</span>
                                <span className="correlation-label">Correlación <code>{incident.correlationId}</code></span>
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
