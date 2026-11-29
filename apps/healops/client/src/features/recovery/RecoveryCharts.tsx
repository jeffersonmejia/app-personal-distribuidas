import { useId, useState } from 'react'
import { SystemIcon } from '../../shared/ui/SystemIcon'
import type { AttemptState, RecoverySnapshot } from './api'
import './recovery-charts.css'

const services = [{ key: 'auth', label: 'Auth' }, { key: 'products', label: 'Products' }, { key: 'orders', label: 'Orders' }]
const ranges = [{ key: '24h', label: '24 h', milliseconds: 86_400_000, buckets: 12 }, { key: '7d', label: '7 días', milliseconds: 7 * 86_400_000, buckets: 7 }, { key: '30d', label: '30 días', milliseconds: 30 * 86_400_000, buckets: 10 }] as const
const outcomes: { key: string; label: string; states: AttemptState[] }[] = [
  { key: 'verified', label: 'Verificadas', states: ['SUCCEEDED'] },
  { key: 'failed', label: 'Fallidas', states: ['FAILED'] },
  { key: 'pending', label: 'En curso', states: ['RESERVED', 'VERIFYING'] },
  { key: 'unknown', label: 'Sin confirmar', states: ['UNKNOWN'] },
  { key: 'skipped', label: 'No ejecutadas', states: ['SKIPPED'] },
]

interface Series { key: string; label: string; tone: string }
interface BarRow { label: string; values: (number | null)[] }
const number = (value: number) => value.toLocaleString(undefined, { maximumFractionDigits: 1 })

function BarChart({ title, badge, rows, series, grouped = false, unit = '' }: { title: string; badge: string; rows: BarRow[]; series: Series[]; grouped?: boolean; unit?: string }) {
  const id = useId().replaceAll(':', '')
  const [focused, setFocused] = useState<number | null>(null)
  const totals = rows.map(row => grouped ? Math.max(0, ...row.values.map(v => v ?? 0)) : row.values.reduce<number>((total, v) => total + (v ?? 0), 0))
  const maximum = Math.max(0, ...totals)
  const step = maximum === 0 ? unit ? 15 : 1 : unit ? Math.max(0.1, Math.ceil(maximum / 4 * 10) / 10) : Math.max(1, Math.ceil(maximum / 4))
  const ceiling = step * 4
  const plot = { left: 54, right: 676, top: 30, bottom: 220 }
  const groupWidth = (plot.right - plot.left) / Math.max(1, rows.length)
  const barWidth = Math.min(54, groupWidth * 0.58 / (grouped ? series.length : 1))
  const describe = (row: BarRow) => `${row.label}: ${series.map((item, index) => `${item.label}: ${row.values[index] === null ? 'sin mediciones' : `${number(row.values[index] ?? 0)}${unit ? ` ${unit}` : ''}`}`).join(', ')}`
  return <section className="operation-card recovery-chart-panel" aria-labelledby={`${id}-title`}>
    <header className="recovery-chart-heading"><h3 id={`${id}-title`}><SystemIcon name="bars" size={20} />{title}</h3><span>{badge}</span></header>
    <svg className="recovery-bar-chart" viewBox="0 0 700 270" role="group" aria-label={title}>
      <defs><pattern id={`${id}-unknown`} width="6" height="6" patternUnits="userSpaceOnUse"><rect width="6" height="6" className="chart-hatch-base" /><path d="M-1 1 1-1M0 6 6 0M5 7 7 5" className="chart-hatch-line" /></pattern></defs>
      {[0, 1, 2, 3, 4].map(tick => {
        const y = plot.bottom - tick / 4 * (plot.bottom - plot.top)
        return <g key={tick}><line x1={plot.left} x2={plot.right} y1={y} y2={y} className="recovery-chart-gridline" /><text x={plot.left - 12} y={y + 4} textAnchor="end">{number(step * tick)}{unit ? ` ${unit}` : ''}</text></g>
      })}
      {rows.map((row, rowIndex) => {
        let stacked = 0
        const center = plot.left + groupWidth * (rowIndex + 0.5)
        return <g key={rowIndex} className={`recovery-chart-group${focused === rowIndex ? ' focused' : ''}`} tabIndex={0} role="img" aria-label={describe(row)} onFocus={() => setFocused(rowIndex)} onBlur={() => setFocused(null)} onMouseEnter={() => setFocused(rowIndex)} onMouseLeave={() => setFocused(null)}>
          <title>{describe(row)}</title>
          <rect x={center - groupWidth * 0.45} y={plot.top} width={groupWidth * 0.9} height={plot.bottom - plot.top} className="recovery-chart-hitarea" />
          {series.map((item, index) => {
            const value = row.values[index] ?? 0
            const height = value / ceiling * (plot.bottom - plot.top)
            const x = grouped ? center - barWidth * series.length / 2 + index * barWidth : center - barWidth / 2
            const y = plot.bottom - height - (grouped ? 0 : stacked)
            if (!grouped) stacked += height
            return <g key={item.key}>{value > 0 ? <rect x={x} y={y} width={Math.max(1, barWidth - (grouped ? 3 : 0))} height={height} rx="3" className={`recovery-chart-bar tone-${item.tone}`} fill={item.tone === 'unknown' ? `url(#${id}-unknown)` : undefined} /> : null}{grouped && rows.length <= 5 ? <text x={x + (barWidth - 3) / 2} y={y - 8} textAnchor="middle" className="recovery-chart-value">{row.values[index] === null ? '—' : number(value)}</text> : null}</g>
          })}
          <text x={center} y={plot.bottom + 21} textAnchor="middle" className="recovery-chart-category">{row.label}</text>
          {!grouped ? <text x={center} y={plot.bottom - totals[rowIndex] / ceiling * (plot.bottom - plot.top) - 9} textAnchor="middle" className="recovery-chart-value">{row.values.every(v => v === null) ? '—' : number(totals[rowIndex])}</text> : null}
        </g>
      })}
    </svg>
    <div className="recovery-chart-legend" aria-label="Series">{series.map(item => <span key={item.key}><i className={`tone-${item.tone}`} aria-hidden="true" />{item.label}</span>)}</div>
    <div className="recovery-chart-selection" aria-live="polite">{focused !== null && rows[focused] ? describe(rows[focused]) : '\u00a0'}</div>
    <details className="recovery-chart-data"><summary>Datos</summary><div className="recovery-table-scroll"><table className="recovery-table"><caption className="sr-only">{title}</caption><thead><tr><th scope="col">Grupo</th>{series.map(item => <th scope="col" key={item.key}>{item.label}{unit ? ` (${unit})` : ''}</th>)}</tr></thead><tbody>{rows.map((row, rowIndex) => <tr key={rowIndex}><th scope="row">{row.label}</th>{row.values.map((value, index) => <td key={series[index].key}>{value === null ? '—' : number(value)}</td>)}</tr>)}</tbody></table></div></details>
  </section>
}

