import { Fragment, useCallback, useEffect, useRef, useState, type FormEvent } from 'react'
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
import { RefreshIntervalPicker, useSyncPulse } from '../../shared/ui/RefreshIntervalPicker'
import { SfIcon, type SfIconName } from '../../shared/ui/SfIcon'
import { OverviewSectionSkeleton, RulesSkeleton } from '../../shared/ui/Skeleton'
import { useActiveApplication } from '../applications/ActiveApplicationContext'
import { useAuth } from '../auth/AuthContext'
import { useLiveEvents } from '../events/LiveEventsContext'
import { FireTestPanel, LineSeriesChart } from './FireTestPanel'

type RulesSection = 'live' | 'fire' | 'simulator' | 'catalog' | 'create'
type RulesGroup = 'live' | 'tests' | 'manage'

const SECTION_SKELETON_MS = 220
const RULES_PER_PAGE = 4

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

function categoryIcon(category: RuleDefinition['category']): SfIconName {
  switch (category) {
    case 'HEALTH': return 'waveform'
    case 'DIAGNOSIS': return 'bolt'
    case 'RISK_ASSESSMENT': return 'shieldCheck'
  }
}

function categoryTone(_category: RuleDefinition['category']): 'accent' {
  return 'accent'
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

function MatchedRuleList({
  rules,
  isAdmin = false,
  thresholds,
  savingThreshold = false,
  onSaveThresholds,
  showFilters = false,
}: {
  rules: MatchedRuleResult[]
  isAdmin?: boolean
  thresholds?: RuleThresholds | null
  savingThreshold?: boolean
  onSaveThresholds?: (next: RuleThresholds) => Promise<void>
  showFilters?: boolean
}) {
  const [page, setPage] = useState(1)
  const [pageSize, setPageSize] = useState<string>('5')
  const [stateFilter, setStateFilter] = useState<'all' | 'triggered' | 'ok'>('all')
  const [categoryFilter, setCategoryFilter] = useState<'ALL' | RuleCategory>('ALL')
  const [editingRuleId, setEditingRuleId] = useState<string | null>(null)
  const [filterLoading, setFilterLoading] = useState(false)
  const filterTimerRef = useRef<number | null>(null)

  useEffect(() => () => {
    if (filterTimerRef.current !== null) window.clearTimeout(filterTimerRef.current)
  }, [])

  const triggerFilterTransition = (apply: () => void) => {
    apply()
    setPage(1)
    setFilterLoading(true)
    if (filterTimerRef.current !== null) window.clearTimeout(filterTimerRef.current)
    filterTimerRef.current = window.setTimeout(() => {
      setFilterLoading(false)
      filterTimerRef.current = null
    }, 180)
  }

  if (rules.length === 0) {
    return <p className="data-limit">No hay reglas evaluadas para esta observación.</p>
  }

  const filtered = rules.filter((rule) => {
    if (stateFilter === 'triggered' && !rule.triggered) return false
    if (stateFilter === 'ok' && rule.triggered) return false
    if (categoryFilter !== 'ALL' && rule.category !== categoryFilter) return false
    return true
  })

  const pageSizeNum = Math.max(1, Number(pageSize) || RULES_PER_PAGE)
  const totalPages = Math.max(1, Math.ceil(filtered.length / pageSizeNum))
  const safePage = Math.min(page, totalPages)
  const start = (safePage - 1) * pageSizeNum
  const paged = filtered.slice(start, start + pageSizeNum)

  return (
    <div className="incident-recent-section">
      {showFilters && (
        <div className="overview-toolbar">
          <div className="ios-segmented-control" role="tablist" aria-label="Filtrar reglas por disparo">
            <button
              type="button"
              role="tab"
              aria-selected={stateFilter === 'all'}
              className={`ios-segment${stateFilter === 'all' ? ' is-active' : ''}`}
              onClick={() => triggerFilterTransition(() => setStateFilter('all'))}
            >
              Todas ({rules.length})
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={stateFilter === 'triggered'}
              className={`ios-segment${stateFilter === 'triggered' ? ' is-active' : ''}`}
              onClick={() => triggerFilterTransition(() => setStateFilter('triggered'))}
            >
              Activadas ({rules.filter((r) => r.triggered).length})
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={stateFilter === 'ok'}
              className={`ios-segment${stateFilter === 'ok' ? ' is-active' : ''}`}
              onClick={() => triggerFilterTransition(() => setStateFilter('ok'))}
            >
              Sin disparo ({rules.filter((r) => !r.triggered).length})
            </button>
          </div>

          <div className="incident-recent-controls">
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
              onChange={(next) => triggerFilterTransition(() => setCategoryFilter(next))}
            />
            <IosSelect
              ariaLabel="Reglas por página"
              value={pageSize}
              options={[
                { value: '5', label: '5 por página' },
                { value: '10', label: '10 por página' },
                { value: '20', label: '20 por página' },
                { value: '50', label: '50 por página' },
              ]}
              onChange={(next) => {
                setPageSize(next)
                setPage(1)
              }}
            />
          </div>
        </div>
      )}

      {filterLoading ? (
        <OverviewSectionSkeleton cards={3} charts={0} label="Filtrando reglas…" />
      ) : paged.length === 0 ? (
        <EmptyState>No hay reglas que coincidan con este filtro.</EmptyState>
      ) : (
        <div key={`${stateFilter}-${categoryFilter}-${safePage}-${pageSize}`} className="incident-recent-table-wrap section-fade-in">
          <table className="incident-recent-table">
            <thead>
              <tr>
                <th>No.</th>
                <th>Regla</th>
                <th>Categoría</th>
                <th>Estado</th>
                <th>Observado / Umbral</th>
                <th>Detalle</th>
                {isAdmin && <th>Acción</th>}
              </tr>
            </thead>
            <tbody>
              {paged.map((rule, idx) => {
                const rowNumber = start + idx + 1
                const canEdit = isAdmin && Boolean(thresholds && onSaveThresholds) && isEditableRule(rule.ruleId)
                const isEditing = editingRuleId === rule.ruleId
                return (
                  <Fragment key={rule.ruleId}>
                    <tr>
                      <td className="incident-recent-num">{rowNumber}</td>
                      <td><strong>{rule.ruleName}</strong></td>
                      <td>
                        <span className="pill-badge">
                          <SfIcon name={categoryIcon(rule.category)} size={11} />
                          <span>{formatCategory(rule.category)}</span>
                        </span>
                      </td>
                      <td>
                        <span className="status-traffic-pill setup-decision-pill">
                          <span className={`traffic-dot ${rule.triggered ? 'tone-red' : 'tone-green'}`} aria-hidden="true" />
                          <span>{rule.triggered ? 'Activada' : 'Sin disparo'}</span>
                        </span>
                      </td>
                      <td className="incident-recent-time">
                        {rule.observedValue === null ? 'Sin dato' : rule.observedValue}
                        {' / '}
                        {rule.threshold === null ? '—' : rule.threshold}
                      </td>
                      <td className="incident-recent-detail">
                        <strong>{rule.reason}</strong>
                        <div>{humanRuleExplanation(rule)}</div>
                      </td>
                      {isAdmin && (
                        <td>
                          {canEdit ? (
                            <button
                              type="button"
                              className="button button-secondary crud-action-btn"
                              onClick={() => setEditingRuleId(isEditing ? null : rule.ruleId)}
                            >
                              <SfIcon name="sliders" size={12} />
                              <span>{isEditing ? 'Cerrar' : 'Editar'}</span>
                            </button>
                          ) : (
                            <span className="incident-recent-time">—</span>
                          )}
                        </td>
                      )}
                    </tr>
                    {isEditing && thresholds && onSaveThresholds && (
                      <tr>
                        <td colSpan={isAdmin ? 7 : 6}>
                          <RuleThresholdInlineEditor
                            ruleId={rule.ruleId}
                            thresholds={thresholds}
                            saving={savingThreshold}
                            onSave={async (next) => {
                              await onSaveThresholds(next)
                              setEditingRuleId(null)
                            }}
                            onCancel={() => setEditingRuleId(null)}
                          />
                        </td>
                      </tr>
                    )}
                  </Fragment>
                )
              })}
            </tbody>
          </table>
        </div>
      )}

      <nav className="incident-pagination-bar" aria-label="Paginación de reglas">
        <span className="incident-pagination-meta">
          Página {safePage} de {totalPages}
        </span>
        <div className="incident-pagination-actions">
          <button type="button" className="button button-secondary" disabled={safePage <= 1} onClick={() => setPage((p) => Math.max(1, p - 1))}>
            Anterior
          </button>
          <button type="button" className="button button-secondary" disabled={safePage >= totalPages} onClick={() => setPage((p) => Math.min(totalPages, p + 1))}>
            Siguiente
          </button>
        </div>
      </nav>
    </div>
  )
}

function RuleCard({
  rule,
  isAdmin,
  deleting,
  onDelete,
}: {
  rule: RuleDefinition
  isAdmin: boolean
  deleting: boolean
  onDelete?: (ruleId: string) => void
}) {
  const tone = categoryTone(rule.category)
  const isCustom = rule.id.startsWith('rule-custom-')
  return (
    <article className={`model-card health-card health-tone-${tone} rule-catalog-card`}>
      <div className="matched-rule-header">
        <div className="health-card-top">
          <span className="health-icon-badge" aria-hidden="true">
            <SfIcon name={categoryIcon(rule.category)} size={15} />
          </span>
          <h3>{rule.name}</h3>
        </div>
        <div className="inline-pills">
          <span className="pill-tag">{formatCategory(rule.category)}</span>
          <span className={`status-traffic-pill service-node-pill ${rule.enabled ? 'tone-green' : 'tone-gray'}`}>
            <i className="traffic-dot" aria-hidden="true" />
            <span>{rule.enabled ? 'Activa' : 'Inactiva'}</span>
          </span>
          {isAdmin && isCustom && onDelete && (
            <button
              type="button"
              className="button button-quiet button-danger crud-action-btn"
              disabled={deleting}
              onClick={() => onDelete(rule.id)}
            >
              {deleting ? 'Eliminando…' : 'Eliminar'}
            </button>
          )}
        </div>
      </div>
      <p>{rule.description}</p>
      <div className="rule-meta-table-wrap">
        <table className="rule-meta-table" aria-label={`Detalles de ${rule.name}`}>
          <tbody>
            <tr>
              <th><SfIcon name="sliders" size={13} className="rule-meta-icon" /> ID</th>
              <td><code>{rule.id}</code></td>
            </tr>
            <tr>
              <th><SfIcon name="exclamation" size={13} className="rule-meta-icon" /> Severidad</th>
              <td><span className={`severity severity-${rule.severity.toLowerCase()}`}>{localizeOperationalLabel(rule.severity)}</span></td>
            </tr>
            <tr>
              <th><SfIcon name="waveform" size={13} className="rule-meta-icon" /> Condición</th>
              <td>{rule.conditionSummary}</td>
            </tr>
            <tr>
              <th><SfIcon name="shieldCheck" size={13} className="rule-meta-icon" /> Decisión</th>
              <td>{rule.eligibleForDecision ? 'Elegible' : 'Informativa'}</td>
            </tr>
          </tbody>
        </table>
      </div>
    </article>
  )
}

function PaginatedRuleCatalog({
  items,
  isAdmin,
  deletingId,
  onDelete,
}: {
  items: RuleDefinition[]
  isAdmin: boolean
  deletingId: string | null
  onDelete: (ruleId: string) => void
}) {
  const [page, setPage] = useState(1)
  const totalPages = Math.max(1, Math.ceil(items.length / RULES_PER_PAGE))
  const safePage = Math.min(page, totalPages)
  const start = (safePage - 1) * RULES_PER_PAGE
  const paged = items.slice(start, start + RULES_PER_PAGE)

  return (
    <div className="page-stack">
      <div className="model-grid">
        {paged.map((rule) => (
          <RuleCard
            key={rule.id}
            rule={rule}
            isAdmin={isAdmin}
            deleting={deletingId === rule.id}
            onDelete={onDelete}
          />
        ))}
      </div>
      {totalPages > 1 && (
        <div className="pagination">
          <span>Mostrando {start + 1}–{Math.min(start + RULES_PER_PAGE, items.length)} de {items.length} reglas, página {safePage} de {totalPages}</span>
          <div>
            <button type="button" className="button button-secondary" disabled={safePage <= 1} onClick={() => setPage((p) => Math.max(1, p - 1))}>
              Anterior
            </button>
            <button type="button" className="button button-secondary" disabled={safePage >= totalPages} onClick={() => setPage((p) => Math.min(totalPages, p + 1))}>
              Siguiente
            </button>
          </div>
        </div>
      )}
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

export function RulesPage() {
  const { session, csrfToken } = useAuth()
  const { activeApp, refreshMs } = useActiveApplication()
  const { lastEvent } = useLiveEvents()
  const { lastSyncedAt, justUpdated, markSynced } = useSyncPulse()
  const [section, setSection] = useState<RulesSection>('live')
  const [lastTestTab, setLastTestTab] = useState<'fire' | 'simulator'>('fire')
  const [lastManageTab, setLastManageTab] = useState<'catalog' | 'create'>('catalog')
  const [sectionLoading, setSectionLoading] = useState(false)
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
  const isAdmin = session?.role === 'ADMIN'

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
    markSynced()
    return data
  }, [session, markSynced])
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

  const sectionGroup: RulesGroup =
    section === 'live'
      ? 'live'
      : section === 'fire' || section === 'simulator'
        ? 'tests'
        : 'manage'

  const selectSection = (next: RulesSection) => {
    if (next === section) return
    if (next === 'fire' || next === 'simulator') setLastTestTab(next)
    if (next === 'catalog' || next === 'create') setLastManageTab(next)
    setSection(next)
    setSectionLoading(true)
    if (timerRef.current !== null) window.clearTimeout(timerRef.current)
    timerRef.current = window.setTimeout(() => {
      setSectionLoading(false)
      timerRef.current = null
    }, SECTION_SKELETON_MS)
  }

  const selectGroup = (group: RulesGroup) => {
    if (group === sectionGroup) return
    if (group === 'live') {
      selectSection('live')
    } else if (group === 'tests') {
      selectSection(lastTestTab)
    } else {
      selectSection(isAdmin ? lastManageTab : 'catalog')
    }
  }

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

  return (
    <div className="page-stack">
      <div className="page-heading">
        <div>
          <h2>Reglas</h2>
          <p>Evaluación determinista de salud, diagnóstico y riesgo operativo.</p>
        </div>
      </div>

      {initialSkeleton ? (
        <RulesSkeleton label="Cargando motor de reglas…" />
      ) : (
        <>
          <div className="overview-toolbar">
            <div className="ios-segmented-control" role="tablist" aria-label="Secciones de reglas">
              <button
                type="button"
                role="tab"
                aria-selected={sectionGroup === 'live'}
                className={`ios-segment${sectionGroup === 'live' ? ' is-active' : ''}`}
                onClick={() => selectGroup('live')}
              >
                Estado
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={sectionGroup === 'tests'}
                className={`ios-segment${sectionGroup === 'tests' ? ' is-active' : ''}`}
                onClick={() => selectGroup('tests')}
              >
                Pruebas
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={sectionGroup === 'manage'}
                className={`ios-segment${sectionGroup === 'manage' ? ' is-active' : ''}`}
                onClick={() => selectGroup('manage')}
              >
                {isAdmin ? 'Gestión' : 'Catálogo'}
              </button>
            </div>
            <div className="overview-inline-status">
              <RefreshIntervalPicker lastSyncedAt={lastSyncedAt} justUpdated={justUpdated} />
            </div>
          </div>

          {sectionGroup === 'tests' && (
            <div className="rules-subbar">
              <div className="ios-segmented-control ios-segmented-control-sub" role="tablist" aria-label="Subsecciones de pruebas">
                <button
                  type="button"
                  role="tab"
                  aria-selected={section === 'fire'}
                  className={`ios-segment${section === 'fire' ? ' is-active' : ''}`}
                  onClick={() => selectSection('fire')}
                >
                  <SfIcon name="bolt" size={14} />
                  <span>Carga y caos</span>
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={section === 'simulator'}
                  className={`ios-segment${section === 'simulator' ? ' is-active' : ''}`}
                  onClick={() => selectSection('simulator')}
                >
                  <SfIcon name="sliders" size={14} />
                  <span>Simulador</span>
                </button>
              </div>
            </div>
          )}

          {sectionGroup === 'manage' && isAdmin && (
            <div className="rules-subbar">
              <div className="ios-segmented-control ios-segmented-control-sub" role="tablist" aria-label="Subsecciones de gestión de reglas">
                <button
                  type="button"
                  role="tab"
                  aria-selected={section === 'catalog'}
                  className={`ios-segment${section === 'catalog' ? ' is-active' : ''}`}
                  onClick={() => selectSection('catalog')}
                >
                  <SfIcon name="shieldCheck" size={14} />
                  <span>Catálogo</span>
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={section === 'create'}
                  className={`ios-segment${section === 'create' ? ' is-active' : ''}`}
                  onClick={() => selectSection('create')}
                >
                  <SfIcon name="plus" size={14} />
                  <span>Nueva regla</span>
                </button>
              </div>
            </div>
          )}

          {sectionLoading ? (
            <OverviewSectionSkeleton cards={section === 'catalog' ? 4 : 3} charts={0} label="Cargando sección de reglas…" />
          ) : (
            <div key={section} className="section-fade-in">
              {section === 'live' && (
                <ResourceMessage state={assessment} onRetry={assessment.reload} loadingFallback={<OverviewSectionSkeleton cards={3} charts={0} />}>
                  {(result) => {
                    const triggeredCount = result.matchedRules.filter((r) => r.triggered).length
                    const levelTone = riskTone(result.riskLevel) === 'orange' ? 'amber' : riskTone(result.riskLevel)
                    return (
                      <div className="page-stack">
                        <section className="health-section" aria-label="Indicadores de riesgo">
                          <div className="metric-grid">
                            <article className="metric-card health-card health-tone-accent">
                              <div className="health-card-top">
                                <span className="health-icon-badge" aria-hidden="true"><SfIcon name="bolt" size={15} /></span>
                                <p>Puntuación de riesgo</p>
                                <span className={`status-traffic-pill service-node-pill tone-${levelTone}`}>
                                  <i className="traffic-dot" aria-hidden="true" />
                                  <span>{localizeOperationalLabel(result.riskLevel)}</span>
                                </span>
                              </div>
                              <strong className="health-value"><span>{formatRiskScore(result.riskScore)}</span></strong>
                            </article>
                            <article className="metric-card health-card health-tone-accent">
                              <div className="health-card-top">
                                <span className="health-icon-badge" aria-hidden="true"><SfIcon name="sliders" size={15} /></span>
                                <p>Nivel y estado</p>
                                <span className={`status-traffic-pill service-node-pill tone-${levelTone}`}>
                                  <i className="traffic-dot" aria-hidden="true" />
                                  <span>{localizeOperationalLabel(result.status)}</span>
                                </span>
                              </div>
                              <strong className="health-value profile-stat-value"><span>{localizeOperationalLabel(result.riskLevel)}</span></strong>
                            </article>
                            <article className="metric-card health-card health-tone-accent">
                              <div className="health-card-top">
                                <span className="health-icon-badge" aria-hidden="true"><SfIcon name="shieldCheck" size={15} /></span>
                                <p>Reglas activadas</p>
                                <span className={`status-traffic-pill service-node-pill tone-${triggeredCount > 0 ? 'red' : 'green'}`}>
                                  <i className="traffic-dot" aria-hidden="true" />
                                  <span>{triggeredCount > 0 ? 'Activas' : 'Normal'}</span>
                                </span>
                              </div>
                              <strong className="health-value"><span>{triggeredCount} / {result.matchedRules.length}</span></strong>
                            </article>
                          </div>
                        </section>

                        <section className="page-stack">
                          {thresholdFeedback && (
                            <p
                              className={thresholdFeedback.kind === 'error' ? 'field-error' : 'feedback-success'}
                              role={thresholdFeedback.kind === 'error' ? 'alert' : 'status'}
                            >
                              {thresholdFeedback.text}
                            </p>
                          )}
                          <MatchedRuleList
                            rules={result.matchedRules}
                            isAdmin={isAdmin}
                            thresholds={appDetail?.thresholds ?? null}
                            savingThreshold={savingThreshold}
                            onSaveThresholds={handleSaveThresholds}
                            showFilters
                          />
                        </section>
                      </div>
                    )
                  }}
                </ResourceMessage>
              )}

              {section === 'fire' && (
                <FireTestPanel thresholds={appDetail?.thresholds ?? null} onCompleted={() => assessment.reload()} />
              )}

              {section === 'simulator' && (
                <section className="detail-card">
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
                      <button className="button button-primary profile-save-btn" type="submit" disabled={evaluating}>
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
                              <SfIcon name="waveform" size={14} />
                              <span>Gráficos</span>
                            </button>
                            <button
                              type="button"
                              role="tab"
                              aria-selected={simResultTab === 'values'}
                              className={`ios-segment${simResultTab === 'values' ? ' is-active' : ''}`}
                              onClick={() => setSimResultTab('values')}
                            >
                              <SfIcon name="sliders" size={14} />
                              <span>Valores</span>
                            </button>
                            <button
                              type="button"
                              role="tab"
                              aria-selected={simResultTab === 'advice'}
                              className={`ios-segment${simResultTab === 'advice' ? ' is-active' : ''}`}
                              onClick={() => setSimResultTab('advice')}
                            >
                              <SfIcon name="shieldCheck" size={14} />
                              <span>Sugerencia</span>
                            </button>
                          </div>
                        </div>

                        {simResultTab === 'charts' && (
                          <div className="fire-charts-stack section-fade-in">
                            <div className="fire-charts-grid fire-charts-grid-2">
                              <article className="fire-chart-card">
                                <div className="fire-chart-head">
                                  <span className="health-icon-badge" aria-hidden="true"><SfIcon name="bolt" size={14} /></span>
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
                                  <span className="health-icon-badge" aria-hidden="true"><SfIcon name="sliders" size={14} /></span>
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
                                <span className="health-icon-badge" aria-hidden="true"><SfIcon name="bolt" size={14} /></span>
                                <p>Puntuación de riesgo</p>
                                <span className={`status-traffic-pill service-node-pill tone-${simTone}`}>
                                  <i className="traffic-dot" aria-hidden="true" />
                                  <span>{localizeOperationalLabel(evaluationResult.riskLevel)}</span>
                                </span>
                              </div>
                              <strong className="health-value"><span>{formatRiskScore(evaluationResult.riskScore)}</span></strong>
                            </article>
                            <article className="metric-card health-card health-tone-accent">
                              <div className="health-card-top">
                                <span className="health-icon-badge" aria-hidden="true"><SfIcon name="shieldCheck" size={14} /></span>
                                <p>Reglas activadas</p>
                              </div>
                              <strong className="health-value"><span>{triggeredRules.length} / {evaluationResult.matchedRules.length}</span></strong>
                            </article>
                            <article className="metric-card health-card health-tone-accent">
                              <div className="health-card-top">
                                <span className="health-icon-badge" aria-hidden="true"><SfIcon name="clock" size={14} /></span>
                                <p>Latencia p95</p>
                              </div>
                              <strong className="health-value"><span>{p95Val}</span><span className="health-unit">ms</span></strong>
                            </article>
                            <article className="metric-card health-card health-tone-accent">
                              <div className="health-card-top">
                                <span className="health-icon-badge" aria-hidden="true"><SfIcon name="exclamation" size={14} /></span>
                                <p>Tasa HTTP 5xx</p>
                              </div>
                              <strong className="health-value"><span>{err5xxVal.toFixed(1)}</span><span className="health-unit">%</span></strong>
                            </article>
                            <article className="metric-card health-card health-tone-accent">
                              <div className="health-card-top">
                                <span className="health-icon-badge" aria-hidden="true"><SfIcon name="cpu" size={14} /></span>
                                <p>Uso de CPU</p>
                              </div>
                              <strong className="health-value"><span>{cpuVal.toFixed(0)}</span><span className="health-unit">%</span></strong>
                            </article>
                            <article className="metric-card health-card health-tone-accent">
                              <div className="health-card-top">
                                <span className="health-icon-badge" aria-hidden="true"><SfIcon name="server" size={14} /></span>
                                <p>Uso de memoria</p>
                              </div>
                              <strong className="health-value"><span>{memVal.toFixed(0)}</span><span className="health-unit">%</span></strong>
                            </article>
                            <article className="metric-card health-card health-tone-accent">
                              <div className="health-card-top">
                                <span className="health-icon-badge" aria-hidden="true"><SfIcon name="waveform" size={14} /></span>
                                <p>Fallo dependencias</p>
                              </div>
                              <strong className="health-value"><span>{depVal.toFixed(0)}</span><span className="health-unit">%</span></strong>
                            </article>
                            <article className="metric-card health-card health-tone-accent">
                              <div className="health-card-top">
                                <span className="health-icon-badge" aria-hidden="true"><SfIcon name="clock" size={14} /></span>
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
                                    Sustentado en {triggeredRules.length} de {evaluationResult.matchedRules.length} reglas deterministas activadas frente a umbrales p95 ≤ {t.latencyP95MsThreshold} ms, 5xx &lt; {(t.http5xxRateThreshold * 100).toFixed(1)}%, CPU &lt; {(t.cpuUsageThreshold * 100).toFixed(0)}% y RAM &lt; {(t.memoryUsageThreshold * 100).toFixed(0)}%.
                                  </p>
                                </div>
                                <span className={`pill-badge fire-verdict-pill fire-verdict-${simTone}`}>
                                  <SfIcon name={simTone === 'green' ? 'checkmarkCircle' : 'exclamation'} size={12} />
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

              {section === 'catalog' && (
                <ResourceMessage state={catalog} onRetry={catalog.reload} loadingFallback={<OverviewSectionSkeleton cards={4} charts={0} />}>
                  {(result) => result.items.length === 0
                    ? <EmptyState>No hay reglas registradas en el backend.</EmptyState>
                    : (
                      <PaginatedRuleCatalog
                        items={result.items}
                        isAdmin={isAdmin}
                        deletingId={deletingRuleId}
                        onDelete={(id) => void handleDeleteRule(id)}
                      />
                    )}
                </ResourceMessage>
              )}

              {section === 'create' && isAdmin && (
                <section className="detail-card">
                  <div>
                    <h3>Crear regla personalizada</h3>
                    <p>Define una regla propia para tu catálogo de operación; se guarda en PostgreSQL.</p>
                  </div>

                  <form className="evaluator-form" onSubmit={(event) => void handleCreateRule(event)}>
                    <div className="form-grid">
                      <div className="form-field">
                        <label htmlFor="new-rule-name">Nombre de la regla</label>
                        <input
                          id="new-rule-name"
                          type="text"
                          required
                          placeholder="Ej. Latencia crítica en pagos"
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
                              : [...activeConditionMetric.presets, { value: '__custom__', label: 'Personalizado…' }]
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

                    <div className="inline-actions" style={{ alignItems: 'center', gap: '0.6rem', flexWrap: 'wrap' }}>
                      <span className="pill-badge">
                        <SfIcon name="bolt" size={12} />
                        Condición generada: <code>{builtConditionSummary}</code>
                      </span>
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

                    <div className="inline-actions">
                      <button type="submit" className="button button-primary profile-save-btn" disabled={creatingRule}>
                        {creatingRule ? 'Guardando…' : 'Crear regla'}
                      </button>
                    </div>
                  </form>
                </section>
              )}
            </div>
          )}
        </>
      )}
    </div>
  )
}
