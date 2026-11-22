import { useCallback } from 'react'
import { getOverview } from '../../shared/api/client'
import { useResource } from '../../shared/api/useResource'
import { MetricChart } from '../../shared/ui/MetricChart'
import { EmptyState, ResourceMessage, StatePill } from '../../shared/ui/ResourceMessage'
import { useAuth } from '../auth/AuthContext'
import { useLiveEvents } from '../events/LiveEventsContext'

function Metric({ label, value, unit, unavailableText }: { label: string; value: number | null; unit: string; unavailableText?: string }) {
  return <article className="metric-card">
    <p>{label}</p>
    <strong>{unavailableText ?? (value === null ? 'Desconocido' : `${value.toLocaleString(undefined, { maximumFractionDigits: 2 })}${unit}`)}</strong>
  </article>
}

export function OverviewPage() {
  const { session } = useAuth()
  const { lastEvent } = useLiveEvents()
  const load = useCallback(() => getOverview(session!.accessToken), [session])
  const resource = useResource(load, lastEvent?.incidentId, 3_000)

  return <div className="page-stack">
    <div className="page-heading"><div><p className="eyebrow">Visión general</p><h2>Inicio</h2><p>Señales observadas del sistema AIOps.</p></div></div>
    <ResourceMessage state={resource} onRetry={resource.reload}>{(overview) => <>
      <section className="overview-status" aria-label="Estado de observabilidad">
        <div><StatePill state={overview.collectionStatus} /><span>{overview.metricsAgeSeconds === null ? 'Antigüedad desconocida' : `Métricas de hace ${overview.metricsAgeSeconds} s`}</span></div>
        <span>{overview.observedAt ? `Actualizado ${new Date(overview.observedAt).toLocaleTimeString()}` : 'Sin hora de observación'}</span>
      </section>
      {overview.collectionStatus === 'UNKNOWN' && <EmptyState>La fuente de métricas aún no tiene una observación confiable. No se interpreta como saludable.</EmptyState>}
      <section className="metric-grid" aria-label="Indicadores principales">
        <Metric label="Solicitudes por segundo" value={overview.requestsPerSecond} unit=" / s" />
        <Metric label="Respuestas HTTP 5xx" value={overview.http5xxRate === null ? null : overview.http5xxRate * 100} unit="%" />
        <Metric label="Latencia p95" value={overview.httpP95Milliseconds} unit=" ms" />
        <Metric label="Latencia p50" value={overview.httpP50Milliseconds} unit=" ms" />
        <Metric label="Latencia p99" value={overview.httpP99Milliseconds} unit=" ms" />
        <Metric label="CPU del proceso" value={overview.processCpuUsageRatio === null ? null : overview.processCpuUsageRatio * 100} unit="%" />
        <Metric label="RAM del sistema" value={overview.systemMemoryUsageRatio === null ? null : overview.systemMemoryUsageRatio * 100} unit="%" />
        <Metric label="Heap JVM" value={overview.jvmHeapUsageRatio === null ? null : overview.jvmHeapUsageRatio * 100} unit="%" />
        <Metric label="Incidentes activos" value={overview.activeIncidentCount} unit="" />
        <Metric label="Incidentes resueltos · 24 h" value={overview.resolvedIncidentCount24h} unit="" />
        <Metric label="Recuperaciones · 24 h" value={overview.recoveryCount24h} unit="" unavailableText={overview.recoveryDataStatus === 'NOT_IMPLEMENTED' ? 'No implementado' : undefined} />
      </section>
      <section className="chart-grid" aria-label="Historial reciente">
        <MetricChart title="Solicitudes" points={overview.requestHistory} suffix=" req/s" />
        <MetricChart title="Errores HTTP 5xx" points={overview.errorHistory.map((point) => ({ ...point, value: point.value * 100 }))} suffix="%" />
        <MetricChart title="Latencia p95" points={overview.latencyHistory} suffix=" ms" />
        <MetricChart title="Latencia p50" points={overview.latencyP50History} suffix=" ms" />
        <MetricChart title="Latencia p99" points={overview.latencyP99History} suffix=" ms" />
      </section>
      {overview.recoveryDataStatus === 'NOT_IMPLEMENTED' && <p className="data-limit">El conteo de recuperaciones todavía no está implementado. Este valor se muestra como “No implementado”, nunca como cero.</p>}
    </>}</ResourceMessage>
  </div>
}
