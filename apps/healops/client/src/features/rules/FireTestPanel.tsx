import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { loadCsrfToken, runFireTest, type FireTestResult } from '../../shared/api/client'
import type { RuleThresholds } from '../../shared/api/contracts'
import { IosSelect } from '../../shared/ui/IosSelect'
import { getApiErrorMessage } from '../../shared/ui/ResourceMessage'
import { SfIcon } from '../../shared/ui/SfIcon'
import { isAdminOrDev, useAuth } from '../auth/AuthContext'
import { dispatchIslandActivity } from '../shell/islandActivity'

type FireCategory = 'k6' | 'chaos'
type ResultTab = 'charts' | 'values' | 'advice'
type AdviceSubTab = 'summary' | 'resources' | 'rules'

interface FireScenario {
  id: string
  category: FireCategory
  label: string
  defaultVus: number
  defaultDuration: number
  explanation: string
}

interface DeterministicRuleCheck {
  code: string
  label: string
  basis: string
  measured: string
  threshold: string
  triggered: boolean
  severity: 'ok' | 'warning' | 'critical'
}

interface DeterministicAdvice {
  tone: 'green' | 'amber' | 'red'
  verdict: string
  headline: string
  recommendation: string
  sourceSummary: string
  checks: DeterministicRuleCheck[]
}

const FIRE_SCENARIOS: FireScenario[] = [
  {
    id: 'smoke',
    category: 'k6',
    label: 'Prueba de humo k6',
    defaultVus: 2,
    defaultDuration: 5,
    explanation: 'Envía una carga mínima sobre el servicio para comprobar que responde correctamente antes de aplicar pruebas más intensas.',
  },
  {
    id: 'load',
    category: 'k6',
    label: 'Prueba de carga sostenida k6',
    defaultVus: 25,
    defaultDuration: 8,
    explanation: 'Simula tráfico constante de usuarios concurrentes para medir estabilidad, velocidad de respuesta y comportamiento de las métricas.',
  },
  {
    id: 'stress',
    category: 'k6',
    label: 'Prueba de estrés k6',
    defaultVus: 100,
    defaultDuration: 10,
    explanation: 'Incrementa la concurrencia de forma agresiva contra el servicio activo para encontrar su punto de saturación y observar cómo sube la latencia.',
  },
  {
    id: 'spike',
    category: 'k6',
    label: 'Prueba de pico repentino k6',
    defaultVus: 250,
    defaultDuration: 8,
    explanation: 'Dispara una ráfaga súbita de conexiones simultáneas imitando un aumento brusco de tráfico para evaluar si el servicio absorbe el impacto sin caerse.',
  },
  {
    id: 'soak',
    category: 'k6',
    label: 'Prueba de resistencia k6',
    defaultVus: 25,
    defaultDuration: 18,
    explanation: 'Mantiene tráfico sostenido durante un periodo prolongado para detectar degradación progresiva, acumulación de memoria y agotamiento de conexiones.',
  },
  {
    id: 'chaos_service_down',
    category: 'chaos',
    label: 'Corte de servicio',
    defaultVus: 1,
    defaultDuration: 5,
    explanation: 'Detiene el proceso del microservicio elegido para que Prometheus detecte la caída, HealOps genere un incidente crítico y puedas verificar la alerta y recuperación.',
  },
  {
    id: 'chaos_latency',
    category: 'chaos',
    label: 'Saturación de latencia',
    defaultVus: 250,
    defaultDuration: 8,
    explanation: 'Somete al microservicio a una ráfaga intensa sin pausas para elevar el tiempo de respuesta y disparar las reglas de latencia.',
  },
  {
    id: 'chaos_http_5xx',
    category: 'chaos',
    label: 'Ráfaga de errores HTTP',
    defaultVus: 100,
    defaultDuration: 6,
    explanation: 'Envía solicitudes hacia rutas que generan respuestas de error continuas para verificar cómo se registran las tasas de fallo en los tableros.',
  },
]

const TARGET_SERVICES = [
  { value: 'microservices-products', label: 'Productos' },
  { value: 'microservices-orders', label: 'Pedidos' },
  { value: 'microservices-auth', label: 'Auth' },
]

function serviceLabel(serviceId: string): string {
  return TARGET_SERVICES.find((item) => item.value === serviceId)?.label ?? serviceId
}

