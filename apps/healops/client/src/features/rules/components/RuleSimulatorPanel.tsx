import { useCallback, useState, type FormEvent } from 'react'
import { evaluateRules, listApplications, loadCsrfToken } from '../../../shared/api/client'
import type {
  MatchedRuleResult,
  RuleEvaluationRequest,
  RuleEvaluationResult,
} from '../../../shared/api/contracts'
import { useResource } from '../../../shared/api/useResource'
import { IosSelect } from '../../../shared/ui/IosSelect'
import {
  getApiErrorMessage,
  localizeOperationalLabel,
  StatePill,
} from '../../../shared/ui/ResourceMessage'
import { SfIcon } from '../../../shared/ui/SfIcon'
import { useAuth } from '../../auth/AuthContext'
import { LineSeriesChart } from '../FireTestPanel'
import {
  formatCategory,
  formatRiskScore,
  formatRuleMetricValue,
  initialFormState,
  parseNullableNumber,
  PRESET_CATEGORIES,
  PRESETS,
  SIMULATOR_SERVICE_OPTIONS,
  SIMULATOR_UPSTREAM_OPTIONS,
  type EvaluatorFormState,
  type PresetCategoryKey,
  type PresetScenario,
} from './rulesHelpers'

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

export function RuleSimulatorPanel() {
  const { session, csrfToken } = useAuth()
  const loadApplications = useCallback(() => listApplications(session!.accessToken), [session])
  const applications = useResource(loadApplications)

  const [form, setForm] = useState<EvaluatorFormState>(initialFormState)
  const [presetCategory, setPresetCategory] = useState<PresetCategoryKey>(PRESETS[0].category)
  const [selectedPresetId, setSelectedPresetId] = useState<string>(PRESETS[0].id)
  const [evaluating, setEvaluating] = useState(false)
  const [evalError, setEvalError] = useState('')
  const [evaluationResult, setEvaluationResult] = useState<RuleEvaluationResult | null>(null)
  const [simResultTab, setSimResultTab] = useState<'charts' | 'values' | 'advice'>('charts')
  const [advancedOpen, setAdvancedOpen] = useState(false)

  const categoryPresets = PRESETS.filter((item) => item.category === presetCategory)
  const activePreset = PRESETS.find((item) => item.id === selectedPresetId) ?? categoryPresets[0] ?? PRESETS[0]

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
    <section className="training-cfg-card lab-panel-card">
      <div className="lab-panel-header">
        <div className="lab-panel-heading">
          <h3>Evaluador determinista</h3>
          <p>Elige un escenario predefinido o ajusta los parámetros para comprobar cómo reacciona el motor de reglas.</p>
        </div>
      </div>

      <div className="lab-grid-2">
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

      <form className="evaluator-form lab-sim-form" onSubmit={(event) => void handleEvaluate(event)}>
        <div className="lab-grid-3">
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
        </div>

        <div className="lab-disclosure">
          <button
            type="button"
            className={`lab-disclosure-toggle${advancedOpen ? ' is-open' : ''}`}
            aria-expanded={advancedOpen}
            onClick={() => setAdvancedOpen((open) => !open)}
          >
            <span className="lab-disclosure-title">
              <SfIcon name="sliders" size={14} />
              <span>Ajustar métricas y dependencias</span>
            </span>
            <SfIcon name="chevronLeft" size={13} className="lab-disclosure-chevron" />
          </button>

          {advancedOpen && (
            <div className="lab-disclosure-body">
              <div className="lab-metric-group">
                <span className="lab-metric-group-label">Tráfico y rendimiento</span>
                <div className="lab-grid-3">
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
                </div>
              </div>

              <div className="lab-metric-group">
                <span className="lab-metric-group-label">Recursos y dependencias</span>
                <div className="lab-grid-3">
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
                </div>

                <div className="lab-grid-2">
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
              </div>
            </div>
          )}
        </div>

        {evalError && <p className="field-error" role="alert">{evalError}</p>}

        <div className="lab-form-footer">
          <button className="training-cfg-save-btn" type="submit" disabled={evaluating}>
            {evaluating ? 'Evaluando…' : 'Evaluar'}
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
  )
}
