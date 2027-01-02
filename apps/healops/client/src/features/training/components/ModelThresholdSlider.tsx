interface ModelThresholdSliderProps {
  ariaLabel: string
  label: string
  comparator: string
  value: number
  min: number
  max: number
  step: number
  formatValue: (v: number) => string
  readOnly?: boolean
  onPreview: (next: number) => void
  onCommit: (next: number) => void
}

export function ModelThresholdSlider({
  ariaLabel,
  label,
  comparator,
  value,
  min,
  max,
  step,
  formatValue,
  readOnly,
  onPreview,
  onCommit,
}: ModelThresholdSliderProps) {
  const clamped = Math.min(max, Math.max(min, value))
  const fillPct = max > min ? ((clamped - min) / (max - min)) * 100 : 0

  if (readOnly) {
    return (
      <span className="health-threshold-hint">
        {label} {comparator} {formatValue(value)}
      </span>
    )
  }

  return (
    <div className="health-threshold-slider-wrap">
      <div className="health-threshold-slider-head">
        <span>{label}</span>
        <strong>
          {comparator} {formatValue(value)}
        </strong>
      </div>
      <div className="health-threshold-track-shell">
        <div
          className="health-threshold-track-fill"
          style={{ width: `${fillPct}%` }}
          aria-hidden="true"
        />
        <input
          type="range"
          className="health-threshold-range"
          aria-label={ariaLabel}
          min={min}
          max={max}
          step={step}
          value={clamped}
          onChange={(e) => onPreview(Number(e.target.value))}
          onPointerUp={(e) => onCommit(Number(e.currentTarget.value))}
          onKeyUp={(e) => {
            if (e.key === 'ArrowLeft' || e.key === 'ArrowRight' || e.key === 'ArrowUp' || e.key === 'ArrowDown' || e.key === 'Home' || e.key === 'End') {
              onCommit(Number(e.currentTarget.value))
            }
          }}
        />
      </div>
    </div>
  )
}
