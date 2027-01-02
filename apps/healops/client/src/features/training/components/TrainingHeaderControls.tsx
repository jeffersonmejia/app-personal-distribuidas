import { useEffect, useRef, useState } from 'react'
import { IosSelect } from '../../../shared/ui/IosSelect'
import { SfIcon } from '../../../shared/ui/SfIcon'
import {
  formatHour12,
  type ColabWslStatus,
  type ModelInferencePolicy,
  type RetrainingScheduleConfig,
} from './trainingHelpers'

interface TrainingHeaderControlsProps {
  isAdmin: boolean
  policy: ModelInferencePolicy
  savingPolicy: boolean
  sched: RetrainingScheduleConfig
  savingSchedule: boolean
  colabStatus: ColabWslStatus | null
  colabBusy: boolean
  isRunning: boolean
  lastTrainedLabel: string | null
  onToggleModelEnabled: () => void
  onSaveSchedule: (patch: Partial<RetrainingScheduleConfig>) => void
  onOpenWizard: () => void
  onTriggerColabRun: () => void
}

const HOUR_OPTIONS = Array.from({ length: 24 }, (_, h) => ({
  value: String(h),
  label: formatHour12(h),
}))

export function TrainingHeaderControls({
  isAdmin,
  policy,
  savingPolicy,
  sched,
  savingSchedule,
  colabStatus,
  colabBusy,
  isRunning,
  lastTrainedLabel,
  onToggleModelEnabled,
  onSaveSchedule,
  onOpenWizard,
  onTriggerColabRun,
}: TrainingHeaderControlsProps) {
  const [scheduleOpen, setScheduleOpen] = useState(false)
  const schedulePopoverRef = useRef<HTMLDivElement | null>(null)

  useEffect(() => {
    if (!scheduleOpen) return
    const onPointerDown = (ev: MouseEvent) => {
      if (schedulePopoverRef.current && !schedulePopoverRef.current.contains(ev.target as Node)) {
        setScheduleOpen(false)
      }
    }
    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') setScheduleOpen(false)
    }
    window.addEventListener('mousedown', onPointerDown)
    window.addEventListener('keydown', onKeyDown)
    return () => {
      window.removeEventListener('mousedown', onPointerDown)
      window.removeEventListener('keydown', onKeyDown)
    }
  }, [scheduleOpen])

  const scheduleSummaryLabel = sched.frequency === 'every_12h'
    ? 'Cada 12 h'
    : `${sched.frequency === 'weekly' ? 'Semanal' : 'Diario'} ${formatHour12(sched.hour)}`

  return (
    <div className="training-head-pills">
      <div className="model-policy-switch-group">
        <span
          id="model-policy-switch-label"
          className={`model-policy-switch-label${policy.enabled ? ' is-active' : ''}`}
        >
          Modelo
        </span>
        <button
          type="button"
          role="switch"
          aria-checked={policy.enabled}
          aria-labelledby="model-policy-switch-label"
          disabled={!isAdmin || savingPolicy}
          className={`model-ios-switch${policy.enabled ? ' is-checked' : ''}${savingPolicy ? ' is-loading' : ''}`}
          title={policy.enabled ? 'Desactivar inferencia ONNX' : 'Activar inferencia ONNX'}
          onClick={onToggleModelEnabled}
        >
          <span className="model-ios-switch-thumb" aria-hidden="true" />
        </button>
      </div>

      {isAdmin && <span className="training-head-sep" aria-hidden="true" />}

      {isAdmin && (
        <div
          className={`training-schedule-island${scheduleOpen ? ' is-expanded' : ''}`}
          ref={schedulePopoverRef}
        >
          <button
            type="button"
            className="training-schedule-island-trigger"
            title="Horario de reentrenamiento"
            aria-label={`Horario de reentrenamiento: ${scheduleSummaryLabel}`}
            aria-expanded={scheduleOpen}
            onClick={() => setScheduleOpen((open) => !open)}
          >
            <SfIcon name="clock" size={15} />
            {!scheduleOpen && (
              <span className="training-schedule-island-label">{scheduleSummaryLabel}</span>
            )}
          </button>

          <div className="training-schedule-island-tray" aria-hidden={!scheduleOpen}>
            <div className="training-schedule-island-controls">
              <IosSelect
                ariaLabel="Frecuencia de reentrenamiento"
                value={sched.frequency}
                disabled={savingSchedule}
                options={[
                  { value: 'every_12h', label: 'Cada 12 h' },
                  { value: 'daily', label: 'Diario' },
                  { value: 'weekly', label: 'Semanal' },
                ]}
                onChange={(v) => onSaveSchedule({ enabled: true, frequency: v, datasetMode: 'hybrid' })}
              />
              {sched.frequency !== 'every_12h' && (
                <IosSelect
                  ariaLabel="Hora de ejecución"
                  value={String(sched.hour)}
                  disabled={savingSchedule}
                  options={HOUR_OPTIONS}
                  onChange={(v) => onSaveSchedule({ enabled: true, hour: Number(v), datasetMode: 'hybrid' })}
                />
              )}
              <IosSelect
                ariaLabel="Muestras nuevas mínimas"
                value={String(sched.minNewSamples)}
                disabled={savingSchedule}
                options={[
                  { value: '100', label: '100 muestras' },
                  { value: '200', label: '200 muestras' },
                  { value: '500', label: '500 muestras' },
                  { value: '1000', label: '1 000 muestras' },
                ]}
                onChange={(v) => onSaveSchedule({ enabled: true, minNewSamples: Number(v), datasetMode: 'hybrid' })}
              />
            </div>
          </div>
        </div>
      )}

      {isAdmin && (
        colabStatus !== null && !colabStatus.ready ? (
          <button
            type="button"
            className="button button-primary training-colab-btn"
            onClick={onOpenWizard}
          >
            Configurar Colab WSL
          </button>
        ) : (
          <button
            type="button"
            className="training-train-pill"
            title={isRunning ? 'Entrenando' : lastTrainedLabel ? `Entrenar ahora, último hace ${lastTrainedLabel}` : 'Entrenar ahora'}
            aria-label="Entrenar ahora"
            disabled={colabBusy || isRunning}
            onClick={onTriggerColabRun}
          >
            <SfIcon
              name={isRunning || colabBusy ? 'refresh' : 'play'}
              size={14}
              className={isRunning || colabBusy ? 'is-spinning' : undefined}
            />
            {isRunning || colabBusy ? (
              <span className="training-schedule-island-label">--</span>
            ) : lastTrainedLabel ? (
              <span className="training-schedule-island-label">{lastTrainedLabel}</span>
            ) : null}
          </button>
        )
      )}
    </div>
  )
}
