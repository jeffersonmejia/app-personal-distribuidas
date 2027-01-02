import { SfIcon } from '../../../shared/ui/SfIcon'
import type { ResolvedConfusionMatrix } from './trainingHelpers'

interface ConfusionMatrixCardProps {
  cm: ResolvedConfusionMatrix
  realSamplesCollected: number
  onChangeMode: (mode: 'prediction' | 'diagnosis') => void
}

export function ConfusionMatrixCard({
  cm,
  realSamplesCollected,
  onChangeMode,
}: ConfusionMatrixCardProps) {
  const cmTotal = cm.matrix.flat().reduce((acc, n) => acc + n, 0)
  const maxVal = Math.max(1, ...cm.matrix.flat())

  return (
    <div className="training-metric-card">
      <div className="training-cm-head">
        <div>
          <strong className="training-section-kicker">{cm.title}</strong>
        </div>
        {cm.hasDiagnosis && cm.hasPrediction && (
          <div className="training-cm-toggle" role="tablist" aria-label="Tipo de matriz de confusión">
            <button
              type="button"
              role="tab"
              aria-selected={cm.activeMode === 'prediction'}
              className={`training-cm-toggle-btn${cm.activeMode === 'prediction' ? ' is-active' : ''}`}
              onClick={() => onChangeMode('prediction')}
            >
              Predicción
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={cm.activeMode === 'diagnosis'}
              className={`training-cm-toggle-btn${cm.activeMode === 'diagnosis' ? ' is-active' : ''}`}
              onClick={() => onChangeMode('diagnosis')}
            >
              Diagnóstico
            </button>
          </div>
        )}
      </div>

      <div className="training-table-wrap">
        <table className={`training-cm-table${cm.labels.length > 3 ? ' is-compact' : ''}`}>
          <thead>
            <tr>
              <th />
              {cm.labels.map((lbl) => (
                <th key={lbl}>{lbl}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {cm.matrix.map((row, rIdx) => (
              <tr key={rIdx}>
                <th>{cm.labels[rIdx] ?? rIdx}</th>
                {row.map((val, cIdx) => {
                  const alpha = Math.max(0.1, Math.min(0.88, val / maxVal))
                  return (
                    <td
                      key={cIdx}
                      style={{
                        backgroundColor: `rgb(var(--app-accent-rgb, 0 122 255) / ${alpha})`,
                        color: alpha > 0.48 ? '#FFFFFF' : 'var(--md-sys-color-on-surface)',
                      }}
                    >
                      {val.toLocaleString('es-EC')}
                    </td>
                  )
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="training-cm-footer">
        <span className="training-cm-stat">
          <SfIcon name="waveform" size={14} />
          <span>{realSamplesCollected.toLocaleString('es-EC')} muestras</span>
        </span>
        <span className="training-cm-stat">
          <SfIcon name="checkmarkCircle" size={14} />
          <span>{cmTotal.toLocaleString('es-EC')} evaluadas</span>
        </span>
      </div>
    </div>
  )
}
