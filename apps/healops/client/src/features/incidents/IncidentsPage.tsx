import { useCallback, useEffect, useMemo, useState } from 'react'
import { getIncident, getIncidents, request } from '../../shared/api/client'
import type { IncidentDetail } from '../../shared/api/contracts'
import { useResource } from '../../shared/api/useResource'
import type { IosSelectOption } from '../../shared/ui/IosSelect'
import { usePagination } from '../../shared/ui/PaginationBar'
import { ResourceMessage } from '../../shared/ui/ResourceMessage'
import { SfIcon } from '../../shared/ui/SfIcon'
import { IncidentsSkeleton } from '../../shared/ui/Skeleton'
import { useActiveApplication } from '../applications/ActiveApplicationContext'
import { isAdminOrDev, useAuth } from '../auth/AuthContext'
import { getDisplayFirstName, useUserProfile } from '../auth/useUserProfile'
import { useLiveEvents } from '../events/LiveEventsContext'
import { IncidentApprovalModal } from './components/IncidentApprovalModal'
import { IncidentDrawer } from './components/IncidentDrawer'
import { IncidentsTable } from './components/IncidentsTable'
import { IncidentsToolbar } from './components/IncidentsToolbar'
import { buildUnifiedIncidentRows, originMeta } from './components/incidentsHelpers'
import {
  CATEGORY_LIST,
  INCIDENTS_SEEN_KEY,
  SECTION_SKELETON_MS,
  type DetectionOrigin,
  type GroupedIncidentDecision,
  type IncidentCategoryKey,
  type LiveModelInferenceResponse,
  type OnnxDecisionItem,
  type SortColumn,
  type SortDirection,
  type StatusFilter,
  type UnifiedIncidentRow,
} from './components/incidentsTypes'
import './incidents.css'

