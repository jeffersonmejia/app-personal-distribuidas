import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { executeServiceAction, getApplication, getDatabaseMetrics, getObservabilityHistory, getOverview, getServicesHistory, getServicesRuntimeInfo, getTopology, loadCsrfToken, probeService, updateApplication } from '../../shared/api/client'
import type { DatabaseMetricsItem, MetricPoint, MetricTimeRange, ObservabilityHistoryResponse, RuleThresholds, ServiceHistoryItem, ServiceLifecycleAction, ServiceNode, ServiceRuntimeInfo, SupervisedApplicationDetail } from '../../shared/api/contracts'
import { useResource } from '../../shared/api/useResource'
import { IosSelect } from '../../shared/ui/IosSelect'
import { MetricChart } from '../../shared/ui/MetricChart'
import { ResourceMessage } from '../../shared/ui/ResourceMessage'
import { SfIcon, type SfIconName } from '../../shared/ui/SfIcon'
import { OverviewSectionSkeleton, OverviewSkeleton } from '../../shared/ui/Skeleton'
import { useActiveApplication } from '../applications/ActiveApplicationContext'
import { isAdminOrDev, useAuth } from '../auth/AuthContext'
import { useLiveEvents } from '../events/LiveEventsContext'

type HealthTone = 'accent' | 'blue' | 'red' | 'indigo' | 'cyan' | 'purple' | 'orange' | 'green' | 'teal' | 'pink' | 'gray'
type OverviewScope = 'app' | 'service' | 'database'

const INTERNAL_CONTROL_PLANE_IDS = new Set(['aiops-app', 'aiops-postgres', 'aiops_db', 'prometheus'])

function getSupervisedMicroservices(nodes: ServiceNode[]): ServiceNode[] {
  return nodes.filter((n) => !INTERNAL_CONTROL_PLANE_IDS.has(n.id) && n.kind !== 'DATABASE')
}

function healthTrafficMeta(tone: HealthTone): { toneClass: 'green' | 'amber' | 'red' | 'gray'; label: string } | null {
  switch (tone) {
    case 'green':
      return { toneClass: 'green', label: 'Normal' }
    case 'orange':
      return { toneClass: 'amber', label: 'Alerta' }
    case 'red':
      return { toneClass: 'red', label: 'Crítico' }
    case 'gray':
      return { toneClass: 'gray', label: 'Sin señal' }
    default:
      return null
  }
}

function CompareStatChips({
  items,
  showLabels = false,
}: {
  items: Array<{ id: string; label: string; color: string; valueText: string }>
  showLabels?: boolean
}) {
  return (
    <div className="kpi-compare-stats">
      {items.map((item) => (
        <span
          key={item.id}
          className="kpi-compare-stat"
          title={`${item.label}: ${item.valueText}`}
        >
          <i className="compare-color-dot" style={{ background: item.color }} aria-hidden="true" />
          {showLabels && <span className="kpi-compare-stat-name">{item.label}</span>}
          <strong>{item.valueText}</strong>
        </span>
      ))}
    </div>
  )
}

function CompareMiniBars({
  items,
}: {
  items: Array<{ id: string; label: string; color: string; numericValue: number | null; valueText: string }>
}) {
  const positiveSum = items.reduce((acc, i) => acc + Math.max(0, i.numericValue ?? 0), 0)
  return (
    <div className="kpi-compare-stacked-bar" aria-hidden="true">
      {items.map((item) => {
        const val = Math.max(0, item.numericValue ?? 0)
        const pct = positiveSum > 0
          ? Math.max(val > 0 ? 10 : 6, (val / positiveSum) * 100)
          : 100 / Math.max(1, items.length)
        return (
          <span
            key={item.id}
            className="kpi-compare-stacked-seg"
            title={`${item.label}: ${item.valueText}`}
            style={{
              flexGrow: pct,
              background: item.color,
              opacity: item.numericValue === null ? 0.3 : val <= 0 ? 0.45 : 1,
            }}
          />
        )
      })}
    </div>
  )
}

function MultiRingCircle({
  label,
  rings,
  centerText,
}: {
  label: string
  rings: Array<{ id: string; name: string; color: string; ratio: number | null; display: string }>
  centerText?: string
}) {
  const radius = 21
  const circ = 2 * Math.PI * radius
  const rawPcts = rings.map((r) => (r.ratio === null ? 0 : Math.min(100, Math.max(0, r.ratio * 100))))
  const visualPcts = rawPcts.map((p) => (p > 0 ? Math.max(3.5, p) : 0))
  const visualSum = visualPcts.reduce((a, b) => a + b, 0)
  const scale = visualSum > 100 ? 100 / visualSum : 1
  const segments = rings.reduce<Array<{ id: string; color: string; len: number; offset: number }>>((acc, ring, idx) => {
    const pct = visualPcts[idx] * scale
    const len = (pct / 100) * circ
    const prev = acc[acc.length - 1]
    const offset = prev ? prev.offset + prev.len : 0
    if (len > 0) {
      acc.push({ id: ring.id, color: ring.color, len, offset })
    }
    return acc
  }, [])
  const rawSum = rawPcts.reduce((a, b) => a + b, 0)
  const hasAny = rings.some((r) => r.ratio !== null)
  const fallbackCenter = !hasAny
    ? '—'
    : rawSum >= 10
      ? `${Math.round(rawSum)}%`
      : `${rawSum.toFixed(1)}%`
  const tooltip = rings.map((r) => `${r.name}: ${r.display}`).join(' · ')
  return (
    <div className="mini-ring-item is-compare" title={`${label} — ${tooltip}`}>
      <div className="mini-ring-wrap">
        <svg viewBox="0 0 52 52" className="mini-ring-svg" aria-hidden="true">
          <circle cx="26" cy="26" r={radius} className="mini-ring-track" />
          {segments.map((seg) => (
            <circle
              key={seg.id}
              cx="26"
              cy="26"
              r={radius}
              fill="none"
              stroke={seg.color}
              strokeWidth="4.6"
              strokeLinecap="butt"
              style={{ transition: 'stroke-dasharray 320ms ease, stroke-dashoffset 320ms ease' }}
              strokeDasharray={`${seg.len} ${circ}`}
              strokeDashoffset={-seg.offset}
            />
          ))}
        </svg>
        <span className="mini-ring-value">{centerText ?? fallbackCenter}</span>
      </div>
      <span className="mini-ring-label">{label}</span>
    </div>
  )
}

