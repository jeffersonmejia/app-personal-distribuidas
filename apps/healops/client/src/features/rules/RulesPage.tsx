import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import { createPortal } from 'react-dom'
import {
  createRule,
  deleteRule,
  evaluateRules,
  getApplication,
  getRuleAssessment,
  getRules,
  listApplications,
  loadCsrfToken,
  updateApplication,
} from '../../shared/api/client'
import type {
  MatchedRuleResult,
  RuleCategory,
  RuleDefinition,
  RuleEvaluationRequest,
  RuleEvaluationResult,
  RuleSeverity,
  RuleThresholds,
  SupervisedApplicationDetail,
} from '../../shared/api/contracts'
import { useResource } from '../../shared/api/useResource'
import { IosSelect } from '../../shared/ui/IosSelect'
import {
  EmptyState,
  getApiErrorMessage,
  localizeOperationalLabel,
  ResourceMessage,
  StatePill,
} from '../../shared/ui/ResourceMessage'
import { SfIcon } from '../../shared/ui/SfIcon'
import { OverviewSectionSkeleton, RulesSkeleton } from '../../shared/ui/Skeleton'
import { useActiveApplication } from '../applications/ActiveApplicationContext'
import { isAdminOrDev, useAuth } from '../auth/AuthContext'
import { useLiveEvents } from '../events/LiveEventsContext'
import { FireTestPanel, LineSeriesChart } from './FireTestPanel'

const SECTION_SKELETON_MS = 220

function formatRuleMetricValue(value: number | null): string {
  if (value === null || !Number.isFinite(value)) return 'Sin dato'
  const abs = Math.abs(value)
  if (abs === 0) return '0'
  if (abs >= 100) return String(Math.round(value))
  if (abs >= 10) return String(Number(value.toFixed(1)))
  if (abs >= 1) return String(Number(value.toFixed(2)))
  return String(Number(value.toFixed(3)))
}

interface UnifiedRuleRow {
  id: string
  name: string
  category: RuleCategory
  triggered: boolean | null
  enabled: boolean
  observedValue: number | null
  threshold: number | null
  matched: MatchedRuleResult | null
  definition: RuleDefinition | null
}

interface EvaluatorFormState {
  applicationId: string
  serviceId: string
  serviceUp: 'true' | 'false' | 'null'
  requestsPerSecond: string
  http5xxRate: string
  httpP95Milliseconds: string
  cpuUsageRatio: string
  memoryUsageRatio: string
  dependencyFailureRatio: string
  upstreamDownServices: string
  sampleAgeSeconds: string
}

type PresetCategoryKey = 'normal' | 'availability' | 'performance' | 'resources' | 'dependencies'

interface PresetScenario {
  id: string
  category: PresetCategoryKey
  label: string
  explanation: string
  values: Omit<EvaluatorFormState, 'applicationId'>
}

const PRESET_CATEGORIES: Array<{ value: PresetCategoryKey; label: string }> = [
  { value: 'normal', label: 'Operación normal' },
  { value: 'availability', label: 'Disponibilidad y telemetría' },
  { value: 'performance', label: 'Errores y latencia' },
  { value: 'resources', label: 'Recursos del servidor' },
  { value: 'dependencies', label: 'Dependencias y cascada' },
]

const PRESETS: PresetScenario[] = [
  {
    id: 'healthy',
    category: 'normal',
    label: 'Servicio saludable',
    explanation: 'Este caso representa un servicio funcionando con normalidad absoluta, atendiendo peticiones de usuarios de forma rápida, sin fallos internos y con un consumo moderado de procesador y memoria.',
    values: {
      serviceId: 'microservices-orders',
      serviceUp: 'true',
      requestsPerSecond: '24',
      http5xxRate: '0.001',
      httpP95Milliseconds: '85',
      cpuUsageRatio: '0.25',
      memoryUsageRatio: '0.42',
      dependencyFailureRatio: '0',
      upstreamDownServices: '',
      sampleAgeSeconds: '2',
    },
  },
  {
    id: 'high-traffic-ok',
    category: 'normal',
    label: 'Tráfico alto estable',
    explanation: 'Este caso simula una hora pico con muchas personas usando el sistema al mismo tiempo, donde el servicio soporta la carga sin volverse lento ni generar errores para los clientes.',
    values: {
      serviceId: 'microservices-products',
      serviceUp: 'true',
      requestsPerSecond: '180',
      http5xxRate: '0.002',
      httpP95Milliseconds: '165',
      cpuUsageRatio: '0.62',
      memoryUsageRatio: '0.64',
      dependencyFailureRatio: '0',
      upstreamDownServices: '',
      sampleAgeSeconds: '1',
    },
  },
  {
    id: 'down',
    category: 'availability',
    label: 'Servicio caído',
    explanation: 'Este caso simula que el programa dejó de responder por completo ante un cierre inesperado o fallo de arranque, impidiendo que cualquier usuario pueda completar operaciones.',
    values: {
      serviceId: 'microservices-auth',
      serviceUp: 'false',
      requestsPerSecond: '0',
      http5xxRate: '1',
      httpP95Milliseconds: '0',
      cpuUsageRatio: '0',
      memoryUsageRatio: '0',
      dependencyFailureRatio: '0',
      upstreamDownServices: '',
      sampleAgeSeconds: '1',
    },
  },
  {
    id: 'stale-telemetry',
    category: 'availability',
    label: 'Telemetría obsoleta',
    explanation: 'Este caso representa una pérdida temporal de comunicación con el sistema de monitoreo, donde los últimos datos recibidos son demasiado antiguos y ya no permiten confirmar si el servicio sigue operando bien.',
    values: {
      serviceId: 'microservices-orders',
      serviceUp: 'true',
      requestsPerSecond: '14',
      http5xxRate: '0.004',
      httpP95Milliseconds: '130',
      cpuUsageRatio: '0.35',
      memoryUsageRatio: '0.49',
      dependencyFailureRatio: '0',
      upstreamDownServices: '',
      sampleAgeSeconds: '45',
    },
  },
  {
    id: 'unknown-state',
    category: 'availability',
    label: 'Sin reporte de estado',
    explanation: 'Este caso simula que el servicio está encendido pero no logra reportar su estado de salud, lo que obliga a la plataforma a advertir al operador antes de asumir que todo marcha bien.',
    values: {
      serviceId: 'microservices-auth',
      serviceUp: 'null',
      requestsPerSecond: '5',
      http5xxRate: '0',
      httpP95Milliseconds: '95',
      cpuUsageRatio: '0.20',
      memoryUsageRatio: '0.38',
      dependencyFailureRatio: '0',
      upstreamDownServices: '',
      sampleAgeSeconds: '18',
    },
  },
  {
    id: 'http5xx',
    category: 'performance',
    label: 'Pico de errores internos',
    explanation: 'Este caso simula que una proporción importante de las solicitudes falla dentro del servidor debido a un defecto de código o base de datos, haciendo que los usuarios reciban mensajes de error.',
    values: {
      serviceId: 'microservices-orders',
      serviceUp: 'true',
      requestsPerSecond: '40',
      http5xxRate: '0.14',
      httpP95Milliseconds: '210',
      cpuUsageRatio: '0.45',
      memoryUsageRatio: '0.50',
      dependencyFailureRatio: '0',
      upstreamDownServices: '',
      sampleAgeSeconds: '1',
    },
  },
  {
    id: 'latency',
    category: 'performance',
    label: 'Latencia p95 elevada',
    explanation: 'Este caso simula que el servicio sigue respondiendo sin arrojar errores pero tarda demasiado en contestar a la mayoría de los usuarios, generando una experiencia lenta que puede anticipar un colapso.',
    values: {
      serviceId: 'microservices-products',
      serviceUp: 'true',
      requestsPerSecond: '30',
      http5xxRate: '0.002',
      httpP95Milliseconds: '920',
      cpuUsageRatio: '0.52',
      memoryUsageRatio: '0.58',
      dependencyFailureRatio: '0',
      upstreamDownServices: '',
      sampleAgeSeconds: '1',
    },
  },
  {
    id: 'storm',
    category: 'performance',
    label: 'Tormenta de latencia y errores',
    explanation: 'Este caso combina respuestas extremadamente lentas con una tasa alta de fallos internos al mismo tiempo, escenario típico cuando un cuello de botella satura las colas de atención del servidor.',
    values: {
      serviceId: 'microservices-orders',
      serviceUp: 'true',
      requestsPerSecond: '95',
      http5xxRate: '0.22',
      httpP95Milliseconds: '1450',
      cpuUsageRatio: '0.78',
      memoryUsageRatio: '0.74',
      dependencyFailureRatio: '0.10',
      upstreamDownServices: '',
      sampleAgeSeconds: '1',
    },
  },
  {
    id: 'cpu-saturation',
    category: 'resources',
    label: 'Saturación de CPU',
    explanation: 'Este caso simula que el procesador del servidor trabaja casi al cien por ciento de su capacidad por cálculos pesados o bucles ineficientes, provocando retrasos progresivos en todas las solicitudes.',
    values: {
      serviceId: 'microservices-products',
      serviceUp: 'true',
      requestsPerSecond: '65',
      http5xxRate: '0.008',
      httpP95Milliseconds: '480',
      cpuUsageRatio: '0.94',
      memoryUsageRatio: '0.55',
      dependencyFailureRatio: '0',
      upstreamDownServices: '',
      sampleAgeSeconds: '2',
    },
  },
  {
    id: 'memory-pressure',
    category: 'resources',
    label: 'Presión crítica de memoria',
    explanation: 'Este caso representa un consumo peligroso de memoria RAM cercano al límite disponible, situación que suele preceder a congelamientos bruscos o reinicios forzados del servicio.',
    values: {
      serviceId: 'microservices-orders',
      serviceUp: 'true',
      requestsPerSecond: '34',
      http5xxRate: '0.006',
      httpP95Milliseconds: '390',
      cpuUsageRatio: '0.48',
      memoryUsageRatio: '0.93',
      dependencyFailureRatio: '0',
      upstreamDownServices: '',
      sampleAgeSeconds: '2',
    },
  },
  {
    id: 'resource-exhaustion',
    category: 'resources',
    label: 'Agotamiento total de recursos',
    explanation: 'Este caso simula que tanto el procesador como la memoria llegaron a su límite al mismo tiempo, dejando al servicio al borde de quedar completamente inaccesible si no se interviene de inmediato.',
    values: {
      serviceId: 'microservices-products',
      serviceUp: 'true',
      requestsPerSecond: '110',
      http5xxRate: '0.09',
      httpP95Milliseconds: '1120',
      cpuUsageRatio: '0.96',
      memoryUsageRatio: '0.95',
      dependencyFailureRatio: '0',
      upstreamDownServices: '',
      sampleAgeSeconds: '1',
    },
  },
  {
    id: 'dependency',
    category: 'dependencies',
    label: 'Caída de dependencia upstream',
    explanation: 'Este caso simula un fallo en cascada donde Pedidos está sano pero no logra comunicarse con Productos porque ese servicio externo dejó de responder, propagando errores hacia el usuario final.',
    values: {
      serviceId: 'microservices-orders',
      serviceUp: 'true',
      requestsPerSecond: '12',
      http5xxRate: '0.05',
      httpP95Milliseconds: '640',
      cpuUsageRatio: '0.30',
      memoryUsageRatio: '0.48',
      dependencyFailureRatio: '0.75',
      upstreamDownServices: 'microservices-products',
      sampleAgeSeconds: '1',
    },
  },
  {
    id: 'dependency-partial',
    category: 'dependencies',
    label: 'Fallo intermitente de dependencias',
    explanation: 'Este caso simula inestabilidad parcial en la comunicación entre microservicios, donde algunas consultas internas fallan y disparan reintentos que elevan el tiempo total de respuesta.',
    values: {
      serviceId: 'microservices-orders',
      serviceUp: 'true',
      requestsPerSecond: '28',
      http5xxRate: '0.025',
      httpP95Milliseconds: '540',
      cpuUsageRatio: '0.40',
      memoryUsageRatio: '0.52',
      dependencyFailureRatio: '0.35',
      upstreamDownServices: 'microservices-products',
      sampleAgeSeconds: '2',
    },
  },
]

