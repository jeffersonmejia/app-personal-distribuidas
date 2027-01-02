import type { ReactNode } from 'react'
import type { MetricPoint } from '../../../shared/api/contracts'
import { SfIcon, type SfIconName } from '../../../shared/ui/SfIcon'
import {
  healthTrafficMeta,
  ratioToneWithThreshold,
  worstTrafficTone,
  type CompareStatItem,
  type HealthTone,
  type MultiRingItem,
  type ResourceKey,
  type TrafficTone,
} from './overviewHelpers'

export function CompareStatChips({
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

export function CompareMiniBars({ items }: { items: CompareStatItem[] }) {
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

export function MultiRingCircle({
  label,
  rings,
  centerText,
}: {
  label: string
  rings: MultiRingItem[]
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

export function HealthMetric({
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
  compareItems?: CompareStatItem[]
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

export function InlineThresholdSlider({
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

export function ResourceMiniCircle({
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

export function ResourcesClusterCard({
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

export function LatencyMiniSpark({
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

export function ErrorMiniBars({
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

export function ServiceTechGlyph({ name, inheritColor = false }: { name: string; inheritColor?: boolean }) {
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