function HealthMetric({
  label,
  value,
  unit,
  icon,
  tone,
  unavailableText,
  thresholdLabel,
  thresholdControl,
  visual,
  compareItems,
  compareShowLabels = false,
  compact = false,
  weight,
}: {
  label: string
  value: number | null
  unit: string
  icon: SfIconName
  tone: HealthTone
  unavailableText?: string
  thresholdLabel?: string
  thresholdControl?: ReactNode
  visual?: ReactNode
  compareItems?: Array<{ id: string; label: string; color: string; numericValue: number | null; valueText: string }>
  compareShowLabels?: boolean
  compact?: boolean
  weight?: number
}) {
  const traffic = value === null && !unavailableText
    ? { toneClass: 'gray' as const, label: 'Sin señal' }
    : healthTrafficMeta(tone)
  return (
    <article
      className={`metric-card health-card health-tone-accent${compact ? ' health-card-expressive' : ''}`}
      style={weight ? { flexGrow: weight } : undefined}
      title={thresholdLabel ? `${label} (${thresholdLabel})` : undefined}
    >
      <div className="health-card-top">
        <span className="health-icon-badge" aria-hidden="true">
          <SfIcon name={icon} size={15} />
        </span>
        <p>{label}</p>
        {!compareItems && traffic && (
          compact ? (
            <span
              className={`expressive-status-dot tone-${traffic.toneClass}`}
              title={thresholdLabel ? `${traffic.label} — ${thresholdLabel}` : traffic.label}
              aria-label={traffic.label}
            >
              <i className="traffic-dot" aria-hidden="true" />
            </span>
          ) : (
            <span className={`status-traffic-pill service-node-pill tone-${traffic.toneClass}`}>
              <i className="traffic-dot" aria-hidden="true" />
              <span>{traffic.label}</span>
            </span>
          )
        )}
      </div>
      {compareItems ? (
        <>
          <CompareStatChips items={compareItems} showLabels={compareShowLabels} />
          {visual ?? <CompareMiniBars items={compareItems} />}
        </>
      ) : (
        <>
          <strong className="health-value">
            {unavailableText ? (
              <span className="health-unavailable">{unavailableText}</span>
            ) : value === null ? (
              <span className="health-unavailable">Sin dato</span>
            ) : (
              <>
                <span>{value.toLocaleString(undefined, { maximumFractionDigits: 2 })}</span>
                {unit && <span className="health-unit">{unit.trim()}</span>}
              </>
            )}
          </strong>
          {visual}
          {thresholdControl ?? (thresholdLabel && (
            <span className="health-threshold-hint">{thresholdLabel}</span>
          ))}
        </>
      )}
    </article>
  )
}

function InlineThresholdSlider({
  ariaLabel,
  prefix = 'Umbral',
  comparator = '<',
  value,
  min,
  max,
  step,
  formatValue,
  disabled,
  onPreview,
  onCommit,
}: {
  ariaLabel: string
  prefix?: string
  comparator?: string
  value: number
  min: number
  max: number
  step: number
  formatValue: (v: number) => string
  disabled?: boolean
  onPreview: (next: number) => void
  onCommit: (next: number) => void
}) {
  const clamped = Math.min(max, Math.max(min, value))
  const fillPct = max > min ? ((clamped - min) / (max - min)) * 100 : 0

  if (disabled) {
    return <span className="health-threshold-hint">{prefix} {comparator} {formatValue(value)}</span>
  }

  return (
    <div className="health-threshold-slider-wrap">
      <div className="health-threshold-slider-head">
        <span>{prefix}</span>
        <strong>{comparator} {formatValue(value)}</strong>
      </div>
      <div className="health-threshold-track-shell">
        <div className="health-threshold-track-fill" style={{ width: `${fillPct}%` }} aria-hidden="true" />
        <input
          type="range"
          className="health-threshold-range"
          aria-label={ariaLabel}
          min={min}
          max={max}
          step={step}
          value={clamped}
          onChange={(event) => onPreview(Number(event.target.value))}
          onPointerUp={(event) => onCommit(Number(event.currentTarget.value))}
          onKeyUp={(event) => onCommit(Number(event.currentTarget.value))}
        />
      </div>
    </div>
  )
}

type TrafficTone = 'green' | 'amber' | 'red' | 'gray'