const SIMULATOR_SERVICE_OPTIONS = [
  { value: 'microservices-orders', label: 'Pedidos' },
  { value: 'microservices-products', label: 'Productos' },
  { value: 'microservices-auth', label: 'Auth' },
]

const SIMULATOR_UPSTREAM_OPTIONS = [
  { value: '', label: 'Ninguna dependencia caída' },
  { value: 'microservices-products', label: 'Productos caído' },
  { value: 'microservices-auth', label: 'Auth caído' },
  { value: 'microservices-orders', label: 'Pedidos caído' },
  { value: 'microservices-products, microservices-auth', label: 'Productos y Auth caídos' },
]

const initialFormState: EvaluatorFormState = {
  applicationId: '',
  ...PRESETS[0].values,
}

function parseNullableNumber(raw: string): number | null {
  const trimmed = raw.trim()
  if (!trimmed) return null
  const parsed = Number(trimmed)
  return Number.isFinite(parsed) ? parsed : null
}

function formatCategory(category: RuleDefinition['category']): string {
  switch (category) {
    case 'HEALTH': return 'Salud'
    case 'DIAGNOSIS': return 'Diagnóstico'
    case 'RISK_ASSESSMENT': return 'Riesgo'
  }
}

function formatRiskScore(score: number | null): string {
  return score === null ? 'Desconocido' : `${(score * 100).toFixed(1)}%`
}

function riskTone(level: string): 'green' | 'orange' | 'red' | 'indigo' {
  if (level === 'LOW') return 'green'
  if (level === 'MEDIUM') return 'orange'
  if (level === 'HIGH' || level === 'CRITICAL') return 'red'
  return 'indigo'
}

function humanRuleExplanation(rule: MatchedRuleResult): string {
  switch (rule.ruleId) {
    case 'rule-telemetry-stale':
      return rule.triggered
        ? 'Prometheus dejó de entregar muestras recientes; revisa que el recolector y los servicios estén activos.'
        : 'Las métricas llegan al día dentro del límite de tiempo configurado.'
    case 'rule-service-down':
      return rule.triggered
        ? 'Al menos un servicio no responde en su puerto de salud; puedes reiniciarlo o levantarlo desde Servicios.'
        : 'Todos los servicios evaluados están respondiendo correctamente.'
    case 'rule-dependency-cascade':
      return rule.triggered
        ? 'Un servicio falla porque una dependencia aguas arriba dejó de responder.'
        : 'Las dependencias entre servicios están operando sin fallos en cascada.'
    case 'rule-http-5xx-spike':
      return rule.triggered
        ? 'El porcentaje de errores internos del servidor (5xx) superó el límite tolerado.'
        : 'Las respuestas HTTP 5xx se mantienen por debajo del umbral permitido.'
    case 'rule-latency-p95-high':
      return rule.triggered
        ? 'El tiempo de respuesta p95 es más lento de lo esperado y afecta la experiencia.'
        : 'Los tiempos de respuesta están dentro del rango saludable.'
    case 'rule-resource-saturation':
      return rule.triggered
        ? 'El consumo de CPU o memoria superó el límite configurado y puede degradar el rendimiento.'
        : 'El uso de CPU y memoria se mantiene en niveles estables.'
    default:
      return rule.triggered
        ? 'Esta regla detectó una anomalía que requiere atención operativa.'
        : 'Condición verificada dentro de los parámetros normales.'
  }
}

function isEditableRule(ruleId: string): boolean {
  return [
    'rule-telemetry-stale',
    'rule-http-5xx-spike',
    'rule-latency-p95-high',
    'rule-resource-saturation',
  ].includes(ruleId)
}

function RuleThresholdInlineEditor({
  ruleId,
  thresholds,
  saving,
  onSave,
  onCancel,
}: {
  ruleId: string
  thresholds: RuleThresholds
  saving: boolean
  onSave: (next: RuleThresholds) => Promise<void>
  onCancel: () => void
}) {
  const [staleSec, setStaleSec] = useState(String(thresholds.staleAfterSeconds))
  const [errPct, setErrPct] = useState(String(Number((thresholds.http5xxRateThreshold * 100).toFixed(2))))
  const [latMs, setLatMs] = useState(String(thresholds.latencyP95MsThreshold))
  const [cpuPct, setCpuPct] = useState(String(Number((thresholds.cpuUsageThreshold * 100).toFixed(1))))
  const [memPct, setMemPct] = useState(String(Number((thresholds.memoryUsageThreshold * 100).toFixed(1))))

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const next: RuleThresholds = { ...thresholds }
    if (ruleId === 'rule-telemetry-stale') {
      const val = Math.min(Math.max(Math.round(Number(staleSec) || 15), 1), 300)
      next.staleAfterSeconds = val
    } else if (ruleId === 'rule-http-5xx-spike') {
      const val = Math.min(Math.max((Number(errPct) || 1) / 100, 0), 1)
      next.http5xxRateThreshold = val
    } else if (ruleId === 'rule-latency-p95-high') {
      const val = Math.max(Math.round(Number(latMs) || 500), 1)
      next.latencyP95MsThreshold = val
    } else if (ruleId === 'rule-resource-saturation') {
      next.cpuUsageThreshold = Math.min(Math.max((Number(cpuPct) || 85) / 100, 0), 1)
      next.memoryUsageThreshold = Math.min(Math.max((Number(memPct) || 85) / 100, 0), 1)
    }
    await onSave(next)
  }

  return (
    <form className="rule-inline-editor" onSubmit={(event) => void submit(event)}>
      <div className="rule-inline-editor-fields">
        {ruleId === 'rule-telemetry-stale' && (
          <div className="form-field">
            <label htmlFor={`edit-${ruleId}`}>Máximo sin datos frescos (segundos)</label>
            <input id={`edit-${ruleId}`} type="number" min="1" max="300" required value={staleSec} onChange={(e) => setStaleSec(e.target.value)} />
          </div>
        )}
        {ruleId === 'rule-http-5xx-spike' && (
          <div className="form-field">
            <label htmlFor={`edit-${ruleId}`}>Tolerancia máxima de errores 5xx (%)</label>
            <input id={`edit-${ruleId}`} type="number" step="0.1" min="0" max="100" required value={errPct} onChange={(e) => setErrPct(e.target.value)} />
          </div>
        )}
        {ruleId === 'rule-latency-p95-high' && (
          <div className="form-field">
            <label htmlFor={`edit-${ruleId}`}>Latencia p95 máxima (ms)</label>
            <input id={`edit-${ruleId}`} type="number" step="10" min="1" required value={latMs} onChange={(e) => setLatMs(e.target.value)} />
          </div>
        )}
        {ruleId === 'rule-resource-saturation' && (
          <>
            <div className="form-field">
              <label htmlFor={`edit-${ruleId}-cpu`}>Límite de CPU (%)</label>
              <input id={`edit-${ruleId}-cpu`} type="number" step="1" min="1" max="100" required value={cpuPct} onChange={(e) => setCpuPct(e.target.value)} />
            </div>
            <div className="form-field">
              <label htmlFor={`edit-${ruleId}-mem`}>Límite de memoria (%)</label>
              <input id={`edit-${ruleId}-mem`} type="number" step="1" min="1" max="100" required value={memPct} onChange={(e) => setMemPct(e.target.value)} />
            </div>
          </>
        )}
      </div>
      <div className="inline-actions">
        <button type="submit" className="button button-primary crud-action-btn" disabled={saving}>
          {saving ? 'Guardando…' : 'Guardar umbral'}
        </button>
        <button type="button" className="button button-secondary crud-action-btn" disabled={saving} onClick={onCancel}>
          Cancelar
        </button>
      </div>
    </form>
  )
}

