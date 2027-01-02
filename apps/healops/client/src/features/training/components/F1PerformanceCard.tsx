import { ModelThresholdSlider } from './ModelThresholdSlider'
import { fmtPct, type ModelInferencePolicy } from './trainingHelpers'

interface F1PerformanceCardProps {
  isDiagWide: boolean
  isAdmin: boolean
  policy: ModelInferencePolicy
  diagF1: number | null
  predF1: number | null
  diagBelowThreshold: boolean
  predBelowThreshold: boolean
  onPreviewThreshold: (patch: Partial<Pick<ModelInferencePolicy, 'minDiagnosisF1' | 'minPredictionF1'>>) => void
  onCommitThreshold: (patch: Partial<Pick<ModelInferencePolicy, 'minDiagnosisF1' | 'minPredictionF1'>>) => void
}

export function F1PerformanceCard({
  isDiagWide,
  isAdmin,
  policy,
  diagF1,
  predF1,
  diagBelowThreshold,
  predBelowThreshold,
  onPreviewThreshold,
  onCommitThreshold,
}: F1PerformanceCardProps) {
  const minDiagPct = Math.min(100, Math.max(0, policy.minDiagnosisF1 * 100))
  const minPredPct = Math.min(100, Math.max(0, policy.minPredictionF1 * 100))

  return (
    <div className="training-metric-card is-f1-card">
      <div className="model-f1-card-head">
        <div className="model-f1-card-title-group">
          <strong className="training-section-kicker">Rendimiento F1</strong>
          {!policy.enabled && (
            <span className="model-f1-rules-pill">Solo reglas</span>
          )}
        </div>
      </div>

      {isDiagWide ? (() => {
        const diagPct = Math.min(100, Math.max(0, (diagF1 ?? 0) * 100))
        const predPct = Math.min(100, Math.max(0, (predF1 ?? 0) * 100))
        const diagOnTop = diagPct <= predPct
        const sameThreshold = Math.abs(minDiagPct - minPredPct) < 0.5
        return (
          <div
            className={`training-vchart-merged${!policy.enabled ? ' is-paused' : ''}`}
            role="img"
            aria-label={`F1 Diagnóstico ${fmtPct(diagF1)}, F1 Predicción 60 s ${fmtPct(predF1)}`}
          >
            <div className="training-vchart-merged-plot">
              <div className="training-vchart-yaxis is-merged" aria-hidden="true">
                <span>100%</span>
                <span>50%</span>
                <span>0%</span>
              </div>
              <div className="training-vchart-merged-track">
                <div
                  className={`training-vchart-merged-layer is-secondary${predBelowThreshold ? ' is-below-threshold' : ''}`}
                  style={{ height: `${predPct}%`, zIndex: diagOnTop ? 1 : 2 }}
                  title={`Predicción 60 s: ${fmtPct(predF1)}`}
                />
                <div
                  className={`training-vchart-merged-layer is-primary${diagBelowThreshold ? ' is-below-threshold' : ''}`}
                  style={{ height: `${diagPct}%`, zIndex: diagOnTop ? 2 : 1 }}
                  title={`Diagnóstico: ${fmtPct(diagF1)}`}
                />
                <span
                  className={`model-f1-threshold-line${diagF1 !== null && diagF1 < policy.minDiagnosisF1 ? ' is-missed' : ' is-met'}`}
                  style={{ bottom: `${minDiagPct}%` }}
                  title={`Umbral mínimo Diagnóstico ${Math.round(minDiagPct)}%`}
                />
                {!sameThreshold && (
                  <span
                    className={`model-f1-threshold-line is-secondary${predF1 !== null && predF1 < policy.minPredictionF1 ? ' is-missed' : ' is-met'}`}
                    style={{ bottom: `${minPredPct}%` }}
                    title={`Umbral mínimo Predicción 60 s ${Math.round(minPredPct)}%`}
                  />
                )}
              </div>
            </div>
            <div className="training-vchart-legend">
              <div className={`training-vchart-legend-item${diagBelowThreshold ? ' is-below-threshold' : ''}`}>
                <span className={`training-vchart-swatch is-primary${diagBelowThreshold ? ' is-below-threshold' : ''}`} aria-hidden="true" />
                <span>Diagnóstico</span>
                {diagBelowThreshold && <span className="model-f1-below-tag">Bajo umbral</span>}
                <strong>{fmtPct(diagF1)}</strong>
              </div>
              <div className={`training-vchart-legend-item${predBelowThreshold ? ' is-below-threshold' : ''}`}>
                <span className={`training-vchart-swatch is-secondary${predBelowThreshold ? ' is-below-threshold' : ''}`} aria-hidden="true" />
                <span>Predicción</span>
                {predBelowThreshold && <span className="model-f1-below-tag">Bajo umbral</span>}
                <strong>{fmtPct(predF1)}</strong>
              </div>
            </div>
          </div>
        )
      })() : (
        <div
          className={`training-vchart${!policy.enabled ? ' is-paused' : ''}`}
          role="img"
          aria-label={`F1 Diagnóstico ${fmtPct(diagF1)}, F1 Predicción 60 s ${fmtPct(predF1)}`}
        >
          <div className="training-vchart-yaxis" aria-hidden="true">
            <span>100%</span>
            <span>50%</span>
            <span>0%</span>
          </div>
          <div className="training-vchart-plot">
            <div className="training-vchart-grid" aria-hidden="true">
              <span />
              <span />
              <span />
            </div>
            {[
              {
                label: 'Diagnóstico',
                value: diagF1,
                variant: 'is-primary',
                thresholdPct: minDiagPct,
                belowThreshold: diagBelowThreshold,
              },
              {
                label: 'Predicción 60 s',
                value: predF1,
                variant: 'is-secondary',
                thresholdPct: minPredPct,
                belowThreshold: predBelowThreshold,
              },
            ].map((item) => {
              const pct = Math.min(100, Math.max(0, (item.value ?? 0) * 100))
              return (
                <div
                  key={item.label}
                  className={`training-vchart-col${item.belowThreshold ? ' is-below-threshold' : ''}`}
                >
                  <span className="training-vchart-val">{fmtPct(item.value)}</span>
                  <div className="training-vchart-bar-wrap">
                    <div
                      className={`training-vchart-bar ${item.variant}${item.belowThreshold ? ' is-below-threshold' : ''}`}
                      style={{ height: `${pct}%` }}
                    />
                    <span
                      className={`model-f1-threshold-line${item.value !== null && item.value < item.thresholdPct / 100 ? ' is-missed' : ' is-met'}`}
                      style={{ bottom: `${item.thresholdPct}%` }}
                      title={`Umbral mínimo ${Math.round(item.thresholdPct)}%`}
                    />
                  </div>
                  <span className="training-vchart-lbl">{item.label}</span>
                  {item.belowThreshold && (
                    <span className="model-f1-below-tag">Bajo umbral</span>
                  )}
                </div>
              )
            })}
          </div>
        </div>
      )}

      <div className="model-card-threshold-footer">
        <ModelThresholdSlider
          ariaLabel="Umbral mínimo F1 de diagnóstico"
          label="Umbral Diagnóstico"
          comparator="≥"
          value={Math.round(policy.minDiagnosisF1 * 100)}
          min={50}
          max={95}
          step={5}
          formatValue={(v) => `${v}%`}
          readOnly={!isAdmin}
          onPreview={(pct) => onPreviewThreshold({ minDiagnosisF1: pct / 100 })}
          onCommit={(pct) => onCommitThreshold({ minDiagnosisF1: pct / 100 })}
        />
        <ModelThresholdSlider
          ariaLabel="Umbral mínimo F1 de predicción 60 s"
          label="Umbral Predicción"
          comparator="≥"
          value={Math.round(policy.minPredictionF1 * 100)}
          min={50}
          max={95}
          step={5}
          formatValue={(v) => `${v}%`}
          readOnly={!isAdmin}
          onPreview={(pct) => onPreviewThreshold({ minPredictionF1: pct / 100 })}
          onCommit={(pct) => onCommitThreshold({ minPredictionF1: pct / 100 })}
        />
      </div>
    </div>
  )
}
