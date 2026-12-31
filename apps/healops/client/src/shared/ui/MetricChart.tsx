import { useId, useMemo, useState, type MouseEvent } from 'react'
import type { MetricPoint, MetricTimeRange } from '../api/contracts'

const TIME_WINDOWS: Array<{ key: MetricTimeRange; label: string; ms: number }> = [
  { key: '15m', label: '15m', ms: 15 * 60_000 },
  { key: '1h', label: '1h', ms: 60 * 60_000 },
  { key: '24h', label: '24h', ms: 24 * 60 * 60_000 },
  { key: '7d', label: '7d', ms: 7 * 24 * 60 * 60_000 },
  { key: '30d', label: '30d', ms: 30 * 24 * 60 * 60_000 },
]

function formatAxisTime(iso: string, range: MetricTimeRange, detailed = false): string {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return iso
  if (detailed) {
    if (range === '15m' || range === '1h') {
      return date.toLocaleTimeString('es', { hour: '2-digit', minute: '2-digit', second: '2-digit' })
    }
    return date.toLocaleString('es', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' })
  }
  if (range === '15m' || range === '1h') {
    return date.toLocaleTimeString('es', { hour: '2-digit', minute: '2-digit' })
  }
  if (range === '24h') {
    const hh = String(date.getHours()).padStart(2, '0')
    return `${hh}:00`
  }
  const dd = String(date.getDate()).padStart(2, '0')
  const mm = String(date.getMonth() + 1).padStart(2, '0')
  return `${dd}/${mm}`
}

function formatAxisValue(value: number): string {
  if (Math.abs(value) >= 100) return value.toFixed(0)
  if (Math.abs(value) >= 10) return value.toFixed(1)
  return value.toFixed(2)
}

export interface MetricChartSeries {
  id: string
  label: string
  color: string
  points: MetricPoint[]
}

export function MetricChart({
  title,
  points,
  series,
  suffix = '',
  accentColor,
  range,
  onRangeChange,
  hideRangeSelector = false,
}: {
  title: string
  points: MetricPoint[]
  series?: MetricChartSeries[]
  suffix?: string
  accentColor?: string
  range?: MetricTimeRange
  onRangeChange?: (next: MetricTimeRange) => void
  hideRangeSelector?: boolean
}) {
  const gradientId = useId()
  const [internalRange, setInternalRange] = useState<MetricTimeRange>('1h')
  const windowKey = range ?? internalRange
  const [hoverIndex, setHoverIndex] = useState<number | null>(null)

  const handleSelectRange = (next: MetricTimeRange) => {
    setHoverIndex(null)
    if (onRangeChange) {
      onRangeChange(next)
    } else {
      setInternalRange(next)
    }
  }

  const normalizedSeries: MetricChartSeries[] = useMemo(() => {
    if (series && series.length > 0) return series
    return [{ id: 'primary', label: title, color: accentColor ?? 'var(--app-accent, #007AFF)', points }]
  }, [series, title, accentColor, points])

  const filteredSeries = useMemo(() => {
    if (onRangeChange) return normalizedSeries
    const preset = TIME_WINDOWS.find((item) => item.key === windowKey)
    return normalizedSeries.map((s) => {
      if (s.points.length === 0 || !preset) return s
      const latestMs = new Date(s.points[s.points.length - 1].timestamp).getTime()
      if (!Number.isFinite(latestMs)) return s
      const cutoff = latestMs - preset.ms
      const subset = s.points.filter((p) => new Date(p.timestamp).getTime() >= cutoff)
      return { ...s, points: subset.length >= 2 ? subset : s.points.slice(-Math.min(s.points.length, 2)) }
    })
  }, [normalizedSeries, windowKey, onRangeChange])

  const filteredPoints = filteredSeries[0]?.points ?? []
  const isMulti = filteredSeries.length > 1

  const width = 600
  const height = 192
  const unitLabel = suffix.trim()
  const padLeft = unitLabel ? 68 : 46
  const padRight = 14
  const padTop = 14
  const padBottom = 26
  const plotWidth = width - padLeft - padRight
  const plotHeight = height - padTop - padBottom

  const allValues = filteredSeries.flatMap((s) => s.points.map((point) => point.value))
  const rawMin = allValues.length ? Math.min(...allValues, 0) : 0
  const rawMax = allValues.length ? Math.max(...allValues, 1) : 1
  const min = rawMin
  const max = rawMax === rawMin ? rawMin + 1 : rawMax
  const span = Math.max(max - min, 0.0001)

  const seriesCoords = filteredSeries.map((s) => {
    const pts = s.points.map((point, index) => {
      const x = s.points.length < 2
        ? padLeft + plotWidth / 2
        : padLeft + (index / (s.points.length - 1)) * plotWidth
      const y = padTop + plotHeight - ((point.value - min) / span) * plotHeight
      return { x, y, point }
    })
    const polyline = pts.map((c) => `${c.x.toFixed(1)},${c.y.toFixed(1)}`).join(' ')
    const area = pts.length >= 2
      ? `${pts[0].x.toFixed(1)},${(padTop + plotHeight).toFixed(1)} ${polyline} ${pts[pts.length - 1].x.toFixed(1)},${(padTop + plotHeight).toFixed(1)}`
      : ''
    return { ...s, coords: pts, polyline, area }
  })

  const coords = seriesCoords[0]?.coords ?? []
  const areaPoints = !isMulti ? (seriesCoords[0]?.area ?? '') : ''

  const yTicks = [0, 1, 2, 3].map((step) => {
    const ratio = step / 3
    const y = padTop + ratio * plotHeight
    const value = max - ratio * (max - min)
    return { y, value }
  })

  const xTickCount = 5
  const xTicks = filteredPoints.length >= 2
    ? Array.from({ length: xTickCount }).map((_, idx) => {
        const ratio = idx / (xTickCount - 1)
        const pointIndex = Math.round(ratio * (filteredPoints.length - 1))
        const x = padLeft + ratio * plotWidth
        return {
          x,
          label: formatAxisTime(filteredPoints[pointIndex].timestamp, windowKey, false),
          anchor: idx === 0 ? 'start' : idx === xTickCount - 1 ? 'end' : 'middle',
        }
      })
    : []

  const handleMouseMove = (event: MouseEvent<SVGSVGElement>) => {
    if (coords.length === 0) return
    const rect = event.currentTarget.getBoundingClientRect()
    const relX = ((event.clientX - rect.left) / rect.width) * width
    const clamped = Math.min(Math.max(relX - padLeft, 0), plotWidth)
    const idx = coords.length === 1 ? 0 : Math.round((clamped / plotWidth) * (coords.length - 1))
    setHoverIndex(idx)
  }

  const activePoint = hoverIndex !== null ? coords[hoverIndex] ?? null : null
  const strokeColor = accentColor ?? 'var(--app-accent, #007AFF)'

  return (
    <section className="chart-card" aria-label={title}>
      <div className="chart-heading">
        <div className="chart-heading-left">
          <h3 style={{ color: strokeColor }}>{title}</h3>
          {isMulti ? (
            <div className="chart-compare-legend">
              {seriesCoords.map((s) => {
                const hoveredVal = hoverIndex !== null && s.coords.length > 0
                  ? s.coords[Math.min(hoverIndex, s.coords.length - 1)]?.point.value
                  : s.coords[s.coords.length - 1]?.point.value
                return (
                  <span key={s.id} className="chart-compare-chip">
                    <i style={{ background: s.color }} aria-hidden="true" />
                    <span>{s.label}</span>
                    {hoveredVal !== undefined && (
                      <strong>{hoveredVal.toLocaleString(undefined, { maximumFractionDigits: 2 })}{suffix}</strong>
                    )}
                  </span>
                )
              })}
            </div>
          ) : activePoint ? (
            <span className="chart-hover-readout">
              <strong>{activePoint.point.value.toLocaleString(undefined, { maximumFractionDigits: 2 })}{suffix}</strong>
              {' '}({formatAxisTime(activePoint.point.timestamp, windowKey, true)})
            </span>
          ) : (
            <span>{filteredPoints.length ? `${filteredPoints.length} muestras` : 'Sin muestras'}</span>
          )}
        </div>
        {!hideRangeSelector && (
          <div className="chart-window-group" role="tablist" aria-label={`Rango de tiempo para ${title}`}>
            {TIME_WINDOWS.map((item) => (
              <button
                key={item.key}
                type="button"
                role="tab"
                aria-selected={windowKey === item.key}
                className={`chart-window-btn${windowKey === item.key ? ' is-active' : ''}`}
                onClick={() => handleSelectRange(item.key)}
              >
                {item.label}
              </button>
            ))}
          </div>
        )}
      </div>

      {filteredPoints.length === 0 ? (
        <p className="chart-empty">No hay datos observados para este período.</p>
      ) : (
        <>
          <svg
            className="metric-chart"
            viewBox={`0 0 ${width} ${height}`}
            role="img"
            aria-label={`${title}: historial observado`}
            onMouseMove={handleMouseMove}
            onMouseLeave={() => setHoverIndex(null)}
          >
            <defs>
              <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor={strokeColor} stopOpacity="0.24" />
                <stop offset="100%" stopColor={strokeColor} stopOpacity="0.01" />
              </linearGradient>
            </defs>

            {/* Horizontal gridlines + Y labels */}
            {yTicks.map((tick, idx) => (
              <g key={`y-${idx}`}>
                <line
                  x1={padLeft}
                  y1={tick.y}
                  x2={width - padRight}
                  y2={tick.y}
                  className="chart-grid-line"
                />
                <text
                  x={padLeft - 8}
                  y={tick.y + 3.5}
                  textAnchor="end"
                  className="chart-axis-label"
                >
                  {formatAxisValue(tick.value)}{unitLabel ? ` ${unitLabel}` : ''}
                </text>
              </g>
            ))}

            {/* Vertical gridlines + X time labels */}
            {xTicks.map((tick, idx) => (
              <g key={`x-${idx}`}>
                <line
                  x1={tick.x}
                  y1={padTop}
                  x2={tick.x}
                  y2={padTop + plotHeight}
                  className="chart-grid-line"
                />
                <text
                  x={tick.x}
                  y={height - 6}
                  textAnchor={tick.anchor as 'start' | 'middle' | 'end'}
                  className="chart-axis-label"
                >
                  {tick.label}
                </text>
              </g>
            ))}

            {/* Soft gradient area under line */}
            {areaPoints && (
              <polygon points={areaPoints} fill={`url(#${gradientId})`} />
            )}

            {/* Main metric line(s) */}
            {seriesCoords.map((s) => (
              s.polyline ? (
                <polyline
                  key={s.id}
                  points={s.polyline}
                  className="chart-line"
                  style={{ stroke: s.color }}
                />
              ) : null
            ))}

            {/* Interactive hover crosshair and dot */}
            {activePoint && (
              <g>
                <line
                  x1={activePoint.x}
                  y1={padTop}
                  x2={activePoint.x}
                  y2={padTop + plotHeight}
                  className="chart-hover-line"
                  style={{ stroke: strokeColor }}
                />
                <circle
                  cx={activePoint.x}
                  cy={activePoint.y}
                  r="4.5"
                  className="chart-hover-dot"
                  style={{ fill: strokeColor }}
                />
              </g>
            )}
          </svg>
          <p className="sr-only">
            Valores en {suffix || 'unidades del contrato'}; último {filteredPoints.at(-1)!.value.toLocaleString(undefined, { maximumFractionDigits: 2 })}{suffix}
          </p>
        </>
      )}
    </section>
  )
}