function buildDeterministicAdvice(
  result: FireTestResult,
  thresholds?: RuleThresholds | null,
): DeterministicAdvice {
  const p95Limit = thresholds?.latencyP95MsThreshold ?? 500
  const err5xxLimitPct = (thresholds?.http5xxRateThreshold ?? 0.05) * 100
  const thresholdOrigin = thresholds
    ? 'umbrales configurados en la aplicación activa'
    : 'umbrales deterministas base de HealOps'

  if (result.testType === 'chaos_service_down') {
    return {
      tone: 'red',
      verdict: 'Crítico',
      headline: 'Proceso detenido en prueba de caída',
      recommendation: 'Confirma que Prometheus reporte estado caído en Servicios y que el incidente crítico se registre antes de restaurar la instancia.',
      sourceSummary: `Sustentado en la regla de disponibilidad de proceso y en los ${thresholdOrigin}.`,
      checks: [
        {
          code: 'RULE-AVAIL-UP',
          label: 'Disponibilidad del proceso',
          basis: 'El puerto del microservicio dejó de escuchar tras la inyección controlada.',
          measured: 'Detenido',
          threshold: 'Activo',
          triggered: true,
          severity: 'critical',
        },
        {
          code: 'RULE-RECOVERY',
          label: 'Verificación de recuperación',
          basis: 'Toda caída crítica requiere validar alerta y posterior levantamiento.',
          measured: 'Pendiente',
          threshold: 'Servicio operativo',
          triggered: true,
          severity: 'warning',
        },
      ],
    }
  }

  const total = Math.max(result.totalRequests, 1)
  const err5xxPct = (result.errors5xx / total) * 100
  const err4xxPct = (result.errors4xx / total) * 100
  const netErrPct = (result.networkErrors / total) * 100
  const p95High = result.p95LatencyMs > p95Limit
  const p95Critical = result.p95LatencyMs > p95Limit * 2
  const has5xxBreach = err5xxPct >= err5xxLimitPct
  const hasNetBreach = result.networkErrors > 0
  const has4xxBreach = err4xxPct >= 10
  const tailSpike = result.maxLatencyMs > Math.max(p95Limit * 1.5, result.p95LatencyMs * 4)

  const checks: DeterministicRuleCheck[] = [
    {
      code: 'RULE-LAT-P95',
      label: 'Latencia percentil p95',
      basis: `Compara el 95% de las respuestas medidas contra el límite de ${p95Limit} ms.`,
      measured: `${result.p95LatencyMs.toFixed(1)} ms`,
      threshold: `≤ ${p95Limit} ms`,
      triggered: p95High,
      severity: p95Critical ? 'critical' : p95High ? 'warning' : 'ok',
    },
    {
      code: 'RULE-HTTP-5XX',
      label: 'Tasa de errores internos 5xx',
      basis: `Evalúa la proporción de fallos del servidor sobre ${result.totalRequests} solicitudes medidas.`,
      measured: `${err5xxPct.toFixed(1)}%`,
      threshold: `< ${err5xxLimitPct.toFixed(1)}%`,
      triggered: has5xxBreach,
      severity: has5xxBreach ? 'critical' : 'ok',
    },
    {
      code: 'RULE-AVAIL-NET',
      label: 'Estabilidad de red y sockets',
      basis: 'Detecta rechazos de conexión, timeouts y cierres prematuros bajo concurrencia.',
      measured: `${result.networkErrors} fallos`,
      threshold: '0 fallos',
      triggered: hasNetBreach,
      severity: netErrPct >= 5 ? 'critical' : hasNetBreach ? 'warning' : 'ok',
    },
    {
      code: 'RULE-TAIL-SPIKE',
      label: 'Dispersión de cola máxima',
      basis: 'Analiza si el pico máximo supera en más de 4 veces al percentil p95 por contención de hilos.',
      measured: `${result.maxLatencyMs.toFixed(1)} ms`,
      threshold: `≤ ${Math.round(Math.max(p95Limit * 1.5, result.p95LatencyMs * 4))} ms`,
      triggered: tailSpike,
      severity: tailSpike ? 'warning' : 'ok',
    },
  ]

  if (has5xxBreach || netErrPct >= 5) {
    return {
      tone: 'red',
      verdict: 'Crítico',
      headline: 'Saturación con errores bajo carga',
      recommendation: 'Reduce la concurrencia por nodo, revisa el pool de conexiones hacia PostgreSQL y escala réplicas horizontales antes de exponer el servicio a este volumen.',
      sourceSummary: `Sustentado en ${result.totalRequests} solicitudes medidas con ${result.virtualUsers} usuarios virtuales y comparado contra los ${thresholdOrigin}.`,
      checks,
    }
  }

  if (p95High || hasNetBreach || has4xxBreach) {
    return {
      tone: 'amber',
      verdict: 'Advertencia',
      headline: p95High ? 'Latencia p95 por encima del objetivo' : 'Rechazos elevados bajo concurrencia',
      recommendation: p95High
        ? 'Revisa consultas lentas, amplía el pool de hilos del servidor y evalúa incorporar caché en lecturas frecuentes para bajar el p95 debajo del umbral.'
        : 'Audita las rutas que devolvieron errores de cliente y ajusta los tiempos de espera y límites de conexión.',
      sourceSummary: `Sustentado en ${result.totalRequests} solicitudes medidas con ${result.virtualUsers} usuarios virtuales y comparado contra los ${thresholdOrigin}.`,
      checks,
    }
  }

  return {
    tone: 'green',
    verdict: 'Saludable',
    headline: tailSpike ? 'Rendimiento estable con picos puntuales de cola' : 'Operación estable dentro de los umbrales',
    recommendation: tailSpike
      ? `El 95% de las solicitudes cerró en ${result.p95LatencyMs.toFixed(1)} ms con cero errores, pero el pico máximo llegó a ${result.maxLatencyMs.toFixed(1)} ms. Conviene revisar pausas de recolección de memoria y contención de hilos si buscas latencia uniforme en picos.`
      : `El servicio atendió ${result.requestsPerSecond.toFixed(1)} req/s sin errores y con p95 en ${result.p95LatencyMs.toFixed(1)} ms. Puedes repetir con mayor concurrencia y mayor duración para ubicar el techo de saturación.`,
    sourceSummary: `Sustentado en ${result.totalRequests} solicitudes medidas con ${result.virtualUsers} usuarios virtuales y comparado contra los ${thresholdOrigin}.`,
    checks,
  }
}

function RingGauge({
  percent,
  valueLabel,
  unit,
  tone,
}: {
  percent: number
  valueLabel: string
  unit: string
  tone: 'green' | 'amber' | 'red' | 'accent'
}) {
  const clamped = Math.max(0, Math.min(100, percent))
  const r = 42
  const c = 2 * Math.PI * r
  const offset = c - (clamped / 100) * c
  return (
    <div className={`fire-ring fire-ring-${tone}`}>
      <svg viewBox="0 0 104 104" width="104" height="104" aria-hidden="true">
        <circle className="fire-ring-track" cx="52" cy="52" r={r} />
        <circle
          className="fire-ring-fill"
          cx="52"
          cy="52"
          r={r}
          strokeDasharray={c}
          strokeDashoffset={offset}
        />
      </svg>
      <div className="fire-ring-center">
        <strong>{valueLabel}</strong>
        <span>{unit}</span>
      </div>
    </div>
  )
}

function formatAxisTick(val: number): string {
  if (val >= 1000000) return `${(val / 1000000).toFixed(1)}M`
  if (val >= 1000) return `${(val / 1000).toFixed(1)}k`
  if (val >= 100) return `${Math.round(val)}`
  if (val >= 10) return `${Math.round(val)}`
  return val.toFixed(1)
}

