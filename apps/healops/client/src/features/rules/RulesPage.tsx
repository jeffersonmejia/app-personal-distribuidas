import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react'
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
import { EmptyState, getApiErrorMessage, ResourceMessage, StatePill } from '../../shared/ui/ResourceMessage'
import { RefreshIntervalPicker, useSyncPulse } from '../../shared/ui/RefreshIntervalPicker'
import { SfIcon, type SfIconName } from '../../shared/ui/SfIcon'
import { OverviewSectionSkeleton, OverviewSkeleton } from '../../shared/ui/Skeleton'
import { useActiveApplication } from '../applications/ActiveApplicationContext'
import { useAuth } from '../auth/AuthContext'
import { useLiveEvents } from '../events/LiveEventsContext'

type RulesSection = 'live' | 'simulator' | 'catalog' | 'create'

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

interface PresetScenario {
  id: string
  label: string
  values: Omit<EvaluatorFormState, 'applicationId'>
}

const PRESETS: PresetScenario[] = [
  {
    id: 'healthy',
    label: 'Servicio saludable',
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
    id: 'http5xx',
    label: 'Pico HTTP 5xx',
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
    label: 'Latencia p95 alta',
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
    id: 'dependency',
    label: 'Caída de dependencia',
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
    id: 'down',
    label: 'Contenedor caído',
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
  const [stateFilter, setStateFilter] = useState<'all' | 'triggered' | 'ok'>('all')
  const [categoryFilter, setCategoryFilter] = useState<'ALL' | RuleCategory>('ALL')
  const [editingRuleId, setEditingRuleId] = useState<string | null>(null)

  if (rules.length === 0) {
    return <p className="data-limit">No hay reglas evaluadas para esta observación.</p>
  }

  const filtered = rules.filter((rule) => {
    if (stateFilter === 'triggered' && !rule.triggered) return false
    if (stateFilter === 'ok' && rule.triggered) return false
    if (categoryFilter !== 'ALL' && rule.category !== categoryFilter) return false
    return true
  })

  const totalPages = Math.max(1, Math.ceil(filtered.length / RULES_PER_PAGE))
  const safePage = Math.min(page, totalPages)
  const start = (safePage - 1) * RULES_PER_PAGE
  const paged = filtered.slice(start, start + RULES_PER_PAGE)

  return (
    <div className="page-stack">
      {showFilters && (
        <div className="overview-toolbar">
          <div className="service-card-tabs" role="tablist" aria-label="Filtrar reglas por disparo">
            <button
              type="button"
              role="tab"
              aria-selected={stateFilter === 'all'}
              className={`service-card-tab${stateFilter === 'all' ? ' is-active' : ''}`}
              onClick={() => { setStateFilter('all'); setPage(1) }}
            >
              Todas ({rules.length})
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={stateFilter === 'triggered'}
              className={`service-card-tab${stateFilter === 'triggered' ? ' is-active' : ''}`}
              onClick={() => { setStateFilter('triggered'); setPage(1) }}
            >
              Activadas ({rules.filter((r) => r.triggered).length})
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={stateFilter === 'ok'}
              className={`service-card-tab${stateFilter === 'ok' ? ' is-active' : ''}`}
              onClick={() => { setStateFilter('ok'); setPage(1) }}
            >
              Sin disparo ({rules.filter((r) => !r.triggered).length})
            </button>
          </div>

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
            onChange={(next) => { setCategoryFilter(next); setPage(1) }}
          />
        </div>
      )}

      {paged.length === 0 ? (
        <EmptyState>No hay reglas que coincidan con este filtro.</EmptyState>
      ) : (
        <ul className="matched-rule-list">
          {paged.map((rule) => {
            const canEdit = isAdmin && Boolean(thresholds && onSaveThresholds) && isEditableRule(rule.ruleId)
            const isEditing = editingRuleId === rule.ruleId
            return (
              <li key={rule.ruleId} className={`matched-rule-item ${rule.triggered ? 'is-triggered' : ''}`}>
                <div className="matched-rule-header">
                  <div className="health-card-top">
                    <span className={`health-icon-badge health-tone-${categoryTone(rule.category)}`} aria-hidden="true">
                      <SfIcon name={categoryIcon(rule.category)} size={14} />
                    </span>
                    <strong>{rule.ruleName}</strong>
                  </div>
                  <div className="inline-pills">
                    <span className="pill-tag">{formatCategory(rule.category)}</span>
                    <span className={`severity severity-${rule.severity.toLowerCase()}`}>{rule.severity}</span>
                    <span className={`status-traffic-pill service-node-pill ${rule.triggered ? 'tone-red' : 'tone-green'}`}>
                      <i className="traffic-dot" aria-hidden="true" />
                      <span>{rule.triggered ? 'Activada' : 'Sin disparo'}</span>
                    </span>
                    {canEdit && (
                      <button
                        type="button"
                        className="button button-secondary crud-action-btn"
                        onClick={() => setEditingRuleId(isEditing ? null : rule.ruleId)}
                      >
                        <SfIcon name="sliders" size={12} />
                        <span>{isEditing ? 'Cerrar' : 'Editar'}</span>
                      </button>
                    )}
                  </div>
                </div>
                <p>{rule.reason}</p>
                <div className="matched-rule-meta">
                  <span>Regla: <code>{rule.ruleId}</code></span>
                  <span>Observado: {rule.observedValue === null ? 'N/D' : rule.observedValue}</span>
                  <span>Umbral: {rule.threshold === null ? 'N/D' : rule.threshold}</span>
                </div>
                <p className="rule-human-note">
                  <SfIcon name="shieldCheck" size={13} className="service-metric-icon" />
                  <span>{humanRuleExplanation(rule)}</span>
                </p>
                {isEditing && thresholds && onSaveThresholds && (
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
                )}
              </li>
            )
          })}
        </ul>
      )}

      {totalPages > 1 && (
        <div className="pagination">
          <span>Mostrando {start + 1}–{Math.min(start + RULES_PER_PAGE, filtered.length)} de {filtered.length} reglas, página {safePage} de {totalPages}</span>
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
              <td><span className={`severity severity-${rule.severity.toLowerCase()}`}>{rule.severity}</span></td>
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
  const [evaluating, setEvaluating] = useState(false)
  const [evalError, setEvalError] = useState('')
  const [evaluationResult, setEvaluationResult] = useState<RuleEvaluationResult | null>(null)

  useEffect(() => {
    const t = window.setTimeout(() => setInitialSkeleton(false), SECTION_SKELETON_MS)
    return () => {
      window.clearTimeout(t)
      if (timerRef.current !== null) window.clearTimeout(timerRef.current)
    }
  }, [])

  const selectSection = (next: RulesSection) => {
    if (next === section) return
    setSection(next)
    setSectionLoading(true)
    if (timerRef.current !== null) window.clearTimeout(timerRef.current)
    timerRef.current = window.setTimeout(() => {
      setSectionLoading(false)
      timerRef.current = null
    }, SECTION_SKELETON_MS)
  }

  const applyPreset = (preset: PresetScenario) => {
    setForm((current) => ({
      ...current,
      ...preset.values,
    }))
    setEvalError('')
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
        <OverviewSkeleton label="Cargando motor de reglas…" />
      ) : (
        <>
          <div className="overview-toolbar">
            <div className="ios-segmented-control" role="tablist" aria-label="Subsecciones de reglas">
              <button
                type="button"
                role="tab"
                aria-selected={section === 'live'}
                className={`ios-segment${section === 'live' ? ' is-active' : ''}`}
                onClick={() => selectSection('live')}
              >
                Evaluación en vivo
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={section === 'simulator'}
                className={`ios-segment${section === 'simulator' ? ' is-active' : ''}`}
                onClick={() => selectSection('simulator')}
              >
                Simulador
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={section === 'catalog'}
                className={`ios-segment${section === 'catalog' ? ' is-active' : ''}`}
                onClick={() => selectSection('catalog')}
              >
                Catálogo
              </button>
              {isAdmin && (
                <button
                  type="button"
                  role="tab"
                  aria-selected={section === 'create'}
                  className={`ios-segment${section === 'create' ? ' is-active' : ''}`}
                  onClick={() => selectSection('create')}
                >
                  Nueva regla
                </button>
              )}
            </div>
            <div className="overview-inline-status">
              <RefreshIntervalPicker lastSyncedAt={lastSyncedAt} justUpdated={justUpdated} />
            </div>
          </div>

          {sectionLoading ? (
            <OverviewSectionSkeleton cards={section === 'catalog' ? 4 : 3} charts={0} label="Cargando sección de reglas…" />
          ) : (
            <div key={section} className="section-fade-in">
              {section === 'live' && (
                <ResourceMessage state={assessment} onRetry={assessment.reload} loadingFallback={<OverviewSectionSkeleton cards={3} charts={0} />}>
                  {(result) => {
                    const triggeredCount = result.matchedRules.filter((r) => r.triggered).length
                    return (
                      <div className="page-stack">
                        <section className="health-section" aria-label="Indicadores de riesgo">
                          <div className="metric-grid">
                            <article className={`metric-card health-card health-tone-${riskTone(result.riskLevel)}`}>
                              <div className="health-card-top">
                                <span className="health-icon-badge" aria-hidden="true"><SfIcon name="bolt" size={15} /></span>
                                <p>Puntuación de riesgo</p>
                              </div>
                              <strong className="health-value"><span>{formatRiskScore(result.riskScore)}</span></strong>
                            </article>
                            <article className="metric-card health-card health-tone-accent">
                              <div className="health-card-top">
                                <span className="health-icon-badge" aria-hidden="true"><SfIcon name="sliders" size={15} /></span>
                                <p>Nivel y estado</p>
                              </div>
                              <strong className="health-value profile-stat-value"><span>{result.riskLevel}</span></strong>
                            </article>
                            <article className={`metric-card health-card health-tone-${triggeredCount > 0 ? 'red' : 'green'}`}>
                              <div className="health-card-top">
                                <span className="health-icon-badge" aria-hidden="true"><SfIcon name="shieldCheck" size={15} /></span>
                                <p>Reglas activadas</p>
                              </div>
                              <strong className="health-value"><span>{triggeredCount} / {result.matchedRules.length}</span></strong>
                            </article>
                          </div>
                        </section>

                        <section className="detail-card">
                          <div className="matched-rule-header">
                            <h3>Evaluación actual</h3>
                            <div className="inline-pills">
                              <StatePill state={result.status} />
                              <StatePill state={result.riskLevel} />
                            </div>
                          </div>
                          <p>{result.summary}</p>
                          <div className="incident-meta-row">
                            <span>Horizonte: {result.horizonSeconds} s</span>
                            <span>Elegible para decisión: {result.eligibleForDecision ? 'Sí' : 'No'}</span>
                            <span>{result.observedAt ? `Observado ${new Date(result.observedAt).toLocaleString()}` : 'Sin hora de observación'}</span>
                          </div>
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

              {section === 'simulator' && (
                <section className="detail-card">
                  <div>
                    <h3>Evaluador determinista</h3>
                    <p>Prueba el motor de reglas con muestras personalizadas o escenarios predefinidos y umbrales por aplicación.</p>
                  </div>

                  <div className="preset-row" role="group" aria-label="Escenarios de ejemplo">
                    {PRESETS.map((preset) => (
                      <button
                        key={preset.id}
                        type="button"
                        className="button button-secondary"
                        onClick={() => applyPreset(preset)}
                      >
                        {preset.label}
                      </button>
                    ))}
                  </div>

                  <form className="evaluator-form" onSubmit={(event) => void handleEvaluate(event)}>
                    <div className="form-grid">
                      <div className="form-field">
                        <label htmlFor="eval-application">Aplicación objetivo</label>
                        <select
                          id="eval-application"
                          value={form.applicationId}
                          onChange={(event) => setForm((current) => ({ ...current, applicationId: event.target.value }))}
                        >
                          <option value="">Estándar (umbrales por defecto)</option>
                          {applications.status === 'ready' && applications.data.items.map((app) => (
                            <option key={app.id} value={app.id}>{app.name} ({app.slug})</option>
                          ))}
                        </select>
                      </div>

                      <div className="form-field">
                        <label htmlFor="eval-service-id">Servicio</label>
                        <input
                          id="eval-service-id"
                          type="text"
                          required
                          value={form.serviceId}
                          onChange={(event) => setForm((current) => ({ ...current, serviceId: event.target.value }))}
                        />
                      </div>

                      <div className="form-field">
                        <label htmlFor="eval-service-up">Estado del servicio</label>
                        <select
                          id="eval-service-up"
                          value={form.serviceUp}
                          onChange={(event) => setForm((current) => ({
                            ...current,
                            serviceUp: event.target.value as EvaluatorFormState['serviceUp'],
                          }))}
                        >
                          <option value="true">Activo (true)</option>
                          <option value="false">Caído (false)</option>
                          <option value="null">Desconocido (null)</option>
                        </select>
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
                        <label htmlFor="eval-5xx">Tasa HTTP 5xx (0-1)</label>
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
                        <label htmlFor="eval-p95">Latencia p95 (ms)</label>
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
                        <label htmlFor="eval-cpu">Uso de CPU (0-1)</label>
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
                        <label htmlFor="eval-memory">Uso de memoria (0-1)</label>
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
                        <label htmlFor="eval-dep-failure">Fallo de dependencias (0-1)</label>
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
                        <label htmlFor="eval-upstream">Dependencias caídas (separadas por coma)</label>
                        <input
                          id="eval-upstream"
                          type="text"
                          placeholder="microservices-products"
                          value={form.upstreamDownServices}
                          onChange={(event) => setForm((current) => ({ ...current, upstreamDownServices: event.target.value }))}
                        />
                      </div>

                      <div className="form-field">
                        <label htmlFor="eval-sample-age">Antigüedad de muestra (s)</label>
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

                  {evaluationResult && (
                    <div className="evaluation-outcome" aria-live="polite">
                      <div className="matched-rule-header">
                        <h4>{evaluationResult.probableCauseCode} (<code>{evaluationResult.serviceId}</code>)</h4>
                        <div className="inline-pills">
                          <StatePill state={evaluationResult.state} />
                          <StatePill state={evaluationResult.riskLevel} />
                          <span className={`severity severity-${evaluationResult.severity.toLowerCase()}`}>
                            {evaluationResult.severity}
                          </span>
                        </div>
                      </div>

                      <dl className="account-facts">
                        <div><dt>Puntuación de riesgo</dt><dd>{formatRiskScore(evaluationResult.riskScore)}</dd></div>
                        <div><dt>Causa probable</dt><dd>{evaluationResult.probableCause}</dd></div>
                        <div><dt>Acción recomendada</dt><dd>{evaluationResult.recommendedAction}</dd></div>
                        <div><dt>Evaluado</dt><dd>{new Date(evaluationResult.evaluatedAt).toLocaleString()}</dd></div>
                        <div>
                          <dt>Umbrales aplicados</dt>
                          <dd>
                            5xx ≥ {evaluationResult.thresholdsUsed.http5xxRateThreshold},
                            p95 &gt; {evaluationResult.thresholdsUsed.latencyP95MsThreshold} ms,
                            CPU ≥ {evaluationResult.thresholdsUsed.cpuUsageThreshold},
                            Mem ≥ {evaluationResult.thresholdsUsed.memoryUsageThreshold},
                            Obsolescencia &gt; {evaluationResult.thresholdsUsed.staleAfterSeconds} s
                          </dd>
                        </div>
                      </dl>

                      <MatchedRuleList rules={evaluationResult.matchedRules} />
                    </div>
                  )}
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
                            { value: 'INFO', label: 'INFO' },
                            { value: 'WARNING', label: 'WARNING' },
                            { value: 'CRITICAL', label: 'CRITICAL' },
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