export function RecoveryCharts({ data }: { data: RecoverySnapshot }) {
  const [period, setPeriod] = useState<(typeof ranges)[number]['key']>('24h')
  const [service, setService] = useState('all')
  const range = ranges.find(item => item.key === period)!
  const until = data.checkedAt ?? 0
  const since = until - range.milliseconds
  const incidents = data.incidents.filter(item => service === 'all' || item.service === service)
  const attempts = incidents.flatMap(incident => incident.attempts.map(attempt => ({ ...attempt, service: incident.service }))).filter(attempt => attempt.startedAt >= since && attempt.startedAt <= until)
  const visibleServices = services.filter(item => service === 'all' || item.key === service)
  const thresholdRows: BarRow[] = visibleServices.map(item => {
    const observed = data.services.find(observation => observation.service === item.key)
    const policy = data.policies.find(policy => policy.service === item.key)
    return { label: item.label, values: [observed && observed.state !== 'UNKNOWN' && data.observerAvailable ? observed.failedChecks : null, policy?.failures ?? null] }
  })
  const serviceRows: BarRow[] = visibleServices.map(item => ({ label: item.label, values: outcomes.map(outcome => attempts.filter(attempt => attempt.service === item.key && outcome.states.includes(attempt.state)).length) }))
  const verified = incidents.flatMap(incident => {
    const last = incident.attempts.at(-1)
    return incident.state === 'RESOLVED' && last?.state === 'SUCCEEDED' && last.finishedAt !== null && last.finishedAt >= since && last.finishedAt <= until && last.finishedAt >= incident.detectedAt ? [{ service: incident.service, at: last.finishedAt, seconds: (last.finishedAt - incident.detectedAt) / 1000 }] : []
  })
  const durationRows: BarRow[] = visibleServices.map(item => {
    const values = verified.filter(incident => incident.service === item.key)
    return { label: item.label, values: [values.length > 0 ? values.reduce((total, item) => total + item.seconds, 0) / values.length : null] }
  })
  const bucketSize = range.milliseconds / range.buckets
  const activityRows: BarRow[] = Array.from({ length: range.buckets }, (_, index) => {
    const start = since + index * bucketSize
    const end = start + bucketSize
    const inBucket = (timestamp: number) => timestamp >= start && (index === range.buckets - 1 ? timestamp <= end : timestamp < end)
    const label = data.checkedAt === null ? '—' : period === '24h' ? new Date(start).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false }) : new Date(start).toLocaleDateString([], { day: '2-digit', month: 'short' })
    return { label, values: [incidents.filter(incident => inBucket(incident.detectedAt)).length, verified.filter(incident => inBucket(incident.at)).length] }
  })
  return <section className="recovery-analytics" aria-labelledby="recovery-analytics-title">
    <header className="recovery-analytics-heading"><h3 id="recovery-analytics-title"><SystemIcon name="bars" />Análisis</h3><div className="recovery-chart-filters"><div className="recovery-periods" role="group" aria-label="Periodo de los gráficos">{ranges.map(item => <button key={item.key} type="button" aria-pressed={period === item.key} onClick={() => setPeriod(item.key)}>{item.label}</button>)}</div><label className="recovery-service-filter"><span className="sr-only">Servicio de los gráficos</span><select value={service} onChange={event => setService(event.target.value)}><option value="all">Todos los servicios</option>{services.map(item => <option key={item.key} value={item.key}>{item.label}</option>)}</select></label></div></header>
    <div className="recovery-charts-grid">
      <BarChart title="Fallos frente al umbral" badge="Ahora" rows={thresholdRows} grouped series={[{ key: 'failures', label: 'Fallos observados', tone: 'failed' }, { key: 'threshold', label: 'Umbral de política', tone: 'pending' }]} />
      <BarChart title="Recuperaciones por servicio" badge={`${attempts.length} intentos`} rows={serviceRows} series={outcomes.map(outcome => ({ key: outcome.key, label: outcome.label, tone: outcome.key }))} />
      <BarChart title="Incidentes y recuperaciones" badge={range.label} rows={activityRows} grouped series={[{ key: 'incidents', label: 'Incidentes', tone: 'failed' }, { key: 'recovered', label: 'Verificadas', tone: 'verified' }]} />
      <BarChart title="Tiempo medio de recuperación" badge="Detección a verificación" rows={durationRows} unit="s" series={[{ key: 'duration', label: 'Media', tone: 'verified' }]} />
    </div>
  </section>
}
