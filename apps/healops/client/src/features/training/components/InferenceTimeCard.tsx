import { ModelThresholdSlider } from './ModelThresholdSlider'
import {
  DEFAULT_INFERENCE_POLICY,
  fmtInferenceTime,
  fmtMaxInferenceMs,
  MAX_INFERENCE_MS_STEPS,
  nearestInferenceStepIndex,
  type ModelInferencePolicy,
} from './trainingHelpers'

interface InferenceTimeCardProps {
  isAdmin: boolean
  policy: ModelInferencePolicy
  inferenceTimes: { diagnosis: number; prediction: number } | null
  onPreviewMaxInferenceMs: (maxInferenceMs: number) => void
  onCommitMaxInferenceMs: (maxInferenceMs: number) => void
}

export function InferenceTimeCard({
  isAdmin,
  policy,
  inferenceTimes,
  onPreviewMaxInferenceMs,
  onCommitMaxInferenceMs,
}: InferenceTimeCardProps) {
  const maxInferenceMicros = policy.maxInferenceMs * 1000

  return (
    <div className="training-metric-card is-centered is-infer-card">
      <div className="model-f1-card-head">
        <div className="model-f1-card-title-group">
          <strong className="training-section-kicker">Tiempo de inferencia</strong>
        </div>
      </div>

      <div className={`training-infer-dual${!policy.enabled ? ' is-paused' : ''}`}>
        {[
          { label: 'Diagnóstico', micros: inferenceTimes?.diagnosis ?? null, variant: 'is-primary' },
          { label: 'Predicción 60 s', micros: inferenceTimes?.prediction ?? null, variant: 'is-secondary' },
        ].map((item) => {
          const radius = 36
          const circumference = 2 * Math.PI * radius
          const ratio = item.micros === null
            ? 0
            : Math.min(1, Math.max(0.08, item.micros / Math.max(1, maxInferenceMicros)))
          const dashOffset = circumference * (1 - ratio)
          const overLimit = policy.enabled && item.micros !== null && item.micros > maxInferenceMicros
          return (
            <div
              key={item.label}
              className={`training-infer-ring-card${overLimit ? ' is-over-limit' : ''}`}
              title={`Inferencia ONNX: ${item.label}`}
            >
              <div className="training-infer-ring">
                <svg viewBox="0 0 88 88" className="training-infer-svg" aria-hidden="true">
                  <circle className="training-infer-track" cx="44" cy="44" r={radius} />
                  <circle
                    className={`training-infer-arc ${item.variant}${overLimit ? ' is-over-limit' : ''}`}
                    cx="44"
                    cy="44"
                    r={radius}
                    strokeDasharray={circumference}
                    strokeDashoffset={dashOffset}
                  />
                </svg>
                <strong className="training-infer-value">{fmtInferenceTime(item.micros)}</strong>
              </div>
              <span className="training-infer-label">{item.label}</span>
              {overLimit && (
                <span className="model-f1-below-tag">Sobre límite</span>
              )}
            </div>
          )
        })}
      </div>

      <div className="model-card-threshold-footer is-single">
        <ModelThresholdSlider
          ariaLabel="Umbral máximo de tiempo de inferencia"
          label="Umbral inferencia"
          comparator="<"
          value={nearestInferenceStepIndex(policy.maxInferenceMs ?? DEFAULT_INFERENCE_POLICY.maxInferenceMs)}
          min={0}
          max={MAX_INFERENCE_MS_STEPS.length - 1}
          step={1}
          formatValue={(idx) => fmtMaxInferenceMs(MAX_INFERENCE_MS_STEPS[idx] ?? 1)}
          readOnly={!isAdmin}
          onPreview={(idx) => onPreviewMaxInferenceMs(MAX_INFERENCE_MS_STEPS[idx] ?? 1)}
          onCommit={(idx) => onCommitMaxInferenceMs(MAX_INFERENCE_MS_STEPS[idx] ?? 1)}
        />
      </div>
    </div>
  )
}
