import { useCallback, useState } from 'react'
import type {
  MetricTimeRange,
  ObservabilityHistoryResponse,
  ObservabilityOverview,
  RuleThresholds,
  ServiceHistoryItem,
  ServiceNode,
  SupervisedApplicationDetail,
} from '../../../shared/api/contracts'
import { MetricChart } from '../../../shared/ui/MetricChart'
import { SfIcon } from '../../../shared/ui/SfIcon'
import {
  COMPARE_COLORS,
  readStoredThreshold,
  saveLocalThreshold,
  statusDotInfo,
  type HealthTone,
  type OverviewScope,
  type ResourceKey,
  type TrafficTone,
} from './overviewHelpers'
import {
  ErrorMiniBars,
  HealthMetric,
  InlineThresholdSlider,
  LatencyMiniSpark,
  MultiRingCircle,
  ResourcesClusterCard,
} from './OverviewMetricCards'

interface OverviewTelemetrySectionProps {
  scope: OverviewScope
  overview: ObservabilityOverview
  supervisedServices: ServiceNode[]
  activeService: ServiceNode | null
  isServiceScope: boolean
  compareServiceIds: string[]
  appHistory: ObservabilityHistoryResponse | null
  serviceHistoryMap: Record<string, ServiceHistoryItem>
  appDetail: SupervisedApplicationDetail | null
  isAdmin: boolean
  chartRange: MetricTimeRange
  onChangeChartRange: (range: MetricTimeRange) => void
  onPreviewThresholds: (patch: Partial<RuleThresholds>) => void
  onPatchThresholds: (patch: Partial<RuleThresholds>) => Promise<void>
}

