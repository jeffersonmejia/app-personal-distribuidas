import { useCallback, useEffect, useRef, useState } from 'react'
import {
  executeServiceAction,
  getApplication,
  getDatabaseMetrics,
  getObservabilityHistory,
  getOverview,
  getServicesHistory,
  getServicesRuntimeInfo,
  getTopology,
  loadCsrfToken,
  probeService,
  updateApplication,
} from '../../shared/api/client'
import type {
  DatabaseMetricsItem,
  MetricTimeRange,
  ObservabilityHistoryResponse,
  RuleThresholds,
  ServiceHistoryItem,
  ServiceLifecycleAction,
  ServiceNode,
  ServiceRuntimeInfo,
  SupervisedApplicationDetail,
} from '../../shared/api/contracts'
import { useResource } from '../../shared/api/useResource'
import { ResourceMessage } from '../../shared/ui/ResourceMessage'
import { OverviewSectionSkeleton, OverviewSkeleton } from '../../shared/ui/Skeleton'
import { useActiveApplication } from '../applications/ActiveApplicationContext'
import { isAdminOrDev, useAuth } from '../auth/AuthContext'
import { useLiveEvents } from '../events/LiveEventsContext'
import { OverviewDatabaseSection } from './components/OverviewDatabaseSection'
import {
  getSupervisedMicroservices,
  SECTION_SKELETON_MS,
  type OverviewScope,
} from './components/overviewHelpers'
import { OverviewTelemetrySection } from './components/OverviewTelemetrySection'
import { OverviewToolbar } from './components/OverviewToolbar'