function MatchedRuleList({ rules }: { rules: MatchedRuleResult[] }) {
  if (rules.length === 0) {
    return <p className="data-limit">No hay reglas evaluadas para esta observación.</p>
  }

  return (
    <div className="rules-matte-card">
      <table className="rules-matte-table">
        <thead>
          <tr>
            <th>Regla</th>
            <th>Categoría</th>
            <th>Estado</th>
            <th>Observado / Umbral</th>
          </tr>
        </thead>
        <tbody>
          {rules.map((rule) => (
            <tr key={rule.ruleId}>
              <td><strong>{rule.ruleName}</strong></td>
              <td><span className="pill-badge">{formatCategory(rule.category)}</span></td>
              <td>
                <span className="rules-status-inline">
                  <span className={`traffic-dot ${rule.triggered ? 'tone-red' : 'tone-green'}`} aria-hidden="true" />
                  <span>{rule.triggered ? 'Activada' : 'Sin disparo'}</span>
                </span>
              </td>
              <td className="rules-metric-cell">
                {formatRuleMetricValue(rule.observedValue)}
                {' / '}
                {rule.threshold === null ? '—' : formatRuleMetricValue(rule.threshold)}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

type ConditionMetricKey = 'p95' | 'http5xx' | 'cpu' | 'ram' | 'serviceUp' | 'dependencies' | 'stale' | 'rps'
type ConditionOperator = '>' | '>=' | '<' | '<=' | '=='

interface ConditionMetricSpec {
  key: ConditionMetricKey
  label: string
  token: string
  unit: string
  kind: 'number' | 'boolean'
  defaultOperator: ConditionOperator
  defaultValue: string
  presets: Array<{ value: string; label: string }>
}

const CONDITION_METRICS: ConditionMetricSpec[] = [
  {
    key: 'p95',
    label: 'Latencia p95',
    token: 'p95',
    unit: 'ms',
    kind: 'number',
    defaultOperator: '>',
    defaultValue: '500',
    presets: [
      { value: '250', label: '250 ms' },
      { value: '500', label: '500 ms' },
      { value: '800', label: '800 ms' },
      { value: '1000', label: '1000 ms (1 s)' },
      { value: '2000', label: '2000 ms (2 s)' },
    ],
  },
  {
    key: 'http5xx',
    label: 'Errores HTTP 5xx',
    token: 'http5xx',
    unit: '%',
    kind: 'number',
    defaultOperator: '>',
    defaultValue: '5',
    presets: [
      { value: '1', label: '1%' },
      { value: '2', label: '2%' },
      { value: '5', label: '5%' },
      { value: '10', label: '10%' },
      { value: '25', label: '25%' },
    ],
  },
  {
    key: 'cpu',
    label: 'Uso de CPU',
    token: 'cpu',
    unit: '%',
    kind: 'number',
    defaultOperator: '>',
    defaultValue: '85',
    presets: [
      { value: '70', label: '70%' },
      { value: '80', label: '80%' },
      { value: '85', label: '85%' },
      { value: '90', label: '90%' },
      { value: '95', label: '95%' },
    ],
  },
  {
    key: 'ram',
    label: 'Uso de memoria RAM',
    token: 'ram',
    unit: '%',
    kind: 'number',
    defaultOperator: '>',
    defaultValue: '85',
    presets: [
      { value: '70', label: '70%' },
      { value: '80', label: '80%' },
      { value: '85', label: '85%' },
      { value: '90', label: '90%' },
      { value: '95', label: '95%' },
    ],
  },
  {
    key: 'serviceUp',
    label: 'Estado del servicio',
    token: 'serviceUp',
    unit: '',
    kind: 'boolean',
    defaultOperator: '==',
    defaultValue: 'false',
    presets: [
      { value: 'false', label: 'Caído (false)' },
      { value: 'true', label: 'Activo (true)' },
    ],
  },
  {
    key: 'dependencies',
    label: 'Fallo de dependencias',
    token: 'dependencyFailure',
    unit: '%',
    kind: 'number',
    defaultOperator: '>=',
    defaultValue: '50',
    presets: [
      { value: '25', label: '25%' },
      { value: '50', label: '50%' },
      { value: '75', label: '75%' },
      { value: '100', label: '100%' },
    ],
  },
  {
    key: 'stale',
    label: 'Antigüedad de telemetría',
    token: 'sampleAge',
    unit: 's',
    kind: 'number',
    defaultOperator: '>',
    defaultValue: '15',
    presets: [
      { value: '10', label: '10 s' },
      { value: '15', label: '15 s' },
      { value: '30', label: '30 s' },
      { value: '60', label: '60 s' },
      { value: '120', label: '120 s' },
    ],
  },
  {
    key: 'rps',
    label: 'Solicitudes por segundo',
    token: 'rps',
    unit: 'req/s',
    kind: 'number',
    defaultOperator: '>',
    defaultValue: '100',
    presets: [
      { value: '10', label: '10 req/s' },
      { value: '50', label: '50 req/s' },
      { value: '100', label: '100 req/s' },
      { value: '250', label: '250 req/s' },
      { value: '500', label: '500 req/s' },
    ],
  },
]

const NUMERIC_OPERATORS: Array<{ value: ConditionOperator; label: string }> = [
  { value: '>', label: 'Mayor que (>)' },
  { value: '>=', label: 'Mayor o igual (>=)' },
  { value: '<', label: 'Menor que (<)' },
  { value: '<=', label: 'Menor o igual (<=)' },
  { value: '==', label: 'Igual a (==)' },
]

const CONDITION_WINDOWS = [
  { value: '', label: 'Inmediato' },
  { value: 'durante 15 s', label: 'Durante 15 s' },
  { value: 'durante 30 s', label: 'Durante 30 s' },
  { value: 'durante 60 s', label: 'Durante 60 s' },
  { value: 'durante 5 min', label: 'Durante 5 min' },
]

function buildConditionSummary(
  metric: ConditionMetricSpec,
  operator: ConditionOperator,
  value: string,
  windowText: string,
): string {
  const cleanVal = value.trim() || metric.defaultValue
  const unitPart = metric.unit ? ` ${metric.unit}` : ''
  const windowPart = windowText ? ` ${windowText}` : ''
  return `${metric.token} ${operator} ${cleanVal}${unitPart}${windowPart}`
}

export function RulesPage({ embedded = false }: { embedded?: boolean } = {}) {
  const { session, csrfToken } = useAuth()
  const { activeApp, refreshMs } = useActiveApplication()
  const { lastEvent } = useLiveEvents()
  const [stateFilter, setStateFilter] = useState<'all' | 'triggered' | 'ok'>('all')
  const [categoryFilter, setCategoryFilter] = useState<'ALL' | RuleCategory>('ALL')
  const [selectedRuleId, setSelectedRuleId] = useState<string | null>(null)
  const [createSheetOpen, setCreateSheetOpen] = useState(false)
  const [testsSheetOpen, setTestsSheetOpen] = useState(false)
  const [testsTab, setTestsTab] = useState<'fire' | 'simulator'>('fire')
  const [initialSkeleton, setInitialSkeleton] = useState(true)
  const [appDetail, setAppDetail] = useState<SupervisedApplicationDetail | null>(null)
  const [savingThreshold, setSavingThreshold] = useState(false)
  const [thresholdFeedback, setThresholdFeedback] = useState<{ kind: 'success' | 'error'; text: string } | null>(null)
  const [newRuleName, setNewRuleName] = useState('')
  const [newRuleCategory, setNewRuleCategory] = useState<RuleCategory>('HEALTH')
  const [newRuleSeverity, setNewRuleSeverity] = useState<RuleSeverity>('WARNING')
  const [condMetricKey, setCondMetricKey] = useState<ConditionMetricKey>('p95')
  const [condOperator, setCondOperator] = useState<ConditionOperator>('>')
  const [condPresetValue, setCondPresetValue] = useState<string>('500')
  const [condCustomValue, setCondCustomValue] = useState<string>('500')
  const [condWindow, setCondWindow] = useState<string>('durante 60 s')
  const [newRuleDescription, setNewRuleDescription] = useState('')
  const [newRuleEnabled, setNewRuleEnabled] = useState(true)
  const [newRuleEligible, setNewRuleEligible] = useState(false)
  const [creatingRule, setCreatingRule] = useState(false)
  const [deletingRuleId, setDeletingRuleId] = useState<string | null>(null)
  const [createFeedback, setCreateFeedback] = useState<{ kind: 'success' | 'error'; text: string } | null>(null)
  const timerRef = useRef<number | null>(null)
  const isAdmin = isAdminOrDev(session?.role)

  const activeConditionMetric = CONDITION_METRICS.find((m) => m.key === condMetricKey) ?? CONDITION_METRICS[0]
  const resolvedConditionValue = condPresetValue === '__custom__' ? condCustomValue : condPresetValue
  const builtConditionSummary = buildConditionSummary(
    activeConditionMetric,
    condOperator,
    resolvedConditionValue,
    condWindow,
  )

  const handleMetricChange = (nextKey: ConditionMetricKey) => {
    const spec = CONDITION_METRICS.find((m) => m.key === nextKey) ?? CONDITION_METRICS[0]
    setCondMetricKey(spec.key)
    setCondOperator(spec.defaultOperator)
    setCondPresetValue(spec.defaultValue)
    setCondCustomValue(spec.defaultValue)
  }

  useEffect(() => {
    if (!session || !activeApp?.id) return
    let active = true
    void getApplication(session.accessToken, activeApp.id)
      .then((detail) => { if (active) setAppDetail(detail) })
      .catch(() => { /* non-blocking */ })
    return () => { active = false }
  }, [session, activeApp?.id])

  const handleSaveThresholds = async (nextThresholds: RuleThresholds) => {
    if (!session || !isAdmin || !appDetail) return
    setSavingThreshold(true)
    setThresholdFeedback(null)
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
      setThresholdFeedback({ kind: 'success', text: `Umbral guardado para ${updated.name}.` })
      assessment.reload()
    } catch (error) {
      setThresholdFeedback({ kind: 'error', text: getApiErrorMessage(error) })
    } finally {
      setSavingThreshold(false)
    }
  }

  const loadCatalog = useCallback(() => getRules(session!.accessToken), [session])
  const loadAssessment = useCallback(async () => {
    const data = await getRuleAssessment(session!.accessToken)
    return data
  }, [session])
  const loadApplications = useCallback(() => listApplications(session!.accessToken), [session])

  const catalog = useResource(loadCatalog)
  const assessment = useResource(loadAssessment, lastEvent, refreshMs)
  const applications = useResource(loadApplications)

  const [form, setForm] = useState<EvaluatorFormState>(initialFormState)
  const [presetCategory, setPresetCategory] = useState<PresetCategoryKey>(PRESETS[0].category)
  const [selectedPresetId, setSelectedPresetId] = useState<string>(PRESETS[0].id)
  const [evaluating, setEvaluating] = useState(false)
  const [evalError, setEvalError] = useState('')
  const [evaluationResult, setEvaluationResult] = useState<RuleEvaluationResult | null>(null)
  const [simResultTab, setSimResultTab] = useState<'charts' | 'values' | 'advice'>('charts')

  const categoryPresets = PRESETS.filter((item) => item.category === presetCategory)
  const activePreset = PRESETS.find((item) => item.id === selectedPresetId) ?? categoryPresets[0] ?? PRESETS[0]

  useEffect(() => {
    const t = window.setTimeout(() => setInitialSkeleton(false), SECTION_SKELETON_MS)
    return () => {
      window.clearTimeout(t)
      if (timerRef.current !== null) window.clearTimeout(timerRef.current)
    }
  }, [])

  useEffect(() => {
    if (!selectedRuleId && !createSheetOpen && !testsSheetOpen) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setSelectedRuleId(null)
        setCreateSheetOpen(false)
        setTestsSheetOpen(false)
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [selectedRuleId, createSheetOpen, testsSheetOpen])

  const unifiedRules = useMemo<UnifiedRuleRow[]>(() => {
    const matchedList = assessment.status === 'ready' ? assessment.data.matchedRules : []
    const catalogList = catalog.status === 'ready' ? catalog.data.items : []
    const defById = new Map(catalogList.map((def) => [def.id, def]))
    const seen = new Set<string>()
    const rows: UnifiedRuleRow[] = []

    for (const m of matchedList) {
      const def = defById.get(m.ruleId) ?? null
      seen.add(m.ruleId)
      rows.push({
        id: m.ruleId,
        name: m.ruleName,
        category: m.category,
        triggered: m.triggered,
        enabled: def ? def.enabled : true,
        observedValue: m.observedValue,
        threshold: m.threshold,
        matched: m,
        definition: def,
      })
    }
    for (const def of catalogList) {
      if (seen.has(def.id)) continue
      rows.push({
        id: def.id,
        name: def.name,
        category: def.category,
        triggered: null,
        enabled: def.enabled,
        observedValue: null,
        threshold: null,
        matched: null,
        definition: def,
      })
    }
    return rows
  }, [assessment, catalog])

  const filteredRules = useMemo(() => {
    return unifiedRules.filter((rule) => {
      if (stateFilter === 'triggered' && rule.triggered !== true) return false
      if (stateFilter === 'ok' && rule.triggered === true) return false
      if (categoryFilter !== 'ALL' && rule.category !== categoryFilter) return false
      return true
    })
  }, [unifiedRules, stateFilter, categoryFilter])

  const selectedRule = selectedRuleId
    ? unifiedRules.find((item) => item.id === selectedRuleId) ?? null
    : null

  const applyPreset = (preset: PresetScenario) => {
    setPresetCategory(preset.category)
    setSelectedPresetId(preset.id)
    setForm((current) => ({
      ...current,
      ...preset.values,
    }))
    setEvalError('')
  }

  const handlePresetCategoryChange = (nextCategory: PresetCategoryKey) => {
    setPresetCategory(nextCategory)
    const first = PRESETS.find((item) => item.category === nextCategory)
    if (first) {
      applyPreset(first)
    }
  }

  const handlePresetSelect = (presetId: string) => {
    const chosen = PRESETS.find((item) => item.id === presetId)
    if (chosen) {
      applyPreset(chosen)
    }
  }

  const handleCreateRule = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (!session || !isAdmin || creatingRule) return
    setCreatingRule(true)
    setCreateFeedback(null)
    try {
      const csrf = csrfToken ?? await loadCsrfToken()
      const created = await createRule(session.accessToken, csrf, {
        name: newRuleName.trim(),
        category: newRuleCategory,
        severity: newRuleSeverity,
        conditionSummary: builtConditionSummary,
        description: newRuleDescription.trim(),
        enabled: newRuleEnabled,
        eligibleForDecision: newRuleEligible,
      })
      setNewRuleName('')
      setNewRuleDescription('')
      setCreateFeedback({ kind: 'success', text: `Regla «${created.name}» creada y guardada en el catálogo.` })
      catalog.reload()
      setCreateSheetOpen(false)
    } catch (error) {
      setCreateFeedback({ kind: 'error', text: getApiErrorMessage(error) })
    } finally {
      setCreatingRule(false)
    }
  }

  const handleDeleteRule = async (ruleId: string) => {
    if (!session || !isAdmin || deletingRuleId) return
    setDeletingRuleId(ruleId)
    try {
      const csrf = csrfToken ?? await loadCsrfToken()
      await deleteRule(session.accessToken, csrf, ruleId)
      if (selectedRuleId === ruleId) setSelectedRuleId(null)
      catalog.reload()
    } finally {
      setDeletingRuleId(null)
    }
  }

  const handleEvaluate = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (!session) return

    const serviceId = form.serviceId.trim()
    if (!serviceId) {
      setEvalError('Indica el identificador del servicio a evaluar.')
      return
    }

    setEvaluating(true)
    setEvalError('')
    try {
      const csrf = csrfToken ?? await loadCsrfToken()
      const upstream = form.upstreamDownServices
        .split(',')
        .map((item) => item.trim())
        .filter(Boolean)

      const payload: RuleEvaluationRequest = {
        ...(form.applicationId ? { applicationId: form.applicationId } : {}),
        serviceId,
        serviceUp: form.serviceUp === 'null' ? null : form.serviceUp === 'true',
        requestsPerSecond: parseNullableNumber(form.requestsPerSecond),
        http5xxRate: parseNullableNumber(form.http5xxRate),
        httpP95Milliseconds: parseNullableNumber(form.httpP95Milliseconds),
        cpuUsageRatio: parseNullableNumber(form.cpuUsageRatio),
        memoryUsageRatio: parseNullableNumber(form.memoryUsageRatio),
        dependencyFailureRatio: parseNullableNumber(form.dependencyFailureRatio),
        upstreamDownServices: upstream,
        sampleAgeSeconds: parseNullableNumber(form.sampleAgeSeconds),
      }

      const result = await evaluateRules(session.accessToken, csrf, payload)
      setEvaluationResult(result)
      setSimResultTab('charts')
    } catch (error) {
      setEvalError(getApiErrorMessage(error))
    } finally {
      setEvaluating(false)
    }
  }

  const riskBadge = assessment.status === 'ready'
    ? {
        scoreText: formatRiskScore(assessment.data.riskScore),
        levelLabel: localizeOperationalLabel(assessment.data.riskLevel),
        tone: riskTone(assessment.data.riskLevel) === 'orange' ? 'amber' : riskTone(assessment.data.riskLevel),
      }
    : null

  return (
    <div className="page-stack">
      {!embedded && (
        <div className="page-heading">
          <div>
            <h2>Reglas</h2>
            <p>Evaluación determinista de salud, diagnóstico y riesgo operativo.</p>
          </div>
        </div>
      )}

      {initialSkeleton ? (
        <RulesSkeleton label="Cargando motor de reglas…" />
      ) : (
        <>
          <div className="rules-unified-toolbar">
            <div className="rules-toolbar-filters">
              <IosSelect
                ariaLabel="Filtrar por estado de disparo"
                value={stateFilter}
                options={[
                  { value: 'all', label: `Todas (${unifiedRules.length})` },
                  { value: 'triggered', label: `Activadas (${unifiedRules.filter((r) => r.triggered === true).length})` },
                  { value: 'ok', label: `Sin disparo (${unifiedRules.filter((r) => r.triggered !== true).length})` },
                ]}
                onChange={setStateFilter}
              />
              <IosSelect
                ariaLabel="Filtrar por categoría"
                icon="sliders"
                value={categoryFilter}
                options={[
                  { value: 'ALL', label: 'Todas las categorías' },
                  { value: 'HEALTH', label: 'Salud' },
                  { value: 'DIAGNOSIS', label: 'Diagnóstico' },
                  { value: 'RISK_ASSESSMENT', label: 'Riesgo' },
                ]}
                onChange={setCategoryFilter}
              />
            </div>

            <div className="rules-toolbar-actions">
              {riskBadge && (
                <span className="rules-risk-badge" title={`Nivel de riesgo: ${riskBadge.levelLabel}`}>
                  <span className={`traffic-dot tone-${riskBadge.tone}`} aria-hidden="true" />
                  <span>Riesgo</span>
                  <strong>{riskBadge.scoreText}</strong>
                </span>
              )}

              <button
                type="button"
                className="training-cfg-ghost-btn rules-tests-btn"
                onClick={() => setTestsSheetOpen(true)}
              >
                <SfIcon name="bolt" size={14} />
                <span>Pruebas y caos</span>
              </button>

              {isAdmin && (
                <button
                  type="button"
                  className="training-cfg-save-btn"
                  onClick={() => {
                    setCreateFeedback(null)
                    setCreateSheetOpen(true)
                  }}
                >
                  + Nueva regla
                </button>
              )}
            </div>
          </div>

          {thresholdFeedback && (
            <p
              className={thresholdFeedback.kind === 'error' ? 'field-error' : 'feedback-success'}
              role={thresholdFeedback.kind === 'error' ? 'alert' : 'status'}
            >
              {thresholdFeedback.text}
            </p>
          )}

          {createFeedback && !createSheetOpen && (
            <p
              className={createFeedback.kind === 'error' ? 'field-error' : 'feedback-success'}
              role={createFeedback.kind === 'error' ? 'alert' : 'status'}
            >
              {createFeedback.text}
            </p>
          )}

          <ResourceMessage state={assessment} onRetry={assessment.reload} loadingFallback={<OverviewSectionSkeleton cards={3} charts={0} />}>
            {() => (
              filteredRules.length === 0 ? (
                <EmptyState>No hay reglas que coincidan con este filtro.</EmptyState>
              ) : (
                <div className="rules-matte-card">
                  <table className="rules-matte-table" aria-label="Reglas de supervisión">
                    <thead>
                      <tr>
                        <th>Regla</th>
                        <th>Categoría</th>
                        <th>Estado</th>
                        <th>Observado / Umbral</th>
                      </tr>
                    </thead>
                    <tbody>
                      {filteredRules.map((rule) => {
                        const statusTone = rule.triggered === true
                          ? 'tone-red'
                          : rule.triggered === false
                            ? 'tone-green'
                            : rule.enabled
                              ? 'tone-green'
                              : 'tone-gray'
                        const statusLabel = rule.triggered === true
                          ? 'Activada'
                          : rule.triggered === false
                            ? 'Sin disparo'
                            : rule.enabled
                              ? 'Activa'
                              : 'Inactiva'
                        return (
                          <tr
                            key={rule.id}
                            className="rules-matte-row"
                            onClick={() => setSelectedRuleId(rule.id)}
                          >
                            <td><strong>{rule.name}</strong></td>
                            <td>
                              <span className="rules-cat-pill">{formatCategory(rule.category)}</span>
                            </td>
                            <td>
                              <span className="rules-status-inline">
                                <span className={`traffic-dot ${statusTone}`} aria-hidden="true" />
                                <span>{statusLabel}</span>
                              </span>
                            </td>
                            <td className="rules-metric-cell">
                              <span>
                                {rule.observedValue === null ? '—' : formatRuleMetricValue(rule.observedValue)}
                                {' / '}
                                {rule.threshold === null ? '—' : formatRuleMetricValue(rule.threshold)}
                              </span>
                              <SfIcon name="chevronLeft" size={13} className="rule-row-chevron" aria-hidden="true" />
                            </td>
                          </tr>
                        )
                      })}
                    </tbody>
                  </table>
                </div>
              )
            )}
          </ResourceMessage>

          {/* Sheet 1: Rule technical detail & threshold editor */}
          {selectedRule && createPortal(
            <div
              className="settings-sheet-backdrop"
              role="presentation"
              onClick={(event) => {
                if (event.target === event.currentTarget) setSelectedRuleId(null)
              }}
            >
              <aside className="settings-sheet-panel settings-sheet-panel-sm" role="dialog" aria-modal="true" aria-label={selectedRule.name}>
                <div className="settings-sheet-top">
                  <div className="settings-sheet-header">
                    <div>
                      <h3>{selectedRule.name}</h3>
                      <p><code>{selectedRule.id}</code></p>
                    </div>
                    <button
                      type="button"
                      className="settings-sheet-close-btn"
                      onClick={() => setSelectedRuleId(null)}
                      aria-label="Cerrar detalle de regla"
                    >
                      ×
                    </button>
                  </div>
                </div>

                <section className="settings-sheet-body">
                  <div className="rules-detail-grid">
                    <div className="rules-detail-item">
                      <span>Categoría</span>
                      <strong>{formatCategory(selectedRule.category)}</strong>
                    </div>
                    <div className="rules-detail-item">
                      <span>Severidad</span>
                      <strong>
                        {selectedRule.definition ? localizeOperationalLabel(selectedRule.definition.severity) : 'Determinista'}
                      </strong>
                    </div>
                    <div className="rules-detail-item">
                      <span>Estado en vivo</span>
                      <strong className="rules-status-inline">
                        <span
                          className={`traffic-dot ${selectedRule.triggered === true ? 'tone-red' : selectedRule.enabled ? 'tone-green' : 'tone-gray'}`}
                          aria-hidden="true"
                        />
                        <span>
                          {selectedRule.triggered === true
                            ? 'Activada'
                            : selectedRule.triggered === false
                              ? 'Sin disparo'
                              : selectedRule.enabled
                                ? 'Activa'
                                : 'Inactiva'}
                        </span>
                      </strong>
                    </div>
                    <div className="rules-detail-item">
                      <span>Observado / Umbral</span>
                      <strong>
                        {selectedRule.observedValue === null ? '—' : formatRuleMetricValue(selectedRule.observedValue)}
                        {' / '}
                        {selectedRule.threshold === null ? '—' : formatRuleMetricValue(selectedRule.threshold)}
                      </strong>
                    </div>
                  </div>

                  {selectedRule.definition?.conditionSummary && (
                    <div className="rules-detail-block">
                      <span className="rules-detail-label">Condición</span>
                      <code>{selectedRule.definition.conditionSummary}</code>
                    </div>
                  )}

                  {(selectedRule.matched?.reason || selectedRule.definition?.description) && (
                    <div className="rules-detail-block">
                      <span className="rules-detail-label">Decisión y explicación</span>
                      {selectedRule.matched && <p><strong>{selectedRule.matched.reason}</strong></p>}
                      <p>{selectedRule.matched ? humanRuleExplanation(selectedRule.matched) : selectedRule.definition?.description}</p>
                    </div>
                  )}

                  {selectedRule.definition && (
                    <div className="rules-detail-block">
                      <span className="rules-detail-label">Elegibilidad</span>
                      <p>{selectedRule.definition.eligibleForDecision ? 'Elegible para decisión operativa' : 'Solo observación / diagnóstico'}</p>
                    </div>
                  )}

                  {isAdmin && appDetail?.thresholds && isEditableRule(selectedRule.id) && (
                    <div className="rules-detail-editor">
                      <span className="rules-detail-label">Editar umbral</span>
                      <RuleThresholdInlineEditor
                        ruleId={selectedRule.id}
                        thresholds={appDetail.thresholds}
                        saving={savingThreshold}
                        onSave={async (next) => {
                          await handleSaveThresholds(next)
                          setSelectedRuleId(null)
                        }}
                        onCancel={() => setSelectedRuleId(null)}
                      />
                    </div>
                  )}

                  {isAdmin && selectedRule.id.startsWith('rule-custom-') && (
                    <div className="inline-actions">
                      <button
                        type="button"
                        className="button button-secondary button-danger"
                        disabled={deletingRuleId === selectedRule.id}
                        onClick={() => void handleDeleteRule(selectedRule.id)}
                      >
                        {deletingRuleId === selectedRule.id ? 'Eliminando…' : 'Eliminar regla'}
                      </button>
                    </div>
                  )}
                </section>
              </aside>
            </div>,
            document.body,
          )}

          {/* Sheet 2: Create new rule */}
          {createSheetOpen && isAdmin && createPortal(
            <div
              className="settings-sheet-backdrop"
              role="presentation"
              onClick={(event) => {
                if (event.target === event.currentTarget) setCreateSheetOpen(false)
              }}
            >
              <aside className="settings-sheet-panel" role="dialog" aria-modal="true" aria-label="Nueva regla">
                <div className="settings-sheet-top">
                  <div className="settings-sheet-header">
                    <div>
                      <h3>Nueva regla</h3>
                    </div>
                    <button
                      type="button"
                      className="settings-sheet-close-btn"
                      onClick={() => setCreateSheetOpen(false)}
                      aria-label="Cerrar panel"
                    >
                      ×
                    </button>
                  </div>
                </div>

                <form className="evaluator-form settings-sheet-form" onSubmit={(event) => void handleCreateRule(event)}>
                  <div className="settings-sheet-scroll">
                    <div className="form-grid">
                      <div className="form-field">
                        <label htmlFor="new-rule-name">Nombre de la regla</label>
                        <input
                          id="new-rule-name"
                          type="text"
                          required
                          placeholder="Latencia crítica en pagos"
                          value={newRuleName}
                          onChange={(e) => setNewRuleName(e.target.value)}
                        />
                      </div>

                      <div className="form-field">
                        <label htmlFor="new-rule-category">Categoría</label>
                        <IosSelect
                          id="new-rule-category"
                          ariaLabel="Categoría de la regla"
                          icon="sliders"
                          fullWidth
                          value={newRuleCategory}
                          options={[
                            { value: 'HEALTH', label: 'Salud' },
                            { value: 'DIAGNOSIS', label: 'Diagnóstico' },
                            { value: 'RISK_ASSESSMENT', label: 'Riesgo' },
                          ]}
                          onChange={setNewRuleCategory}
                        />
                      </div>

                      <div className="form-field">
                        <label htmlFor="new-rule-severity">Severidad</label>
                        <IosSelect
                          id="new-rule-severity"
                          ariaLabel="Severidad de la regla"
                          icon="exclamation"
                          fullWidth
                          value={newRuleSeverity}
                          options={[
                            { value: 'INFO', label: 'Informativo' },
                            { value: 'WARNING', label: 'Advertencia' },
                            { value: 'CRITICAL', label: 'Crítico' },
                          ]}
                          onChange={setNewRuleSeverity}
                        />
                      </div>

                      <div className="form-field">
                        <label htmlFor="new-rule-metric">Señal / Métrica</label>
                        <IosSelect
                          id="new-rule-metric"
                          ariaLabel="Señal o métrica de la condición"
                          icon="waveform"
                          fullWidth
                          value={condMetricKey}
                          options={CONDITION_METRICS.map((m) => ({ value: m.key, label: m.label }))}
                          onChange={handleMetricChange}
                        />
                      </div>

                      <div className="form-field">
                        <label htmlFor="new-rule-operator">Operador</label>
                        <IosSelect
                          id="new-rule-operator"
                          ariaLabel="Operador de comparación"
                          icon="sliders"
                          fullWidth
                          value={condOperator}
                          options={
                            activeConditionMetric.kind === 'boolean'
                              ? [{ value: '==' as ConditionOperator, label: 'Es igual a (==)' }]
                              : NUMERIC_OPERATORS
                          }
                          onChange={setCondOperator}
                        />
                      </div>

                      <div className="form-field">
                        <label htmlFor="new-rule-threshold">Umbral</label>
                        <IosSelect
                          id="new-rule-threshold"
                          ariaLabel="Valor umbral"
                          icon="bolt"
                          fullWidth
                          value={condPresetValue}
                          options={
                            activeConditionMetric.kind === 'boolean'
                              ? activeConditionMetric.presets
                              : [...activeConditionMetric.presets, { value: '__custom__', label: 'Personalizado' }]
                          }
                          onChange={setCondPresetValue}
                        />
                      </div>

                      {condPresetValue === '__custom__' && activeConditionMetric.kind === 'number' && (
                        <div className="form-field">
                          <label htmlFor="new-rule-custom-val">Valor ({activeConditionMetric.unit})</label>
                          <input
                            id="new-rule-custom-val"
                            type="number"
                            step="any"
                            required
                            value={condCustomValue}
                            onChange={(e) => setCondCustomValue(e.target.value)}
                          />
                        </div>
                      )}

                      <div className="form-field">
                        <label htmlFor="new-rule-window">Ventana</label>
                        <IosSelect
                          id="new-rule-window"
                          ariaLabel="Ventana de evaluación"
                          icon="clock"
                          fullWidth
                          value={condWindow}
                          options={CONDITION_WINDOWS}
                          onChange={setCondWindow}
                        />
                      </div>

                      <div className="form-field" style={{ gridColumn: '1 / -1' }}>
                        <label htmlFor="new-rule-description">Explicación</label>
                        <input
                          id="new-rule-description"
                          type="text"
                          required
                          placeholder="Qué detecta y qué acción conviene tomar"
                          value={newRuleDescription}
                          onChange={(e) => setNewRuleDescription(e.target.value)}
                        />
                      </div>
                    </div>

                    <div className="rules-detail-block">
                      <span className="rules-detail-label">Condición generada</span>
                      <code>{builtConditionSummary}</code>
                    </div>

                    <div className="inline-actions">
                      <label className="checkbox-field" htmlFor="new-rule-enabled">
                        <input
                          id="new-rule-enabled"
                          type="checkbox"
                          checked={newRuleEnabled}
                          onChange={(e) => setNewRuleEnabled(e.target.checked)}
                        />
                        <span>Regla activa</span>
                      </label>
                      <label className="checkbox-field" htmlFor="new-rule-eligible">
                        <input
                          id="new-rule-eligible"
                          type="checkbox"
                          checked={newRuleEligible}
                          onChange={(e) => setNewRuleEligible(e.target.checked)}
                        />
                        <span>Elegible para decisión</span>
                      </label>
                    </div>

                    {createFeedback && (
                      <p
                        className={createFeedback.kind === 'error' ? 'field-error' : 'feedback-success'}
                        role={createFeedback.kind === 'error' ? 'alert' : 'status'}
                      >
                        {createFeedback.text}
                      </p>
                    )}
                  </div>

                  <div className="settings-form-footer">
                    <button type="button" className="button button-secondary" onClick={() => setCreateSheetOpen(false)}>
                      Cancelar
                    </button>
                    <button type="submit" className="training-cfg-save-btn" disabled={creatingRule}>
                      {creatingRule ? 'Guardando…' : 'Crear regla'}
                    </button>
                  </div>
                </form>
              </aside>
            </div>,
            document.body,
          )}

          {/* Sheet 3: Independent Load/Chaos k6 & Simulator sheet */}
          {testsSheetOpen && createPortal(
            <div
              className="settings-sheet-backdrop"
              role="presentation"
              onClick={(event) => {
                if (event.target === event.currentTarget) setTestsSheetOpen(false)
              }}
            >
              <aside className="settings-sheet-panel settings-sheet-panel-lg" role="dialog" aria-modal="true" aria-label="Pruebas y caos">
                <div className="settings-sheet-top">
                  <div className="settings-sheet-header">
                    <div>
                      <h3>Pruebas y caos</h3>
                    </div>
                    <button
                      type="button"
                      className="settings-sheet-close-btn"
                      onClick={() => setTestsSheetOpen(false)}
                      aria-label="Cerrar panel de pruebas"
                    >
                      ×
                    </button>
                  </div>
                  <div className="settings-sheet-tabs">
                    <div className="ios-segmented-control" role="tablist" aria-label="Modo de pruebas">
                      <button
                        type="button"
                        role="tab"
                        aria-selected={testsTab === 'fire'}
                        className={`ios-segment${testsTab === 'fire' ? ' is-active' : ''}`}
                        onClick={() => setTestsTab('fire')}
                      >
                        Carga y caos (k6)
                      </button>
                      <button
                        type="button"
                        role="tab"
                        aria-selected={testsTab === 'simulator'}
                        className={`ios-segment${testsTab === 'simulator' ? ' is-active' : ''}`}
                        onClick={() => setTestsTab('simulator')}
                      >
                        Simulador
                      </button>
                    </div>
                  </div>
                </div>

                <section className="settings-sheet-body">
                  {testsTab === 'fire' && (
                    <FireTestPanel thresholds={appDetail?.thresholds ?? null} onCompleted={() => assessment.reload()} />
                  )}

                  {testsTab === 'simulator' && (
                    <section className="training-cfg-card">
                      <div>
                        <h3>Evaluador determinista</h3>
                        <p>Elige un escenario predefinido o ajusta los parámetros para comprobar cómo reacciona el motor de reglas.</p>
                      </div>

                      <div className="form-grid">
                        <div className="form-field">
                          <label htmlFor="eval-preset-category">Categoría de escenario</label>
                          <IosSelect
                            id="eval-preset-category"
                            ariaLabel="Categoría de escenario"
                            icon="sliders"
                            fullWidth
                            value={presetCategory}
                            options={PRESET_CATEGORIES}
                            onChange={handlePresetCategoryChange}
                          />
                        </div>

                        <div className="form-field">
                          <label htmlFor="eval-preset-scenario">Escenario de prueba</label>
                          <IosSelect
                            id="eval-preset-scenario"
                            ariaLabel="Escenario de prueba"
                            icon="bolt"
                            fullWidth
                            value={activePreset.id}
                            options={categoryPresets.map((item) => ({ value: item.id, label: item.label }))}
                            onChange={handlePresetSelect}
                          />
                        </div>
                      </div>

                      <aside className="docc-callout">
                        <span className="docc-callout-title">
                          <SfIcon name="shieldCheck" size={14} />
                          <span>Qué simula este caso</span>
                        </span>
                        <p>{activePreset.explanation}</p>
                      </aside>

                      <form className="evaluator-form" onSubmit={(event) => void handleEvaluate(event)}>
                        <div className="form-grid">
                          <div className="form-field">
                            <label htmlFor="eval-application">Aplicación objetivo</label>
                            <IosSelect
                              id="eval-application"
                              ariaLabel="Aplicación objetivo"
                              icon="server"
                              fullWidth
                              value={form.applicationId}
                              options={[
                                { value: '', label: 'Estándar por defecto' },
                                ...(applications.status === 'ready'
                                  ? applications.data.items.map((app) => ({ value: app.id, label: app.name }))
                                  : []),
                              ]}
                              onChange={(value) => setForm((current) => ({ ...current, applicationId: value }))}
                            />
                          </div>

                          <div className="form-field">
                            <label htmlFor="eval-service-id">Servicio</label>
                            <IosSelect
                              id="eval-service-id"
                              ariaLabel="Servicio evaluado"
                              icon="server"
                              fullWidth
                              value={form.serviceId}
                              options={SIMULATOR_SERVICE_OPTIONS}
                              onChange={(value) => setForm((current) => ({ ...current, serviceId: value }))}
                            />
                          </div>

                          <div className="form-field">
                            <label htmlFor="eval-service-up">Estado del servicio</label>
                            <IosSelect
                              id="eval-service-up"
                              ariaLabel="Estado del servicio"
                              icon="checkmarkCircle"
                              fullWidth
                              value={form.serviceUp}
                              options={[
                                { value: 'true' as const, label: 'Activo' },
                                { value: 'false' as const, label: 'Caído' },
                                { value: 'null' as const, label: 'Sin señal' },
                              ]}
                              onChange={(value) => setForm((current) => ({ ...current, serviceUp: value }))}
                            />
                          </div>

                          <div className="form-field">
                            <label htmlFor="eval-rps">Solicitudes por segundo</label>
                            <input
                              id="eval-rps"
                              type="number"
                              step="any"
                              min="0"
                              value={form.requestsPerSecond}
                              onChange={(event) => setForm((current) => ({ ...current, requestsPerSecond: event.target.value }))}
                            />
                          </div>

                          <div className="form-field">
                            <label htmlFor="eval-5xx">Tasa HTTP 5xx</label>
                            <input
                              id="eval-5xx"
                              type="number"
                              step="0.001"
                              min="0"
                              max="1"
                              value={form.http5xxRate}
                              onChange={(event) => setForm((current) => ({ ...current, http5xxRate: event.target.value }))}
                            />
                          </div>

                          <div className="form-field">
                            <label htmlFor="eval-p95">Latencia p95 en ms</label>
                            <input
                              id="eval-p95"
                              type="number"
                              step="1"
                              min="0"
                              value={form.httpP95Milliseconds}
                              onChange={(event) => setForm((current) => ({ ...current, httpP95Milliseconds: event.target.value }))}
                            />
                          </div>

                          <div className="form-field">
                            <label htmlFor="eval-cpu">Uso de CPU</label>
                            <input
                              id="eval-cpu"
                              type="number"
                              step="0.01"
                              min="0"
                              max="1"
                              value={form.cpuUsageRatio}
                              onChange={(event) => setForm((current) => ({ ...current, cpuUsageRatio: event.target.value }))}
                            />
                          </div>

                          <div className="form-field">
                            <label htmlFor="eval-memory">Uso de memoria</label>
                            <input
                              id="eval-memory"
                              type="number"
                              step="0.01"
                              min="0"
                              max="1"
                              value={form.memoryUsageRatio}
                              onChange={(event) => setForm((current) => ({ ...current, memoryUsageRatio: event.target.value }))}
                            />
                          </div>

                          <div className="form-field">
                            <label htmlFor="eval-dep-failure">Fallo de dependencias</label>
                            <input
                              id="eval-dep-failure"
                              type="number"
                              step="0.01"
                              min="0"
                              max="1"
                              value={form.dependencyFailureRatio}
                              onChange={(event) => setForm((current) => ({ ...current, dependencyFailureRatio: event.target.value }))}
                            />
                          </div>

                          <div className="form-field">
                            <label htmlFor="eval-upstream">Dependencias caídas</label>
                            <IosSelect
                              id="eval-upstream"
                              ariaLabel="Dependencias caídas"
                              icon="exclamation"
                              fullWidth
                              value={form.upstreamDownServices}
                              options={SIMULATOR_UPSTREAM_OPTIONS}
                              onChange={(value) => setForm((current) => ({ ...current, upstreamDownServices: value }))}
                            />
                          </div>

                          <div className="form-field">
                            <label htmlFor="eval-sample-age">Antigüedad de muestra en segundos</label>
                            <input
                              id="eval-sample-age"
                              type="number"
                              step="1"
                              min="0"
                              value={form.sampleAgeSeconds}
                              onChange={(event) => setForm((current) => ({ ...current, sampleAgeSeconds: event.target.value }))}
                            />
                          </div>
                        </div>

                        {evalError && <p className="field-error" role="alert">{evalError}</p>}

                        <div className="inline-actions">
                          <button className="training-cfg-save-btn" type="submit" disabled={evaluating}>
                            {evaluating ? 'Evaluando…' : 'Evaluar reglas'}
                          </button>
                        </div>
                      </form>

                      {evaluationResult && (() => {
                        const riskPct = Math.round((evaluationResult.riskScore ?? 0) * 100)
                        const simTone: 'green' | 'amber' | 'red' =
                          riskPct >= 70 || evaluationResult.severity === 'CRITICAL'
                            ? 'red'
                            : riskPct >= 35 || evaluationResult.severity === 'WARNING'
                              ? 'amber'
                              : 'green'
                        const triggeredRules = evaluationResult.matchedRules.filter((r) => r.triggered)
                        const t = evaluationResult.thresholdsUsed
                        const p95Val = parseNullableNumber(form.httpP95Milliseconds) ?? 0
                        const err5xxVal = (parseNullableNumber(form.http5xxRate) ?? 0) * 100
                        const cpuVal = (parseNullableNumber(form.cpuUsageRatio) ?? 0) * 100
                        const memVal = (parseNullableNumber(form.memoryUsageRatio) ?? 0) * 100
                        const depVal = (parseNullableNumber(form.dependencyFailureRatio) ?? 0) * 100
                        const ageVal = parseNullableNumber(form.sampleAgeSeconds) ?? 0
                        const r = 42
                        const circ = 2 * Math.PI * r
                        const dashOffset = circ - (Math.max(0, Math.min(100, riskPct)) / 100) * circ
                        const signalBars = [
                          { label: 'Latencia p95', value: p95Val, limit: t.latencyP95MsThreshold, unit: 'ms', max: Math.max(p95Val, t.latencyP95MsThreshold * 1.4, 200) },
                          { label: 'Errores 5xx', value: err5xxVal, limit: t.http5xxRateThreshold * 100, unit: '%', max: Math.max(err5xxVal, t.http5xxRateThreshold * 100 * 1.6, 20) },
                          { label: 'Uso de CPU', value: cpuVal, limit: t.cpuUsageThreshold * 100, unit: '%', max: 100 },
                          { label: 'Memoria RAM', value: memVal, limit: t.memoryUsageThreshold * 100, unit: '%', max: 100 },
                        ]
                        return (
                          <div className="evaluation-outcome section-fade-in" aria-live="polite">
                            <div className="matched-rule-header">
                              <div>
                                <h4>{localizeOperationalLabel(evaluationResult.probableCauseCode)} (<code>{evaluationResult.serviceId}</code>)</h4>
                                <p className="field-hint" style={{ marginTop: '0.2rem' }}>{evaluationResult.probableCause}</p>
                              </div>
                              <div className="inline-pills">
                                <StatePill state={evaluationResult.state} />
                                <StatePill state={evaluationResult.riskLevel} />
                                <span className={`severity severity-${evaluationResult.severity.toLowerCase()}`}>
                                  {localizeOperationalLabel(evaluationResult.severity)}
                                </span>
                              </div>
                            </div>

                            <div className="rules-subbar" style={{ marginTop: '0.35rem' }}>
                              <div className="ios-segmented-control ios-segmented-control-sub" role="tablist" aria-label="Vistas del resultado simulado">
                                <button
                                  type="button"
                                  role="tab"
                                  aria-selected={simResultTab === 'charts'}
                                  className={`ios-segment${simResultTab === 'charts' ? ' is-active' : ''}`}
                                  onClick={() => setSimResultTab('charts')}
                                >
                                  Gráficos
                                </button>
                                <button
                                  type="button"
                                  role="tab"
                                  aria-selected={simResultTab === 'values'}
                                  className={`ios-segment${simResultTab === 'values' ? ' is-active' : ''}`}
                                  onClick={() => setSimResultTab('values')}
                                >
                                  Valores
                                </button>
                                <button
                                  type="button"
                                  role="tab"
                                  aria-selected={simResultTab === 'advice'}
                                  className={`ios-segment${simResultTab === 'advice' ? ' is-active' : ''}`}
                                  onClick={() => setSimResultTab('advice')}
                                >
                                  Sugerencia
                                </button>
                              </div>
                            </div>

                            {simResultTab === 'charts' && (
                              <div className="fire-charts-stack section-fade-in">
                                <div className="fire-charts-grid fire-charts-grid-2">
                                  <article className="fire-chart-card">
                                    <div className="fire-chart-head">
                                      <div>
                                        <h5>Índice de riesgo determinista</h5>
                                        <span className="fire-chart-sub">{triggeredRules.length} de {evaluationResult.matchedRules.length} reglas activadas</span>
                                      </div>
                                    </div>
                                    <div className="fire-ring-row">
                                      <div className={`fire-ring fire-ring-${simTone}`}>
                                        <svg viewBox="0 0 104 104" width="104" height="104" aria-hidden="true">
                                          <circle className="fire-ring-track" cx="52" cy="52" r={r} />
                                          <circle
                                            className="fire-ring-fill"
                                            cx="52"
                                            cy="52"
                                            r={r}
                                            strokeDasharray={circ}
                                            strokeDashoffset={dashOffset}
                                          />
                                        </svg>
                                        <div className="fire-ring-center">
                                          <strong>{riskPct}%</strong>
                                          <span>riesgo</span>
                                        </div>
                                      </div>
                                      <ul className="fire-legend-list">
                                        <li>
                                          <span className={`fire-dot fire-dot-${simTone}`} />
                                          <span>Estado</span>
                                          <strong>{localizeOperationalLabel(evaluationResult.state)}</strong>
                                        </li>
                                        <li>
                                          <span className={`fire-dot fire-dot-${simTone}`} />
                                          <span>Nivel</span>
                                          <strong>{localizeOperationalLabel(evaluationResult.riskLevel)}</strong>
                                        </li>
                                        <li>
                                          <span className="fire-dot fire-dot-accent" />
                                          <span>Reglas disparadas</span>
                                          <strong>{triggeredRules.length}</strong>
                                        </li>
                                      </ul>
                                    </div>
                                  </article>

                                  <article className="fire-chart-card">
                                    <div className="fire-chart-head">
                                      <div>
                                        <h5>Señales frente a umbrales</h5>
                                        <span className="fire-chart-sub">Línea vertical indica límite determinista</span>
                                      </div>
                                    </div>
                                    <div className="fire-bars-list">
                                      {signalBars.map((bar) => {
                                        const pct = Math.min(100, (bar.value / bar.max) * 100)
                                        const limitPct = Math.min(98, (bar.limit / bar.max) * 100)
                                        const tone = bar.value >= bar.limit ? 'red' : bar.value >= bar.limit * 0.75 ? 'amber' : 'green'
                                        return (
                                          <div key={bar.label} className="fire-bar-item">
                                            <div className="fire-bar-meta">
                                              <span>{bar.label}</span>
                                              <strong>
                                                {bar.value.toFixed(1)} {bar.unit} <span className="fire-bar-limit">/ {bar.limit.toFixed(bar.unit === 'ms' ? 0 : 1)} {bar.unit}</span>
                                              </strong>
                                            </div>
                                            <div className="fire-bar-track">
                                              <div className={`fire-bar-fill fire-bar-${tone}`} style={{ width: `${Math.max(pct, bar.value > 0 ? 4 : 0)}%` }} />
                                              <span className="fire-bar-threshold" style={{ left: `${limitPct}%` }} title={`Umbral ${bar.limit.toFixed(1)} ${bar.unit}`} />
                                            </div>
                                          </div>
                                        )
                                      })}
                                    </div>
                                  </article>
                                </div>

                                <LineSeriesChart
                                  title="Curva de exposición al riesgo"
                                  subtitle="Proyección determinista sobre el horizonte de evaluación"
                                  unit="%"
                                  tone={simTone}
                                  threshold={70}
                                  thresholdLabel="Umbral crítico 70%"
                                  points={[
                                    { label: 'Base', value: Math.max(4, Math.round(riskPct * 0.25)) },
                                    { label: 'T+15s', value: Math.max(6, Math.round(riskPct * 0.52)) },
                                    { label: 'T+30s', value: Math.max(8, Math.round(riskPct * 0.78)) },
                                    { label: 'Actual', value: riskPct },
                                    { label: 'Horizonte', value: Math.min(100, Math.round(riskPct * (triggeredRules.length > 0 ? 1.12 : 0.95))) },
                                  ]}
                                />
                              </div>
                            )}

                            {simResultTab === 'values' && (
                              <div className="fire-kpi-grid section-fade-in">
                                <article className="metric-card health-card health-tone-accent">
                                  <div className="health-card-top">
                                    <p>Puntuación de riesgo</p>
                                  </div>
                                  <strong className="health-value"><span>{formatRiskScore(evaluationResult.riskScore)}</span></strong>
                                </article>
                                <article className="metric-card health-card health-tone-accent">
                                  <div className="health-card-top">
                                    <p>Reglas activadas</p>
                                  </div>
                                  <strong className="health-value"><span>{triggeredRules.length} / {evaluationResult.matchedRules.length}</span></strong>
                                </article>
                                <article className="metric-card health-card health-tone-accent">
                                  <div className="health-card-top">
                                    <p>Latencia p95</p>
                                  </div>
                                  <strong className="health-value"><span>{p95Val}</span><span className="health-unit">ms</span></strong>
                                </article>
                                <article className="metric-card health-card health-tone-accent">
                                  <div className="health-card-top">
                                    <p>Tasa HTTP 5xx</p>
                                  </div>
                                  <strong className="health-value"><span>{err5xxVal.toFixed(1)}</span><span className="health-unit">%</span></strong>
                                </article>
                                <article className="metric-card health-card health-tone-accent">
                                  <div className="health-card-top">
                                    <p>Uso de CPU</p>
                                  </div>
                                  <strong className="health-value"><span>{cpuVal.toFixed(0)}</span><span className="health-unit">%</span></strong>
                                </article>
                                <article className="metric-card health-card health-tone-accent">
                                  <div className="health-card-top">
                                    <p>Uso de memoria</p>
                                  </div>
                                  <strong className="health-value"><span>{memVal.toFixed(0)}</span><span className="health-unit">%</span></strong>
                                </article>
                                <article className="metric-card health-card health-tone-accent">
                                  <div className="health-card-top">
                                    <p>Fallo dependencias</p>
                                  </div>
                                  <strong className="health-value"><span>{depVal.toFixed(0)}</span><span className="health-unit">%</span></strong>
                                </article>
                                <article className="metric-card health-card health-tone-accent">
                                  <div className="health-card-top">
                                    <p>Antigüedad muestra</p>
                                  </div>
                                  <strong className="health-value"><span>{ageVal}</span><span className="health-unit">s</span></strong>
                                </article>
                              </div>
                            )}

                            {simResultTab === 'advice' && (
                              <div className="fire-advice-panel section-fade-in">
                                <article className="fire-diagnosis-card">
                                  <div className="fire-diagnosis-head">
                                    <div>
                                      <h5>{evaluationResult.probableCause}</h5>
                                      <p className="fire-diagnosis-source">
                                        Sustentado en {triggeredRules.length} de {evaluationResult.matchedRules.length} reglas deterministas activadas.
                                      </p>
                                    </div>
                                    <span className={`pill-badge fire-verdict-pill fire-verdict-${simTone}`}>
                                      <span>{localizeOperationalLabel(evaluationResult.riskLevel)}</span>
                                    </span>
                                  </div>
                                  <p className="fire-diagnosis-rec">{evaluationResult.recommendedAction}</p>
                                </article>
                                <MatchedRuleList rules={evaluationResult.matchedRules} />
                              </div>
                            )}
                          </div>
                        )
                      })()}
                    </section>
                  )}
                </section>
              </aside>
            </div>,
            document.body,
          )}
        </>
      )}
    </div>
  )
}