export function IncidentsPage() {
  const { session, csrfToken } = useAuth()
  const { profile } = useUserProfile(session?.userId)
  const approverName = useMemo(() => {
    const full = [profile.firstNames.trim(), profile.lastNames.trim()].filter(Boolean).join(' ')
    return full || getDisplayFirstName(profile, session?.username)
  }, [profile, session?.username])
  const isAdmin = isAdminOrDev(session?.role)
  const { refreshMs, pollingPaused } = useActiveApplication()
  const { lastEvent, connection } = useLiveEvents()
  const [initialSkeleton, setInitialSkeleton] = useState(true)
  const [onnxState, setOnnxState] = useState<LiveModelInferenceResponse | null>(null)
  const [decidingId, setDecidingId] = useState<string | null>(null)
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('ALL')
  const [categoryFilter, setCategoryFilter] = useState<'ALL' | IncidentCategoryKey>('ALL')
  const [originFilter, setOriginFilter] = useState<'ALL' | DetectionOrigin>('ALL')
  const [searchQuery, setSearchQuery] = useState('')
  const [sortColumn, setSortColumn] = useState<SortColumn>('time')
  const [sortDirection, setSortDirection] = useState<SortDirection>('desc')
  const [nowTickMs, setNowTickMs] = useState(() => Date.now())
  const [drawerRowKey, setDrawerRowKey] = useState<string | null>(null)
  const [drawerFallbackRow, setDrawerFallbackRow] = useState<UnifiedIncidentRow | null>(null)
  const [drawerDetail, setDrawerDetail] = useState<IncidentDetail | null>(null)
  const [drawerDetailLoading, setDrawerDetailLoading] = useState(false)
  const [drawerDetailError, setDrawerDetailError] = useState(false)
  const [approveGroup, setApproveGroup] = useState<GroupedIncidentDecision | null>(null)

  const closeDrawer = useCallback(() => {
    setDrawerRowKey(null)
    setDrawerFallbackRow(null)
    setDrawerDetail(null)
    setDrawerDetailLoading(false)
    setDrawerDetailError(false)
  }, [])

  const openRowDrawer = useCallback((row: UnifiedIncidentRow) => {
    setDrawerRowKey(row.rowKey)
    setDrawerFallbackRow(row)
    setDrawerDetail(null)
    setDrawerDetailError(false)
    setDrawerDetailLoading(row.kind === 'historical')
  }, [])

  useEffect(() => {
    if (!drawerRowKey && !approveGroup) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !decidingId) {
        if (approveGroup) {
          setApproveGroup(null)
        } else {
          closeDrawer()
        }
      }
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [drawerRowKey, approveGroup, decidingId, closeDrawer])

  useEffect(() => {
    const id = window.setInterval(() => setNowTickMs(Date.now()), 30000)
    return () => window.clearInterval(id)
  }, [])

  const loadOnnxInference = useCallback(async () => {
    if (!session) return
    try {
      const res = await request<LiveModelInferenceResponse>('/api/v1/training/model/inference', {
        token: session.accessToken,
      })
      setOnnxState(res)
    } catch {
      // Keep previous ONNX state if temporarily unavailable.
    }
  }, [session])

  useEffect(() => {
    void loadOnnxInference()
    const onForceRefresh = () => { void loadOnnxInference() }
    window.addEventListener('healops:force-refresh', onForceRefresh)
    if (pollingPaused) {
      return () => window.removeEventListener('healops:force-refresh', onForceRefresh)
    }
    const intervalMs = Math.max(8000, refreshMs || 15000)
    const id = window.setInterval(() => {
      void loadOnnxInference()
    }, intervalMs)
    return () => {
      window.clearInterval(id)
      window.removeEventListener('healops:force-refresh', onForceRefresh)
    }
  }, [loadOnnxInference, refreshMs, pollingPaused])

  const handleOnnxDecision = async (decisionId: string, action: 'approve' | 'reject') => {
    if (!session || !isAdmin || decidingId) return
    setDecidingId(decisionId)
    try {
      await request<OnnxDecisionItem>(`/api/v1/training/model/decisions/${decisionId}/${action}`, {
        method: 'POST',
        token: session.accessToken,
        csrf: csrfToken,
        body: { actorName: approverName },
      })
      window.dispatchEvent(
        new CustomEvent('healops:island', {
          detail: {
            id: `onnx-dec-${Date.now()}`,
            tone: action === 'approve' ? 'green' : 'amber',
            icon: action === 'approve' ? 'checkmarkCircle' : 'exclamation',
            title: action === 'approve' ? 'Remediación aprobada' : 'Remediación rechazada',
            detail: action === 'approve' ? 'Registrado en auditoría' : 'Sin cambios en el servicio',
          },
        }),
      )
      await loadOnnxInference()
    } finally {
      setDecidingId(null)
    }
  }

  const load = useCallback(async () => {
    return getIncidents(session!.accessToken, 0, undefined, 100)
  }, [session])
  const refreshKey = useMemo(() => ({ lastEvent, connection }), [lastEvent, connection])
  const resource = useResource(load, refreshKey, refreshMs)

  useEffect(() => {
    const t = window.setTimeout(() => setInitialSkeleton(false), SECTION_SKELETON_MS)
    return () => window.clearTimeout(t)
  }, [])

  useEffect(() => {
    const timer = window.setTimeout(() => {
      const now = Date.now()
      try {
        window.localStorage.setItem(INCIDENTS_SEEN_KEY, String(now))
      } catch {
        // ignore storage errors
      }
      window.dispatchEvent(new CustomEvent('healops:incidents-seen', { detail: now }))
    }, 4500)
    return () => window.clearTimeout(timer)
  }, [onnxState?.decisions?.length, resource.data?.items.length])

  const unifiedRows = useMemo<UnifiedIncidentRow[]>(
    () => buildUnifiedIncidentRows(onnxState, resource.data?.items ?? []),
    [onnxState, resource.data],
  )

  const activeDrawerRow = useMemo(() => {
    if (!drawerRowKey) return null
    return unifiedRows.find((row) => row.rowKey === drawerRowKey) ?? drawerFallbackRow
  }, [drawerRowKey, unifiedRows, drawerFallbackRow])

  const drawerHistoricalIncidentId =
    activeDrawerRow?.kind === 'historical' ? activeDrawerRow.incident.id : null

  useEffect(() => {
    if (!drawerHistoricalIncidentId || !session) {
      setDrawerDetail(null)
      setDrawerDetailLoading(false)
      setDrawerDetailError(false)
      return
    }
    let cancelled = false
    setDrawerDetailLoading(true)
    setDrawerDetailError(false)
    getIncident(session.accessToken, drawerHistoricalIncidentId)
      .then((detail) => {
        if (!cancelled) {
          setDrawerDetail(detail)
          setDrawerDetailLoading(false)
        }
      })
      .catch(() => {
        if (!cancelled) {
          setDrawerDetail(null)
          setDrawerDetailError(true)
          setDrawerDetailLoading(false)
        }
      })
    return () => {
      cancelled = true
    }
  }, [drawerHistoricalIncidentId, session])

  const statusCounts = useMemo(() => {
    let pending = 0
    let resolved = 0
    for (const row of unifiedRows) {
      if (row.isPending) pending += 1
      if (row.isResolved) resolved += 1
    }
    return { all: unifiedRows.length, pending, resolved }
  }, [unifiedRows])

  const statusFilteredRows = useMemo(() => {
    if (statusFilter === 'PENDING') return unifiedRows.filter((r) => r.isPending)
    if (statusFilter === 'RESOLVED') return unifiedRows.filter((r) => r.isResolved)
    return unifiedRows
  }, [unifiedRows, statusFilter])

  const categoryFilterOptions = useMemo<Array<IosSelectOption<'ALL' | IncidentCategoryKey>>>(() => {
    const counts: Record<IncidentCategoryKey, number> = {
      LAT: 0, DIS: 0, ERR: 0, REC: 0, BDD: 0, GRP: 0, SEG: 0, PRV: 0,
    }
    for (const row of statusFilteredRows) counts[row.category.key] += 1
    return [
      { value: 'ALL', label: 'Todos los tipos' },
      ...CATEGORY_LIST
        .filter((c) => counts[c.key] > 0 || categoryFilter === c.key)
        .map((c) => ({
          value: c.key,
          label: `${c.label} (${counts[c.key]})`,
        })),
    ]
  }, [statusFilteredRows, categoryFilter])

  const originFilterOptions = useMemo<Array<IosSelectOption<'ALL' | DetectionOrigin>>>(
    () => [
      { value: 'ALL', label: 'Todos los orígenes' },
      { value: 'MODEL', label: 'Por modelo' },
      { value: 'RULES', label: 'Por reglas' },
      { value: 'MANUAL', label: 'Manual' },
    ],
    [],
  )

  const filteredRows = useMemo(() => {
    const needle = searchQuery.trim().toLowerCase()
    return statusFilteredRows.filter((row) => {
      if (categoryFilter !== 'ALL' && row.category.key !== categoryFilter) return false
      if (originFilter !== 'ALL' && row.origin !== originFilter) return false
      if (!needle) return true
      const originLabel = originMeta(row.origin).label.toLowerCase()
      const haystack = [
        row.hashId,
        row.rawId,
        row.serviceName,
        row.serviceId,
        row.diagnosis,
        row.category.label,
        row.category.key,
        originLabel,
        row.origin,
        row.statusText,
      ]
        .join(' ')
        .toLowerCase()
      return haystack.includes(needle)
    })
  }, [statusFilteredRows, categoryFilter, originFilter, searchQuery])

  const sortedRows = useMemo(() => {
    const factor = sortDirection === 'asc' ? 1 : -1
    return [...filteredRows].sort((a, b) => {
      let cmp = 0
      switch (sortColumn) {
        case 'category':
          cmp = a.category.label.localeCompare(b.category.label, 'es', { sensitivity: 'base' })
          break
        case 'service':
          cmp = a.serviceName.localeCompare(b.serviceName, 'es', { sensitivity: 'base' })
          break
        case 'origin':
          cmp = originMeta(a.origin).label.localeCompare(originMeta(b.origin).label, 'es', { sensitivity: 'base' })
          break
        case 'status':
          cmp = a.statusText.localeCompare(b.statusText, 'es', { sensitivity: 'base' })
          break
        case 'time':
          cmp = a.timestampMs - b.timestampMs
          break
      }
      if (cmp !== 0) return cmp * factor
      return b.timestampMs - a.timestampMs
    })
  }, [filteredRows, sortColumn, sortDirection])

  const activePopoverFilterCount =
    (categoryFilter !== 'ALL' ? 1 : 0) + (originFilter !== 'ALL' ? 1 : 0)

  const hasAnyActiveFilter =
    Boolean(searchQuery.trim()) || statusFilter !== 'ALL' || activePopoverFilterCount > 0

  const pagination = usePagination(sortedRows.length)
  const pagedRows = pagination.slice(sortedRows)

  const handleSort = (column: SortColumn) => {
    if (sortColumn === column) {
      setSortDirection((prev) => (prev === 'asc' ? 'desc' : 'asc'))
    } else {
      setSortColumn(column)
      setSortDirection(column === 'time' ? 'desc' : 'asc')
    }
    pagination.resetPage()
  }

  const resetPopoverFilters = () => {
    setCategoryFilter('ALL')
    setOriginFilter('ALL')
    pagination.resetPage()
  }

  const resetAllFilters = () => {
    setSearchQuery('')
    setStatusFilter('ALL')
    setCategoryFilter('ALL')
    setOriginFilter('ALL')
    pagination.resetPage()
  }

  return (
    <div className="page-stack page-top-rhythm incidents-page">
      <h2 className="sr-only">Incidentes</h2>

      {initialSkeleton ? (
        <IncidentsSkeleton label="Cargando incidentes…" />
      ) : (
        <ResourceMessage
          state={resource}
          onRetry={resource.reload}
          loadingFallback={<IncidentsSkeleton label="Cargando incidentes…" />}
        >
          {() => (
            <>
              <div className="incidents-stack section-fade-in">
                {unifiedRows.length === 0 ? (
                  onnxState === null ? (
                    <section className="incidents-empty-card" aria-label="Cargando incidentes">
                      <span className="incidents-empty-icon" aria-hidden="true">
                        <SfIcon name="refresh" size={18} className="is-spinning" />
                      </span>
                      <h3 className="incidents-empty-title">Cargando actividad de incidentes…</h3>
                      <p className="incidents-empty-subtitle">
                        Consultando evaluaciones recientes, aprobaciones y registro histórico.
                      </p>
                    </section>
                  ) : (
                    <section className="incidents-empty-card" aria-label="Sin incidentes registrados">
                      <span className="incidents-empty-icon" aria-hidden="true">
                        <SfIcon name="shieldCheck" size={20} />
                      </span>
                      <h3 className="incidents-empty-title">Todo bajo control</h3>
                      <p className="incidents-empty-subtitle">
                        No hay incidentes ni acciones pendientes de confirmación humana en este momento.
                      </p>
                    </section>
                  )
                ) : (
                  <section className="incidents-stack" aria-label="Actividad y aprobaciones">
                    <IncidentsToolbar
                      searchQuery={searchQuery}
                      onSearchChange={(next) => {
                        setSearchQuery(next)
                        pagination.resetPage()
                      }}
                      categoryFilter={categoryFilter}
                      categoryFilterOptions={categoryFilterOptions}
                      onCategoryChange={(next) => {
                        setCategoryFilter(next)
                        pagination.resetPage()
                      }}
                      originFilter={originFilter}
                      originFilterOptions={originFilterOptions}
                      onOriginChange={(next) => {
                        setOriginFilter(next)
                        pagination.resetPage()
                      }}
                      activePopoverFilterCount={activePopoverFilterCount}
                      onResetPopoverFilters={resetPopoverFilters}
                      statusFilter={statusFilter}
                      onStatusFilterChange={(next) => {
                        setStatusFilter(next)
                        pagination.resetPage()
                      }}
                      statusCounts={statusCounts}
                    />

                    <IncidentsTable
                      pagedRows={pagedRows}
                      pagination={pagination}
                      sortColumn={sortColumn}
                      sortDirection={sortDirection}
                      onSort={handleSort}
                      nowTickMs={nowTickMs}
                      isAdmin={isAdmin}
                      decidingId={decidingId}
                      hasAnyActiveFilter={hasAnyActiveFilter}
                      onResetAllFilters={resetAllFilters}
                      onOpenApproveModal={setApproveGroup}
                      onOpenRowDrawer={openRowDrawer}
                    />
                  </section>
                )}
              </div>

              <IncidentApprovalModal
                approveGroup={approveGroup}
                isAdmin={isAdmin}
                decidingId={decidingId}
                onClose={() => setApproveGroup(null)}
                onDecision={handleOnnxDecision}
              />

              <IncidentDrawer
                activeDrawerRow={activeDrawerRow}
                drawerDetail={drawerDetail}
                drawerDetailLoading={drawerDetailLoading}
                drawerDetailError={drawerDetailError}
                approverName={approverName}
                isAdmin={isAdmin}
                decidingId={decidingId}
                onClose={closeDrawer}
                onDecision={handleOnnxDecision}
              />
            </>
          )}
        </ResourceMessage>
      )}
    </div>
  )
}
