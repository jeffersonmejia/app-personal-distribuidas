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
type OriginFilter = 'ALL' | 'RULES' | 'MODEL' | 'MANUAL'
type DetectionOrigin = 'RULES' | 'MODEL' | 'MANUAL'

function inferIncidentOrigin(title: string, correlationId: string): DetectionOrigin {
  const haystack = `${title} ${correlationId}`.toLowerCase()
  if (
    haystack.includes('manual')
    || haystack.includes('operador')
    || haystack.includes('aprob')
    || haystack.includes('telegram')
    || haystack.includes('caos')
    || haystack.includes('k6')
    || haystack.includes('fire')
  ) {
    return 'MANUAL'
  }
  if (
    haystack.includes('onnx')
    || haystack.includes('modelo')
    || haystack.includes('model')
    || haystack.includes('random forest')
    || haystack.includes('llm')
    || haystack.includes('predic')
    || haystack.includes('anomaly')
  ) {
    return 'MODEL'
  }
  return 'RULES'
}

function originMeta(origin: DetectionOrigin): { label: string; icon: 'sliders' | 'cpu' | 'person' } {
  switch (origin) {
    case 'MODEL':
      return { label: 'Por modelo', icon: 'cpu' }
    case 'MANUAL':
      return { label: 'Manual', icon: 'person' }
    case 'RULES':
      return { label: 'Por reglas', icon: 'sliders' }
  }
}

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
  const [originFilter, setOriginFilter] = useState<OriginFilter>('ALL')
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
    setOriginFilter('ALL')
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

  const selectOrigin = (next: OriginFilter) => {
    setOriginFilter(next)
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

            const serviceCounts = new Map<string, number>()
            for (const item of groupFiltered) {
              serviceCounts.set(item.serviceId, (serviceCounts.get(item.serviceId) ?? 0) + 1)
            }
            const serviceList = Array.from(serviceCounts.entries()).sort((a, b) => b[1] - a[1])

            const serviceFiltered = serviceFilter === 'ALL'
              ? groupFiltered
              : groupFiltered.filter((i) => i.serviceId === serviceFilter)

            const criticalCount = serviceFiltered.filter((i) => i.severity === 'CRITICAL').length
            const warningCount = serviceFiltered.filter((i) => i.severity === 'WARNING').length
            const infoCount = serviceFiltered.filter((i) => i.severity === 'INFO').length

            const severityFiltered = severityFilter === 'ALL'
              ? serviceFiltered
              : serviceFiltered.filter((i) => i.severity === severityFilter)

            const rulesCount = severityFiltered.filter((i) => inferIncidentOrigin(i.title, i.correlationId) === 'RULES').length
            const modelCount = severityFiltered.filter((i) => inferIncidentOrigin(i.title, i.correlationId) === 'MODEL').length
            const manualCount = severityFiltered.filter((i) => inferIncidentOrigin(i.title, i.correlationId) === 'MANUAL').length

            const visibleItems = originFilter === 'ALL'
              ? severityFiltered
              : severityFiltered.filter((i) => inferIncidentOrigin(i.title, i.correlationId) === originFilter)

            const originOptions: Array<IosSelectOption<OriginFilter>> = [
              { value: 'ALL', label: `Origen: Todos (${severityFiltered.length})` },
              { value: 'RULES', label: `Por reglas (${rulesCount})` },
              { value: 'MODEL', label: `Por modelo (${modelCount})` },
              { value: 'MANUAL', label: `Manual (${manualCount})` },
            ]

            const serviceOptions = [
              { value: 'ALL', label: `Todos (${groupFiltered.length})` },
              ...serviceList.map(([svcId, count]) => ({
                value: svcId,
                label: `${formatServiceShort(svcId)} (${count})`,
              })),
            ]

            const severityOptions = [
              {
                value: 'ALL' as SeverityFilter,
                label: `Todos (${serviceFiltered.length})`,
                leading: <i className="traffic-dot tone-accent" aria-hidden="true" />,
              },
              ...(criticalCount > 0 || severityFilter === 'CRITICAL'
                ? [{
                    value: 'CRITICAL' as const,
                    label: `Críticos (${criticalCount})`,
                    leading: <i className="traffic-dot tone-red" aria-hidden="true" />,
                  }]
                : []),
              ...(warningCount > 0 || severityFilter === 'WARNING'
                ? [{
                    value: 'WARNING' as const,
                    label: `Advertencias (${warningCount})`,
                    leading: <i className="traffic-dot tone-amber" aria-hidden="true" />,
                  }]
                : []),
              ...(infoCount > 0 || severityFilter === 'INFO'
                ? [{
                    value: 'INFO' as const,
                    label: `Info (${infoCount})`,
                    leading: <i className="traffic-dot tone-gray" aria-hidden="true" />,
                  }]
                : []),
            ]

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
                    {serviceList.length > 0 && (
                      <IosSelect
                        ariaLabel="Filtrar por servicio"
                        icon="server"
                        value={serviceFilter}
                        options={serviceOptions}
                        onChange={(nextSvc) => {
                          selectService(nextSvc)
                          selectSeverity('ALL')
                        }}
                      />
                    )}
                    <IosSelect
                      ariaLabel="Filtrar por origen"
                      icon="cpu"
                      value={originFilter}
                      options={originOptions}
                      onChange={selectOrigin}
                    />
                    <IosSelect
                      ariaLabel="Filtrar por severidad"
                      value={severityFilter}
                      options={severityOptions}
                      onChange={selectSeverity}
                    />
                    <RefreshIntervalPicker lastSyncedAt={lastSyncedAt} justUpdated={justUpdated} />
                  </div>
                </div>

                <div className="metric-grid" aria-label="Resumen por origen de detección">
                  <button
                    type="button"
                    className={`metric-card health-card health-tone-accent incident-origin-kpi${originFilter === 'RULES' ? ' is-selected' : ''}`}
                    onClick={() => selectOrigin(originFilter === 'RULES' ? 'ALL' : 'RULES')}
                  >
                    <div className="health-card-top">
                      <span className="health-icon-badge" aria-hidden="true"><SfIcon name="sliders" size={15} /></span>
                      <p>Por reglas</p>
                    </div>
                    <strong className="health-value"><span>{rulesCount}</span></strong>
                  </button>
                  <button
                    type="button"
                    className={`metric-card health-card health-tone-accent incident-origin-kpi${originFilter === 'MODEL' ? ' is-selected' : ''}`}
                    onClick={() => selectOrigin(originFilter === 'MODEL' ? 'ALL' : 'MODEL')}
                  >
                    <div className="health-card-top">
                      <span className="health-icon-badge" aria-hidden="true"><SfIcon name="cpu" size={15} /></span>
                      <p>Por modelo</p>
                    </div>
                    <strong className="health-value"><span>{modelCount}</span></strong>
                  </button>
                  <button
                    type="button"
                    className={`metric-card health-card health-tone-accent incident-origin-kpi${originFilter === 'MANUAL' ? ' is-selected' : ''}`}
                    onClick={() => selectOrigin(originFilter === 'MANUAL' ? 'ALL' : 'MANUAL')}
                  >
                    <div className="health-card-top">
                      <span className="health-icon-badge" aria-hidden="true"><SfIcon name="person" size={15} /></span>
                      <p>Manual</p>
                    </div>
                    <strong className="health-value"><span>{manualCount}</span></strong>
                  </button>
                </div>

                {sectionLoading ? (
                  <OverviewSectionSkeleton cards={3} charts={0} label="Cargando incidentes…" />
                ) : (
                  <div key={`${group}-${subStatus}-${severityFilter}-${originFilter}-${serviceFilter}-${safePage}`} className="section-fade-in">
                    {pagedItems.length === 0 ? (
                      <EmptyState>No hay incidentes para este filtro.</EmptyState>
                    ) : (
                      <>
                        <ul className="incident-list">
                          {pagedItems.map((incident) => {
                            const origin = inferIncidentOrigin(incident.title, incident.correlationId)
                            const originInfo = originMeta(origin)
                            return (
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
                                  <SfIcon name={originInfo.icon} size={11} />
                                  <span>{originInfo.label}</span>
                                </span>
                                <span className={`status-traffic-pill service-node-pill tone-${statusTone(incident.status)}`}>
                                  <i className="traffic-dot" aria-hidden="true" />
                                  <span>{statusLabel(incident.status)}</span>
                                </span>
                              </div>
                              <h3><Link to={`/incidents/${incident.id}`}>{incident.title}</Link></h3>
                              <p>
                                {incident.status === 'RESUELTO'
                                  ? 'Detectado y cerrado al recuperarse la telemetría del servicio.'
                                  : incident.severity === 'CRITICAL'
                                    ? 'Detectado por pérdida de respuesta en el monitoreo.'
                                    : 'Detectado por degradación de latencia y tasa de errores.'}
                              </p>
                              <div className="incident-meta-row">
                                <span><SfIcon name="server" size={13} className="service-metric-icon" /> <strong>{formatServiceShort(incident.serviceId)}</strong></span>
                                <span><SfIcon name="clock" size={13} className="service-metric-icon" /> {new Date(incident.firstObservedAt).toLocaleString()}</span>
                                <span className="correlation-label"><SfIcon name="sliders" size={13} className="service-metric-icon" /> <code>{incident.correlationId}</code></span>
                              </div>
                            </li>
                            )
                          })}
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
