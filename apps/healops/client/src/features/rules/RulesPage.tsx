import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react'
import { evaluateRules, getRuleAssessment, getRules, listApplications, loadCsrfToken } from '../../shared/api/client'
import type {
  MatchedRuleResult,
  RuleDefinition,
  RuleEvaluationRequest,
  RuleEvaluationResult,
} from '../../shared/api/contracts'
import { useResource } from '../../shared/api/useResource'
import { EmptyState, getApiErrorMessage, ResourceMessage, StatePill } from '../../shared/ui/ResourceMessage'
import { RefreshIntervalPicker, useSyncPulse } from '../../shared/ui/RefreshIntervalPicker'
import { SfIcon, type SfIconName } from '../../shared/ui/SfIcon'
import { OverviewSectionSkeleton, OverviewSkeleton } from '../../shared/ui/Skeleton'
import { useActiveApplication } from '../applications/ActiveApplicationContext'
import { useAuth } from '../auth/AuthContext'
import { useLiveEvents } from '../events/LiveEventsContext'

type RulesSection = 'live' | 'simulator' | 'catalog'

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

function MatchedRuleList({ rules }: { rules: MatchedRuleResult[] }) {
  const [page, setPage] = useState(1)
  if (rules.length === 0) {
    return <p className="data-limit">No hay reglas evaluadas para esta observación.</p>
  }
  const totalPages = Math.max(1, Math.ceil(rules.length / RULES_PER_PAGE))
  const safePage = Math.min(page, totalPages)
  const start = (safePage - 1) * RULES_PER_PAGE
  const paged = rules.slice(start, start + RULES_PER_PAGE)

  return (
    <div className="page-stack">
      <ul className="matched-rule-list">
        {paged.map((rule) => (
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
              </div>
            </div>
            <p>{rule.reason}</p>
            <div className="matched-rule-meta">
              <span>Regla: <code>{rule.ruleId}</code></span>
              <span>Observado: {rule.observedValue === null ? 'N/D' : rule.observedValue}</span>
              <span>Umbral: {rule.threshold === null ? 'N/D' : rule.threshold}</span>
            </div>
          </li>
        ))}
      </ul>
      {totalPages > 1 && (
        <div className="pagination">
          <span>Mostrando {start + 1}–{Math.min(start + RULES_PER_PAGE, rules.length)} de {rules.length} reglas, página {safePage} de {totalPages}</span>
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

function RuleCard({ rule }: { rule: RuleDefinition }) {
  const tone = categoryTone(rule.category)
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

function PaginatedRuleCatalog({ items }: { items: RuleDefinition[] }) {
  const [page, setPage] = useState(1)
  const totalPages = Math.max(1, Math.ceil(items.length / RULES_PER_PAGE))
  const safePage = Math.min(page, totalPages)
  const start = (safePage - 1) * RULES_PER_PAGE
  const paged = items.slice(start, start + RULES_PER_PAGE)

  return (
    <div className="page-stack">
      <div className="model-grid">
        {paged.map((rule) => <RuleCard key={rule.id} rule={rule} />)}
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

export function RulesPage() {
  const { session, csrfToken } = useAuth()
  const { refreshMs } = useActiveApplication()
  const { lastEvent } = useLiveEvents()
  const { lastSyncedAt, justUpdated, markSynced } = useSyncPulse()
  const [section, setSection] = useState<RulesSection>('live')
  const [sectionLoading, setSectionLoading] = useState(false)
  const [initialSkeleton, setInitialSkeleton] = useState(true)
  const timerRef = useRef<number | null>(null)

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
                          <MatchedRuleList rules={result.matchedRules} />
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
                    : <PaginatedRuleCatalog items={result.items} />}
                </ResourceMessage>
              )}
            </div>
          )}
        </>
      )}
    </div>
  )
}
