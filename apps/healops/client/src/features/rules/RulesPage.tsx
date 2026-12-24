import { useCallback, useState, type FormEvent } from 'react'
import { evaluateRules, getRuleAssessment, getRules, listApplications, loadCsrfToken } from '../../shared/api/client'
import type {
  MatchedRuleResult,
  RuleDefinition,
  RuleEvaluationRequest,
  RuleEvaluationResult,
} from '../../shared/api/contracts'
import { useResource } from '../../shared/api/useResource'
import { EmptyState, getApiErrorMessage, ResourceMessage, StatePill } from '../../shared/ui/ResourceMessage'
import { useAuth } from '../auth/AuthContext'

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
    case 'RISK_ASSESSMENT': return 'Evaluación de riesgo'
  }
}

function formatRiskScore(score: number | null): string {
  return score === null ? 'Desconocido' : `${(score * 100).toFixed(1)}%`
}

function MatchedRuleList({ rules }: { rules: MatchedRuleResult[] }) {
  if (rules.length === 0) {
    return <p className="data-limit">No hay reglas evaluadas para esta observación.</p>
  }
  return (
    <ul className="matched-rule-list">
      {rules.map((rule) => (
        <li key={rule.ruleId} className={`matched-rule-item ${rule.triggered ? 'is-triggered' : ''}`}>
          <div className="matched-rule-header">
            <div>
              <p className="eyebrow">{formatCategory(rule.category)}</p>
              <strong>{rule.ruleName}</strong>
            </div>
            <div className="inline-pills">
              <span className={`severity severity-${rule.severity.toLowerCase()}`}>{rule.severity}</span>
              <span className={`state-pill ${rule.triggered ? 'state-down' : 'state-up'}`}>
                {rule.triggered ? 'Activada' : 'Sin disparo'}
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
  )
}

function RuleCard({ rule }: { rule: RuleDefinition }) {
  return (
    <article className="model-card">
      <div className="matched-rule-header">
        <div>
          <p className="eyebrow">{formatCategory(rule.category)}</p>
          <h3>{rule.name}</h3>
        </div>
        <span className={`severity severity-${rule.severity.toLowerCase()}`}>{rule.severity}</span>
      </div>
      <p>{rule.description}</p>
      <dl>
        <div><dt>Identificador</dt><dd><code>{rule.id}</code></dd></div>
        <div><dt>Estado</dt><dd>{rule.enabled ? 'Activa' : 'Inactiva'}</dd></div>
        <div><dt>Condición</dt><dd>{rule.conditionSummary}</dd></div>
        <div><dt>Elegible para decisión</dt><dd>{rule.eligibleForDecision ? 'Sí' : 'No'}</dd></div>
      </dl>
    </article>
  )
}

export function RulesPage() {
  const { session, csrfToken } = useAuth()
  const loadCatalog = useCallback(() => getRules(session!.accessToken), [session])
  const loadAssessment = useCallback(() => getRuleAssessment(session!.accessToken), [session])
  const loadApplications = useCallback(() => listApplications(session!.accessToken), [session])

  const catalog = useResource(loadCatalog)
  const assessment = useResource(loadAssessment, undefined, 3_000)
  const applications = useResource(loadApplications)

  const [form, setForm] = useState<EvaluatorFormState>(initialFormState)
  const [evaluating, setEvaluating] = useState(false)
  const [evalError, setEvalError] = useState('')
  const [evaluationResult, setEvaluationResult] = useState<RuleEvaluationResult | null>(null)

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
          <p className="eyebrow">Motor de reglas deterministas</p>
          <h2>Reglas</h2>
          <p>Evaluación determinista de salud, diagnóstico y riesgo operativo sin inferencia ML.</p>
        </div>
      </div>

      <section className="detail-card">
        <h3>Evaluación de riesgo actual</h3>
        <ResourceMessage state={assessment} onRetry={assessment.reload}>
          {(result) => (
            <div className="page-stack">
              <div className="prediction-result">
                <div className="inline-pills">
                  <StatePill state={result.status} />
                  <StatePill state={result.riskLevel} />
                </div>
                <strong>{formatRiskScore(result.riskScore)}</strong>
                <span>
                  Horizonte: {result.horizonSeconds} s · Elegible para decisión: {result.eligibleForDecision ? 'Sí' : 'No'}
                </span>
                <p>{result.summary}</p>
                <p>{result.observedAt ? `Observado ${new Date(result.observedAt).toLocaleString()}` : 'Sin hora de observación.'}</p>
              </div>
              <MatchedRuleList rules={result.matchedRules} />
            </div>
          )}
        </ResourceMessage>
      </section>

      <section className="detail-card">
        <div>
          <h3>Evaluador determinista de reglas</h3>
          <p>Prueba el motor determinista con muestras personalizadas o escenarios predefinidos y umbrales por aplicación.</p>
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
            <button className="button button-primary" type="submit" disabled={evaluating}>
              {evaluating ? 'Evaluando…' : 'Evaluar reglas'}
            </button>
          </div>
        </form>

        {evaluationResult && (
          <div className="evaluation-outcome" aria-live="polite">
            <div className="matched-rule-header">
              <div>
                <p className="eyebrow">Resultado determinista · {evaluationResult.serviceId}</p>
                <h4>{evaluationResult.probableCauseCode}</h4>
              </div>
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
                  5xx ≥ {evaluationResult.thresholdsUsed.http5xxRateThreshold} ·
                  p95 &gt; {evaluationResult.thresholdsUsed.latencyP95MsThreshold} ms ·
                  CPU ≥ {evaluationResult.thresholdsUsed.cpuUsageThreshold} ·
                  Mem ≥ {evaluationResult.thresholdsUsed.memoryUsageThreshold} ·
                  Obsolescencia &gt; {evaluationResult.thresholdsUsed.staleAfterSeconds} s
                </dd>
              </div>
            </dl>

            <MatchedRuleList rules={evaluationResult.matchedRules} />
          </div>
        )}
      </section>

      <section className="detail-card">
        <h3>Catálogo de reglas activas</h3>
        <ResourceMessage state={catalog} onRetry={catalog.reload}>
          {(result) => result.items.length === 0
            ? <EmptyState>No hay reglas registradas en el backend.</EmptyState>
            : <div className="model-grid">{result.items.map((rule) => <RuleCard key={rule.id} rule={rule} />)}</div>}
        </ResourceMessage>
      </section>
    </div>
  )
}
