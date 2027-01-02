import { useCallback, useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { isAdminOrDev, useAuth } from '../auth/AuthContext'
import { request } from '../../shared/api/client'
import { getApiErrorMessage } from '../../shared/ui/ResourceMessage'
import { SkeletonBlock, TrainingSkeleton } from '../../shared/ui/Skeleton'
import { ColabSetupWizard } from './components/ColabSetupWizard'
import { ConfusionMatrixCard } from './components/ConfusionMatrixCard'
import { F1PerformanceCard } from './components/F1PerformanceCard'
import { InferenceTimeCard } from './components/InferenceTimeCard'
import { ModelUsageChart } from './components/ModelUsageChart'
import { TrainingHeaderControls } from './components/TrainingHeaderControls'
import {
  checkAllThresholdsMet,
  DEFAULT_INFERENCE_POLICY,
  extractPolicyResponse,
  fmtMaxInferenceMs,
  fmtRelativeTrained,
  numMetric,
  resolveConfusionMatrix,
  resolveLastTrainedIso,
  type LiveInferencePayload,
  type ModelInferencePolicy,
  type ModelUsageResponse,
  type PolicyUpdateResponse,
  type RetrainingScheduleConfig,
  type TrainingManifest,
  type TrainingStateResponse,
  type UsageWindow,
} from './components/trainingHelpers'
import { useColabWslSetup } from './components/useColabWslSetup'

interface TrainingPageProps {
  headerActionsContainer?: HTMLElement | null
}

export function TrainingPage({ headerActionsContainer }: TrainingPageProps = {}) {
  const { session, csrfToken } = useAuth()
  const isAdmin = isAdminOrDev(session?.role)
  const [data, setData] = useState<TrainingStateResponse | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [savingSchedule, setSavingSchedule] = useState(false)
  const [savingPolicy, setSavingPolicy] = useState(false)
  const [inferenceTimes, setInferenceTimes] = useState<{ diagnosis: number; prediction: number } | null>(null)
  const [cmMode, setCmMode] = useState<'prediction' | 'diagnosis'>('prediction')
  const [usageWindow, setUsageWindow] = useState<UsageWindow>('1h')
  const [usageData, setUsageData] = useState<ModelUsageResponse | null>(null)

  const loadState = useCallback(async (silent = false) => {
    if (!session) return
    if (!silent) setLoading(true)
    try {
      const res = await request<TrainingStateResponse>('/api/v1/training/state', {
        token: session.accessToken,
      })
      setData(res)
      setError('')
    } catch (err) {
      setError(getApiErrorMessage(err, 'resource'))
    } finally {
      if (!silent) setLoading(false)
    }
  }, [session])

  const colab = useColabWslSetup({
    accessToken: session?.accessToken,
    csrfToken,
    isAdmin,
    needsInitialCheck: Boolean(data && !data.onnxReady),
    onError: setError,
    onRunStarted: () => void loadState(true),
  })

  const refreshInferenceTime = useCallback(async (manifest?: TrainingManifest | null) => {
    const diagManifestMs = numMetric(
      manifest?.metrics,
      'onnxDiagnosisInferenceMsPerSample',
      'diagnosisInferenceMs',
      'diagnosisInferenceMsPerSample',
    )
    const predManifestMs = numMetric(
      manifest?.metrics,
      'onnxPredictionInferenceMsPerSample',
      'predictionInferenceMs',
      'predictionInferenceMsPerSample',
    )
    const diagManifest = numMetric(manifest?.metrics, 'diagnosisInferenceMicros')
      ?? (diagManifestMs !== null ? diagManifestMs * 1000 : null)
    const predManifest = numMetric(manifest?.metrics, 'predictionInferenceMicros')
      ?? (predManifestMs !== null ? predManifestMs * 1000 : null)
    if (diagManifest !== null && predManifest !== null) {
      setInferenceTimes({ diagnosis: diagManifest, prediction: predManifest })
      return
    }
    const cacheKey = `healops.model.inferenceSplit.${manifest?.runId ?? 'active'}`
    try {
      const cached = window.localStorage.getItem(cacheKey)
      if (cached) {
        const parsed = JSON.parse(cached) as { diagnosis?: number; prediction?: number }
        if (
          typeof parsed.diagnosis === 'number' && Number.isFinite(parsed.diagnosis) && parsed.diagnosis > 0 &&
          typeof parsed.prediction === 'number' && Number.isFinite(parsed.prediction) && parsed.prediction > 0
        ) {
          setInferenceTimes({ diagnosis: parsed.diagnosis, prediction: parsed.prediction })
          return
        }
      }
    } catch {
      // ignore storage restrictions
    }
    if (!session) return
    try {
      const res = await request<LiveInferencePayload>('/api/v1/training/model/inference', {
        token: session.accessToken,
      })
      if (res.modelActive && res.services.length > 0) {
        const diagAvg = Math.round(
          res.services.reduce((acc, s) => acc + (s.diagnosis?.inferenceMicros ?? 0), 0) / res.services.length,
        )
        const predAvg = Math.round(
          res.services.reduce((acc, s) => acc + (s.predictionInferenceMicros ?? 0), 0) / res.services.length,
        )
        const next = { diagnosis: diagAvg, prediction: predAvg }
        setInferenceTimes(next)
        try {
          window.localStorage.setItem(cacheKey, JSON.stringify(next))
        } catch {
          // ignore storage restrictions
        }
      }
    } catch {
      // Non-blocking background metric
    }
  }, [session])

  useEffect(() => {
    void loadState(false)
  }, [loadState])

  useEffect(() => {
    if (!data?.onnxReady) return
    void refreshInferenceTime(data.manifest)
  }, [data?.onnxReady, data?.manifest, refreshInferenceTime])

  useEffect(() => {
    if (!session) return
    let active = true
    request<ModelUsageResponse>(`/api/v1/training/model/usage?window=${usageWindow}`, {
      token: session.accessToken,
    })
      .then((res) => {
        if (active) setUsageData(res)
      })
      .catch(() => {
        // Non-blocking chart fetch
      })
    return () => {
      active = false
    }
  }, [session, usageWindow])

  useEffect(() => {
    if (data?.activeRun?.status !== 'running') return
    const id = window.setInterval(() => {
      void loadState(true)
    }, 3000)
    return () => window.clearInterval(id)
  }, [data?.activeRun?.status, loadState])

  const toggleModelEnabled = async () => {
    if (!session || !isAdmin || savingPolicy || !data) return
    const previousPolicy = data.inferencePolicy
    const current: ModelInferencePolicy = {
      enabled: previousPolicy?.enabled ?? DEFAULT_INFERENCE_POLICY.enabled,
      minDiagnosisF1: previousPolicy?.minDiagnosisF1 ?? DEFAULT_INFERENCE_POLICY.minDiagnosisF1,
      minPredictionF1: previousPolicy?.minPredictionF1 ?? DEFAULT_INFERENCE_POLICY.minPredictionF1,
      maxInferenceMs: previousPolicy?.maxInferenceMs ?? DEFAULT_INFERENCE_POLICY.maxInferenceMs,
    }
    const nextEnabled = !current.enabled
    if (nextEnabled && !checkAllThresholdsMet(current, data, inferenceTimes)) {
      window.dispatchEvent(new CustomEvent('healops:island', {
        detail: {
          id: `training-policy-blocked-${Date.now()}`,
          tone: 'amber',
          icon: 'exclamation',
          title: 'No cumple umbrales',
          detail: 'Revisa los límites',
        },
      }))
      return
    }
    const optimistic: ModelInferencePolicy = { ...current, enabled: nextEnabled }
    setSavingPolicy(true)
    setError('')
    setData((prev) => (prev ? { ...prev, inferencePolicy: optimistic } : prev))
    try {
      const res = await request<PolicyUpdateResponse>('/api/v1/training/policy', {
        method: 'PUT',
        token: session.accessToken,
        csrf: csrfToken,
        body: { enabled: nextEnabled },
      })
      const parsed = extractPolicyResponse(res, optimistic)
      setData((prev) => (prev
        ? {
            ...prev,
            inferencePolicy: parsed.policy,
            ...(parsed.diagnosisEligible !== undefined ? { diagnosisEligible: parsed.diagnosisEligible } : {}),
            ...(parsed.predictionEligible !== undefined ? { predictionEligible: parsed.predictionEligible } : {}),
          }
        : prev))
      window.dispatchEvent(new CustomEvent('healops:island', {
        detail: {
          id: `training-policy-toggle-${Date.now()}`,
          tone: parsed.policy.enabled ? 'green' : 'amber',
          icon: parsed.policy.enabled ? 'cpu' : 'pause',
          title: parsed.policy.enabled ? 'Modelo activado' : 'Modelo en pausa',
          detail: parsed.policy.enabled ? 'Inferencia ONNX habilitada' : 'Usando solo reglas deterministas',
        },
      }))
    } catch (err) {
      setData((prev) => (prev ? { ...prev, inferencePolicy: previousPolicy } : prev))
      setError(getApiErrorMessage(err, 'resource'))
    } finally {
      setSavingPolicy(false)
    }
  }

  const previewPolicyThresholds = (
    patch: Partial<Pick<ModelInferencePolicy, 'minDiagnosisF1' | 'minPredictionF1' | 'maxInferenceMs'>>,
  ) => {
    setData((prev) => {
      if (!prev) return prev
      const current: ModelInferencePolicy = {
        enabled: prev.inferencePolicy?.enabled ?? DEFAULT_INFERENCE_POLICY.enabled,
        minDiagnosisF1: prev.inferencePolicy?.minDiagnosisF1 ?? DEFAULT_INFERENCE_POLICY.minDiagnosisF1,
        minPredictionF1: prev.inferencePolicy?.minPredictionF1 ?? DEFAULT_INFERENCE_POLICY.minPredictionF1,
        maxInferenceMs: prev.inferencePolicy?.maxInferenceMs ?? DEFAULT_INFERENCE_POLICY.maxInferenceMs,
      }
      return { ...prev, inferencePolicy: { ...current, ...patch } }
    })
  }

  const updatePolicyThresholds = async (
    patch: Partial<Pick<ModelInferencePolicy, 'minDiagnosisF1' | 'minPredictionF1' | 'maxInferenceMs'>>,
  ) => {
    if (!session || !isAdmin || savingPolicy || !data) return
    const previousPolicy = data.inferencePolicy
    const current: ModelInferencePolicy = {
      enabled: previousPolicy?.enabled ?? DEFAULT_INFERENCE_POLICY.enabled,
      minDiagnosisF1: previousPolicy?.minDiagnosisF1 ?? DEFAULT_INFERENCE_POLICY.minDiagnosisF1,
      minPredictionF1: previousPolicy?.minPredictionF1 ?? DEFAULT_INFERENCE_POLICY.minPredictionF1,
      maxInferenceMs: previousPolicy?.maxInferenceMs ?? DEFAULT_INFERENCE_POLICY.maxInferenceMs,
    }
    const candidatePolicy: ModelInferencePolicy = { ...current, ...patch }
    const nextAllMet = checkAllThresholdsMet(candidatePolicy, data, inferenceTimes)
    const shouldAutoDisable = !nextAllMet
    const shouldAutoEnable = !current.enabled && nextAllMet
    const requestBody: Partial<ModelInferencePolicy> = shouldAutoDisable
      ? { ...patch, enabled: false }
      : shouldAutoEnable
        ? { ...patch, enabled: true }
        : patch
    const optimistic: ModelInferencePolicy = shouldAutoDisable
      ? { ...candidatePolicy, enabled: false }
      : shouldAutoEnable
        ? { ...candidatePolicy, enabled: true }
        : candidatePolicy
    setSavingPolicy(true)
    setError('')
    setData((prev) => (prev ? { ...prev, inferencePolicy: optimistic } : prev))
    try {
      const res = await request<PolicyUpdateResponse>('/api/v1/training/policy', {
        method: 'PUT',
        token: session.accessToken,
        csrf: csrfToken,
        body: requestBody,
      })
      const parsed = extractPolicyResponse(res, optimistic)
      setData((prev) => (prev
        ? {
            ...prev,
            inferencePolicy: parsed.policy,
            ...(parsed.diagnosisEligible !== undefined ? { diagnosisEligible: parsed.diagnosisEligible } : {}),
            ...(parsed.predictionEligible !== undefined ? { predictionEligible: parsed.predictionEligible } : {}),
          }
        : prev))
      const isInferencePatch = patch.maxInferenceMs !== undefined
      const becameDisabled = current.enabled && !parsed.policy.enabled
      const becameEnabled = !current.enabled && parsed.policy.enabled
      window.dispatchEvent(new CustomEvent('healops:island', {
        detail: becameDisabled
          ? {
              id: `training-policy-autodisable-${Date.now()}`,
              tone: 'amber',
              icon: 'pause',
              title: 'Modelo desactivado, no cumple umbrales',
              detail: '',
            }
          : becameEnabled
            ? {
                id: `training-policy-autoenable-${Date.now()}`,
                tone: 'green',
                icon: 'checkmarkCircle',
                title: 'Modelo activado',
                detail: '',
              }
            : {
                id: `training-policy-${isInferencePatch ? 'infer' : 'f1'}-${Date.now()}`,
                tone: 'green',
                icon: 'sliders',
                title: isInferencePatch ? 'Umbral guardado' : 'Umbrales guardados',
                detail: isInferencePatch
                  ? `Inferencia < ${fmtMaxInferenceMs(parsed.policy.maxInferenceMs)}`
                  : `Diag. ≥ ${Math.round(parsed.policy.minDiagnosisF1 * 100)}%, Pred. ≥ ${Math.round(parsed.policy.minPredictionF1 * 100)}%`,
              },
      }))
    } catch (err) {
      setData((prev) => (prev ? { ...prev, inferencePolicy: previousPolicy } : prev))
      setError(getApiErrorMessage(err, 'resource'))
    } finally {
      setSavingPolicy(false)
    }
  }

  const saveSchedule = async (patch: Partial<RetrainingScheduleConfig>) => {
    if (!session || !isAdmin || savingSchedule) return
    const current: RetrainingScheduleConfig = data?.retrainingSchedule ?? {
      enabled: false,
      frequency: 'daily',
      hour: 3,
      minNewSamples: 200,
      datasetMode: data?.onnxReady ? 'observed_only' : 'hybrid',
      executionMode: 'colab_wsl',
      lastTriggeredAt: null,
      lastSampleCount: 0,
      lastStatus: null,
    }
    const next = { ...current, ...patch }
    setSavingSchedule(true)
    setData((prev) => (prev ? { ...prev, retrainingSchedule: next } : prev))
    try {
      const saved = await request<RetrainingScheduleConfig>('/api/v1/training/schedule', {
        method: 'PUT',
        token: session.accessToken,
        csrf: csrfToken,
        body: {
          enabled: next.enabled,
          frequency: next.frequency,
          hour: next.hour,
          minNewSamples: next.minNewSamples,
          datasetMode: next.datasetMode,
          executionMode: next.executionMode ?? 'colab_wsl',
        },
      })
      setData((prev) => (prev ? { ...prev, retrainingSchedule: saved } : prev))
      window.dispatchEvent(new CustomEvent('healops:island', {
        detail: {
          id: `training-sched-${Date.now()}`,
          tone: 'green',
          icon: 'clock',
          title: saved.enabled ? 'Horario guardado' : 'Horario desactivado',
          detail: saved.enabled
            ? `${saved.frequency === 'every_12h' ? 'Cada 12 h' : saved.frequency === 'weekly' ? 'Semanal' : 'Diario'} · ${String(saved.hour).padStart(2, '0')}:00`
            : 'Alimentación programada en pausa',
        },
      }))
    } catch (err) {
      setError(getApiErrorMessage(err, 'resource'))
    } finally {
      setSavingSchedule(false)
    }
  }

  if (loading || !data) {
    const headerSkeleton = (
      <div className="training-head-pills" aria-hidden="true">
        <SkeletonBlock width="5.8rem" height="1.75rem" radius="9999px" />
        <SkeletonBlock width="7.2rem" height="2.15rem" radius="9999px" />
        <SkeletonBlock width="3.8rem" height="2.15rem" radius="9999px" />
      </div>
    )
    return (
      <>
        {headerActionsContainer ? createPortal(headerSkeleton, headerActionsContainer) : null}
        <TrainingSkeleton />
      </>
    )
  }

  const showInstaller = colab.wizardOpen || (!data.onnxReady && !colab.colabStatus?.ready)
  const wizardStep: 1 | 2 | 3 = !colab.colabStatus?.toolsReady
    ? 1
    : !colab.colabStatus?.adcValid
      ? 2
      : 3

  if (showInstaller) {
    return (
      <ColabSetupWizard
        wizardStep={wizardStep}
        error={error}
        colabStatus={colab.colabStatus}
        colabBusy={colab.colabBusy}
        colabAuthStarted={colab.colabAuthStarted}
        colabAuthUrl={colab.colabAuthUrl}
        popupBlocked={colab.popupBlocked}
        installProgress={colab.installProgress}
        installDetail={colab.installDetail}
        installLogs={colab.installLogs}
        onnxReady={data.onnxReady}
        onRunPhasedInstall={() => void colab.runPhasedInstall()}
        onRefreshColabStatus={() => void colab.refreshColabStatus()}
        onRunColabAuth={() => void colab.runColabAuth()}
        onTriggerColabRun={() => void colab.triggerColabRun()}
        onRunColabRevoke={() => void colab.runColabRevoke()}
        onClose={() => colab.setWizardOpen(false)}
      />
    )
  }

  const m = data.manifest?.metrics
  const diagF1 = numMetric(m, 'diagnosisMacroF1', 'diagnosisF1', 'macroF1')
  const predF1 = numMetric(m, 'predictionF1', 'predictionF160s')
  const policy: ModelInferencePolicy = {
    enabled: data.inferencePolicy?.enabled ?? DEFAULT_INFERENCE_POLICY.enabled,
    minDiagnosisF1: data.inferencePolicy?.minDiagnosisF1 ?? DEFAULT_INFERENCE_POLICY.minDiagnosisF1,
    minPredictionF1: data.inferencePolicy?.minPredictionF1 ?? DEFAULT_INFERENCE_POLICY.minPredictionF1,
    maxInferenceMs: data.inferencePolicy?.maxInferenceMs ?? DEFAULT_INFERENCE_POLICY.maxInferenceMs,
  }
  const diagBelowThreshold = policy.enabled && (
    diagF1 !== null ? diagF1 < policy.minDiagnosisF1 : data.diagnosisEligible === false
  )
  const predBelowThreshold = policy.enabled && (
    predF1 !== null ? predF1 < policy.minPredictionF1 : data.predictionEligible === false
  )
  const cm = resolveConfusionMatrix(data.manifest, cmMode)
  const sched: RetrainingScheduleConfig = data.retrainingSchedule ?? {
    enabled: true,
    frequency: 'daily',
    hour: 3,
    minNewSamples: 200,
    datasetMode: 'hybrid',
    executionMode: 'colab_wsl',
    lastTriggeredAt: null,
    lastSampleCount: 0,
    lastStatus: null,
  }
  const lastTrainedLabel = fmtRelativeTrained(resolveLastTrainedIso(data))
  const isDiagWide = Boolean(cm && cm.activeMode === 'diagnosis' && cm.labels.length > 3)

  const headerControls = (
    <TrainingHeaderControls
      isAdmin={isAdmin}
      policy={policy}
      savingPolicy={savingPolicy}
      sched={sched}
      savingSchedule={savingSchedule}
      colabStatus={colab.colabStatus}
      colabBusy={colab.colabBusy}
      isRunning={data.activeRun?.status === 'running'}
      lastTrainedLabel={lastTrainedLabel}
      onToggleModelEnabled={() => void toggleModelEnabled()}
      onSaveSchedule={(patch) => void saveSchedule(patch)}
      onOpenWizard={() => {
        colab.setWizardOpen(true)
        void colab.refreshColabStatus()
      }}
      onTriggerColabRun={() => void colab.triggerColabRun()}
    />
  )

  return (
    <section className="training-full-stage section-fade-in" aria-label="Modelo IA">
      {headerActionsContainer !== undefined
        ? (headerActionsContainer ? createPortal(headerControls, headerActionsContainer) : null)
        : headerControls}

      {error && <div className="notice notice-error">{error}</div>}

      <div className={`training-bento-grid${cm ? (isDiagWide ? ' is-diag-wide' : '') : ' is-two-col'}`}>
        <F1PerformanceCard
          isDiagWide={isDiagWide}
          isAdmin={isAdmin}
          policy={policy}
          diagF1={diagF1}
          predF1={predF1}
          diagBelowThreshold={diagBelowThreshold}
          predBelowThreshold={predBelowThreshold}
          onPreviewThreshold={previewPolicyThresholds}
          onCommitThreshold={(patch) => void updatePolicyThresholds(patch)}
        />

        <InferenceTimeCard
          isAdmin={isAdmin}
          policy={policy}
          inferenceTimes={inferenceTimes}
          onPreviewMaxInferenceMs={(maxInferenceMs) => previewPolicyThresholds({ maxInferenceMs })}
          onCommitMaxInferenceMs={(maxInferenceMs) => void updatePolicyThresholds({ maxInferenceMs })}
        />

        {cm && (
          <ConfusionMatrixCard
            cm={cm}
            realSamplesCollected={data.realSamplesCollected}
            onChangeMode={setCmMode}
          />
        )}
      </div>

      <ModelUsageChart
        usageWindow={usageWindow}
        usageData={usageData}
        onChangeWindow={setUsageWindow}
      />
    </section>
  )
}
