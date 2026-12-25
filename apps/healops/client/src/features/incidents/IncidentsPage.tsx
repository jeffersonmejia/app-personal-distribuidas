import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link } from 'react-router'
import { getIncidents } from '../../shared/api/client'
import type { IncidentStatus } from '../../shared/api/contracts'
import { useResource } from '../../shared/api/useResource'
import { IosSelect, type IosSelectOption } from '../../shared/ui/IosSelect'
import { EmptyState, localizeOperationalLabel, ResourceMessage } from '../../shared/ui/ResourceMessage'
import { RefreshIntervalPicker, useSyncPulse } from '../../shared/ui/RefreshIntervalPicker'
import { SfIcon } from '../../shared/ui/SfIcon'
import { OverviewSectionSkeleton, OverviewSkeleton } from '../../shared/ui/Skeleton'
import { useActiveApplication } from '../applications/ActiveApplicationContext'
import { useAuth } from '../auth/AuthContext'
import { useLiveEvents } from '../events/LiveEventsContext'

type IncidentGroup = 'all' | 'active' | 'closed'
type SeverityFilter = 'ALL' | 'CRITICAL' | 'WARNING' | 'INFO'

const SECTION_SKELETON_MS = 220
const INCIDENTS_PER_PAGE = 6
const INTERNAL_CONTROL_PLANE_IDS = new Set(['aiops-app', 'aiops-postgres', 'aiops_db', 'prometheus'])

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

function formatServiceShort(serviceId: string): string {
  switch (serviceId) {
    case 'microservices-auth': return 'Auth'
    case 'microservices-products': return 'Productos'
    case 'microservices-orders': return 'Pedidos'
    default: return serviceId
  }
}

