import { useCallback, useEffect, useRef, useState } from 'react'
import { getApplication, getIncidents, getOverview, request } from '../../../shared/api/client'
import type {
  IncidentStatusEvent,
  ObservationState,
  WarmupEstimate,
} from '../../../shared/api/contracts'
import type { AuthSession } from '../../auth/AuthContext'
import type { IslandTelemetrySnapshot } from './shellTypes'

interface UseShellStatusParams {
  session: AuthSession | null
  activeAppId: string | undefined
  pathname: string
  pollingPaused: boolean
  refreshMs: number
  lastEvent: IncidentStatusEvent | null
  connection: 'offline' | 'connecting' | 'connected' | 'reconnecting'
}

export function useShellStatus({
  session,
  activeAppId,
  pathname,
  pollingPaused,
  refreshMs,
  lastEvent,
  connection,
}: UseShellStatusParams) {
  const [appStatus, setAppStatus] = useState<ObservationState>('UNKNOWN')
  const [warmupEstimate, setWarmupEstimate] = useState<WarmupEstimate | null>(null)
  const [pollFailures, setPollFailures] = useState(0)
  const [lastPolledAt, setLastPolledAt] = useState<number | null>(null)
  const [freshnessNow, setFreshnessNow] = useState<number>(() => Date.now())
  const [islandTelemetry, setIslandTelemetry] = useState<IslandTelemetrySnapshot>({
    p95Ms: null,
    http5xxRate: null,
    activeIncidentCount: null,
    metricsAgeSeconds: null,
  })
  const [pendingApprovalsCount, setPendingApprovalsCount] = useState<number>(0)
  const [incidentBadgeCount, setIncidentBadgeCount] = useState<number>(0)
  const [unreadIncidentDot, setUnreadIncidentDot] = useState<boolean>(false)
  const [appThresholds, setAppThresholds] = useState<{ p95Ms: number; http5xxRate: number }>({
    p95Ms: 500,
    http5xxRate: 0.01,
  })

  const pathnameRef = useRef(pathname)
  pathnameRef.current = pathname

  useEffect(() => {
    if (!session || !activeAppId) return
    let active = true
    getApplication(session.accessToken, activeAppId)
      .then((detail) => {
        if (!active || !detail?.thresholds) return
        setAppThresholds({
          p95Ms: detail.thresholds.latencyP95MsThreshold || 500,
          http5xxRate: detail.thresholds.http5xxRateThreshold || 0.01,
        })
      })
      .catch(() => {
        // Keep defaults if detail endpoint is unavailable.
      })
    return () => { active = false }
  }, [session, activeAppId])

  useEffect(() => {
    if (!pathname.startsWith('/incidents')) return
    const timer = window.setTimeout(() => {
      const now = Date.now()
      try {
        window.localStorage.setItem('healops.incidents.lastSeenAtMs', String(now))
      } catch {
        // ignore storage errors
      }
      setUnreadIncidentDot(false)
      setIncidentBadgeCount(0)
    }, 1_800)
    return () => window.clearTimeout(timer)
  }, [pathname])

  useEffect(() => {
    const onSeen = () => {
      setUnreadIncidentDot(false)
      setIncidentBadgeCount(0)
    }
    window.addEventListener('healops:incidents-seen', onSeen)
    return () => window.removeEventListener('healops:incidents-seen', onSeen)
  }, [])

  const fetchStatus = useCallback(() => {
    if (!session) return
    let lastSeenMs = 0
    try {
      lastSeenMs = Number(window.localStorage.getItem('healops.incidents.lastSeenAtMs') ?? '0') || 0
    } catch {
      lastSeenMs = 0
    }
    Promise.all([
      getOverview(session.accessToken).catch(() => null),
      getIncidents(session.accessToken, 0).catch(() => null),
      request<{ decisions: Array<{ status: string; createdAt?: string; updatedAt?: string }> }>('/api/v1/training/model/live', {
        token: session.accessToken,
      }).catch(() => null),
    ]).then(([overview, incidentsRes, live]) => {
      if (overview) {
        const now = Date.now()
        setPollFailures(0)
        setLastPolledAt(now)
        setFreshnessNow(now)
        setAppStatus(overview.collectionStatus)
        setWarmupEstimate(overview.collectionStatus === 'UNKNOWN' ? (overview.warmupEstimate ?? null) : null)
        setIslandTelemetry({
          p95Ms: overview.httpP95Milliseconds,
          http5xxRate: overview.http5xxRate,
          activeIncidentCount: overview.activeIncidentCount,
          metricsAgeSeconds: overview.metricsAgeSeconds,
        })
      } else {
        setPollFailures((count) => Math.min(count + 1, 10))
      }
      if (live) {
        const pendingCount = live.decisions.filter((d) => d.status === 'pending_approval').length
        setPendingApprovalsCount(pendingCount)
      }
      if (pathnameRef.current.startsWith('/incidents')) {
        setIncidentBadgeCount(0)
        setUnreadIncidentDot(false)
        return
      }
      const unseenIncidents = incidentsRes?.items.filter((inc) => {
        const ts = new Date(inc.lastObservedAt || inc.firstObservedAt).getTime()
        return inc.status !== 'RESUELTO' && (!lastSeenMs || ts > lastSeenMs)
      }).length ?? 0
      const unseenDecisions = live?.decisions.filter((d) => {
        const ts = new Date(d.updatedAt || d.createdAt || 0).getTime()
        return d.status === 'pending_approval' || (lastSeenMs > 0 && ts > lastSeenMs)
      }).length ?? 0
      setIncidentBadgeCount(Math.max(unseenIncidents, unseenDecisions))
    })
  }, [session])

  useEffect(() => {
    if (!session || pollingPaused) return
    fetchStatus()
  }, [session, pollingPaused, fetchStatus, lastEvent])

  useEffect(() => {
    if (!session || pollingPaused || refreshMs <= 0) return
    const id = window.setInterval(fetchStatus, Math.max(3000, refreshMs))
    return () => { window.clearInterval(id) }
  }, [session, pollingPaused, refreshMs, fetchStatus])

  useEffect(() => {
    const onStatusUpdated = (event: Event) => {
      const next = (event as CustomEvent<ObservationState>).detail
      if (next) setAppStatus(next)
    }
    window.addEventListener('healops:status-updated', onStatusUpdated)
    return () => window.removeEventListener('healops:status-updated', onStatusUpdated)
  }, [])

  useEffect(() => {
    if (connection === 'connected') {
      setPollFailures(0)
    }
  }, [connection])

  return {
    appStatus,
    warmupEstimate,
    pollFailures,
    lastPolledAt,
    freshnessNow,
    setFreshnessNow,
    islandTelemetry,
    pendingApprovalsCount,
    incidentBadgeCount,
    setIncidentBadgeCount,
    unreadIncidentDot,
    setUnreadIncidentDot,
    appThresholds,
    fetchStatus,
  }
}
