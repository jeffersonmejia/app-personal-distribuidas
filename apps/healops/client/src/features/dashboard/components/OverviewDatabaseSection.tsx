import { useState } from 'react'
import type { DatabaseMetricsItem, MetricTimeRange } from '../../../shared/api/contracts'
import { MetricChart } from '../../../shared/ui/MetricChart'
import {
  COMPARE_COLORS,
  ratioToneWithThreshold,
  readStoredThreshold,
  saveLocalThreshold,
  worstTrafficTone,
  type HealthTone,
} from './overviewHelpers'
import {
  HealthMetric,
  InlineThresholdSlider,
  MultiRingCircle,
  ResourceMiniCircle,
  ServiceTechGlyph,
} from './OverviewMetricCards'

interface OverviewDatabaseSectionProps {
  activeDb: DatabaseMetricsItem
  dbItems: DatabaseMetricsItem[]
  compareDbIds: string[]
  onClearCompareDb: () => void
  dbPoolMaxMap: Record<string, number>
  onUpdateDbPoolMax: (serviceId: string, dbName: string, nextMax: number) => void
  isAdmin: boolean
  chartRange: MetricTimeRange
}

export function OverviewDatabaseSection({
  activeDb,
  dbItems,
  compareDbIds,
  onClearCompareDb,
  dbPoolMaxMap,
  onUpdateDbPoolMax,
  isAdmin,
  chartRange,
}: OverviewDatabaseSectionProps) {
  const [activeDbRing, setActiveDbRing] = useState<'active' | 'idle'>('active')
  const [dbActiveThresholdPct, setDbActiveThresholdPct] = useState<number>(() =>
    readStoredThreshold('healops.threshold.dbActivePct', 50, 95, 80),
  )
  const [dbIdleThresholdPct, setDbIdleThresholdPct] = useState<number>(() =>
    readStoredThreshold('healops.threshold.dbIdlePct', 50, 95, 80),
  )
  const [dbPendingThreshold, setDbPendingThreshold] = useState<number>(() =>
    readStoredThreshold('healops.threshold.dbPendingV2', 0, 10, 2),
  )
  const [dbTimeoutThreshold, setDbTimeoutThreshold] = useState<number>(() =>
    readStoredThreshold('healops.threshold.dbTimeoutV2', 0, 10, 1),
  )
  const [dbAcquireThresholdMs, setDbAcquireThresholdMs] = useState<number>(() =>
    readStoredThreshold('healops.threshold.dbAcquireMs', 10, 250, 50),
  )
  const [dbUsageThresholdMs, setDbUsageThresholdMs] = useState<number>(() =>
    readStoredThreshold('healops.threshold.dbUsageMs', 50, 1000, 200),
  )

  const maxConn = dbPoolMaxMap[activeDb.serviceId] ?? activeDb.connectionsMax ?? 10
  const activeConn = activeDb.connectionsActive ?? 0
  const idleConn = activeDb.connectionsIdle ?? 0
  const activeRatio = activeDb.connectionsActive !== null && maxConn > 0 ? activeConn / maxConn : null
  const idleRatio = activeDb.connectionsIdle !== null && maxConn > 0 ? idleConn / maxConn : null
  const activeThresholdRatio = dbActiveThresholdPct / 100
  const idleThresholdRatio = dbIdleThresholdPct / 100
  const poolOverall = worstTrafficTone([
    ratioToneWithThreshold(activeRatio, activeThresholdRatio),
    ratioToneWithThreshold(idleRatio, idleThresholdRatio),
  ])

  const pending = activeDb.connectionsPending
  const pendingTone: HealthTone = pending === null ? 'gray' : pending > dbPendingThreshold ? 'red' : 'green'
  const timeouts = activeDb.connectionsTimeouts
  const timeoutsTone: HealthTone = timeouts === null ? 'gray' : timeouts > dbTimeoutThreshold ? 'red' : 'green'
  const acquireMs = activeDb.acquireAvgMs
  const acquireTone: HealthTone = acquireMs === null ? 'gray' : acquireMs > dbAcquireThresholdMs ? 'red' : acquireMs > dbAcquireThresholdMs * 0.65 ? 'orange' : 'green'
  const usageMs = activeDb.usageAvgMs
  const usageTone: HealthTone = usageMs === null ? 'gray' : usageMs > dbUsageThresholdMs ? 'red' : usageMs > dbUsageThresholdMs * 0.65 ? 'orange' : 'green'

  const activeRingLabel = activeDbRing === 'active' ? 'Umbral Activas' : 'Umbral Inactivas'
  const activeRingPct = activeDbRing === 'active' ? dbActiveThresholdPct : dbIdleThresholdPct
  const comparedDbs = dbItems.filter(
    (db) => db.serviceId !== activeDb.serviceId && compareDbIds.includes(db.serviceId),
  )
  const isComparingDb = comparedDbs.length > 0
  const allComparedDbs = [activeDb, ...comparedDbs].map((db, idx) => ({
    db,
    color: idx === 0 ? 'var(--app-accent, #007AFF)' : COMPARE_COLORS[(idx - 1) % COMPARE_COLORS.length],
  }))

  const dbSeries = isComparingDb
    ? [
        {
          id: activeDb.serviceId,
          label: activeDb.name,
          color: 'var(--app-accent, #007AFF)',
          points: activeDb.latencyHistory ?? [],
        },
        ...comparedDbs.map((db, idx) => ({
          id: db.serviceId,
          label: db.name,
          color: COMPARE_COLORS[idx % COMPARE_COLORS.length],
          points: db.latencyHistory ?? [],
        })),
      ]
    : undefined

  return (
    <div key={`db-${activeDb.serviceId}`} className="section-fade-in">
      <section className="health-section" aria-label="Indicadores de base de datos">
        <div className="overview-expressive-strip">
          <article
            className="metric-card health-card health-tone-accent health-card-expressive health-card-resources-cluster"
            style={{ flexGrow: 1.35 }}
          >
            <div className="health-card-top">
              <span className="health-icon-badge" aria-hidden="true">
                <ServiceTechGlyph name={activeDb.engine} inheritColor />
              </span>
              <p>Pool de conexiones</p>
              {!isComparingDb && (
                <span
                  className={`expressive-status-dot tone-${poolOverall}`}
                  aria-label="Estado del pool"
                >
                  <i className="traffic-dot" aria-hidden="true" />
                </span>
              )}
            </div>
            {isComparingDb ? (
              <>
                <div className="mini-rings-row" style={{ gridTemplateColumns: 'repeat(2, minmax(0, 1fr))' }}>
                  <MultiRingCircle
                    label="Activas"
                    rings={allComparedDbs.map(({ db, color }) => {
                      const dMax = dbPoolMaxMap[db.serviceId] ?? db.connectionsMax ?? 10
                      const ratio = db.connectionsActive !== null && dMax > 0 ? db.connectionsActive / dMax : null
                      return {
                        id: db.serviceId,
                        name: db.name,
                        color,
                        ratio,
                        display: db.connectionsActive === null ? '—' : `${db.connectionsActive}/${dMax}`,
                      }
                    })}
                  />
                  <MultiRingCircle
                    label="Inactivas"
                    rings={allComparedDbs.map(({ db, color }) => {
                      const dMax = dbPoolMaxMap[db.serviceId] ?? db.connectionsMax ?? 10
                      const ratio = db.connectionsIdle !== null && dMax > 0 ? db.connectionsIdle / dMax : null
                      return {
                        id: db.serviceId,
                        name: db.name,
                        color,
                        ratio,
                        display: db.connectionsIdle === null ? '—' : String(db.connectionsIdle),
                      }
                    })}
                  />
                </div>
                <div className="kpi-compare-legend-mini">
                  {allComparedDbs.map(({ db, color }) => (
                    <span key={db.serviceId} className="kpi-compare-legend-chip">
                      <i className="compare-color-dot" style={{ background: color }} aria-hidden="true" />
                      <span>{db.name}</span>
                    </span>
                  ))}
                </div>
              </>
            ) : (
              <>
                <div className="mini-rings-row" style={{ gridTemplateColumns: 'repeat(2, minmax(0, 1fr))' }}>
                  <ResourceMiniCircle
                    label={`Activas (${activeDb.connectionsActive ?? '—'}/${maxConn})`}
                    ratio={activeRatio}
                    thresholdRatio={activeThresholdRatio}
                    selected={activeDbRing === 'active'}
                    onSelect={() => setActiveDbRing('active')}
                  />
                  <ResourceMiniCircle
                    label={`Inactivas (${activeDb.connectionsIdle ?? '—'})`}
                    ratio={idleRatio}
                    thresholdRatio={idleThresholdRatio}
                    selected={activeDbRing === 'idle'}
                    onSelect={() => setActiveDbRing('idle')}
                  />
                </div>
                <InlineThresholdSlider
                  ariaLabel={activeRingLabel}
                  prefix={activeRingLabel}
                  value={activeRingPct}
                  min={50}
                  max={95}
                  step={5}
                  formatValue={(v) => `${v}%`}
                  disabled={!isAdmin}
                  onPreview={(v) => {
                    if (activeDbRing === 'active') setDbActiveThresholdPct(v)
                    else setDbIdleThresholdPct(v)
                  }}
                  onCommit={(v) => {
                    if (activeDbRing === 'active') {
                      setDbActiveThresholdPct(v)
                      saveLocalThreshold('healops.threshold.dbActivePct', v)
                    } else {
                      setDbIdleThresholdPct(v)
                      saveLocalThreshold('healops.threshold.dbIdlePct', v)
                    }
                  }}
                />
              </>
            )}
          </article>

          <HealthMetric
            label="Cola de conexiones"
            value={pending}
            unit=""
            icon="clock"
            tone={pendingTone}
            compareItems={isComparingDb ? allComparedDbs.map(({ db, color }) => ({
              id: db.serviceId,
              label: db.name,
              color,
              numericValue: db.connectionsPending,
              valueText: db.connectionsPending === null ? '—' : String(db.connectionsPending),
            })) : undefined}
            thresholdControl={
              !isComparingDb ? (
                <InlineThresholdSlider
                  ariaLabel="Umbral de cola de conexiones"
                  comparator="≤"
                  value={dbPendingThreshold}
                  min={0}
                  max={10}
                  step={1}
                  formatValue={(v) => String(v)}
                  disabled={!isAdmin}
                  onPreview={setDbPendingThreshold}
                  onCommit={(v) => { setDbPendingThreshold(v); saveLocalThreshold('healops.threshold.dbPendingV2', v) }}
                />
              ) : undefined
            }
            compact
            weight={0.98}
          />

          <HealthMetric
            label="Tiempo agotado"
            value={timeouts}
            unit=""
            icon="exclamation"
            tone={timeoutsTone}
            compareItems={isComparingDb ? allComparedDbs.map(({ db, color }) => ({
              id: db.serviceId,
              label: db.name,
              color,
              numericValue: db.connectionsTimeouts,
              valueText: db.connectionsTimeouts === null ? '—' : String(db.connectionsTimeouts),
            })) : undefined}
            thresholdControl={
              !isComparingDb ? (
                <InlineThresholdSlider
                  ariaLabel="Umbral de conexiones con tiempo agotado"
                  comparator="≤"
                  value={dbTimeoutThreshold}
                  min={0}
                  max={10}
                  step={1}
                  formatValue={(v) => String(v)}
                  disabled={!isAdmin}
                  onPreview={setDbTimeoutThreshold}
                  onCommit={(v) => { setDbTimeoutThreshold(v); saveLocalThreshold('healops.threshold.dbTimeoutV2', v) }}
                />
              ) : undefined
            }
            compact
            weight={0.98}
          />

          <HealthMetric
            label="Adquisición"
            value={acquireMs}
            unit=" ms"
            icon="bolt"
            tone={acquireTone}
            compareItems={isComparingDb ? allComparedDbs.map(({ db, color }) => ({
              id: db.serviceId,
              label: db.name,
              color,
              numericValue: db.acquireAvgMs,
              valueText: db.acquireAvgMs === null ? '—' : `${db.acquireAvgMs.toFixed(1)} ms`,
            })) : undefined}
            thresholdControl={
              !isComparingDb ? (
                <InlineThresholdSlider
                  ariaLabel="Umbral de tiempo de adquisición"
                  value={dbAcquireThresholdMs}
                  min={10}
                  max={250}
                  step={10}
                  formatValue={(v) => `${v} ms`}
                  disabled={!isAdmin}
                  onPreview={setDbAcquireThresholdMs}
                  onCommit={(v) => { setDbAcquireThresholdMs(v); saveLocalThreshold('healops.threshold.dbAcquireMs', v) }}
                />
              ) : undefined
            }
            compact
            weight={1.05}
          />

          <HealthMetric
            label="Uso / Consulta"
            value={usageMs}
            unit=" ms"
            icon="waveform"
            tone={usageTone}
            compareItems={isComparingDb ? allComparedDbs.map(({ db, color }) => ({
              id: db.serviceId,
              label: db.name,
              color,
              numericValue: db.usageAvgMs,
              valueText: db.usageAvgMs === null ? '—' : `${db.usageAvgMs.toFixed(1)} ms`,
            })) : undefined}
            thresholdControl={
              !isComparingDb ? (
                <InlineThresholdSlider
                  ariaLabel="Umbral de duración de consulta"
                  value={dbUsageThresholdMs}
                  min={50}
                  max={1000}
                  step={50}
                  formatValue={(v) => `${v} ms`}
                  disabled={!isAdmin}
                  onPreview={setDbUsageThresholdMs}
                  onCommit={(v) => { setDbUsageThresholdMs(v); saveLocalThreshold('healops.threshold.dbUsageMs', v) }}
                />
              ) : undefined
            }
            compact
            weight={1.08}
          />
        </div>
      </section>

      <section className="health-section" aria-label="Tendencias de base de datos">
        <div className="chart-grid chart-grid-2 overview-expressive-charts">
          {isComparingDb ? (
            <article className="chart-card db-chart-card">
              <div className="db-chart-head">
                <h3>Distribución del pool</h3>
                <button type="button" className="compare-clear-btn" onClick={onClearCompareDb}>
                  Limpiar
                </button>
              </div>
              <div className="compare-donuts-grid">
                {[activeDb, ...comparedDbs].map((db, idx) => {
                  const dMax = dbPoolMaxMap[db.serviceId] ?? db.connectionsMax ?? 10
                  const dAct = db.connectionsActive ?? 0
                  const dIdle = db.connectionsIdle ?? 0
                  const dOpen = Math.min(dMax, dAct + dIdle)
                  const r = 36
                  const circ = 2 * Math.PI * r
                  const openArc = dMax > 0 ? (dOpen / dMax) * circ : 0
                  const seriesColor = idx === 0 ? 'var(--app-accent, #007AFF)' : COMPARE_COLORS[(idx - 1) % COMPARE_COLORS.length]
                  return (
                    <div key={db.serviceId} className="compare-donut-item">
                      <div className="db-donut-wrap" style={{ width: '5.5rem', height: '5.5rem' }}>
                        <svg viewBox="0 0 96 96" className="db-donut-svg" aria-hidden="true">
                          <circle cx="48" cy="48" r={r} className="db-donut-free" strokeWidth="10" />
                          <circle
                            cx="48"
                            cy="48"
                            r={r}
                            fill="none"
                            stroke={seriesColor}
                            strokeWidth="10"
                            strokeLinecap="round"
                            strokeDasharray={`${openArc} ${circ}`}
                          />
                        </svg>
                        <div className="db-donut-center">
                          <strong style={{ fontSize: '0.88rem' }}>{dOpen}/{dMax}</strong>
                        </div>
                      </div>
                      <span className="compare-donut-title">
                        <i className="compare-color-dot" style={{ background: seriesColor }} aria-hidden="true" />
                        <span>{db.name}</span>
                      </span>
                      <span className="compare-donut-sub">Act {dAct} · Inact {dIdle}</span>
                    </div>
                  )
                })}
              </div>
            </article>
          ) : (() => {
            const freeConn = Math.max(0, maxConn - activeConn - idleConn)
            const donutRadius = 46
            const donutCirc = 2 * Math.PI * donutRadius
            const activeArc = maxConn > 0 ? (activeConn / maxConn) * donutCirc : 0
            const idleArc = maxConn > 0 ? (idleConn / maxConn) * donutCirc : 0
            const freeArc = Math.max(0, donutCirc - activeArc - idleArc)
            return (
              <article className="chart-card db-chart-card">
                <div className="db-chart-head">
                  <h3>Distribución del pool</h3>
                  <div className="db-pool-stepper" aria-label="Configurar capacidad máxima del pool">
                    <span>Capacidad</span>
                    {isAdmin ? (
                      <div className="db-stepper-group">
                        <button
                          type="button"
                          className="db-stepper-btn"
                          aria-label="Reducir capacidad máxima"
                          disabled={maxConn <= 5}
                          onClick={() => onUpdateDbPoolMax(activeDb.serviceId, activeDb.name, maxConn - 5)}
                        >
                          −
                        </button>
                        <strong>{maxConn}</strong>
                        <button
                          type="button"
                          className="db-stepper-btn"
                          aria-label="Aumentar capacidad máxima"
                          disabled={maxConn >= 50}
                          onClick={() => onUpdateDbPoolMax(activeDb.serviceId, activeDb.name, maxConn + 5)}
                        >
                          +
                        </button>
                      </div>
                    ) : (
                      <strong>{maxConn}</strong>
                    )}
                  </div>
                </div>
                <div className="db-donut-layout">
                  <div className="db-donut-wrap">
                    <svg viewBox="0 0 120 120" className="db-donut-svg" aria-hidden="true">
                      <circle cx="60" cy="60" r={donutRadius} className="db-donut-free" strokeDasharray={`${freeArc} ${donutCirc}`} strokeDashoffset={0} />
                      <circle cx="60" cy="60" r={donutRadius} className="db-donut-idle" strokeDasharray={`${idleArc} ${donutCirc}`} strokeDashoffset={-freeArc} />
                      <circle cx="60" cy="60" r={donutRadius} className="db-donut-active" strokeDasharray={`${activeArc} ${donutCirc}`} strokeDashoffset={-(freeArc + idleArc)} />
                    </svg>
                    <div className="db-donut-center">
                      <strong>{activeConn + idleConn}/{maxConn}</strong>
                      <span>abiertas</span>
                    </div>
                  </div>
                  <ul className="db-donut-legend">
                    <li>
                      <i className="db-legend-dot is-active" aria-hidden="true" />
                      <span>Activas en consulta</span>
                      <strong>{activeConn}</strong>
                    </li>
                    <li>
                      <i className="db-legend-dot is-idle" aria-hidden="true" />
                      <span>Inactivas listas</span>
                      <strong>{idleConn}</strong>
                    </li>
                    <li>
                      <i className="db-legend-dot is-free" aria-hidden="true" />
                      <span>Disponibles</span>
                      <strong>{freeConn}</strong>
                    </li>
                  </ul>
                </div>
              </article>
            )
          })()}

          <MetricChart
            title="Latencia de consulta"
            points={activeDb.latencyHistory ?? []}
            series={dbSeries}
            suffix=" ms"
            range={chartRange}
            hideRangeSelector
          />
        </div>
      </section>
    </div>
  )
}
