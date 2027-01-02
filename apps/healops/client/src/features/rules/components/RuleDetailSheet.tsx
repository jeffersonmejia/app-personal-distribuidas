import { useState, type FormEvent } from 'react'
import { createPortal } from 'react-dom'
import type { RuleThresholds } from '../../../shared/api/contracts'
import { localizeOperationalLabel } from '../../../shared/ui/ResourceMessage'
import {
  formatCategory,
  formatRuleMetricValue,
  humanRuleExplanation,
  isEditableRule,
  type UnifiedRuleRow,
} from './rulesHelpers'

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

interface RuleDetailSheetProps {
  rule: UnifiedRuleRow
  isAdmin: boolean
  thresholds: RuleThresholds | null | undefined
  savingThreshold: boolean
  deletingRuleId: string | null
  onClose: () => void
  onSaveThresholds: (next: RuleThresholds) => Promise<void>
  onDeleteRule: (ruleId: string) => Promise<void>
}

export function RuleDetailSheet({
  rule,
  isAdmin,
  thresholds,
  savingThreshold,
  deletingRuleId,
  onClose,
  onSaveThresholds,
  onDeleteRule,
}: RuleDetailSheetProps) {
  return createPortal(
    <div
      className="settings-sheet-backdrop"
      role="presentation"
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose()
      }}
    >
      <aside className="settings-sheet-panel settings-sheet-panel-sm" role="dialog" aria-modal="true" aria-label={rule.name}>
        <div className="settings-sheet-top">
          <div className="settings-sheet-header">
            <div>
              <h3>{rule.name}</h3>
              <p><code>{rule.id}</code></p>
            </div>
            <button
              type="button"
              className="settings-sheet-close-btn"
              onClick={onClose}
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
              <strong>{formatCategory(rule.category)}</strong>
            </div>
            <div className="rules-detail-item">
              <span>Severidad</span>
              <strong>
                {rule.definition ? localizeOperationalLabel(rule.definition.severity) : 'Determinista'}
              </strong>
            </div>
            <div className="rules-detail-item">
              <span>Estado en vivo</span>
              <strong className="rules-status-inline">
                <span
                  className={`traffic-dot ${rule.triggered === true ? 'tone-red' : rule.enabled ? 'tone-green' : 'tone-gray'}`}
                  aria-hidden="true"
                />
                <span>
                  {rule.triggered === true
                    ? 'Activada'
                    : rule.triggered === false
                      ? 'Sin disparo'
                      : rule.enabled
                        ? 'Activa'
                        : 'Inactiva'}
                </span>
              </strong>
            </div>
            <div className="rules-detail-item">
              <span>Observado / Umbral</span>
              <strong>
                {rule.observedValue === null ? '—' : formatRuleMetricValue(rule.observedValue)}
                {' / '}
                {rule.threshold === null ? '—' : formatRuleMetricValue(rule.threshold)}
              </strong>
            </div>
          </div>

          {rule.definition?.conditionSummary && (
            <div className="rules-detail-block">
              <span className="rules-detail-label">Condición</span>
              <code>{rule.definition.conditionSummary}</code>
            </div>
          )}

          {(rule.matched?.reason || rule.definition?.description) && (
            <div className="rules-detail-block">
              <span className="rules-detail-label">Decisión y explicación</span>
              {rule.matched && <p><strong>{rule.matched.reason}</strong></p>}
              <p>{rule.matched ? humanRuleExplanation(rule.matched) : rule.definition?.description}</p>
            </div>
          )}

          {rule.definition && (
            <div className="rules-detail-block">
              <span className="rules-detail-label">Elegibilidad</span>
              <p>{rule.definition.eligibleForDecision ? 'Elegible para decisión operativa' : 'Solo observación / diagnóstico'}</p>
            </div>
          )}

          {isAdmin && thresholds && isEditableRule(rule.id) && (
            <div className="rules-detail-editor">
              <span className="rules-detail-label">Editar umbral</span>
              <RuleThresholdInlineEditor
                ruleId={rule.id}
                thresholds={thresholds}
                saving={savingThreshold}
                onSave={async (next) => {
                  await onSaveThresholds(next)
                  onClose()
                }}
                onCancel={onClose}
              />
            </div>
          )}

          {isAdmin && rule.id.startsWith('rule-custom-') && (
            <div className="inline-actions">
              <button
                type="button"
                className="button button-secondary button-danger"
                disabled={deletingRuleId === rule.id}
                onClick={() => void onDeleteRule(rule.id)}
              >
                {deletingRuleId === rule.id ? 'Eliminando…' : 'Eliminar regla'}
              </button>
            </div>
          )}
        </section>
      </aside>
    </div>,
    document.body,
  )
}