function worstTrafficTone(tones: TrafficTone[]): TrafficTone {
  if (tones.includes('red')) return 'red'
  if (tones.includes('amber')) return 'amber'
  if (tones.includes('green')) return 'green'
  return 'gray'
}

function ratioToneWithThreshold(ratio: number | null, thresholdRatio: number): TrafficTone {
  if (ratio === null) return 'gray'
  if (ratio >= thresholdRatio) return 'red'
  if (ratio >= Math.max(0.1, thresholdRatio - 0.15)) return 'amber'
  return 'green'
}

function ResourceMiniCircle({
  label,
  ratio,
  thresholdRatio,
  selected,
  onSelect,
}: {
  label: string
  ratio: number | null
  thresholdRatio: number
  selected: boolean
  onSelect: () => void
}) {
  const pct = ratio === null ? null : Math.min(100, Math.max(0, ratio * 100))
  const tone = ratioToneWithThreshold(ratio, thresholdRatio)
  const radius = 21
  const circumference = 2 * Math.PI * radius
  const dashOffset = pct === null ? circumference : circumference - (pct / 100) * circumference
  const display = pct === null ? '—' : pct >= 10 ? `${Math.round(pct)}%` : `${pct.toFixed(1)}%`
  const thresholdPct = Math.round(thresholdRatio * 100)
  return (
    <button
      type="button"
      className={`mini-ring-item${selected ? ' is-selected' : ''}`}
      aria-pressed={selected}
      title={`${label}: ${pct === null ? 'Sin dato' : `${pct.toFixed(1)}%`} (Umbral < ${thresholdPct}%)`}
      onClick={onSelect}
    >
      <div className="mini-ring-wrap">
        <svg viewBox="0 0 52 52" className="mini-ring-svg" aria-hidden="true">
          <circle cx="26" cy="26" r={radius} className="mini-ring-track" />
          <circle
            cx="26"
            cy="26"
            r={radius}
            className={`mini-ring-fill tone-${tone}`}
            strokeDasharray={circumference}
            strokeDashoffset={dashOffset}
          />
        </svg>
        <span className="mini-ring-value">{display}</span>
      </div>
      <span className="mini-ring-label">{label}</span>
    </button>
  )
}

type ResourceKey = 'cpu' | 'ram' | 'storage'

function ResourcesClusterCard({
  cpuRatio,
  ramRatio,
  storageRatio,
  cpuThresholdRatio,
  ramThresholdRatio,
  storageThresholdRatio,
  activeResource,
  onSelectResource,
  thresholdControl,
}: {
  cpuRatio: number | null
  ramRatio: number | null
  storageRatio: number | null
  cpuThresholdRatio: number
  ramThresholdRatio: number
  storageThresholdRatio: number
  activeResource: ResourceKey
  onSelectResource: (key: ResourceKey) => void
  thresholdControl: ReactNode
}) {
  const overall = worstTrafficTone([
    ratioToneWithThreshold(cpuRatio, cpuThresholdRatio),
    ratioToneWithThreshold(ramRatio, ramThresholdRatio),
    ratioToneWithThreshold(storageRatio, storageThresholdRatio),
  ])
  const overallLabel = overall === 'red' ? 'Crítico' : overall === 'amber' ? 'Alerta' : overall === 'green' ? 'Normal' : 'Sin señal'
  return (
    <article
      className="metric-card health-card health-tone-accent health-card-expressive health-card-resources-cluster"
      style={{ flexGrow: 1.55 }}
    >
      <div className="health-card-top">
        <span className="health-icon-badge" aria-hidden="true">
          <SfIcon name="cpu" size={15} />
        </span>
        <p>Recursos</p>
        <span
          className={`expressive-status-dot tone-${overall}`}
          title={overallLabel}
          aria-label={overallLabel}
        >
          <i className="traffic-dot" aria-hidden="true" />
        </span>
      </div>
      <div className="mini-rings-row">
        <ResourceMiniCircle
          label="CPU"
          ratio={cpuRatio}
          thresholdRatio={cpuThresholdRatio}
          selected={activeResource === 'cpu'}
          onSelect={() => onSelectResource('cpu')}
        />
        <ResourceMiniCircle
          label="RAM"
          ratio={ramRatio}
          thresholdRatio={ramThresholdRatio}
          selected={activeResource === 'ram'}
          onSelect={() => onSelectResource('ram')}
        />
        <ResourceMiniCircle
          label="Almacenamiento"
          ratio={storageRatio}
          thresholdRatio={storageThresholdRatio}
          selected={activeResource === 'storage'}
          onSelect={() => onSelectResource('storage')}
        />
      </div>
      {thresholdControl}
    </article>
  )
}

