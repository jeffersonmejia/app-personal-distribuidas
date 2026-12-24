import { useId, useMemo, useState, type MouseEvent } from 'react'
import type { MetricPoint } from '../api/contracts'

type TimeWindowKey = '5m' | '15m' | '30m' | 'all'

const TIME_WINDOWS: Array<{ key: TimeWindowKey; label: string; ms: number | null }> = [
  { key: '5m', label: '5m', ms: 5 * 60_000 },
  { key: '15m', label: '15m', ms: 15 * 60_000 },
  { key: '30m', label: '30m', ms: 30 * 60_000 },
  { key: 'all', label: 'Todo', ms: null },
]

function formatAxisTime(iso: string, showSeconds: boolean): string {
  const date = new Date(iso)
  return date.toLocaleTimeString([], showSeconds
    ? { hour: '2-digit', minute: '2-digit', second: '2-digit' }
    : { hour: '2-digit', minute: '2-digit' })
}

function formatAxisValue(value: number): string {
  if (Math.abs(value) >= 100) return value.toFixed(0)
  if (Math.abs(value) >= 10) return value.toFixed(1)
  return value.toFixed(2)
}

export function MetricChart({
  title,
  points,
  suffix = '',
  accentColor,
}: {
  title: string
  points: MetricPoint[]
  suffix?: string
  accentColor?: string
}) {
  const gradientId = useId()
  const [windowKey, setWindowKey] = useState<TimeWindowKey>('all')
  const [hoverIndex, setHoverIndex] = useState<number | null>(null)

  const filteredPoints = useMemo(() => {
    if (points.length === 0) return []
    const preset = TIME_WINDOWS.find((item) => item.key === windowKey)
    if (!preset || preset.ms === null) return points
    const latestMs = new Date(points[points.length - 1].timestamp).getTime()
    if (!Number.isFinite(latestMs)) return points
    const cutoff = latestMs - preset.ms
    const subset = points.filter((p) => new Date(p.timestamp).getTime() >= cutoff)
    return subset.length >= 2 ? subset : points.slice(-Math.min(points.length, 2))
  }, [points, windowKey])

  const width = 600
  const height = 192
  const padLeft = 46
  const padRight = 14
  const padTop = 14
  const padBottom = 26
  const plotWidth = width - padLeft - padRight
  const plotHeight = height - padTop - padBottom

  const values = filteredPoints.map((point) => point.value)
  const rawMin = values.length ? Math.min(...values, 0) : 0
  const rawMax = values.length ? Math.max(...values, 1) : 1
  const min = rawMin
  const max = rawMax === rawMin ? rawMin + 1 : rawMax
  const span = Math.max(max - min, 0.0001)

  const coords = filteredPoints.map((point, index) => {
    const x = filteredPoints.length < 2
      ? padLeft + plotWidth / 2
      : padLeft + (index / (filteredPoints.length - 1)) * plotWidth
    const y = padTop + plotHeight - ((point.value - min) / span) * plotHeight
    return { x, y, point }
  })

  const polylinePoints = coords.map((c) => `${c.x.toFixed(1)},${c.y.toFixed(1)}`).join(' ')
  const areaPoints = coords.length >= 2
    ? `${coords[0].x.toFixed(1)},${(padTop + plotHeight).toFixed(1)} ${polylinePoints} ${coords[coords.length - 1].x.toFixed(1)},${(padTop + plotHeight).toFixed(1)}`
    : ''

  const yTicks = [0, 1, 2, 3].map((step) => {
    const ratio = step / 3
    const y = padTop + ratio * plotHeight
    const value = max - ratio * (max - min)
    return { y, value }
  })

  const xTickCount = 5
  const totalSpanMs = filteredPoints.length >= 2
    ? Math.max(0, new Date(filteredPoints[filteredPoints.length - 1].timestamp).getTime() - new Date(filteredPoints[0].timestamp).getTime())
    : 0
  const showSeconds = totalSpanMs < 10 * 60_000

  const xTicks = filteredPoints.length >= 2
    ? Array.from({ length: xTickCount }).map((_, idx) => {
        const ratio = idx / (xTickCount - 1)
        const pointIndex = Math.round(ratio * (filteredPoints.length - 1))
        const x = padLeft + ratio * plotWidth
        return {
          x,
          label: formatAxisTime(filteredPoints[pointIndex].timestamp, showSeconds),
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
          <h3 style={accentColor ? { color: accentColor } : undefined}>{title}</h3>
          {activePoint ? (
            <span className="chart-hover-readout">
              <strong>{activePoint.point.value.toLocaleString(undefined, { maximumFractionDigits: 2 })}{suffix}</strong>
              {' '}({formatAxisTime(activePoint.point.timestamp, true)})
            </span>
          ) : (
            <span>{filteredPoints.length ? `${filteredPoints.length} muestras` : 'Sin muestras'}</span>
          )}
        </div>
        <div className="chart-window-group" role="group" aria-label={`Rango de tiempo para ${title}`}>
          {TIME_WINDOWS.map((item) => (
            <button
              key={item.key}
              type="button"
              className={`chart-window-btn${windowKey === item.key ? ' is-active' : ''}`}
              onClick={() => {
                setWindowKey(item.key)
                setHoverIndex(null)
              }}
            >
              {item.label}
            </button>
          ))}
        </div>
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
                  {formatAxisValue(tick.value)}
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

            {/* Main metric line */}
            <polyline
              points={polylinePoints}
              className="chart-line"
              style={{ stroke: strokeColor }}
            />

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