export function LineSeriesChart({
  title,
  subtitle,
  unit,
  tone,
  points,
  threshold,
  thresholdLabel,
}: {
  title: string
  subtitle: string
  unit: string
  tone: 'accent' | 'green' | 'amber' | 'red'
  points: Array<{ label: string; value: number }>
  threshold?: number
  thresholdLabel?: string
}) {
  const safePoints = points.length >= 2
    ? points
    : points.length === 1
      ? [points[0], { label: points[0].label, value: points[0].value }]
      : [{ label: '0s', value: 0 }, { label: '1s', value: 0 }]

  const values = safePoints.map((p) => p.value)
  const rawMax = Math.max(...values, threshold ?? 0, 1)
  const yMax = rawMax * 1.15
  const peak = Math.max(...values)
  const avg = values.reduce((acc, v) => acc + v, 0) / values.length

  const width = 440
  const height = 162
  const padLeft = 46
  const padRight = 12
  const padTop = 18
  const padBottom = 26
  const innerW = width - padLeft - padRight
  const innerH = height - padTop - padBottom

  const coords = safePoints.map((p, idx) => {
    const x = padLeft + (idx / Math.max(safePoints.length - 1, 1)) * innerW
    const y = padTop + innerH - (Math.max(0, p.value) / yMax) * innerH
    return { x, y, ...p }
  })

  const linePath = coords.map((pt, i) => `${i === 0 ? 'M' : 'L'} ${pt.x.toFixed(1)} ${pt.y.toFixed(1)}`).join(' ')
  const areaPath = `${linePath} L ${coords[coords.length - 1].x.toFixed(1)} ${(padTop + innerH).toFixed(1)} L ${coords[0].x.toFixed(1)} ${(padTop + innerH).toFixed(1)} Z`
  const thresholdY = threshold !== undefined
    ? padTop + innerH - (Math.min(threshold, yMax) / yMax) * innerH
    : null
  const gradId = `line-grad-${title.replace(/[^a-z0-9]/gi, '').toLowerCase()}`
  const ySteps = [0, 0.25, 0.5, 0.75, 1]

  return (
    <article className={`fire-chart-card fire-line-card fire-line-${tone}`}>
      <div className="fire-line-header">
        <div className="fire-chart-head">
          <span className="health-icon-badge" aria-hidden="true">
            <SfIcon name="waveform" size={14} />
          </span>
          <div>
            <h5>{title}</h5>
            <span className="fire-chart-sub">{subtitle}</span>
          </div>
        </div>
        <div className="fire-line-stats">
          <span>Prom <strong>{avg.toFixed(1)} {unit}</strong></span>
          <span>Pico <strong>{peak.toFixed(1)} {unit}</strong></span>
        </div>
      </div>

      <svg className="fire-line-svg" viewBox={`0 0 ${width} ${height}`} role="img" aria-label={title}>
        <defs>
          <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" className="fire-line-stop-top" />
            <stop offset="100%" className="fire-line-stop-bottom" />
          </linearGradient>
        </defs>

        <text x={padLeft - 6} y={10} textAnchor="end" className="fire-line-axis-unit">
          {unit}
        </text>

        <line
          x1={padLeft}
          x2={padLeft}
          y1={padTop}
          y2={padTop + innerH}
          className="fire-line-gridline"
        />

        {ySteps.map((step) => {
          const gy = padTop + innerH - innerH * step
          const tickVal = yMax * step
          return (
            <g key={step}>
              <line
                x1={padLeft}
                x2={width - padRight}
                y1={gy}
                y2={gy}
                className="fire-line-gridline"
              />
              <text x={padLeft - 6} y={gy + 3} textAnchor="end" className="fire-line-axis">
                {formatAxisTick(tickVal)}
              </text>
            </g>
          )
        })}

        {thresholdY !== null && (
          <>
            <line
              x1={padLeft}
              x2={width - padRight}
              y1={thresholdY}
              y2={thresholdY}
              className="fire-line-threshold"
            />
            {thresholdLabel && (
              <text x={width - padRight - 2} y={Math.max(thresholdY - 4, 12)} textAnchor="end" className="fire-line-threshold-text">
                {thresholdLabel}
              </text>
            )}
          </>
        )}

        <path d={areaPath} fill={`url(#${gradId})`} />
        <path d={linePath} className="fire-line-stroke" />

        {coords.map((pt, i) => (
          <g key={`${pt.label}-${i}`}>
            <circle cx={pt.x} cy={pt.y} r="3.4" className="fire-line-dot">
              <title>{`${pt.label}: ${pt.value.toFixed(1)} ${unit}`}</title>
            </circle>
            {(i === 0 || i === coords.length - 1 || coords.length <= 7 || i % Math.ceil(coords.length / 5) === 0) && (
              <text x={pt.x} y={height - 6} textAnchor={i === 0 ? 'start' : i === coords.length - 1 ? 'end' : 'middle'} className="fire-line-axis">
                {pt.label}
              </text>
            )}
          </g>
        ))}
      </svg>
    </article>
  )
}