function LatencyMiniSpark({
  points,
  currentMs,
  thresholdMs,
  tone,
  compareSeries,
}: {
  points: MetricPoint[]
  currentMs: number | null
  thresholdMs: number
  tone: TrafficTone
  compareSeries?: Array<{ id: string; color: string; points: MetricPoint[] }>
}) {
  const w = 120
  const h = 28
  const padY = 4

  if (compareSeries && compareSeries.length > 0) {
    const sliced = compareSeries.map((s) => ({
      ...s,
      vals: s.points.slice(-16).map((p) => p.value),
    }))
    const allVals = sliced.flatMap((s) => s.vals)
    if (allVals.length < 2) {
      return (
        <div className="mini-gauge-bar" aria-hidden="true">
          <div className="mini-gauge-fill tone-gray" style={{ width: '8%' }} />
        </div>
      )
    }
    const maxVal = Math.max(50, ...allVals) * 1.08
    const toY = (v: number) => h - padY - ((Math.max(0, v) / maxVal) * (h - padY * 2))
    return (
      <svg viewBox={`0 0 ${w} ${h}`} className="mini-spark-svg" preserveAspectRatio="none" aria-hidden="true">
        {sliced.map((s) => {
          if (s.vals.length < 2) return null
          const coords = s.vals.map((v, i) => ({
            x: (i / (s.vals.length - 1)) * w,
            y: toY(v),
          }))
          const line = coords.map((c, i) => `${i === 0 ? 'M' : 'L'}${c.x.toFixed(1)},${c.y.toFixed(1)}`).join(' ')
          const last = coords[coords.length - 1]
          return (
            <g key={s.id}>
              <path d={line} fill="none" stroke={s.color} strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" />
              <circle cx={last.x} cy={last.y} r="2.3" fill={s.color} />
            </g>
          )
        })}
      </svg>
    )
  }

  const recent = points.slice(-16).map((p) => p.value)
  const threshold = Math.max(50, thresholdMs)
  if (recent.length < 2) {
    const pct = currentMs === null ? 0 : Math.min(100, Math.max(4, (currentMs / threshold) * 100))
    return (
      <div className="mini-gauge-bar" aria-hidden="true">
        <div className={`mini-gauge-fill tone-${tone}`} style={{ width: `${pct}%` }} />
      </div>
    )
  }
  const maxVal = Math.max(threshold * 1.1, ...recent)
  const toY = (v: number) => h - padY - ((Math.max(0, v) / maxVal) * (h - padY * 2))
  const coords = recent.map((v, i) => ({
    x: (i / (recent.length - 1)) * w,
    y: toY(v),
  }))
  const line = coords.map((c, i) => `${i === 0 ? 'M' : 'L'}${c.x.toFixed(1)},${c.y.toFixed(1)}`).join(' ')
  const area = `${line} L${w},${h} L0,${h} Z`
  const threshY = toY(threshold)
  const last = coords[coords.length - 1]
  return (
    <svg viewBox={`0 0 ${w} ${h}`} className="mini-spark-svg" preserveAspectRatio="none" aria-hidden="true">
      <line x1="0" y1={threshY} x2={w} y2={threshY} className="mini-spark-threshold" />
      <path d={area} className={`mini-spark-area tone-${tone}`} />
      <path d={line} className={`mini-spark-line tone-${tone}`} />
      <circle cx={last.x} cy={last.y} r="2.6" className={`mini-spark-dot tone-${tone}`} />
    </svg>
  )
}

function ErrorMiniBars({
  points,
  currentPct,
  thresholdPct,
  tone,
  compareBars,
}: {
  points: MetricPoint[]
  currentPct: number | null
  thresholdPct: number
  tone: TrafficTone
  compareBars?: Array<{ id: string; color: string; pct: number | null }>
}) {
  if (compareBars && compareBars.length > 0) {
    const scaleMax = Math.max(1.5, thresholdPct * 1.5, ...compareBars.map((b) => b.pct ?? 0))
    const slotsPerSeries = Math.max(2, Math.floor(12 / compareBars.length))
    return (
      <div className="mini-bars-strip" aria-hidden="true">
        {compareBars.flatMap((b) =>
          Array.from({ length: slotsPerSeries }, (_, idx) => {
            const val = b.pct ?? 0
            const heightPct = val <= 0 ? 18 : Math.min(100, Math.max(28, (val / scaleMax) * 100))
            return (
              <span
                key={`${b.id}-${idx}`}
                className="mini-bar-slot"
                style={{
                  height: `${heightPct}%`,
                  background: b.color,
                  opacity: b.pct === null ? 0.28 : val <= 0 ? 0.55 : 0.95,
                }}
              />
            )
          }),
        )}
      </div>
    )
  }

  const slots = 12
  const recent = points.slice(-slots).map((p) => Math.max(0, p.value * 100))
  const values = recent.length >= 4
    ? Array.from({ length: slots }, (_, idx) => {
        const offset = slots - recent.length
        return idx < offset ? 0 : recent[idx - offset]
      })
    : Array.from({ length: slots }, () => currentPct ?? 0)
  const scaleMax = Math.max(1.5, thresholdPct * 1.5)

  return (
    <div className="mini-bars-strip" aria-hidden="true">
      {values.map((val, idx) => {
        const barTone: TrafficTone = val >= thresholdPct ? 'red' : val >= thresholdPct * 0.5 ? 'amber' : tone
        const heightPct = val <= 0 ? 18 : Math.min(100, Math.max(24, (val / scaleMax) * 100))
        return (
          <span
            key={idx}
            className={`mini-bar-slot tone-${barTone}${val <= 0 ? ' is-idle' : ''}`}
            style={{ height: `${heightPct}%` }}
          />
        )
      })}
    </div>
  )
}

