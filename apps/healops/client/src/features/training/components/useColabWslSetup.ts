import { useCallback, useEffect, useRef, useState } from 'react'
import { request } from '../../../shared/api/client'
import { getApiErrorMessage } from '../../../shared/ui/ResourceMessage'
import { dispatchIslandActivity } from '../../shell/islandActivity'
import type { ColabWslStatus } from './trainingHelpers'

interface UseColabWslSetupOptions {
  accessToken: string | undefined
  csrfToken: string | null
  isAdmin: boolean
  needsInitialCheck: boolean
  onError: (message: string) => void
  onRunStarted: () => void
}

export function useColabWslSetup({
  accessToken,
  csrfToken,
  isAdmin,
  needsInitialCheck,
  onError,
  onRunStarted,
}: UseColabWslSetupOptions) {
  const [colabStatus, setColabStatus] = useState<ColabWslStatus | null>(null)
  const [wizardOpen, setWizardOpen] = useState(false)
  const [colabBusy, setColabBusy] = useState(false)
  const [colabAuthStarted, setColabAuthStarted] = useState(false)
  const [colabAuthUrl, setColabAuthUrl] = useState<string | null>(null)
  const [popupBlocked, setPopupBlocked] = useState(false)
  const [installProgress, setInstallProgress] = useState(0)
  const [installDetail, setInstallDetail] = useState('')
  const [installLogs, setInstallLogs] = useState<string[]>([])
  const autoInstallStartedRef = useRef(false)

  const refreshColabStatus = useCallback(async () => {
    if (!accessToken || !isAdmin) return
    try {
      const res = await request<ColabWslStatus>('/api/v1/training/colab-cli/status', {
        token: accessToken,
      })
      setColabStatus(res)
    } catch {
      // Non-blocking background check
    }
  }, [accessToken, isAdmin])

  useEffect(() => {
    if (!needsInitialCheck || colabStatus !== null) return
    void refreshColabStatus()
  }, [needsInitialCheck, colabStatus, refreshColabStatus])

  const runPhasedInstall = useCallback(async () => {
    if (!accessToken || !isAdmin || colabBusy) return
    setColabBusy(true)
    onError('')
    setInstallLogs([])
    const steps: Array<{ key: 'uv' | 'colab' | 'gcloud'; name: string; installed: boolean; pct: number }> = [
      { key: 'uv', name: 'Gestor uv', installed: Boolean(colabStatus?.uvInstalled), pct: 33 },
      { key: 'colab', name: 'Colab CLI', installed: Boolean(colabStatus?.colabInstalled), pct: 66 },
      { key: 'gcloud', name: 'Google Cloud CLI', installed: Boolean(colabStatus?.gcloudInstalled), pct: 100 },
    ]
    const activityId = `colab-setup-${Date.now()}`
    try {
      setInstallProgress(8)
      setInstallDetail('Verificando entorno Ubuntu WSL…')
      setInstallLogs(['Ubuntu WSL verificado'])
      dispatchIslandActivity({
        id: activityId,
        icon: 'server',
        title: 'Preparando Ubuntu WSL',
        detail: 'Verificando entorno…',
        progress: 8,
        tone: 'accent',
        state: 'running',
      })
      let latest = colabStatus
      for (const item of steps) {
        if (item.installed) {
          setInstallLogs((prev) => [...prev, `${item.name} ya está instalado`])
          setInstallProgress(item.pct)
          dispatchIslandActivity({
            id: activityId,
            icon: 'server',
            title: 'Preparando Ubuntu WSL',
            detail: `${item.name} listo`,
            progress: item.pct,
            tone: 'accent',
            state: 'running',
          })
          continue
        }
        setInstallDetail(`Instalando ${item.name} en Ubuntu WSL…`)
        dispatchIslandActivity({
          id: activityId,
          icon: 'server',
          title: `Instalando ${item.name}`,
          detail: 'Ubuntu WSL',
          progress: Math.max(12, item.pct - 20),
          tone: 'accent',
          state: 'running',
        })
        latest = await request<ColabWslStatus>(`/api/v1/training/colab-cli/setup?component=${item.key}`, {
          method: 'POST',
          token: accessToken,
          csrf: csrfToken,
        })
        setColabStatus(latest)
        setInstallProgress(item.pct)
        setInstallLogs((prev) => [...prev, `${item.name} instalado correctamente`])
        dispatchIslandActivity({
          id: activityId,
          icon: 'server',
          title: 'Preparando Ubuntu WSL',
          detail: `${item.name} instalado`,
          progress: item.pct,
          tone: 'accent',
          state: 'running',
        })
      }
      setInstallDetail('Dependencias listas')
      dispatchIslandActivity({
        id: activityId,
        icon: 'checkmarkCircle',
        title: 'Dependencias listas',
        detail: 'Entorno Colab WSL configurado',
        progress: 100,
        tone: 'green',
        state: 'success',
      })
    } catch (err) {
      onError(getApiErrorMessage(err, 'resource'))
      setInstallDetail('Instalación detenida por un error')
      dispatchIslandActivity({
        id: activityId,
        icon: 'exclamation',
        title: 'Error en instalación WSL',
        detail: 'Revisa los registros del asistente',
        tone: 'red',
        state: 'error',
      })
    } finally {
      setColabBusy(false)
    }
  }, [accessToken, isAdmin, colabBusy, colabStatus, csrfToken, onError])

  useEffect(() => {
    if (
      wizardOpen
      && colabStatus?.ubuntuInstalled
      && !colabStatus.toolsReady
      && !colabBusy
      && !autoInstallStartedRef.current
    ) {
      autoInstallStartedRef.current = true
      void runPhasedInstall()
    }
  }, [wizardOpen, colabStatus, colabBusy, runPhasedInstall])

  const runColabAuth = async () => {
    if (!accessToken || !isAdmin || colabBusy) return
    setColabBusy(true)
    onError('')
    setPopupBlocked(false)
    const popup = window.open('about:blank', '_blank')
    if (!popup || popup.closed) {
      setPopupBlocked(true)
    }
    try {
      const res = await request<{ status: string; authUrl?: string | null }>('/api/v1/training/colab-cli/auth', {
        method: 'POST',
        token: accessToken,
        csrf: csrfToken,
      })
      setColabAuthStarted(true)
      if (res.authUrl) {
        setColabAuthUrl(res.authUrl)
        if (popup && !popup.closed) {
          popup.location.href = res.authUrl
        } else {
          setPopupBlocked(true)
        }
      } else if (popup && !popup.closed) {
        popup.close()
      }
    } catch (err) {
      if (popup && !popup.closed) popup.close()
      onError(getApiErrorMessage(err, 'resource'))
    } finally {
      setColabBusy(false)
    }
  }

  useEffect(() => {
    if (!colabAuthStarted || colabStatus?.adcValid) return
    const id = window.setInterval(() => {
      void refreshColabStatus()
    }, 3000)
    return () => window.clearInterval(id)
  }, [colabAuthStarted, colabStatus?.adcValid, refreshColabStatus])

  const runColabRevoke = async () => {
    if (!accessToken || !isAdmin || colabBusy) return
    setColabBusy(true)
    try {
      const res = await request<ColabWslStatus>('/api/v1/training/colab-cli/revoke', {
        method: 'POST',
        token: accessToken,
        csrf: csrfToken,
      })
      setColabStatus(res)
      setColabAuthStarted(false)
    } finally {
      setColabBusy(false)
    }
  }

  const triggerColabRun = async () => {
    if (!accessToken || !isAdmin || colabBusy) return
    setColabBusy(true)
    onError('')
    const activityId = `colab-run-${Date.now()}`
    dispatchIslandActivity({
      id: activityId,
      icon: 'cpu',
      title: 'Iniciando entrenamiento',
      detail: 'Conectando con Google Colab',
      progress: null,
      tone: 'accent',
      state: 'running',
    })
    try {
      await request('/api/v1/training/colab-cli/run', {
        method: 'POST',
        token: accessToken,
        csrf: csrfToken,
      })
      dispatchIslandActivity({
        id: activityId,
        icon: 'checkmarkCircle',
        title: 'Entrenamiento iniciado',
        detail: 'Ejecutando en Google Colab',
        progress: 100,
        tone: 'green',
        state: 'success',
      })
      setWizardOpen(false)
      onRunStarted()
    } catch (err) {
      dispatchIslandActivity({
        id: activityId,
        icon: 'exclamation',
        title: 'Error al iniciar Colab',
        detail: 'Verifica tu sesión de Google',
        tone: 'red',
        state: 'error',
      })
      onError(getApiErrorMessage(err, 'resource'))
    } finally {
      setColabBusy(false)
    }
  }

  return {
    colabStatus,
    wizardOpen,
    setWizardOpen,
    colabBusy,
    colabAuthStarted,
    colabAuthUrl,
    popupBlocked,
    installProgress,
    installDetail,
    installLogs,
    refreshColabStatus,
    runPhasedInstall,
    runColabAuth,
    runColabRevoke,
    triggerColabRun,
  }
}