export function IncidentsPage() {
  const { session } = useAuth()
  const { refreshMs } = useActiveApplication()
  const { lastEvent, connection } = useLiveEvents()
  const { lastSyncedAt, justUpdated, markSynced } = useSyncPulse()
  const [page, setPage] = useState(1)
  const [group, setGroup] = useState<IncidentGroup>('all')
  const [subStatus, setSubStatus] = useState<'' | IncidentStatus>('')
  const [severityFilter, setSeverityFilter] = useState<SeverityFilter>('ALL')
  const [serviceFilter, setServiceFilter] = useState<string>('ALL')
  const [sectionLoading, setSectionLoading] = useState(false)
  const [initialSkeleton, setInitialSkeleton] = useState(true)
  const timerRef = useRef<number | null>(null)

  const load = useCallback(async () => {
    const data = await getIncidents(session!.accessToken, 0, subStatus || undefined, 100)
    markSynced()
    return data
  }, [session, subStatus, markSynced])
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
    setServiceFilter('ALL')
    setPage(1)
    triggerSectionSkeleton()
  }

  const selectSubStatus = (next: '' | IncidentStatus) => {
    setSubStatus(next)
    setPage(1)
    triggerSectionSkeleton()
  }

  const selectSeverity = (next: SeverityFilter) => {
    setSeverityFilter(next)
    setPage(1)
  }

  const selectService = (next: string) => {
    setServiceFilter(next)
    setPage(1)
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
        <ResourceMessage state={resource} onRetry={resource.reload} loadingFallback={<OverviewSectionSkeleton cards={3} charts={0} label="Cargando incidentes…" />}>
          {(result) => {
            const supervisedItems = result.items.filter((i) => !INTERNAL_CONTROL_PLANE_IDS.has(i.serviceId))
            const groupFiltered = subStatus
              ? supervisedItems
              : group === 'active'
                ? supervisedItems.filter((i) => ACTIVE_STATUSES.includes(i.status))
                : group === 'closed'
                  ? supervisedItems.filter((i) => CLOSED_STATUSES.includes(i.status))
                  : supervisedItems

            const criticalCount = groupFiltered.filter((i) => i.severity === 'CRITICAL').length
            const warningCount = groupFiltered.filter((i) => i.severity === 'WARNING').length
            const infoCount = groupFiltered.filter((i) => i.severity === 'INFO').length

            const severityFiltered = severityFilter === 'ALL'
              ? groupFiltered
              : groupFiltered.filter((i) => i.severity === severityFilter)

            const serviceCounts = new Map<string, number>()
            for (const item of severityFiltered) {
              serviceCounts.set(item.serviceId, (serviceCounts.get(item.serviceId) ?? 0) + 1)
            }
            const serviceList = Array.from(serviceCounts.entries()).sort((a, b) => b[1] - a[1])

            const visibleItems = serviceFilter === 'ALL'
              ? severityFiltered
              : severityFiltered.filter((i) => i.serviceId === serviceFilter)

            const totalPages = Math.max(1, Math.ceil(visibleItems.length / INCIDENTS_PER_PAGE))
            const safePage = Math.min(page, totalPages)
            const startIdx = (safePage - 1) * INCIDENTS_PER_PAGE
            const pagedItems = visibleItems.slice(startIdx, startIdx + INCIDENTS_PER_PAGE)

            return (
              <>
                <div className="overview-toolbar">
                  <div className="overview-inline-status">
                    <div className="ios-segmented-control" role="tablist" aria-label="Estado de incidentes">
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
                    <div className="services-traffic-legend" role="group" aria-label="Clasificación por severidad">
                      <button
                        type="button"
                        aria-pressed={severityFilter === 'ALL'}
                        className={`services-traffic-legend-btn${severityFilter === 'ALL' ? ' is-active tone-accent' : ''}`}
                        onClick={() => selectSeverity('ALL')}
                      >
                        <span>Todos({groupFiltered.length})</span>
                      </button>
                      <button
                        type="button"
                        aria-pressed={severityFilter === 'CRITICAL'}
                        className={`services-traffic-legend-btn${severityFilter === 'CRITICAL' ? ' is-active tone-red' : ''}`}
                        onClick={() => selectSeverity('CRITICAL')}
                      >
                        <i className="traffic-dot tone-red" aria-hidden="true" />
                        <span>Críticos({criticalCount})</span>
                      </button>
                      <button
                        type="button"
                        aria-pressed={severityFilter === 'WARNING'}
                        className={`services-traffic-legend-btn${severityFilter === 'WARNING' ? ' is-active tone-amber' : ''}`}
                        onClick={() => selectSeverity('WARNING')}
                      >
                        <i className="traffic-dot tone-amber" aria-hidden="true" />
                        <span>Advertencias({warningCount})</span>
                      </button>
                      {infoCount > 0 && (
                        <button
                          type="button"
                          aria-pressed={severityFilter === 'INFO'}
                          className={`services-traffic-legend-btn${severityFilter === 'INFO' ? ' is-active tone-gray' : ''}`}
                          onClick={() => selectSeverity('INFO')}
                        >
                          <i className="traffic-dot tone-gray" aria-hidden="true" />
                          <span>Info({infoCount})</span>
                        </button>
                      )}
                    </div>

                    <RefreshIntervalPicker lastSyncedAt={lastSyncedAt} justUpdated={justUpdated} />
                  </div>
                </div>

                {serviceList.length > 1 && (
                  <div className="rules-subbar">
                    <div className="ios-segmented-control ios-segmented-control-sub" role="tablist" aria-label="Filtrar incidentes por servicio">
                      <button
                        type="button"
                        role="tab"
                        aria-selected={serviceFilter === 'ALL'}
                        className={`ios-segment${serviceFilter === 'ALL' ? ' is-active' : ''}`}
                        onClick={() => selectService('ALL')}
                      >
                        Todos ({severityFiltered.length})
                      </button>
                      {serviceList.map(([svcId, count]) => (
                        <button
                          key={svcId}
                          type="button"
                          role="tab"
                          aria-selected={serviceFilter === svcId}
                          className={`ios-segment${serviceFilter === svcId ? ' is-active' : ''}`}
                          onClick={() => selectService(svcId)}
                        >
                          {formatServiceShort(svcId)} ({count})
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {sectionLoading ? (
                  <OverviewSectionSkeleton cards={3} charts={0} label="Cargando incidentes…" />
                ) : (
                  <div key={`${group}-${subStatus}-${severityFilter}-${serviceFilter}-${safePage}`} className="section-fade-in">
                    {pagedItems.length === 0 ? (
                      <EmptyState>No hay incidentes para este filtro.</EmptyState>
                    ) : (
                      <>
                        <ul className="incident-list">
                          {pagedItems.map((incident) => (
                            <li
                              key={incident.id}
                              className={`incident-card health-tone-${incident.severity === 'CRITICAL' ? 'red' : incident.severity === 'WARNING' ? 'amber' : 'accent'}`}
                            >
                              <div className="incident-topline">
                                <span className={`status-traffic-pill service-node-pill tone-${severityTone(incident.severity)}`}>
                                  <i className="traffic-dot" aria-hidden="true" />
                                  <span>{localizeOperationalLabel(incident.severity)}</span>
                                </span>
                                <span className="pill-badge">
                                  <SfIcon name="bolt" size={11} />
                                  <span>Automático</span>
                                </span>
                                <span className={`status-traffic-pill service-node-pill tone-${statusTone(incident.status)}`}>
                                  <i className="traffic-dot" aria-hidden="true" />
                                  <span>{statusLabel(incident.status)}</span>
                                </span>
                              </div>
                              <h3><Link to={`/incidents/${incident.id}`}>{incident.title}</Link></h3>
                              <p>
                                {incident.status === 'RESUELTO'
                                  ? 'Detectado y cerrado automáticamente al recuperarse la telemetría del servicio.'
                                  : incident.severity === 'CRITICAL'
                                    ? 'Detectado automáticamente por pérdida de respuesta en el monitoreo en vivo.'
                                    : 'Detectado automáticamente por degradación de latencia y tasa de errores.'}
                              </p>
                              <div className="incident-meta-row">
                                <span><SfIcon name="server" size={13} className="service-metric-icon" /> <strong>{formatServiceShort(incident.serviceId)}</strong></span>
                                <span><SfIcon name="clock" size={13} className="service-metric-icon" /> {new Date(incident.firstObservedAt).toLocaleString()}</span>
                                <span className="correlation-label"><SfIcon name="sliders" size={13} className="service-metric-icon" /> <code>{incident.correlationId}</code></span>
                              </div>
                            </li>
                          ))}
                        </ul>

                        <div className="pagination">
                          <span>
                            Mostrando {startIdx + 1}–{Math.min(startIdx + INCIDENTS_PER_PAGE, visibleItems.length)} de {visibleItems.length} incidentes, página {safePage} de {totalPages}
                          </span>
                          <div>
                            <button
                              type="button"
                              className="button button-secondary"
                              disabled={safePage <= 1}
                              onClick={() => setPage((value) => Math.max(1, value - 1))}
                            >
                              Anterior
                            </button>
                            <button
                              type="button"
                              className="button button-secondary"
                              disabled={safePage >= totalPages}
                              onClick={() => setPage((value) => Math.min(totalPages, value + 1))}
                            >
                              Siguiente
                            </button>
                          </div>
                        </div>
                      </>
                    )}
                  </div>
                )}
              </>
            )
          }}
        </ResourceMessage>
      )}
    </div>
  )
}