export function FireTestPanel({
  thresholds,
  onCompleted,
}: {
  thresholds?: RuleThresholds | null
  onCompleted?: () => void
}) {
  const { session, csrfToken } = useAuth()
  const isAdmin = isAdminOrDev(session?.role)
  const [category, setCategory] = useState<FireCategory>('k6')
  const [scenarioId, setScenarioId] = useState<string>('smoke')
  const [serviceId, setServiceId] = useState<string>('microservices-products')
  const [vus, setVus] = useState<string>('2')
  const [customVus, setCustomVus] = useState<string>('150')
  const [duration, setDuration] = useState<string>('5')
  const [rampUp, setRampUp] = useState<string>('0')
  const [thinkTime, setThinkTime] = useState<string>('50')
  const [targetRps, setTargetRps] = useState<string>('')
  const [maxP95Ms, setMaxP95Ms] = useState<string>(() => String(Math.round(thresholds?.latencyP95MsThreshold ?? 500)))
  const [maxErrorRatePct, setMaxErrorRatePct] = useState<string>(() =>
    String(Number(((thresholds?.http5xxRateThreshold ?? 0.01) * 100).toFixed(2))),
  )
  const [advancedOpen, setAdvancedOpen] = useState(false)
  const [confirmOpen, setConfirmOpen] = useState(false)
  const [confirmStep, setConfirmStep] = useState<1 | 2>(1)
  const [highLoadAck, setHighLoadAck] = useState(false)
  const [running, setRunning] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [result, setResult] = useState<FireTestResult | null>(null)
  const [resultTab, setResultTab] = useState<ResultTab>('charts')
  const [adviceTab, setAdviceTab] = useState<AdviceSubTab>('summary')
  const progressTimerRef = useRef<number | null>(null)

  useEffect(() => {
    return () => {
      if (progressTimerRef.current !== null) {
        window.clearInterval(progressTimerRef.current)
        progressTimerRef.current = null
      }
    }
  }, [])

  const categoryScenarios = FIRE_SCENARIOS.filter((s) => s.category === category)
  const activeScenario = FIRE_SCENARIOS.find((s) => s.id === scenarioId) ?? categoryScenarios[0]

  const handleCategoryChange = (next: FireCategory) => {
    setCategory(next)
    const first = FIRE_SCENARIOS.find((s) => s.category === next)
    if (first) {
      setScenarioId(first.id)
      setVus(String(first.defaultVus))
      setDuration(String(first.defaultDuration))
    }
  }

  const handleScenarioChange = (nextId: string) => {
    setScenarioId(nextId)
    const found = FIRE_SCENARIOS.find((s) => s.id === nextId)
    if (found) {
      setVus(String(found.defaultVus))
      setDuration(String(found.defaultDuration))
    }
  }

  const parsedCustomVus = Number(customVus)
  const effectiveVus = vus === '__custom__'
    ? (Number.isFinite(parsedCustomVus) ? Math.round(parsedCustomVus) : 0)
    : Number(vus)
  const customVusInvalid = vus === '__custom__' && (!Number.isFinite(parsedCustomVus) || parsedCustomVus < 1 || parsedCustomVus > 1_000_000)
  const requiresDoubleConfirm = activeScenario.id !== 'chaos_service_down' && effectiveVus > 500

  const openConfirmModal = () => {
    if (customVusInvalid) {
      setError('Indica una cantidad válida entre 1 y 1 000 000 usuarios virtuales.')
      return
    }
    setError(null)
    setConfirmStep(1)
    setHighLoadAck(false)
    setConfirmOpen(true)
  }

  const executeConfirmedTest = async () => {
    if (!session || !isAdmin || running) return
    setConfirmOpen(false)
    setConfirmStep(1)
    setHighLoadAck(false)
    setRunning(true)
    setError(null)
    const durationSec = Number(duration) || activeScenario.defaultDuration
    const rampUpSec = Number(rampUp) || 0
    const estimatedTotalMs = Math.max(2000, (durationSec + rampUpSec) * 1000)
    const activityId = `fire-test-${Date.now()}`
    const targetName = serviceLabel(serviceId)
    const activityTitle = `${activeScenario.label} (${targetName})`
    const activityDetail = activeScenario.id === 'chaos_service_down'
      ? 'Inyección controlada de caída'
      : `${effectiveVus.toLocaleString('es-ES')} VU, ${durationSec} s`

    if (progressTimerRef.current !== null) {
      window.clearInterval(progressTimerRef.current)
      progressTimerRef.current = null
    }

    const startedAt = Date.now()
    dispatchIslandActivity({
      id: activityId,
      icon: 'bolt',
      title: activityTitle,
      detail: activityDetail,
      progress: 4,
      tone: 'accent',
      state: 'running',
    })

    progressTimerRef.current = window.setInterval(() => {
      const elapsed = Date.now() - startedAt
      const ratio = Math.min(1, elapsed / estimatedTotalMs)
      const pct = Math.min(95, Math.max(4, Math.round(4 + ratio * 91)))
      dispatchIslandActivity({
        id: activityId,
        icon: 'bolt',
        title: activityTitle,
        detail: activityDetail,
        progress: pct,
        tone: 'accent',
        state: 'running',
      })
    }, 250)

    try {
      const csrf = csrfToken ?? await loadCsrfToken()
      const parsedTargetRps = Number(targetRps)
      const parsedMaxP95 = Number(maxP95Ms)
      const parsedMaxErr = Number(maxErrorRatePct)
      const res = await runFireTest(session.accessToken, csrf, {
        testType: activeScenario.id,
        serviceId,
        virtualUsers: Math.min(1_000_000, Math.max(1, effectiveVus || activeScenario.defaultVus)),
        durationSeconds: durationSec,
        rampUpSeconds: rampUpSec,
        thinkTimeMs: Number(thinkTime) >= 0 ? Number(thinkTime) : undefined,
        targetRps: targetRps.trim() && Number.isFinite(parsedTargetRps) && parsedTargetRps > 0 ? parsedTargetRps : undefined,
        maxP95Ms: Number.isFinite(parsedMaxP95) && parsedMaxP95 > 0 ? parsedMaxP95 : 500,
        maxErrorRatePct: Number.isFinite(parsedMaxErr) && parsedMaxErr >= 0 ? parsedMaxErr : 1,
        confirmNonProduction: true,
      })
      if (progressTimerRef.current !== null) {
        window.clearInterval(progressTimerRef.current)
        progressTimerRef.current = null
      }
      setResult(res)
      setResultTab('charts')
      setAdviceTab('summary')
      const hasFail = res.thresholdsPassed === false || res.errors5xx + res.networkErrors > 0 || res.testType === 'chaos_service_down'
      dispatchIslandActivity({
        id: activityId,
        icon: hasFail ? 'exclamation' : 'checkmarkCircle',
        title: res.thresholdsPassed === false
          ? 'Umbrales no superados'
          : hasFail
            ? `Incidencias en ${serviceLabel(res.serviceId)}`
            : 'Prueba superada',
        detail: `${res.requestsPerSecond} req/s, p95 ${res.p95LatencyMs} ms`,
        progress: 100,
        tone: hasFail ? 'red' : 'green',
        state: hasFail ? 'error' : 'success',
      })
      onCompleted?.()
    } catch (err) {
      if (progressTimerRef.current !== null) {
        window.clearInterval(progressTimerRef.current)
        progressTimerRef.current = null
      }
      dispatchIslandActivity({
        id: activityId,
        icon: 'exclamation',
        title: 'Error al ejecutar prueba',
        detail: targetName,
        tone: 'red',
        state: 'error',
      })
      setError(getApiErrorMessage(err))
    } finally {
      if (progressTimerRef.current !== null) {
        window.clearInterval(progressTimerRef.current)
        progressTimerRef.current = null
      }
      setRunning(false)
    }
  }

  const advice = result ? buildDeterministicAdvice(result, thresholds) : null
  const p95Limit = thresholds?.latencyP95MsThreshold ?? 500
  const successRate = result && result.totalRequests > 0
    ? (result.success2xx / result.totalRequests) * 100
    : result?.testType === 'chaos_service_down'
      ? 0
      : 100
  const maxLatencyScale = result
    ? Math.max(result.maxLatencyMs, result.p95LatencyMs, p95Limit * 1.2, 100)
    : 500
  const rpsGaugePct = result
    ? Math.min(100, (result.requestsPerSecond / Math.max(result.virtualUsers * 2, 100)) * 100)
    : 0

  const timelinePoints = result?.timeline && result.timeline.length > 0
    ? result.timeline
    : result?.testType === 'chaos_service_down'
      ? [
          { second: 1, requests: 1, p95LatencyMs: 0, errors: 0 },
          { second: 2, requests: 0, p95LatencyMs: 0, errors: 1 },
        ]
      : result
        ? [
            { second: 1, requests: Math.round(result.requestsPerSecond), p95LatencyMs: result.avgLatencyMs, errors: 0 },
            { second: Math.max(2, Math.round(result.durationSeconds)), requests: Math.round(result.requestsPerSecond), p95LatencyMs: result.p95LatencyMs, errors: result.errors5xx + result.networkErrors },
          ]
        : []

  return (
    <div className="lab-workspace-wrap">
      <div className="lab-workspace-grid">
        <section className="training-cfg-card lab-panel-card">
          <div className="lab-panel-header">
            <div className="lab-panel-heading">
              <h3>Pruebas de carga y caos</h3>
              <p>Configura el escenario y ejecuta pruebas de rendimiento estilo k6 contra tus microservicios.</p>
            </div>
          </div>

          <div className="lab-grid-3">
            <div className="form-field">
              <label htmlFor="fire-category">Familia de prueba</label>
              <IosSelect
                id="fire-category"
                ariaLabel="Familia de prueba"
                fullWidth
                value={category}
                options={[
                  { value: 'k6' as const, label: 'Pruebas de carga k6' },
                  { value: 'chaos' as const, label: 'Ingeniería del caos' },
                ]}
                onChange={handleCategoryChange}
              />
            </div>

            <div className="form-field">
              <label htmlFor="fire-scenario">Tipo de prueba</label>
              <IosSelect
                id="fire-scenario"
                ariaLabel="Tipo de prueba"
                fullWidth
                value={activeScenario.id}
                options={categoryScenarios.map((s) => ({ value: s.id, label: s.label }))}
                onChange={handleScenarioChange}
              />
            </div>

            <div className="form-field">
              <label htmlFor="fire-service">Servicio objetivo</label>
              <IosSelect
                id="fire-service"
                ariaLabel="Servicio objetivo"
                fullWidth
                value={serviceId}
                options={TARGET_SERVICES}
                onChange={setServiceId}
              />
            </div>
          </div>

          <p className="lab-scenario-caption">{activeScenario.explanation}</p>

          {activeScenario.id !== 'chaos_service_down' && (
            <>
              <div className={vus === '__custom__' ? 'lab-grid-3' : 'lab-grid-2'}>
                <div className="form-field">
                  <label htmlFor="fire-vus">Usuarios virtuales</label>
                  <IosSelect
                    id="fire-vus"
                    ariaLabel="Usuarios virtuales"
                    fullWidth
                    value={vus}
                    options={[
                      { value: '2', label: '2 usuarios' },
                      { value: '10', label: '10 usuarios' },
                      { value: '25', label: '25 usuarios' },
                      { value: '50', label: '50 usuarios' },
                      { value: '100', label: '100 usuarios' },
                      { value: '250', label: '250 usuarios' },
                      { value: '__custom__', label: 'Personalizado' },
                    ]}
                    onChange={setVus}
                  />
                </div>

                {vus === '__custom__' && (
                  <div className="form-field">
                    <label htmlFor="fire-vus-custom">Cantidad personalizada</label>
                    <input
                      id="fire-vus-custom"
                      type="number"
                      min={1}
                      max={1000000}
                      step={1}
                      value={customVus}
                      onChange={(event) => setCustomVus(event.target.value)}
                      placeholder="Ej. 150"
                    />
                  </div>
                )}

                <div className="form-field">
                  <label htmlFor="fire-duration">Duración</label>
                  <IosSelect
                    id="fire-duration"
                    ariaLabel="Duración de la prueba"
                    fullWidth
                    value={duration}
                    options={[
                      { value: '5', label: '5 segundos' },
                      { value: '8', label: '8 segundos' },
                      { value: '10', label: '10 segundos' },
                      { value: '18', label: '18 segundos' },
                      { value: '30', label: '30 segundos' },
                    ]}
                    onChange={setDuration}
                  />
                </div>
              </div>

              <div className="lab-disclosure">
                <button
                  type="button"
                  className={`lab-disclosure-toggle${advancedOpen ? ' is-open' : ''}`}
                  aria-expanded={advancedOpen}
                  onClick={() => setAdvancedOpen((open) => !open)}
                >
                  <span className="lab-disclosure-title">
                    <span>Parámetros avanzados</span>
                  </span>
                  <SfIcon name="chevronLeft" size={13} className="lab-disclosure-chevron" />
                </button>

                {advancedOpen && (
                  <div className="lab-disclosure-body">
                    <div className="lab-grid-3">
                      <div className="form-field">
                        <label htmlFor="fire-rampup">Rampa de subida</label>
                        <IosSelect
                          id="fire-rampup"
                          ariaLabel="Rampa de subida"
                          fullWidth
                          value={rampUp}
                          options={[
                            { value: '0', label: 'Inmediata (0 s)' },
                            { value: '2', label: '2 segundos' },
                            { value: '5', label: '5 segundos' },
                            { value: '10', label: '10 segundos' },
                          ]}
                          onChange={setRampUp}
                        />
                      </div>

                      <div className="form-field">
                        <label htmlFor="fire-think">Tiempo de espera</label>
                        <IosSelect
                          id="fire-think"
                          ariaLabel="Tiempo de espera entre peticiones"
                          fullWidth
                          value={thinkTime}
                          options={[
                            { value: '0', label: 'Sin pausa (0 ms)' },
                            { value: '50', label: '50 ms' },
                            { value: '100', label: '100 ms' },
                            { value: '250', label: '250 ms' },
                            { value: '500', label: '500 ms' },
                          ]}
                          onChange={setThinkTime}
                        />
                      </div>

                      <div className="form-field">
                        <label htmlFor="fire-target-rps">Tasa objetivo (RPS)</label>
                        <input
                          id="fire-target-rps"
                          type="number"
                          min={1}
                          max={50000}
                          step={1}
                          value={targetRps}
                          onChange={(event) => setTargetRps(event.target.value)}
                          placeholder="Sin límite"
                        />
                      </div>
                    </div>
                  </div>
                )}
              </div>
            </>
          )}

          {error && <p className="field-error" role="alert">{error}</p>}

          <div className="lab-form-footer">
            {!isAdmin && (
              <span className="field-hint">Solo un Administrador puede lanzar pruebas de carga y caos.</span>
            )}
            <button
              type="button"
              className="training-cfg-save-btn"
              disabled={!isAdmin || running || customVusInvalid}
              onClick={openConfirmModal}
            >
              {running ? 'Ejecutando…' : 'Ejecutar'}
            </button>
          </div>
        </section>

        <aside className="training-cfg-card lab-panel-card lab-side-card" aria-label="Umbrales de éxito y resultado">
          <div className="lab-panel-header">
            <div className="lab-panel-heading">
              <h3>Umbrales de éxito</h3>
              <p>Criterios k6 para determinar si la ejecución pasa o falla.</p>
            </div>
          </div>

          <div className="lab-grid-2">
            <div className="form-field">
              <label htmlFor="fire-max-p95">Latencia p95 máx. (ms)</label>
              <input
                id="fire-max-p95"
                type="number"
                min={10}
                max={30000}
                step={10}
                value={maxP95Ms}
                onChange={(event) => setMaxP95Ms(event.target.value)}
              />
            </div>

            <div className="form-field">
              <label htmlFor="fire-max-err">Errores HTTP máx. (%)</label>
              <input
                id="fire-max-err"
                type="number"
                min={0}
                max={100}
                step={0.5}
                value={maxErrorRatePct}
                onChange={(event) => setMaxErrorRatePct(event.target.value)}
              />
            </div>
          </div>

          <div className="lab-side-divider" role="separator" />

          <div className="lab-last-run-block">
            <div className="lab-last-run-top">
              <div className="lab-verdict-row">
                <strong>Última ejecución</strong>
                {result && (
                  <span className={`status-traffic-pill service-node-pill ${result.thresholdsPassed === false ? 'tone-red' : 'tone-green'}`}>
                    <i className="traffic-dot" aria-hidden="true" />
                    <span>{result.thresholdsPassed === false ? 'Falló' : 'Pasó'}</span>
                  </span>
                )}
              </div>

              {result ? (
                <div className="lab-kpi-mini-grid">
                  <div>
                    <span>Rendimiento</span>
                    <strong>{result.requestsPerSecond} req/s</strong>
                  </div>
                  <div>
                    <span>Latencia p95</span>
                    <strong>{result.p95LatencyMs} ms</strong>
                  </div>
                  <div>
                    <span>Errores</span>
                    <strong>{result.errors4xx + result.errors5xx + result.networkErrors}</strong>
                  </div>
                </div>
              ) : (
                <p className="lab-last-run-empty">
                  Aún no hay ejecuciones en esta sesión. Configura el escenario y pulsa Ejecutar para validar los umbrales.
                </p>
              )}
            </div>

            {result ? (
              result.thresholdResults && result.thresholdResults.length > 0 ? (
                <ul className="lab-threshold-check-list">
                  {result.thresholdResults.map((chk) => (
                    <li key={chk.metric} className={chk.passed ? 'is-pass' : 'is-fail'}>
                      <span className="lab-check-label">{chk.label}</span>
                      <span className="lab-check-val">
                        {chk.measured} {chk.unit} / ≤ {chk.threshold} {chk.unit}
                      </span>
                    </li>
                  ))}
                </ul>
              ) : (
                <div className="lab-last-run-footer">
                  <span>Servicio evaluado: <strong>{serviceLabel(result.serviceId)}</strong></span>
                </div>
              )
            ) : (
              <div className="lab-last-run-footer">
                <span>Perfil actual</span>
                <div className="lab-profile-pills">
                  <span className="lab-profile-chip">{effectiveVus} VUs</span>
                  <span className="lab-profile-chip">{duration} s</span>
                  {Number(rampUp) > 0 && <span className="lab-profile-chip">rampa {rampUp} s</span>}
                  <span className="lab-profile-chip">p95 ≤ {maxP95Ms || 500} ms</span>
                  <span className="lab-profile-chip">errores ≤ {maxErrorRatePct || 1} %</span>
                </div>
              </div>
            )}
          </div>
        </aside>
      </div>

      {result && advice && (
        <section className="training-cfg-card lab-panel-card lab-results-full">
        <div className="evaluation-outcome section-fade-in" aria-live="polite">
          <div className="matched-rule-header">
            <div>
              <h4>Resultado medido en {serviceLabel(result.serviceId)}</h4>
              <p className="field-hint" style={{ marginTop: '0.2rem' }}>{result.summary}</p>
            </div>
            <div className="inline-pills">
              <span className={`pill-badge fire-verdict-pill fire-verdict-${advice.tone}`}>
                <SfIcon name={advice.tone === 'green' ? 'checkmarkCircle' : 'exclamation'} size={12} />
                <span>{advice.verdict}</span>
              </span>
              <span className="pill-badge">
                <SfIcon name="server" size={12} />
                <span>{serviceLabel(result.serviceId)}</span>
              </span>
            </div>
          </div>

          <div className="rules-subbar" style={{ marginTop: '0.35rem' }}>
            <div className="ios-segmented-control ios-segmented-control-sub" role="tablist" aria-label="Vistas del resultado de prueba">
              <button
                type="button"
                role="tab"
                aria-selected={resultTab === 'charts'}
                className={`ios-segment${resultTab === 'charts' ? ' is-active' : ''}`}
                onClick={() => setResultTab('charts')}
              >
                <SfIcon name="waveform" size={14} />
                <span>Gráficos</span>
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={resultTab === 'values'}
                className={`ios-segment${resultTab === 'values' ? ' is-active' : ''}`}
                onClick={() => setResultTab('values')}
              >
                <SfIcon name="sliders" size={14} />
                <span>Valores</span>
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={resultTab === 'advice'}
                className={`ios-segment${resultTab === 'advice' ? ' is-active' : ''}`}
                onClick={() => setResultTab('advice')}
              >
                <SfIcon name="shieldCheck" size={14} />
                <span>Sugerencia</span>
              </button>
            </div>
          </div>

          {resultTab === 'charts' && (
            <div className="fire-charts-stack section-fade-in">
              <div className="fire-charts-grid">
                <article className="fire-chart-card">
                  <div className="fire-chart-head">
                    <span className="health-icon-badge" aria-hidden="true"><SfIcon name="checkmarkCircle" size={14} /></span>
                    <div>
                      <h5>Tasa de respuestas</h5>
                      <span className="fire-chart-sub">{result.totalRequests} solicitudes totales</span>
                    </div>
                  </div>
                  <div className="fire-ring-row">
                    <RingGauge
                      percent={successRate}
                      valueLabel={`${successRate.toFixed(0)}%`}
                      unit="éxito 2xx"
                      tone={successRate >= 98 ? 'green' : successRate >= 90 ? 'amber' : 'red'}
                    />
                    <ul className="fire-legend-list">
                      <li>
                        <span className="fire-dot fire-dot-green" />
                        <span>Exitosas 2xx</span>
                        <strong>{result.success2xx}</strong>
                      </li>
                      <li>
                        <span className="fire-dot fire-dot-amber" />
                        <span>Cliente 4xx</span>
                        <strong>{result.errors4xx}</strong>
                      </li>
                      <li>
                        <span className="fire-dot fire-dot-red" />
                        <span>Servidor 5xx</span>
                        <strong>{result.errors5xx}</strong>
                      </li>
                      <li>
                        <span className="fire-dot fire-dot-muted" />
                        <span>Red</span>
                        <strong>{result.networkErrors}</strong>
                      </li>
                    </ul>
                  </div>
                </article>

                <article className="fire-chart-card">
                  <div className="fire-chart-head">
                    <span className="health-icon-badge" aria-hidden="true"><SfIcon name="clock" size={14} /></span>
                    <div>
                      <h5>Perfil de latencia</h5>
                      <span className="fire-chart-sub">Umbral determinista {p95Limit} ms</span>
                    </div>
                  </div>
                  <div className="fire-bars-list">
                    {[
                      { label: 'Promedio', value: result.avgLatencyMs },
                      { label: 'Percentil p95', value: result.p95LatencyMs },
                      { label: 'Pico máximo', value: result.maxLatencyMs },
                    ].map((row) => {
                      const pct = Math.min(100, (row.value / maxLatencyScale) * 100)
                      const barTone = row.value > p95Limit ? 'red' : row.value > p95Limit * 0.7 ? 'amber' : 'green'
                      const thresholdLeft = Math.min(98, (p95Limit / maxLatencyScale) * 100)
                      return (
                        <div key={row.label} className="fire-bar-item">
                          <div className="fire-bar-meta">
                            <span>{row.label}</span>
                            <strong>{row.value.toFixed(1)} ms</strong>
                          </div>
                          <div className="fire-bar-track">
                            <div className={`fire-bar-fill fire-bar-${barTone}`} style={{ width: `${Math.max(pct, row.value > 0 ? 4 : 0)}%` }} />
                            <span
                              className="fire-bar-threshold"
                              style={{ left: `${thresholdLeft}%` }}
                              title={`Umbral ${p95Limit} ms`}
                            />
                          </div>
                        </div>
                      )
                    })}
                    <div className="fire-bar-scale">
                      <span>0 ms</span>
                      <span className="fire-bar-scale-threshold">Umbral {p95Limit} ms</span>
                      <span>Máx {Math.round(maxLatencyScale)} ms</span>
                    </div>
                  </div>
                </article>

                <article className="fire-chart-card">
                  <div className="fire-chart-head">
                    <span className="health-icon-badge" aria-hidden="true"><SfIcon name="bolt" size={14} /></span>
                    <div>
                      <h5>Rendimiento</h5>
                      <span className="fire-chart-sub">{result.virtualUsers} usuarios virtuales</span>
                    </div>
                  </div>
                  <div className="fire-ring-row">
                    <RingGauge
                      percent={result.testType === 'chaos_service_down' ? 0 : Math.max(12, rpsGaugePct)}
                      valueLabel={`${result.requestsPerSecond.toFixed(1)}`}
                      unit="req/s"
                      tone={advice.tone === 'red' ? 'red' : 'accent'}
                    />
                    <ul className="fire-legend-list">
                      <li>
                        <span className="fire-dot fire-dot-accent" />
                        <span>Usuarios virtuales</span>
                        <strong>{result.virtualUsers}</strong>
                      </li>
                      <li>
                        <span className="fire-dot fire-dot-accent" />
                        <span>Duración medida</span>
                        <strong>{result.durationSeconds} s</strong>
                      </li>
                      <li>
                        <span className="fire-dot fire-dot-accent" />
                        <span>Total solicitudes</span>
                        <strong>{result.totalRequests}</strong>
                      </li>
                    </ul>
                  </div>
                </article>
              </div>

              <div className="fire-line-grid">
                <LineSeriesChart
                  title="Evolución de latencia p95"
                  subtitle="Serie medida segundo a segundo"
                  unit="ms"
                  tone={result.p95LatencyMs > p95Limit ? 'red' : 'amber'}
                  points={timelinePoints.map((pt) => ({ label: `${pt.second}s`, value: pt.p95LatencyMs }))}
                  threshold={p95Limit}
                  thresholdLabel={`Umbral ${p95Limit} ms`}
                />
                <LineSeriesChart
                  title="Rendimiento por segundo"
                  subtitle="Solicitudes completadas en cada intervalo"
                  unit="req/s"
                  tone={advice.tone === 'red' ? 'red' : 'green'}
                  points={timelinePoints.map((pt) => ({ label: `${pt.second}s`, value: pt.requests }))}
                  threshold={result.serviceResources?.estimatedMaxRps ?? Math.max(Math.round(result.requestsPerSecond * 1.25), 50)}
                  thresholdLabel={`Umbral ${Math.round(result.serviceResources?.estimatedMaxRps ?? Math.max(Math.round(result.requestsPerSecond * 1.25), 50)).toLocaleString('es-ES')} req/s`}
                />
              </div>
            </div>
          )}

          {resultTab === 'values' && (
            <div className="fire-kpi-grid section-fade-in">
              <article className="metric-card health-card health-tone-accent">
                <div className="health-card-top">
                  <span className="health-icon-badge" aria-hidden="true"><SfIcon name="waveform" size={14} /></span>
                  <p>Solicitudes totales</p>
                </div>
                <strong className="health-value"><span>{result.totalRequests}</span></strong>
              </article>
              <article className="metric-card health-card health-tone-accent">
                <div className="health-card-top">
                  <span className="health-icon-badge" aria-hidden="true"><SfIcon name="bolt" size={14} /></span>
                  <p>Rendimiento</p>
                </div>
                <strong className="health-value"><span>{result.requestsPerSecond}</span><span className="health-unit">req/s</span></strong>
              </article>
              <article className="metric-card health-card health-tone-accent">
                <div className="health-card-top">
                  <span className="health-icon-badge" aria-hidden="true"><SfIcon name="clock" size={14} /></span>
                  <p>Latencia media</p>
                </div>
                <strong className="health-value"><span>{result.avgLatencyMs}</span><span className="health-unit">ms</span></strong>
              </article>
              <article className={`metric-card health-card health-tone-${result.p95LatencyMs > p95Limit ? 'amber' : 'green'}`}>
                <div className="health-card-top">
                  <span className="health-icon-badge" aria-hidden="true"><SfIcon name="clock" size={14} /></span>
                  <p>Latencia p95</p>
                </div>
                <strong className="health-value"><span>{result.p95LatencyMs}</span><span className="health-unit">ms</span></strong>
              </article>
              <article className="metric-card health-card health-tone-accent">
                <div className="health-card-top">
                  <span className="health-icon-badge" aria-hidden="true"><SfIcon name="clock" size={14} /></span>
                  <p>Latencia máxima</p>
                </div>
                <strong className="health-value"><span>{result.maxLatencyMs}</span><span className="health-unit">ms</span></strong>
              </article>
              <article className={`metric-card health-card health-tone-${result.success2xx > 0 ? 'green' : 'red'}`}>
                <div className="health-card-top">
                  <span className="health-icon-badge" aria-hidden="true"><SfIcon name="checkmarkCircle" size={14} /></span>
                  <p>Exitosas 2xx</p>
                </div>
                <strong className="health-value"><span>{result.success2xx}</span></strong>
              </article>
              <article className={`metric-card health-card health-tone-${result.errors4xx + result.errors5xx > 0 ? 'red' : 'green'}`}>
                <div className="health-card-top">
                  <span className="health-icon-badge" aria-hidden="true"><SfIcon name="exclamation" size={14} /></span>
                  <p>Errores HTTP</p>
                </div>
                <strong className="health-value"><span>{result.errors4xx + result.errors5xx}</span></strong>
              </article>
              <article className="metric-card health-card health-tone-accent">
                <div className="health-card-top">
                  <span className="health-icon-badge" aria-hidden="true"><SfIcon name="person" size={14} /></span>
                  <p>Usuarios virtuales</p>
                </div>
                <strong className="health-value"><span>{result.virtualUsers}</span></strong>
              </article>
            </div>
          )}

          {resultTab === 'advice' && (
            <div className="fire-advice-panel section-fade-in">
              <div className="fire-advice-subnav">
                <div className="ios-segmented-control ios-segmented-control-sub" role="tablist" aria-label="Secciones de sugerencia">
                  <button
                    type="button"
                    role="tab"
                    aria-selected={adviceTab === 'summary'}
                    className={`ios-segment${adviceTab === 'summary' ? ' is-active' : ''}`}
                    onClick={() => setAdviceTab('summary')}
                  >
                    <SfIcon name="checkmarkCircle" size={13} />
                    <span>Resumen</span>
                  </button>
                  {result.serviceResources && (
                    <button
                      type="button"
                      role="tab"
                      aria-selected={adviceTab === 'resources'}
                      className={`ios-segment${adviceTab === 'resources' ? ' is-active' : ''}`}
                      onClick={() => setAdviceTab('resources')}
                    >
                      <SfIcon name="cpu" size={13} />
                      <span>Recursos</span>
                    </button>
                  )}
                  <button
                    type="button"
                    role="tab"
                    aria-selected={adviceTab === 'rules'}
                    className={`ios-segment${adviceTab === 'rules' ? ' is-active' : ''}`}
                    onClick={() => setAdviceTab('rules')}
                  >
                    <SfIcon name="shieldCheck" size={13} />
                    <span>Reglas ({advice.checks.length})</span>
                  </button>
                </div>
              </div>

              {adviceTab === 'summary' && (
                <div className="fire-summary-grid section-fade-in">
                  <article className="fire-diagnosis-card">
                    <div className="fire-diagnosis-head">
                      <div>
                        <h5>{advice.headline}</h5>
                        <p className="fire-diagnosis-source">
                          {result.totalRequests.toLocaleString('es-ES')} solicitudes con {result.virtualUsers.toLocaleString('es-ES')} VUs
                        </p>
                      </div>
                      <span className={`pill-badge fire-verdict-pill fire-verdict-${advice.tone}`}>
                        <SfIcon name={advice.tone === 'green' ? 'checkmarkCircle' : 'exclamation'} size={12} />
                        <span>{advice.verdict}</span>
                      </span>
                    </div>
                    <p className="fire-diagnosis-rec">{advice.recommendation}</p>
                  </article>

                  {result.serviceResources && (
                    <article className="fire-diagnosis-card">
                      <div className="fire-diagnosis-head">
                        <div>
                          <h5>Capacidad estimada</h5>
                          <p className="fire-diagnosis-source">Limitante: <strong>{result.serviceResources.bottleneckResource}</strong></p>
                        </div>
                        <span className="pill-badge">
                          <SfIcon name="cpu" size={12} />
                          <span>{serviceLabel(result.serviceId)}</span>
                        </span>
                      </div>
                      <div className="fire-capacity-pair">
                        <div className="fire-resource-cell">
                          <span>Concurrencia segura</span>
                          <strong>
                            {result.serviceResources.estimatedSafeVus !== null
                              ? `~${result.serviceResources.estimatedSafeVus.toLocaleString('es-ES')} VUs`
                              : 'Sin dato'}
                          </strong>
                          <small>Margen CPU y Heap ≤ 80%</small>
                        </div>
                        <div className="fire-resource-cell">
                          <span>Techo estimado</span>
                          <strong>
                            {result.serviceResources.estimatedMaxRps !== null
                              ? `${result.serviceResources.estimatedMaxRps.toLocaleString('es-ES')} req/s`
                              : 'Sin dato'}
                          </strong>
                          <small>Con p95 ≤ {p95Limit} ms</small>
                        </div>
                      </div>
                    </article>
                  )}
                </div>
              )}

              {adviceTab === 'resources' && result.serviceResources && (
                <div className="fire-advice-panel section-fade-in" style={{ marginTop: 0 }}>
                  <div className="fire-resource-strip">
                    <div className="fire-resource-cell">
                      <span>CPU del servicio</span>
                      <strong>
                        {result.serviceResources.cpuUsagePct !== null ? `${result.serviceResources.cpuUsagePct}%` : 'Sin dato'}
                      </strong>
                      <small>Cuota asignada: {result.serviceResources.cpuQuotaVcpus} vCPU</small>
                    </div>
                    <div className="fire-resource-cell">
                      <span>Memoria del servicio</span>
                      <strong>
                        {result.serviceResources.heapUsedMb !== null ? `${result.serviceResources.heapUsedMb} MB` : 'Sin dato'}
                      </strong>
                      <small>
                        de {result.serviceResources.memoryQuotaMb} MB asignados
                        {result.serviceResources.heapUsagePct !== null ? ` (${result.serviceResources.heapUsagePct}%)` : ''}
                      </small>
                    </div>
                    <div className="fire-resource-cell">
                      <span>Hilos activos</span>
                      <strong>{result.serviceResources.liveThreads !== null ? result.serviceResources.liveThreads : 'Sin dato'}</strong>
                      <small>Hilos JVM en ejecución</small>
                    </div>
                    <div className="fire-resource-cell">
                      <span>Techo estimado</span>
                      <strong>
                        {result.serviceResources.estimatedMaxRps !== null
                          ? `${result.serviceResources.estimatedMaxRps.toLocaleString('es-ES')} req/s`
                          : 'Sin dato'}
                      </strong>
                      <small>
                        {result.serviceResources.estimatedSafeVus !== null
                          ? `~${result.serviceResources.estimatedSafeVus.toLocaleString('es-ES')} VUs seguros`
                          : 'Sin dato'}
                      </small>
                    </div>
                  </div>

                  <dl className="fire-method-list">
                    <div>
                      <dt>Cuota base</dt>
                      <dd>{result.serviceResources.quotaSource}</dd>
                    </div>
                    <div>
                      <dt>Fuente de telemetría</dt>
                      <dd>Prometheus (<code>process_cpu_usage</code>, <code>jvm_memory_used_bytes</code>, <code>jvm_threads_live_threads</code>)</dd>
                    </div>
                    <div>
                      <dt>Criterio de capacidad</dt>
                      <dd>Margen operativo del 80% sobre la cuota del servicio combinado con el umbral p95 ≤ {p95Limit} ms</dd>
                    </div>
                    <div>
                      <dt>Factor limitante</dt>
                      <dd><strong>{result.serviceResources.bottleneckResource}</strong></dd>
                    </div>
                  </dl>
                </div>
              )}

              {adviceTab === 'rules' && (
                <div className="fire-checks-grid section-fade-in">
                  {advice.checks.map((check) => (
                    <div key={check.code} className={`fire-check-tile fire-check-${check.severity}`}>
                      <div className="fire-check-top">
                        <SfIcon name={check.triggered ? 'exclamation' : 'checkmarkCircle'} size={14} />
                        <strong>{check.label}</strong>
                        <code className="fire-check-code">{check.code}</code>
                      </div>
                      <p className="fire-check-basis">{check.basis}</p>
                      <div className="fire-check-values">
                        <span>Medido: <strong>{check.measured}</strong></span>
                        <span>Umbral: <strong>{check.threshold}</strong></span>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
        </section>
      )}

      {confirmOpen && createPortal(
        <div
          className="ios-modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-labelledby="fire-test-warning-title"
          onClick={() => setConfirmOpen(false)}
        >
          <div className="ios-modal-card" onClick={(event) => event.stopPropagation()}>
            {confirmStep === 1 ? (
              <>
                <div className="ios-modal-head">
                  <span className="ios-modal-warn-icon" aria-hidden="true">
                    <SfIcon name="exclamation" size={20} />
                  </span>
                  <div>
                    <h3 id="fire-test-warning-title">Advertencia de entorno de pruebas</h3>
                    <p>Esta acción somete a carga y fallos controlados a tus microservicios.</p>
                  </div>
                </div>
                <p className="ios-modal-body">
                  Vas a ejecutar <strong>{activeScenario.label}</strong> sobre <strong>{serviceLabel(serviceId)}</strong>
                  {activeScenario.id !== 'chaos_service_down' ? ` con ${effectiveVus.toLocaleString('es-ES')} usuarios virtuales` : ''}. Esta herramienta está pensada únicamente para entorno de pruebas, nunca para producción, porque genera carga activa y puede detener el servicio temporalmente.
                </p>
                <div className="ios-modal-actions">
                  <button type="button" className="button button-secondary" onClick={() => setConfirmOpen(false)}>
                    Cancelar
                  </button>
                  {requiresDoubleConfirm ? (
                    <button
                      type="button"
                      className="button button-primary profile-save-btn"
                      onClick={() => setConfirmStep(2)}
                    >
                      Continuar a segunda confirmación
                    </button>
                  ) : (
                    <button
                      type="button"
                      className="button button-primary profile-save-btn"
                      onClick={() => void executeConfirmedTest()}
                    >
                      Entiendo, ejecutar prueba
                    </button>
                  )}
                </div>
              </>
            ) : (
              <>
                <div className="ios-modal-head">
                  <span className="ios-modal-warn-icon" aria-hidden="true">
                    <SfIcon name="exclamation" size={20} />
                  </span>
                  <div>
                    <h3 id="fire-test-warning-title">Segunda confirmación por carga masiva</h3>
                    <p>Has solicitado {effectiveVus.toLocaleString('es-ES')} usuarios virtuales.</p>
                  </div>
                </div>
                <p className="ios-modal-body">
                  Superar los 500 usuarios virtuales somete a <strong>{serviceLabel(serviceId)}</strong> a máxima concurrencia multiplexada sobre el entorno local, elevando el uso de CPU, memoria Heap y latencia. Confirma explícitamente antes de iniciar.
                </p>
                <label className="ios-modal-checkbox">
                  <input
                    type="checkbox"
                    checked={highLoadAck}
                    onChange={(event) => setHighLoadAck(event.target.checked)}
                  />
                  <span>Confirmo que estoy en entorno de pruebas y autorizo esta carga masiva.</span>
                </label>
                <div className="ios-modal-actions">
                  <button type="button" className="button button-secondary" onClick={() => setConfirmStep(1)}>
                    Volver
                  </button>
                  <button
                    type="button"
                    className="button button-primary profile-save-btn"
                    disabled={!highLoadAck}
                    onClick={() => void executeConfirmedTest()}
                  >
                    Confirmar y ejecutar
                  </button>
                </div>
              </>
            )}
          </div>
        </div>,
        document.body,
      )}
    </div>
  )
}
