import { useState, type FormEvent } from 'react'
import { createPortal } from 'react-dom'
import { createRule, loadCsrfToken } from '../../../shared/api/client'
import type { RuleCategory, RuleSeverity } from '../../../shared/api/contracts'
import { IosSelect } from '../../../shared/ui/IosSelect'
import { getApiErrorMessage } from '../../../shared/ui/ResourceMessage'
import {
  buildConditionSummary,
  CONDITION_METRICS,
  CONDITION_WINDOWS,
  NUMERIC_OPERATORS,
  type ConditionMetricKey,
  type ConditionOperator,
} from './rulesHelpers'

interface CreateRuleSheetProps {
  accessToken: string
  csrfToken: string | null
  feedback: { kind: 'success' | 'error'; text: string } | null
  onFeedback: (feedback: { kind: 'success' | 'error'; text: string } | null) => void
  onCreated: () => void
  onClose: () => void
}

export function CreateRuleSheet({
  accessToken,
  csrfToken,
  feedback,
  onFeedback,
  onCreated,
  onClose,
}: CreateRuleSheetProps) {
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

  const handleCreateRule = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (creatingRule) return
    setCreatingRule(true)
    onFeedback(null)
    try {
      const csrf = csrfToken ?? await loadCsrfToken()
      const created = await createRule(accessToken, csrf, {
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
      onFeedback({ kind: 'success', text: `Regla «${created.name}» creada y guardada en el catálogo.` })
      onCreated()
      onClose()
    } catch (error) {
      onFeedback({ kind: 'error', text: getApiErrorMessage(error) })
    } finally {
      setCreatingRule(false)
    }
  }

  return createPortal(
    <div
      className="settings-sheet-backdrop"
      role="presentation"
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose()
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
              onClick={onClose}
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

            {feedback && (
              <p
                className={feedback.kind === 'error' ? 'field-error' : 'feedback-success'}
                role={feedback.kind === 'error' ? 'alert' : 'status'}
              >
                {feedback.text}
              </p>
            )}
          </div>

          <div className="settings-form-footer">
            <button type="button" className="button button-secondary" onClick={onClose}>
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
  )
}