export function OverviewPage() {
  const { session, csrfToken } = useAuth()
  const isAdmin = isAdminOrDev(session?.role)
  const { activeApp, refreshMs } = useActiveApplication()
  const { lastEvent } = useLiveEvents()
  const [scope, setScope] = useState<OverviewScope>('app')
  const [selectedServiceId, setSelectedServiceId] = useState<string>('')
  const [selectedDbId, setSelectedDbId] = useState<string>('microservices-products')
  const [compareServiceIds, setCompareServiceIds] = useState<string[]>([])
  const [compareDbIds, setCompareDbIds] = useState<string[]>([])
  const [dbItems, setDbItems] = useState<DatabaseMetricsItem[]>([])
  const [chartRange, setChartRange] = useState<MetricTimeRange>('1h')
  const [appHistory, setAppHistory] = useState<ObservabilityHistoryResponse | null>(null)
  const [serviceHistoryMap, setServiceHistoryMap] = useState<Record<string, ServiceHistoryItem>>({})
  const [dbPoolMaxMap, setDbPoolMaxMap] = useState<Record<string, number>>(() => {
    try {
      const raw = window.localStorage.getItem('healops.db.poolMaxMap')
      return raw ? (JSON.parse(raw) as Record<string, number>) : {}
    } catch {
      return {}
    }
  })

  const updateDbPoolMax = useCallback((serviceId: string, dbName: string, nextMax: number) => {
    const clamped = Math.min(50, Math.max(5, Math.round(nextMax)))
    setDbPoolMaxMap((prev) => {
      const updated = { ...prev, [serviceId]: clamped }
      try { window.localStorage.setItem('healops.db.poolMaxMap', JSON.stringify(updated)) } catch { /* ignore */ }
      return updated
    })
    window.dispatchEvent(new CustomEvent('healops:island', {
      detail: {
        id: `db-pool-${serviceId}-${Date.now()}`,
        tone: 'accent',
        icon: 'sliders',
        title: `Pool ${dbName}`,
        detail: `Capacidad objetivo: ${clamped} conexiones`,
      },
    }))
  }, [])

  const [sectionLoading, setSectionLoading] = useState(false)
  const [initialSkeleton, setInitialSkeleton] = useState(true)
  const sectionTimerRef = useRef<number | null>(null)

  const [serviceNodes, setServiceNodes] = useState<ServiceNode[]>([])
  const [runtimeMap, setRuntimeMap] = useState<Record<string, ServiceRuntimeInfo>>({})
  const [serviceBusy, setServiceBusy] = useState(false)
  const [appDetail, setAppDetail] = useState<SupervisedApplicationDetail | null>(null)

  useEffect(() => {
    if (!session) return
    let active = true
    void getServicesRuntimeInfo(session.accessToken)
      .then((res) => {
        if (!active) return
        const next: Record<string, ServiceRuntimeInfo> = {}
        for (const item of res.items) next[item.serviceId] = item
        setRuntimeMap(next)
      })
      .catch(() => { /* non-blocking */ })
    return () => { active = false }
  }, [session])

  useEffect(() => {
    if (!session || !activeApp?.id) return
    let active = true
    void getApplication(session.accessToken, activeApp.id)
      .then((detail) => { if (active) setAppDetail(detail) })
      .catch(() => { /* non-blocking */ })
    return () => { active = false }
  }, [session, activeApp?.id])

  const previewThresholds = useCallback((patch: Partial<RuleThresholds>) => {
    setAppDetail((current) => (current ? { ...current, thresholds: { ...current.thresholds, ...patch } } : current))
  }, [])

  const patchThresholds = useCallback(async (patch: Partial<RuleThresholds>) => {
    if (!session || !isAdmin || !appDetail) return
    const nextThresholds: RuleThresholds = { ...appDetail.thresholds, ...patch }
    const previous = appDetail
    setAppDetail({ ...appDetail, thresholds: nextThresholds })
    try {
      const csrf = csrfToken ?? await loadCsrfToken()
      const updated = await updateApplication(session.accessToken, csrf, appDetail.id, {
        slug: appDetail.slug,
        name: appDetail.name,
        description: appDetail.description,
        environment: appDetail.environment,
        enabled: appDetail.enabled,
        accentColor: appDetail.accentColor,
        prometheusBaseUrl: appDetail.prometheusBaseUrl,
        scrapeIntervalSeconds: appDetail.scrapeIntervalSeconds,
        thresholds: nextThresholds,
        services: appDetail.services.map((s) => ({
          serviceKey: s.serviceKey,
          displayName: s.displayName,
          kind: s.kind,
          baseUrl: s.baseUrl,
          healthPath: s.healthPath,
          metricsPath: s.metricsPath,
          dependsOn: s.dependsOn,
        })),
      })
      setAppDetail(updated)
    } catch {
      setAppDetail(previous)
    }
  }, [session, isAdmin, appDetail, csrfToken])

  const load = useCallback(async () => {
    const [data, topo, dbs, appHist, svcHist] = await Promise.all([
      getOverview(session!.accessToken),
      getTopology(session!.accessToken).catch(() => null),
      getDatabaseMetrics(session!.accessToken).catch(() => null),
      getObservabilityHistory(session!.accessToken, chartRange).catch(() => null),
      getServicesHistory(session!.accessToken, chartRange).catch(() => null),
    ])
    if (topo) setServiceNodes(topo.nodes)
    if (dbs) setDbItems(dbs.items)
    if (appHist) setAppHistory(appHist)
    if (svcHist) {
      const next: Record<string, ServiceHistoryItem> = {}
      for (const item of svcHist.items) next[item.serviceId] = item
      setServiceHistoryMap(next)
    }
    window.dispatchEvent(new CustomEvent('healops:status-updated', { detail: data.collectionStatus }))
    return data
  }, [session, chartRange])
  const resource = useResource(load, lastEvent, refreshMs)

  const runServiceLifecycle = useCallback(async (service: ServiceNode, action: ServiceLifecycleAction) => {
    if (!session || !isAdmin || serviceBusy) return
    setServiceBusy(true)
    const actionLabel = action === 'START' ? 'Encendiendo' : action === 'STOP' ? 'Apagando' : 'Reiniciando'
    window.dispatchEvent(new CustomEvent('healops:island', {
      detail: {
        id: `svc-${service.id}-${action}-${Date.now()}`,
        tone: 'accent',
        icon: action === 'STOP' ? 'power' : 'refresh',
        title: `${actionLabel} ${service.name}`,
        detail: 'Ejecutando acción de control',
      },
    }))
    try {
      const csrf = csrfToken ?? await loadCsrfToken()
      await executeServiceAction(session.accessToken, csrf, service.id, action)
      window.dispatchEvent(new CustomEvent('healops:island', {
        detail: {
          id: `svc-done-${service.id}-${Date.now()}`,
          tone: 'green',
          icon: 'checkmarkCircle',
          title: service.name,
          detail: action === 'STOP' ? 'Servicio detenido' : action === 'START' ? 'Arranque solicitado' : 'Reinicio solicitado',
        },
      }))
      window.setTimeout(() => resource.reload(), 1600)
    } catch {
      window.dispatchEvent(new CustomEvent('healops:island', {
        detail: {
          id: `svc-err-${service.id}-${Date.now()}`,
          tone: 'red',
          icon: 'exclamation',
          title: `Error en ${service.name}`,
          detail: 'No se pudo completar la acción',
        },
      }))
    } finally {
      setServiceBusy(false)
    }
  }, [session, isAdmin, serviceBusy, csrfToken, resource])

  const runServiceProbe = useCallback(async (service: ServiceNode) => {
    if (!session || !isAdmin || serviceBusy) return
    setServiceBusy(true)
    try {
      const csrf = csrfToken ?? await loadCsrfToken()
      await probeService(session.accessToken, csrf, service.id)
      window.dispatchEvent(new CustomEvent('healops:island', {
        detail: {
          id: `svc-probe-${service.id}-${Date.now()}`,
          tone: 'green',
          icon: 'waveform',
          title: `Sonda en ${service.name}`,
          detail: 'Verificación de salud completada',
        },
      }))
      resource.reload()
    } catch {
      window.dispatchEvent(new CustomEvent('healops:island', {
        detail: {
          id: `svc-probe-err-${service.id}-${Date.now()}`,
          tone: 'amber',
          icon: 'exclamation',
          title: `Sonda en ${service.name}`,
          detail: 'Sin respuesta directa',
        },
      }))
    } finally {
      setServiceBusy(false)
    }
  }, [session, isAdmin, serviceBusy, csrfToken, resource])

  useEffect(() => {
    const timer = window.setTimeout(() => setInitialSkeleton(false), SECTION_SKELETON_MS)
    return () => {
      window.clearTimeout(timer)
      if (sectionTimerRef.current !== null) window.clearTimeout(sectionTimerRef.current)
    }
  }, [])

  const selectScope = (next: OverviewScope) => {
    if (next === scope) return
    setScope(next)
    setSectionLoading(true)
    if (sectionTimerRef.current !== null) window.clearTimeout(sectionTimerRef.current)
    sectionTimerRef.current = window.setTimeout(() => {
      setSectionLoading(false)
      sectionTimerRef.current = null
    }, SECTION_SKELETON_MS)
  }

  return (
    <div className="page-stack page-top-rhythm">
      <h2 className="sr-only">Inicio</h2>

      {initialSkeleton ? (
        <OverviewSkeleton />
      ) : (
        <ResourceMessage state={resource} onRetry={resource.reload} loadingFallback={<OverviewSkeleton />}>
          {(overview) => {
            const supervisedServices = getSupervisedMicroservices(serviceNodes)
            const activeService = supervisedServices.find((svc) => svc.id === selectedServiceId) ?? supervisedServices[0] ?? null
            const activeDb = dbItems.find((db) => db.serviceId === selectedDbId) ?? dbItems[0] ?? null
            const isServiceScope = scope === 'service' && activeService !== null
            const isDatabaseScope = scope === 'database' && activeDb !== null

            return (
              <>
                <OverviewToolbar
                  scope={scope}
                  onSelectScope={selectScope}
                  supervisedServices={supervisedServices}
                  serviceNodes={serviceNodes}
                  activeService={activeService}
                  onSelectServiceId={setSelectedServiceId}
                  compareServiceIds={compareServiceIds}
                  onToggleCompareService={(id) => {
                    setCompareServiceIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]))
                  }}
                  dbItems={dbItems}
                  activeDb={activeDb}
                  onSelectDbId={setSelectedDbId}
                  compareDbIds={compareDbIds}
                  onToggleCompareDb={(id) => {
                    setCompareDbIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]))
                  }}
                  isServiceScope={isServiceScope}
                  isDatabaseScope={isDatabaseScope}
                  runtimeMap={runtimeMap}
                  isAdmin={isAdmin}
                  serviceBusy={serviceBusy}
                  onRunServiceLifecycle={runServiceLifecycle}
                  onRunServiceProbe={runServiceProbe}
                  chartRange={chartRange}
                  onChangeChartRange={setChartRange}
                />

                <div
                  className={`overview-content-surface${overview.collectionStatus === 'UNKNOWN' ? ' is-warming-up' : ''}`}
                  aria-disabled={overview.collectionStatus === 'UNKNOWN' || undefined}
                  inert={overview.collectionStatus === 'UNKNOWN' || undefined}
                >
                  {sectionLoading ? (
                    <OverviewSectionSkeleton cards={5} charts={2} />
                  ) : isDatabaseScope && activeDb ? (
                    <OverviewDatabaseSection
                      activeDb={activeDb}
                      dbItems={dbItems}
                      compareDbIds={compareDbIds}
                      onClearCompareDb={() => setCompareDbIds([])}
                      dbPoolMaxMap={dbPoolMaxMap}
                      onUpdateDbPoolMax={updateDbPoolMax}
                      isAdmin={isAdmin}
                      chartRange={chartRange}
                    />
                  ) : (
                    <OverviewTelemetrySection
                      scope={scope}
                      overview={overview}
                      supervisedServices={supervisedServices}
                      activeService={activeService}
                      isServiceScope={isServiceScope}
                      compareServiceIds={compareServiceIds}
                      appHistory={appHistory}
                      serviceHistoryMap={serviceHistoryMap}
                      appDetail={appDetail}
                      isAdmin={isAdmin}
                      chartRange={chartRange}
                      onChangeChartRange={setChartRange}
                      onPreviewThresholds={previewThresholds}
                      onPatchThresholds={patchThresholds}
                    />
                  )}
                </div>
              </>
            )
          }}
        </ResourceMessage>
      )}
    </div>
  )
}