export function OverviewTelemetrySection({
  scope,
  overview,
  supervisedServices,
  activeService,
  isServiceScope,
  compareServiceIds,
  appHistory,
  serviceHistoryMap,
  appDetail,
  isAdmin,
  chartRange,
  onChangeChartRange,
  onPreviewThresholds,
  onPatchThresholds,
}: OverviewTelemetrySectionProps) {
  const [activeResource, setActiveResource] = useState<ResourceKey>('cpu')
  const [storageThresholdPct, setStorageThresholdPct] = useState<number>(() =>
    readStoredThreshold('healops.threshold.storagePct', 50, 95, 85),
  )
  const [incidentThreshold, setIncidentThreshold] = useState<number>(() =>
    readStoredThreshold('healops.threshold.incidents24h', 0, 10, 0),
  )
  const [rpsThreshold, setRpsThreshold] = useState<number>(() =>
    readStoredThreshold('healops.threshold.rpsMin', 0, 10, 0.5),
  )

  const commitStorageThreshold = useCallback((next: number) => {
    setStorageThresholdPct(next)
    saveLocalThreshold('healops.threshold.storagePct', next)
  }, [])

  const commitIncidentThreshold = useCallback((next: number) => {
    setIncidentThreshold(next)
    saveLocalThreshold('healops.threshold.incidents24h', next)
  }, [])

  const commitRpsThreshold = useCallback((next: number) => {
    setRpsThreshold(next)
    saveLocalThreshold('healops.threshold.rpsMin', next)
  }, [])

  const rps = isServiceScope && activeService ? activeService.requestsPerSecond : overview.requestsPerSecond
  const errRate = isServiceScope && activeService ? activeService.http5xxRate : overview.http5xxRate
  const errPct = errRate === null ? null : errRate * 100
  const p95 = isServiceScope && activeService ? activeService.httpP95Milliseconds : overview.httpP95Milliseconds
  const cpuRatio = isServiceScope && activeService ? activeService.processCpuUsageRatio : overview.processCpuUsageRatio
  const appMemRatio = isServiceScope && activeService
    ? (activeService.jvmHeapUsageRatio ?? activeService.systemMemoryUsageRatio)
    : (overview.jvmHeapUsageRatio ?? overview.systemMemoryUsageRatio)
  const storageRatio = overview.storageUsageRatio ?? null
  const incidents = overview.activeIncidentCount ?? 0

  const cpuThresholdRatio = appDetail?.thresholds.cpuUsageThreshold ?? 0.85
  const ramThresholdRatio = appDetail?.thresholds.memoryUsageThreshold ?? 0.85
  const storageThresholdRatio = storageThresholdPct / 100
  const activeResourceLabel = activeResource === 'cpu' ? 'Umbral CPU' : activeResource === 'ram' ? 'Umbral RAM' : 'Umbral Almacenamiento'
  const activeResourcePct = activeResource === 'cpu'
    ? Math.round(cpuThresholdRatio * 100)
    : activeResource === 'ram'
      ? Math.round(ramThresholdRatio * 100)
      : storageThresholdPct
  const errThresholdPct = Number(((appDetail?.thresholds.http5xxRateThreshold ?? 0.01) * 100).toFixed(2))
  const latencyThresholdMs = Math.round(appDetail?.thresholds.latencyP95MsThreshold ?? 500)
  const canEditThresholds = isAdmin && Boolean(appDetail)

  const rpsTone: HealthTone = rps === null ? 'gray' : (rpsThreshold === 0 ? rps <= 0 : rps < rpsThreshold) ? 'orange' : 'green'
  const errTone: HealthTone = errPct === null ? 'gray' : errPct >= errThresholdPct ? 'red' : errPct >= errThresholdPct * 0.5 ? 'orange' : 'green'
  const errTraffic: TrafficTone = errTone === 'orange' ? 'amber' : errTone === 'red' ? 'red' : errTone === 'green' ? 'green' : 'gray'
  const p95Tone: HealthTone = p95 === null ? 'gray' : p95 > latencyThresholdMs ? 'red' : p95 > latencyThresholdMs * 0.65 ? 'orange' : 'green'
  const p95Traffic: TrafficTone = p95Tone === 'orange' ? 'amber' : p95Tone === 'red' ? 'red' : p95Tone === 'green' ? 'green' : 'gray'
  const incTone: HealthTone = incidents > incidentThreshold ? 'red' : 'green'

  const comparedSvcs = isServiceScope && activeService
    ? supervisedServices.filter((svc) => svc.id !== activeService.id && compareServiceIds.includes(svc.id))
    : []
  const isComparingService = comparedSvcs.length > 0
  const appReqPoints = appHistory?.requestHistory.length
    ? appHistory.requestHistory
    : overview.requestHistory
  const appLatPoints = appHistory?.latencyHistory.length
    ? appHistory.latencyHistory
    : overview.latencyHistory
  const activeReqPoints = isServiceScope && activeService
    ? (serviceHistoryMap[activeService.id]?.requestHistory ?? appReqPoints)
    : appReqPoints
  const activeLatPoints = isServiceScope && activeService
    ? (serviceHistoryMap[activeService.id]?.latencyHistory ?? appLatPoints)
    : appLatPoints
  const reqCompareSeries = isComparingService && activeService
    ? [
        { id: activeService.id, label: activeService.name, color: 'var(--app-accent, #007AFF)', points: activeReqPoints },
        ...comparedSvcs.map((svc, idx) => ({
          id: svc.id,
          label: svc.name,
          color: COMPARE_COLORS[idx % COMPARE_COLORS.length],
          points: serviceHistoryMap[svc.id]?.requestHistory ?? [],
        })),
      ]
    : undefined
  const latCompareSeries = isComparingService && activeService
    ? [
        { id: activeService.id, label: activeService.name, color: 'var(--app-accent, #007AFF)', points: activeLatPoints },
        ...comparedSvcs.map((svc, idx) => ({
          id: svc.id,
          label: svc.name,
          color: COMPARE_COLORS[idx % COMPARE_COLORS.length],
          points: serviceHistoryMap[svc.id]?.latencyHistory ?? [],
        })),
      ]
    : undefined

  const allComparedSvcs = isComparingService && activeService
    ? [activeService, ...comparedSvcs].map((svc, idx) => ({
        svc,
        color: idx === 0 ? 'var(--app-accent, #007AFF)' : COMPARE_COLORS[(idx - 1) % COMPARE_COLORS.length],
      }))
    : []

  return (
    <div key={`${scope}-${activeService?.id ?? 'app'}`} className="section-fade-in">
      <section className="health-section" aria-label="Indicadores clave">
        <div className="overview-expressive-strip">
          {isComparingService ? (
            <article
              className="metric-card health-card health-tone-accent health-card-expressive health-card-resources-cluster"
              style={{ flexGrow: 1.55 }}
            >
              <div className="health-card-top">
                <span className="health-icon-badge" aria-hidden="true">
                  <SfIcon name="cpu" size={15} />
                </span>
                <p>Recursos</p>
              </div>
              <div className="mini-rings-row">
                <MultiRingCircle
                  label="CPU"
                  rings={allComparedSvcs.map(({ svc, color }) => {
                    const ratio = svc.processCpuUsageRatio
                    const pct = ratio === null ? null : ratio * 100
                    return {
                      id: svc.id,
                      name: svc.name,
                      color,
                      ratio,
                      display: pct === null ? '—' : pct >= 10 ? `${Math.round(pct)}%` : `${pct.toFixed(1)}%`,
                    }
                  })}
                />
                <MultiRingCircle
                  label="RAM"
                  rings={allComparedSvcs.map(({ svc, color }) => {
                    const ratio = svc.jvmHeapUsageRatio ?? svc.systemMemoryUsageRatio
                    const pct = ratio === null ? null : ratio * 100
                    return {
                      id: svc.id,
                      name: svc.name,
                      color,
                      ratio,
                      display: pct === null ? '—' : pct >= 10 ? `${Math.round(pct)}%` : `${pct.toFixed(1)}%`,
                    }
                  })}
                />
                <MultiRingCircle
                  label="Almacenamiento"
                  rings={[{
                    id: 'shared-storage',
                    name: 'Almacenamiento',
                    color: 'var(--app-accent, #007AFF)',
                    ratio: storageRatio,
                    display: storageRatio === null ? '—' : `${Math.round(storageRatio * 100)}%`,
                  }]}
                />
              </div>
              <div className="kpi-compare-legend-mini">
                {allComparedSvcs.map(({ svc, color }) => (
                  <span key={svc.id} className="kpi-compare-legend-chip">
                    <i className="compare-color-dot" style={{ background: color }} aria-hidden="true" />
                    <span>{svc.name}</span>
                  </span>
                ))}
              </div>
            </article>
          ) : (
            <ResourcesClusterCard
              cpuRatio={cpuRatio}
              ramRatio={appMemRatio}
              storageRatio={storageRatio}
              cpuThresholdRatio={cpuThresholdRatio}
              ramThresholdRatio={ramThresholdRatio}
              storageThresholdRatio={storageThresholdRatio}
              activeResource={activeResource}
              onSelectResource={setActiveResource}
              thresholdControl={
                <InlineThresholdSlider
                  ariaLabel={activeResourceLabel}
                  prefix={activeResourceLabel}
                  value={activeResourcePct}
                  min={50}
                  max={95}
                  step={5}
                  formatValue={(v) => `${v}%`}
                  disabled={activeResource === 'storage' ? !isAdmin : !canEditThresholds}
                  onPreview={(pct) => {
                    if (activeResource === 'cpu') onPreviewThresholds({ cpuUsageThreshold: pct / 100 })
                    else if (activeResource === 'ram') onPreviewThresholds({ memoryUsageThreshold: pct / 100 })
                    else setStorageThresholdPct(pct)
                  }}
                  onCommit={(pct) => {
                    if (activeResource === 'cpu') void onPatchThresholds({ cpuUsageThreshold: pct / 100 })
                    else if (activeResource === 'ram') void onPatchThresholds({ memoryUsageThreshold: pct / 100 })
                    else commitStorageThreshold(pct)
                  }}
                />
              }
            />
          )}
          <HealthMetric
            label="Solicitudes"
            value={rps}
            unit=" / s"
            icon="waveform"
            tone={rpsTone}
            compareItems={isComparingService ? allComparedSvcs.map(({ svc, color }) => ({
              id: svc.id,
              label: svc.name,
              color,
              numericValue: svc.requestsPerSecond,
              valueText: svc.requestsPerSecond === null ? '—' : `${svc.requestsPerSecond.toFixed(2)}/s`,
            })) : undefined}
            thresholdControl={
              !isComparingService ? (
                <InlineThresholdSlider
                  ariaLabel="Umbral mínimo de solicitudes por segundo"
                  comparator="≥"
                  value={rpsThreshold}
                  min={0}
                  max={10}
                  step={0.5}
                  formatValue={(v) => `${v} / s`}
                  disabled={!isAdmin}
                  onPreview={(v) => setRpsThreshold(v)}
                  onCommit={commitRpsThreshold}
                />
              ) : undefined
            }
            compact
            weight={0.95}
          />
          <HealthMetric
            label="HTTP 5xx"
            value={errPct}
            unit="%"
            icon="exclamation"
            tone={errTone}
            compareItems={isComparingService ? allComparedSvcs.map(({ svc, color }) => ({
              id: svc.id,
              label: svc.name,
              color,
              numericValue: svc.http5xxRate === null ? null : svc.http5xxRate * 100,
              valueText: svc.http5xxRate === null ? '—' : `${(svc.http5xxRate * 100).toFixed(2)}%`,
            })) : undefined}
            thresholdControl={
              !isComparingService ? (
                <InlineThresholdSlider
                  ariaLabel="Umbral HTTP 5xx"
                  value={errThresholdPct}
                  min={0.5}
                  max={10}
                  step={0.5}
                  formatValue={(v) => `${v}%`}
                  disabled={!canEditThresholds}
                  onPreview={(pct) => onPreviewThresholds({ http5xxRateThreshold: pct / 100 })}
                  onCommit={(pct) => void onPatchThresholds({ http5xxRateThreshold: pct / 100 })}
                />
              ) : undefined
            }
            visual={
              <ErrorMiniBars
                points={overview.errorHistory}
                currentPct={errPct}
                thresholdPct={errThresholdPct}
                tone={errTraffic}
                compareBars={isComparingService ? allComparedSvcs.map(({ svc, color }) => ({
                  id: svc.id,
                  color,
                  pct: svc.http5xxRate === null ? null : svc.http5xxRate * 100,
                })) : undefined}
              />
            }
            compact
            weight={errTone === 'red' ? 1.25 : 1.12}
          />
          <HealthMetric
            label="Latencia p95"
            value={p95}
            unit=" ms"
            icon="clock"
            tone={p95Tone}
            compareItems={isComparingService ? allComparedSvcs.map(({ svc, color }) => ({
              id: svc.id,
              label: svc.name,
              color,
              numericValue: svc.httpP95Milliseconds,
              valueText: svc.httpP95Milliseconds === null ? '—' : `${svc.httpP95Milliseconds.toFixed(0)} ms`,
            })) : undefined}
            thresholdControl={
              !isComparingService ? (
                <InlineThresholdSlider
                  ariaLabel="Umbral latencia p95"
                  value={latencyThresholdMs}
                  min={100}
                  max={2000}
                  step={50}
                  formatValue={(v) => `${v} ms`}
                  disabled={!canEditThresholds}
                  onPreview={(ms) => onPreviewThresholds({ latencyP95MsThreshold: ms })}
                  onCommit={(ms) => void onPatchThresholds({ latencyP95MsThreshold: ms })}
                />
              ) : undefined
            }
            visual={
              <LatencyMiniSpark
                points={activeLatPoints}
                currentMs={p95}
                thresholdMs={latencyThresholdMs}
                tone={p95Traffic}
                compareSeries={latCompareSeries?.map((s) => ({
                  id: s.id,
                  color: s.color,
                  points: s.points,
                }))}
              />
            }
            compact
            weight={1.28}
          />
          <HealthMetric
            label={`Incidentes (${chartRange})`}
            value={overview.activeIncidentCount}
            unit=""
            icon="bolt"
            tone={incTone}
            compareShowLabels
            compareItems={isComparingService ? allComparedSvcs.map(({ svc, color }) => ({
              id: svc.id,
              label: svc.name,
              color,
              numericValue: svc.state === 'DOWN' ? 3 : svc.state === 'DEGRADED' ? 2 : svc.state === 'UP' ? 1 : 0,
              valueText: statusDotInfo(svc.state).label,
            })) : undefined}
            thresholdControl={
              !isComparingService ? (
                <InlineThresholdSlider
                  ariaLabel={`Umbral de incidentes en ${chartRange}`}
                  comparator="≤"
                  value={incidentThreshold}
                  min={0}
                  max={10}
                  step={1}
                  formatValue={(v) => String(v)}
                  disabled={!isAdmin}
                  onPreview={(v) => setIncidentThreshold(v)}
                  onCommit={commitIncidentThreshold}
                />
              ) : undefined
            }
            compact
            weight={incidents > incidentThreshold ? 1.15 : 0.96}
          />
        </div>
      </section>

      <section className="health-section" aria-label="Tendencias principales">
        <div className="chart-grid chart-grid-2 overview-expressive-charts">
          <MetricChart
            title="Solicitudes"
            points={activeReqPoints}
            series={reqCompareSeries}
            suffix=" req/s"
            range={chartRange}
            onRangeChange={onChangeChartRange}
            hideRangeSelector
          />
          <MetricChart
            title="Latencia p95"
            points={activeLatPoints}
            series={latCompareSeries}
            suffix=" ms"
            range={chartRange}
            onRangeChange={onChangeChartRange}
            hideRangeSelector
          />
        </div>
      </section>
    </div>
  )
}