function ServiceTechGlyph({ name, inheritColor = false }: { name: string; inheritColor?: boolean }) {
  const lower = name.toLowerCase()
  const baseProps = {
    width: 14,
    height: 14,
    viewBox: '0 0 24 24',
    'aria-hidden': true as const,
  }
  if (lower.includes('java')) {
    return (
      <svg {...baseProps} style={{ color: '#EA580C' }} fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
        <path d="M17 8h1.5a2.5 2.5 0 0 1 0 5H17" />
        <path d="M5 8h12v5a5 5 0 0 1-5 5h-2a5 5 0 0 1-5-5V8Z" />
        <path d="M8.5 3.5c0 1.2 1 1.8 1 2.8M12.5 3.5c0 1.2 1 1.8 1 2.8" />
        <path d="M4 21h14" />
      </svg>
    )
  }
  if (lower.includes('spring')) {
    return (
      <svg {...baseProps} style={{ color: '#6DB33F' }} fill="currentColor">
        <path d="M20.2 3.8c-5.9-.6-11.5 2.2-14.2 7.2-1.8 3.3-1.7 6.8-.4 9.1l1.7-1.7c2.9.8 6.4-.2 9-2.8 3.2-3.2 4.6-7.8 3.9-11.8Zm-4.9 9.7c-2 2-4.8 2.8-7.2 2.4 2.3-2.1 5.1-4.2 8.4-5.7-3.4.9-6.6 2.7-9.1 4.9-.5-1.7-.2-3.8 1-5.6 2-3 5.8-4.7 9.9-4.5.3 3.2-.8 6.5-3 8.5Z" />
      </svg>
    )
  }
  if (lower.includes('quarkus')) {
    return (
      <svg {...baseProps} style={{ color: '#4695EB' }} fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <polygon points="12 2.5 20.5 7.5 20.5 16.5 12 21.5 3.5 16.5 3.5 7.5" />
        <path d="M8.5 9.5 12 12l3.5-2.5M12 12v5" />
      </svg>
    )
  }
  if (lower.includes('postgres')) {
    return (
      <svg {...baseProps} style={inheritColor ? undefined : { color: '#4169E1' }} fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
        <ellipse cx="12" cy="5.5" rx="7.5" ry="3" />
        <path d="M4.5 5.5v13c0 1.66 3.36 3 7.5 3s7.5-1.34 7.5-3v-13" />
        <path d="M4.5 12c0 1.66 3.36 3 7.5 3s7.5-1.34 7.5-3" />
      </svg>
    )
  }
  return <SfIcon name="server" size={13} />
}

function readStoredThreshold(key: string, min: number, max: number, fallback: number): number {
  try {
    const raw = window.localStorage.getItem(key)
    if (raw === null || raw.trim() === '') return fallback
    const parsed = Number(raw)
    return Number.isFinite(parsed) && parsed >= min && parsed <= max ? parsed : fallback
  } catch {
    return fallback
  }
}

function statusDotInfo(state: string | undefined): { tone: 'green' | 'amber' | 'red' | 'gray'; label: string } {
  if (state === 'UP') return { tone: 'green', label: 'Saludable' }
  if (state === 'DEGRADED') return { tone: 'amber', label: 'Degradado' }
  if (state === 'DOWN') return { tone: 'red', label: 'Caído' }
  return { tone: 'gray', label: 'Sin señal' }
}

const COMPARE_COLORS = ['#0A84FF', '#34C759', '#FF9F0A', '#AF52DE'] as const

function ComparePicker({
  ariaLabel,
  options,
  selectedIds,
  onToggle,
}: {
  ariaLabel: string
  options: Array<{ id: string; label: string }>
  selectedIds: string[]
  onToggle: (id: string) => void
}) {
  const [open, setOpen] = useState(false)
  const wrapRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false) }
    const onDown = (e: PointerEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) setOpen(false)
    }
    document.addEventListener('keydown', onKey)
    document.addEventListener('pointerdown', onDown)
    return () => {
      document.removeEventListener('keydown', onKey)
      document.removeEventListener('pointerdown', onDown)
    }
  }, [open])

  if (options.length === 0) return null

  return (
    <div className="compare-picker-wrap" ref={wrapRef}>
      <button
        type="button"
        className={`compare-trigger-btn${selectedIds.length > 0 ? ' is-active' : ''}`}
        aria-expanded={open}
        aria-label={ariaLabel}
        onClick={() => setOpen((v) => !v)}
      >
        <SfIcon name="plus" size={12} />
        <span>{selectedIds.length > 0 ? `Comparar (${selectedIds.length})` : 'Comparar'}</span>
        {selectedIds.length > 0 && (
          <span className="compare-dots-preview" aria-hidden="true">
            {selectedIds.map((id, i) => (
              <i key={id} style={{ background: COMPARE_COLORS[i % COMPARE_COLORS.length] }} />
            ))}
          </span>
        )}
      </button>

      {open && (
        <div className="ios-app-menu compare-menu" role="listbox" aria-multiselectable="true" aria-label={ariaLabel}>
          <div className="ios-app-menu-list">
            {options.map((opt, idx) => {
              const checked = selectedIds.includes(opt.id)
              const dotColor = COMPARE_COLORS[idx % COMPARE_COLORS.length]
              return (
                <button
                  key={opt.id}
                  type="button"
                  role="option"
                  aria-selected={checked}
                  className={`ios-app-menu-item${checked ? ' is-selected' : ''}`}
                  onClick={() => onToggle(opt.id)}
                >
                  <span className="ios-app-menu-check" aria-hidden="true">
                    {checked && <SfIcon name="checkmark" size={14} />}
                  </span>
                  <span className="compare-color-dot" style={{ background: dotColor }} aria-hidden="true" />
                  <span className="ios-app-menu-copy">
                    <strong>{opt.label}</strong>
                  </span>
                </button>
              )
            })}
          </div>
        </div>
      )}
    </div>
  )
}

