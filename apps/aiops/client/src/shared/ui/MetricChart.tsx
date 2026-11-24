import type { MetricPoint } from '../api/contracts'

export function MetricChart({ title, points, suffix = '' }: { title: string; points: MetricPoint[]; suffix?: string }) {
  const width = 600
  const height = 160
  const values = points.map((point) => point.value)
  const min = Math.min(...values, 0)
  const max = Math.max(...values, 1)
  const span = Math.max(max - min, 0.0001)
  const coordinates = points.map((point, index) => {
    const x = points.length < 2 ? width / 2 : 12 + (index / (points.length - 1)) * (width - 24)
    const y = height - 12 - ((point.value - min) / span) * (height - 24)
    return `${x},${y}`
  }).join(' ')
  return <section className="chart-card" aria-label={title}>
    <div className="chart-heading"><h3>{title}</h3><span>{points.length ? `${points.length} muestras` : 'Sin muestras'}</span></div>
    {points.length === 0 ? <p className="chart-empty">No hay datos observados para este período.</p> : <>
      <svg className="metric-chart" viewBox={`0 0 ${width} ${height}`} role="img" aria-label={`${title}: historial observado`}>
        <line x1="12" y1={height - 12} x2={width - 12} y2={height - 12} className="chart-axis" />
        <polyline points={coordinates} className="chart-line" />
      </svg>
      <div className="chart-range"><span>{new Date(points[0].timestamp).toLocaleTimeString()}</span><span>{new Date(points.at(-1)!.timestamp).toLocaleTimeString()}</span></div>
      <p className="sr-only">Valores en {suffix || 'unidades del contrato'}; último {points.at(-1)!.value.toLocaleString(undefined, { maximumFractionDigits: 2 })}{suffix}</p>
    </>}
  </section>
}
