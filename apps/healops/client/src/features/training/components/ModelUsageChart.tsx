import { useState } from 'react'
import {
  fmtUsageTick,
  USAGE_WINDOWS,
  type ModelUsageResponse,
  type UsageWindow,
} from './trainingHelpers'

interface ModelUsageChartProps {
  usageWindow: UsageWindow
  usageData: ModelUsageResponse | null
  onChangeWindow: (window: UsageWindow) => void
}

export function ModelUsageChart({
  usageWindow,
  usageData,
  onChangeWindow,
}: ModelUsageChartProps) {
  const [hoveredUsageIdx, setHoveredUsageIdx] = useState<number | null>(null)

  const pts = usageData?.points ?? []
  const width = 1000
  const height = 185
  const padL = 32
  const padR = 8
  const padT = 14
  const padB = 26
  const plotW = width - padL - padR
  const plotH = height - padT - padB
  const maxY = Math.max(10, ...pts.map((p) => p.evaluations))
  const niceMax = Math.ceil(maxY / 10) * 10
  const yTicks = [niceMax, Math.round(niceMax / 2), 0]
  const coords = pts.map((p, idx) => {
    const x = pts.length <= 1 ? padL : padL + (idx / (pts.length - 1)) * plotW
    const y = padT + plotH - (p.evaluations / niceMax) * plotH
    return { x, y, point: p }
  })
  const linePath = coords.map((c, i) => `${i === 0 ? 'M' : 'L'} ${c.x.toFixed(1)} ${c.y.toFixed(1)}`).join(' ')
  const areaPath = coords.length > 1
    ? `${linePath} L ${coords[coords.length - 1].x.toFixed(1)} ${(padT + plotH).toFixed(1)} L ${coords[0].x.toFixed(1)} ${(padT + plotH).toFixed(1)} Z`
    : ''
  const xTickIndices = coords.length >= 4
    ? [0, Math.floor((coords.length - 1) / 3), Math.floor(((coords.length - 1) * 2) / 3), coords.length - 1]
    : coords.map((_, i) => i)
  const hovered = hoveredUsageIdx !== null ? coords[hoveredUsageIdx] ?? null : null

  return (
    <div className="training-usage-card">
      <div className="training-usage-head">
        <div>
          <strong className="training-section-kicker">Uso del modelo</strong>
          {usageData && (
            <span className="training-cm-sub">
              {usageData.totalEvaluations.toLocaleString('es-EC')} inferencias
            </span>
          )}
        </div>
        <div className="ios-segmented-control training-usage-range" role="tablist" aria-label="Rango de tiempo de uso del modelo">
          {USAGE_WINDOWS.map((w) => (
            <button
              key={w.id}
              type="button"
              role="tab"
              aria-selected={usageWindow === w.id}
              className={`ios-segment${usageWindow === w.id ? ' is-active' : ''}`}
              onClick={() => {
                setHoveredUsageIdx(null)
                onChangeWindow(w.id)
              }}
            >
              {w.label}
            </button>
          ))}
        </div>
      </div>

      <div
        className="training-usage-chart-wrap"
        onMouseLeave={() => setHoveredUsageIdx(null)}
      >
        <svg
          viewBox={`0 0 ${width} ${height}`}
          className="training-usage-svg"
          role="img"
          aria-label="Gráfico de uso del modelo en el tiempo"
        >
          <defs>
            <linearGradient id="modelUsageFill" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="rgb(var(--app-accent-rgb, 0 122 255) / 28%)" />
              <stop offset="100%" stopColor="rgb(var(--app-accent-rgb, 0 122 255) / 0%)" />
            </linearGradient>
          </defs>

          {yTicks.map((val) => {
            const y = padT + plotH - (val / niceMax) * plotH
            return (
              <g key={val}>
                <line
                  x1={padL}
                  y1={y}
                  x2={width - padR}
                  y2={y}
                  className="training-usage-grid-line"
                />
                <text x={padL - 8} y={y + 3.5} textAnchor="end" className="training-usage-axis-text">
                  {val}
                </text>
              </g>
            )
          })}

          {areaPath && <path d={areaPath} fill="url(#modelUsageFill)" />}
          {linePath && <path d={linePath} fill="none" className="training-usage-line" />}

          {hovered && (
            <>
              <line
                x1={hovered.x}
                y1={padT}
                x2={hovered.x}
                y2={padT + plotH}
                className="training-usage-crosshair"
              />
              <circle cx={hovered.x} cy={hovered.y} r={4.5} className="training-usage-dot" />
            </>
          )}

          {xTickIndices.map((idx) => {
            const c = coords[idx]
            if (!c) return null
            return (
              <text
                key={idx}
                x={c.x}
                y={height - 6}
                textAnchor={idx === 0 ? 'start' : idx === coords.length - 1 ? 'end' : 'middle'}
                className="training-usage-axis-text"
              >
                {fmtUsageTick(c.point.timestamp, usageWindow)}
              </text>
            )
          })}

          {coords.map((c, idx) => (
            <rect
              key={idx}
              x={c.x - plotW / Math.max(1, coords.length * 2)}
              y={padT}
              width={plotW / Math.max(1, coords.length)}
              height={plotH}
              fill="transparent"
              onMouseEnter={() => setHoveredUsageIdx(idx)}
            />
          ))}
        </svg>

        {hovered && (
          <div
            className="training-usage-tooltip"
            style={{ left: `${Math.min(84, Math.max(16, (hovered.x / width) * 100))}%` }}
          >
            <strong>{hovered.point.evaluations.toLocaleString('es-EC')} inferencias</strong>
            <span>{fmtUsageTick(hovered.point.timestamp, usageWindow, true)}</span>
          </div>
        )}
      </div>
    </div>
  )
}