const SECTION_SKELETON_MS = 220
const OVERVIEW_TIME_RANGES: readonly MetricTimeRange[] = ['15m', '1h', '24h', '7d', '30d']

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
  const [activeDbRing, setActiveDbRing] = useState<'active' | 'idle'>('active')
  const [dbActiveThresholdPct, setDbActiveThresholdPct] = useState<number>(() => readStoredThreshold('healops.threshold.dbActivePct', 50, 95, 80))
  const [dbIdleThresholdPct, setDbIdleThresholdPct] = useState<number>(() => readStoredThreshold('healops.threshold.dbIdlePct', 50, 95, 80))
  const [dbPendingThreshold, setDbPendingThreshold] = useState<number>(() => readStoredThreshold('healops.threshold.dbPendingV2', 0, 10, 2))
  const [dbTimeoutThreshold, setDbTimeoutThreshold] = useState<number>(() => readStoredThreshold('healops.threshold.dbTimeoutV2', 0, 10, 1))
  const [dbAcquireThresholdMs, setDbAcquireThresholdMs] = useState<number>(() => readStoredThreshold('healops.threshold.dbAcquireMs', 10, 250, 50))
  const [dbUsageThresholdMs, setDbUsageThresholdMs] = useState<number>(() => readStoredThreshold('healops.threshold.dbUsageMs', 50, 1000, 200))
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
  const [activeResource, setActiveResource] = useState<ResourceKey>('cpu')
  const [storageThresholdPct, setStorageThresholdPct] = useState<number>(() => readStoredThreshold('healops.threshold.storagePct', 50, 95, 85))
  const commitStorageThreshold = useCallback((next: number) => {
    setStorageThresholdPct(next)
    try {
      window.localStorage.setItem('healops.threshold.storagePct', String(next))
    } catch { /* ignore */ }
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
  const [incidentThreshold, setIncidentThreshold] = useState<number>(() => readStoredThreshold('healops.threshold.incidents24h', 0, 10, 0))
  const [rpsThreshold, setRpsThreshold] = useState<number>(() => readStoredThreshold('healops.threshold.rpsMin', 0, 10, 0.5))

  const commitIncidentThreshold = useCallback((next: number) => {
    setIncidentThreshold(next)
    try {
      window.localStorage.setItem('healops.threshold.incidents24h', String(next))
    } catch { /* ignore */ }
  }, [])

  const commitRpsThreshold = useCallback((next: number) => {
    setRpsThreshold(next)
    try {
      window.localStorage.setItem('healops.threshold.rpsMin', String(next))
    } catch { /* ignore */ }
  }, [])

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

  const saveLocalThreshold = (key: string, val: number) => {
    try { window.localStorage.setItem(key, String(val)) } catch { /* ignore */ }
  }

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

            const rps = isServiceScope ? activeService.requestsPerSecond : overview.requestsPerSecond
            const errRate = isServiceScope ? activeService.http5xxRate : overview.http5xxRate
            const errPct = errRate === null ? null : errRate * 100
            const p95 = isServiceScope ? activeService.httpP95Milliseconds : overview.httpP95Milliseconds
            const cpuRatio = isServiceScope ? activeService.processCpuUsageRatio : overview.processCpuUsageRatio
            const appMemRatio = isServiceScope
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

            return (
              <>
                <div className="overview-toolbar">
                  <div className="overview-scope-row">
                    <div className="ios-segmented-control" role="tablist" aria-label="Alcance de telemetría">
                      <button
                        type="button"
                        role="tab"
                        aria-selected={scope === 'app'}
                        className={`ios-segment${scope === 'app' ? ' is-active' : ''}`}
                        onClick={() => selectScope('app')}
                      >
                        App
                      </button>
                      <button
                        type="button"
                        role="tab"
                        aria-selected={scope === 'service'}
                        className={`ios-segment${scope === 'service' ? ' is-active' : ''}`}
                        onClick={() => selectScope('service')}
                      >
                        Servicios
                      </button>
                      <button
                        type="button"
                        role="tab"
                        aria-selected={scope === 'database'}
                        className={`ios-segment${scope === 'database' ? ' is-active' : ''}`}
                        onClick={() => selectScope('database')}
                      >
                        Base de datos
                      </button>
                    </div>

                    {scope === 'service' && supervisedServices.length > 0 && (
                      <>
                        <IosSelect
                          ariaLabel="Seleccionar servicio"
                          value={activeService?.id ?? ''}
                          options={supervisedServices.map((svc) => {
                            const dot = statusDotInfo(svc.state)
                            return {
                              value: svc.id,
                              label: svc.name,
                              leading: (
                                <span
                                  className={`traffic-dot tone-${dot.tone}`}
                                  title={dot.label}
                                  aria-label={dot.label}
                                />
                              ),
                            }
                          })}
                          onChange={(nextId) => setSelectedServiceId(nextId)}
                        />
                        {activeService && (
                          <ComparePicker
                            ariaLabel="Comparar con otros servicios"
                            options={supervisedServices
                              .filter((svc) => svc.id !== activeService.id)
                              .map((svc) => ({ id: svc.id, label: svc.name }))}
                            selectedIds={compareServiceIds.filter((id) => id !== activeService.id)}
                            onToggle={(id) => {
                              setCompareServiceIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]))
                            }}
                          />
                        )}
                      </>
                    )}

                    {scope === 'database' && dbItems.length > 0 && (
                      <>
                        <IosSelect
                          ariaLabel="Seleccionar base de datos"
                          value={activeDb?.serviceId ?? ''}
                          options={dbItems.map((db) => {
                            const matchedNode = serviceNodes.find(
                              (n) => n.kind === 'DATABASE'
                                && !INTERNAL_CONTROL_PLANE_IDS.has(n.id)
                                && n.id.toLowerCase().includes(db.schema.toLowerCase()),
                            )
                            const derivedState = matchedNode?.state && matchedNode.state !== 'UNKNOWN'
                              ? matchedNode.state
                              : db.connectionsMax !== null
                                ? 'UP'
                                : 'UNKNOWN'
                            const dot = statusDotInfo(derivedState)
                            return {
                              value: db.serviceId,
                              label: db.name,
                              leading: (
                                <span
                                  className={`traffic-dot tone-${dot.tone}`}
                                  title={dot.label}
                                  aria-label={dot.label}
                                />
                              ),
                            }
                          })}
                          onChange={(nextId) => setSelectedDbId(nextId)}
                        />
                        {activeDb && (
                          <ComparePicker
                            ariaLabel="Comparar con otras bases de datos"
                            options={dbItems
                              .filter((db) => db.serviceId !== activeDb.serviceId)
                              .map((db) => ({ id: db.serviceId, label: db.name }))}
                            selectedIds={compareDbIds.filter((id) => id !== activeDb.serviceId)}
                            onToggle={(id) => {
                              setCompareDbIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]))
                            }}
                          />
                        )}
                      </>
                    )}
                  </div>

                  <div className="overview-service-extras">
                    {isDatabaseScope && activeDb && (() => {
                      const dbNode = serviceNodes.find(
                        (n) => n.kind === 'DATABASE'
                          && !INTERNAL_CONTROL_PLANE_IDS.has(n.id)
                          && n.id.toLowerCase().includes(activeDb.schema.toLowerCase()),
                      ) ?? serviceNodes.find(
                        (n) => n.kind === 'DATABASE' && !INTERNAL_CONTROL_PLANE_IDS.has(n.id),
                      ) ?? null
                      const isDbRunning = dbNode ? dbNode.state !== 'DOWN' : (activeDb.connectionsMax !== null)
                      return (
                        <>
                          <div className="overview-tech-pills" aria-label="Información de base de datos">
                            <span className="overview-tech-pill">
                              <ServiceTechGlyph name={activeDb.engine} />
                              <span>{activeDb.engine}</span>
                            </span>
                            <span className="overview-tech-pill">
                              <SfIcon name="bolt" size={12} />
                              <span>:{activeDb.port}</span>
                            </span>
                            <button
                              type="button"
                              className="overview-tech-pill is-clickable"
                              title={`Ver servicio ${activeDb.schema} en Servicios`}
                              onClick={() => {
                                setSelectedServiceId(activeDb.serviceId)
                                selectScope('service')
                              }}
                            >
                              <SfIcon name="server" size={12} />
                              <span>{activeDb.schema}</span>
                            </button>
                          </div>

                          {isAdmin && dbNode && (
                            <div className="overview-service-controls" aria-label={`Controles de ${activeDb.name}`}>
                              <button
                                type="button"
                                role="switch"
                                aria-checked={isDbRunning}
                                aria-label={isDbRunning ? `Apagar ${activeDb.name}` : `Encender ${activeDb.name}`}
                                title={isDbRunning ? `Apagar ${activeDb.name}` : `Encender ${activeDb.name}`}
                                disabled={serviceBusy}
                                className={`overview-power-switch${isDbRunning ? ' is-on' : ''}`}
                                onClick={() => void runServiceLifecycle(dbNode, isDbRunning ? 'STOP' : 'START')}
                              >
                                <span className="overview-power-thumb" aria-hidden="true">
                                  <SfIcon name="power" size={11} />
                                </span>
                              </button>
                              <button
                                type="button"
                                className="overview-ctrl-icon-btn"
                                aria-label={`Reiniciar ${activeDb.name}`}
                                title={`Reiniciar ${activeDb.name}`}
                                disabled={serviceBusy}
                                onClick={() => void runServiceLifecycle(dbNode, 'RESTART')}
                              >
                                <SfIcon name="refresh" size={14} />
                              </button>
                              <button
                                type="button"
                                className="overview-ctrl-icon-btn"
                                aria-label={`Probar salud de ${activeDb.name}`}
                                title={`Probar salud de ${activeDb.name}`}
                                disabled={serviceBusy}
                                onClick={() => void runServiceProbe(dbNode)}
                              >
                                <SfIcon name="waveform" size={14} />
                              </button>
                            </div>
                          )}
                        </>
                      )
                    })()}

                    {isServiceScope && activeService && (() => {
                      const runtime = runtimeMap[activeService.id]
                      const isRunning = activeService.state !== 'DOWN'
                      return (
                        <>
                          {runtime && (
                            <div className="overview-tech-pills" aria-label="Tecnologías del servicio">
                              <span className="overview-tech-pill" title={`Runtime: ${runtime.runtime}`}>
                                <ServiceTechGlyph name={runtime.runtime} />
                                <span>{runtime.runtime}</span>
                              </span>
                              <span className="overview-tech-pill" title={`Framework: ${runtime.framework}`}>
                                <ServiceTechGlyph name={runtime.framework} />
                                <span>{runtime.framework}</span>
                              </span>
                              {runtime.port !== null && (
                                <span className="overview-tech-pill" title={`Puerto ${runtime.port}`}>
                                  <SfIcon name="bolt" size={12} />
                                  <span>:{runtime.port}</span>
                                </span>
                              )}
                            </div>
                          )}

                          {isAdmin && (
                            <div className="overview-service-controls" aria-label={`Controles de ${activeService.name}`}>
                              <button
                                type="button"
                                role="switch"
                                aria-checked={isRunning}
                                aria-label={isRunning ? `Apagar ${activeService.name}` : `Encender ${activeService.name}`}
                                title={isRunning ? `Apagar ${activeService.name}` : `Encender ${activeService.name}`}
                                disabled={serviceBusy}
                                className={`overview-power-switch${isRunning ? ' is-on' : ''}`}
                                onClick={() => void runServiceLifecycle(activeService, isRunning ? 'STOP' : 'START')}
                              >
                                <span className="overview-power-thumb" aria-hidden="true">
                                  <SfIcon name="power" size={11} />
                                </span>
                              </button>
                              <button
                                type="button"
                                className="overview-ctrl-icon-btn"
                                aria-label={`Reiniciar ${activeService.name}`}
                                title={`Reiniciar ${activeService.name}`}
                                disabled={serviceBusy}
                                onClick={() => void runServiceLifecycle(activeService, 'RESTART')}
                              >
                                <SfIcon name="refresh" size={14} />
                              </button>
                              <button
                                type="button"
                                className="overview-ctrl-icon-btn"
                                aria-label={`Probar salud de ${activeService.name}`}
                                title={`Probar salud de ${activeService.name}`}
                                disabled={serviceBusy}
                                onClick={() => void runServiceProbe(activeService)}
                              >
                                <SfIcon name="waveform" size={14} />
                              </button>
                            </div>
                          )}
                        </>
                      )
                    })()}

                    <div className="ios-segmented-control" role="tablist" aria-label="Rango temporal">
                      {OVERVIEW_TIME_RANGES.map((rangeOption) => (
                        <button
                          key={rangeOption}
                          type="button"
                          role="tab"
                          aria-selected={chartRange === rangeOption}
                          className={`ios-segment${chartRange === rangeOption ? ' is-active' : ''}`}
                          onClick={() => setChartRange(rangeOption)}
                        >
                          {rangeOption}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>

                <div
                  className={`overview-content-surface${overview.collectionStatus === 'UNKNOWN' ? ' is-warming-up' : ''}`}
                  aria-disabled={overview.collectionStatus === 'UNKNOWN' || undefined}
                  inert={overview.collectionStatus === 'UNKNOWN' || undefined}
                >
                {sectionLoading ? (
                  <OverviewSectionSkeleton cards={5} charts={2} />
                ) : isDatabaseScope && activeDb ? (() => {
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
                                <button type="button" className="compare-clear-btn" onClick={() => setCompareDbIds([])}>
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
                                          onClick={() => updateDbPoolMax(activeDb.serviceId, activeDb.name, maxConn - 5)}
                                        >
                                          −
                                        </button>
                                        <strong>{maxConn}</strong>
                                        <button
                                          type="button"
                                          className="db-stepper-btn"
                                          aria-label="Aumentar capacidad máxima"
                                          disabled={maxConn >= 50}
                                          onClick={() => updateDbPoolMax(activeDb.serviceId, activeDb.name, maxConn + 5)}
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
                          {(() => {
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
                              <MetricChart
                                title="Latencia de consulta"
                                points={activeDb.latencyHistory ?? []}
                                series={dbSeries}
                                suffix=" ms"
                                range={chartRange}
                                hideRangeSelector
                              />
                            )
                          })()}
                        </div>
                      </section>
                    </div>
                  )
                })() : (() => {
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
                                  if (activeResource === 'cpu') previewThresholds({ cpuUsageThreshold: pct / 100 })
                                  else if (activeResource === 'ram') previewThresholds({ memoryUsageThreshold: pct / 100 })
                                  else setStorageThresholdPct(pct)
                                }}
                                onCommit={(pct) => {
                                  if (activeResource === 'cpu') void patchThresholds({ cpuUsageThreshold: pct / 100 })
                                  else if (activeResource === 'ram') void patchThresholds({ memoryUsageThreshold: pct / 100 })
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
                                onPreview={(pct) => previewThresholds({ http5xxRateThreshold: pct / 100 })}
                                onCommit={(pct) => void patchThresholds({ http5xxRateThreshold: pct / 100 })}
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
                                onPreview={(ms) => previewThresholds({ latencyP95MsThreshold: ms })}
                                onCommit={(ms) => void patchThresholds({ latencyP95MsThreshold: ms })}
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
                          onRangeChange={setChartRange}
                          hideRangeSelector
                        />
                        <MetricChart
                          title="Latencia p95"
                          points={activeLatPoints}
                          series={latCompareSeries}
                          suffix=" ms"
                          range={chartRange}
                          onRangeChange={setChartRange}
                          hideRangeSelector
                        />
                      </div>
                    </section>
                  </div>
                  )
                })()}
                </div>
              </>
            )
          }}
        </ResourceMessage>
      )}
    </div>
  )
}
