import { domToJpeg } from 'modern-screenshot'
import { useCallback, useEffect, useRef, useState } from 'react'
import { Outlet, useLocation, useNavigate } from 'react-router'
import { request } from '../../shared/api/client'
import {
  DEFAULT_ACCENT_COLOR,
  VISION_THEMES,
  getDifferentiateWithoutColor,
  getVisionTheme,
  resolveAccentEntry,
} from '../../shared/theme/initializeTheme'
import { attachLiquidSliders } from '../../shared/ui/liquidSlider'
import { useSyncPulse } from '../../shared/ui/RefreshIntervalPicker'
import { useActiveApplication } from '../applications/ActiveApplicationContext'
import { canAccessModule, formatRoleLabel, isAdminOrDev, useAuth } from '../auth/AuthContext'
import { getDisplayFirstName, useUserProfile } from '../auth/useUserProfile'
import { useLiveEvents } from '../events/LiveEventsContext'
import { DynamicIsland } from './components/DynamicIsland'
import { SidebarNav } from './components/SidebarNav'
import {
  IS_MAC_PLATFORM,
  NAV_DESTINATIONS,
  formatFreshness,
  resolveCriticalFaultTitle,
  resolvePageTitle,
  type BackendLinkState,
  type IslandAlert,
} from './components/shellTypes'
import { useIslandNotifications } from './components/useIslandNotifications'
import { useShellStatus } from './components/useShellStatus'
import { FeedbackModal } from './FeedbackModal'
import { dispatchIslandActivity } from './islandActivity'
import './dynamic-island.css'

export function AppShell() {
  const navigate = useNavigate()
  const location = useLocation()
  const { session, actualRole, previewRole, setPreviewRole, signOut } = useAuth()
  const { profile } = useUserProfile(session?.userId)
  const [sidebarCollapsed, setSidebarCollapsed] = useState<boolean>(() => {
    try {
      const saved = window.localStorage.getItem('healops.sidebar.collapsed')
      return saved === null ? true : saved === '1'
    } catch {
      return true
    }
  })

  const toggleSidebar = useCallback(() => {
    setSidebarCollapsed((prev) => {
      const next = !prev
      try {
        window.localStorage.setItem('healops.sidebar.collapsed', next ? '1' : '0')
      } catch {
        // ignore storage restrictions
      }
      return next
    })
  }, [])

  useEffect(() => {
    document.title = resolvePageTitle(location.pathname)
  }, [location.pathname])

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (!(event.ctrlKey || event.metaKey) || event.shiftKey || event.altKey) return
      const tag = (event.target as HTMLElement | null)?.tagName
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return
      if (event.key.toLowerCase() === 'b') {
        event.preventDefault()
        toggleSidebar()
      } else if (event.key === ',') {
        event.preventDefault()
        navigate('/settings')
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [toggleSidebar, navigate])

  const { lastEvent, lastTrainingEvent, connection } = useLiveEvents()
  const [asideAvatarBroken, setAsideAvatarBroken] = useState(false)
  const {
    apps,
    activeApp,
    refreshSeconds,
    refreshMs,
    pollingPaused,
    savingColor,
    savingRefresh,
    togglePollingPaused,
    selectApp,
    setActiveAppAccentColor,
    setActiveAppRefreshSeconds,
  } = useActiveApplication()
  const { triggerSync } = useSyncPulse()

  const {
    appStatus,
    warmupEstimate,
    pollFailures,
    lastPolledAt,
    freshnessNow,
    setFreshnessNow,
    islandTelemetry,
    pendingApprovalsCount,
    incidentBadgeCount,
    setIncidentBadgeCount,
    unreadIncidentDot,
    setUnreadIncidentDot,
    appThresholds,
    fetchStatus,
  } = useShellStatus({
    session,
    activeAppId: activeApp?.id,
    pathname: location.pathname,
    pollingPaused,
    refreshMs,
    lastEvent,
    connection,
  })

  const [controlCenterOpen, setControlCenterOpen] = useState(false)
  const [a11yPanelOpen, setA11yPanelOpen] = useState(false)
  const [feedbackModalOpen, setFeedbackModalOpen] = useState(false)
  const [capturingFeedback, setCapturingFeedback] = useState(false)
  const [feedbackScreenshot, setFeedbackScreenshot] = useState<string | null>(null)
  const [profileMenuOpen, setProfileMenuOpen] = useState(false)
  const [reloadingNow, setReloadingNow] = useState(false)
  const [a11yIndicators, setA11yIndicators] = useState(() => ({
    visionTheme: getVisionTheme(),
    differentiateWithoutColor: getDifferentiateWithoutColor(),
    audioActive: false,
  }))

  const islandRef = useRef<HTMLElement>(null)
  const profileMenuRef = useRef<HTMLDivElement>(null)
  const frameRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const syncA11y = () => {
      setA11yIndicators((prev) => ({
        ...prev,
        visionTheme: getVisionTheme(),
        differentiateWithoutColor: getDifferentiateWithoutColor(),
      }))
    }
    window.addEventListener('healops:a11y-changed', syncA11y)
    return () => window.removeEventListener('healops:a11y-changed', syncA11y)
  }, [])

  const hasCustomVisionTheme = a11yIndicators.visionTheme !== 'default'
  const activeVisionMeta =
    VISION_THEMES.find((theme) => theme.id === a11yIndicators.visionTheme) ?? VISION_THEMES[0]
  const visionA11yActive = hasCustomVisionTheme || a11yIndicators.differentiateWithoutColor
  const visionA11yTooltip = hasCustomVisionTheme && a11yIndicators.differentiateWithoutColor
    ? `Accesibilidad visual: Tema ${activeVisionMeta.label} y Diferenciar sin color`
    : hasCustomVisionTheme
      ? `Accesibilidad visual: Tema ${activeVisionMeta.label}`
      : 'Accesibilidad visual: Diferenciar sin color'

  const isAdmin = isAdminOrDev(session?.role)
  const visibleDestinations = NAV_DESTINATIONS.filter((item) =>
    canAccessModule(session, previewRole, item.moduleKey),
  )
  const canSwitchPreviewRole = actualRole === 'DESARROLLADOR'
  const roleDisplayName = formatRoleLabel(previewRole ?? session?.role)
  const previewRoleLabel = previewRole ? formatRoleLabel(previewRole) : null
  const backendLinkState: BackendLinkState =
    pollFailures >= 3 || (connection === 'offline' && pollFailures >= 2)
      ? 'offline'
      : connection === 'reconnecting' || pollFailures > 0
        ? 'reconnecting'
        : 'online'
  const freshnessLabel = pollingPaused ? 'Pausado' : formatFreshness(lastPolledAt, freshnessNow)
  const displayName = getDisplayFirstName(profile, session?.username)
  const fullName = [profile.firstNames, profile.lastNames].filter(Boolean).join(' ')

  const {
    islandAlert,
    setIslandAlert,
    renderedIslandAlert,
    liveActivity,
    renderedLiveActivity,
    isIslandBumping,
    clearIslandAlert,
    showIslandAlert,
  } = useIslandNotifications(islandRef, appStatus, backendLinkState)

  useEffect(() => {
    if (!controlCenterOpen || pollingPaused) return
    setFreshnessNow(Date.now())
    const id = window.setInterval(() => setFreshnessNow(Date.now()), 1_000)
    return () => window.clearInterval(id)
  }, [controlCenterOpen, pollingPaused, setFreshnessNow])

  useEffect(() => {
    if (!controlCenterOpen) setA11yPanelOpen(false)
  }, [controlCenterOpen])

  useEffect(() => {
    if (!session) return
    const isEditableElement = (el: HTMLElement | null): boolean =>
      Boolean(
        el &&
          (el.tagName === 'INPUT' ||
            el.tagName === 'TEXTAREA' ||
            el.tagName === 'SELECT' ||
            el.isContentEditable),
      )

    const onKeyDown = (event: KeyboardEvent) => {
      const hasPrimaryModifier = IS_MAC_PLATFORM
        ? event.metaKey && !event.ctrlKey
        : event.ctrlKey && !event.metaKey
      if (!hasPrimaryModifier || event.shiftKey || event.altKey) return
      if (event.key.toLowerCase() !== 'k') return
      if (
        isEditableElement(event.target as HTMLElement | null) ||
        isEditableElement(document.activeElement as HTMLElement | null)
      ) {
        return
      }
      event.preventDefault()
      setControlCenterOpen((open) => !open)
    }

    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [session])

  useEffect(() => {
    if (!controlCenterOpen && !profileMenuOpen) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setControlCenterOpen(false)
        setProfileMenuOpen(false)
      }
    }
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node
      if (controlCenterOpen && islandRef.current && !islandRef.current.contains(target)) {
        setControlCenterOpen(false)
      }
      if (profileMenuOpen && profileMenuRef.current && !profileMenuRef.current.contains(target)) {
        setProfileMenuOpen(false)
      }
    }
    document.addEventListener('keydown', onKeyDown)
    document.addEventListener('pointerdown', onPointerDown)
    return () => {
      document.removeEventListener('keydown', onKeyDown)
      document.removeEventListener('pointerdown', onPointerDown)
    }
  }, [controlCenterOpen, profileMenuOpen])

  useEffect(() => {
    if (!lastTrainingEvent) return
    const tone =
      lastTrainingEvent.state === 'error'
        ? 'red'
        : lastTrainingEvent.state === 'success'
          ? 'green'
          : 'accent'
    const fallbackTitle =
      lastTrainingEvent.state === 'error'
        ? 'Error al entrenar'
        : lastTrainingEvent.state === 'success'
          ? 'Modelo actualizado'
          : 'Entrenando modelo'
    const title = lastTrainingEvent.title?.trim() || fallbackTitle
    const detail =
      lastTrainingEvent.detail?.trim() ||
      `Fase ${lastTrainingEvent.phaseIndex} de ${lastTrainingEvent.totalPhases}`
    dispatchIslandActivity({
      id: `training-${lastTrainingEvent.runId}`,
      icon: 'cpu',
      title,
      detail,
      progress: lastTrainingEvent.progress,
      tone,
      state: lastTrainingEvent.state,
    })
  }, [lastTrainingEvent])

  useEffect(() => {
    if (!lastEvent) return
    const status = lastEvent.payload.status
    const isResolved = status === 'RESUELTO'
    const isCritical = status === 'DETECTADO' || status === 'FALLIDO'
    if (isCritical || !isResolved) {
      setIncidentBadgeCount((count) => Math.max(1, count))
      if (!location.pathname.startsWith('/incidents')) {
        setUnreadIncidentDot(true)
      }
    }
    const fallbackAlert: IslandAlert = {
      id: `${lastEvent.incidentId}-${lastEvent.occurredAt}`,
      tone: isResolved ? 'green' : isCritical ? 'red' : 'amber',
      icon: isResolved ? 'checkmarkCircle' : isCritical ? 'bolt' : 'exclamation',
      title: isResolved ? 'Incidente resuelto' : isCritical ? 'Incidente detectado' : 'Incidente actualizado',
      detail: isCritical ? 'Revisar y aprobar en Incidentes' : `Estado ${status.toLowerCase().replace(/_/g, ' ')}`,
      route: isCritical ? '/incidents' : `/incidents/${lastEvent.incidentId}`,
    }

    if (!isCritical || !session) {
      showIslandAlert(fallbackAlert)
      return
    }

    let active = true
    request<{
      decisions: Array<{
        id: string
        serviceName: string
        diagnosisLabel: string
        proposedAction: string
        status: string
      }>
    }>('/api/v1/training/model/live', { token: session.accessToken })
      .then((res) => {
        if (!active) return
        const pending = res.decisions.find((item) => item.status === 'pending_approval')
        if (pending) {
          showIslandAlert({
            id: `${lastEvent.incidentId}-${pending.id}`,
            tone: 'red',
            icon: 'bolt',
            title: `${resolveCriticalFaultTitle(pending.diagnosisLabel)} (${pending.serviceName})`,
            detail: `${pending.proposedAction} — Ir a Incidentes`,
            route: '/incidents',
          }, 12000)
          return
        }
        showIslandAlert(fallbackAlert)
      })
      .catch(() => {
        if (active) showIslandAlert(fallbackAlert)
      })
    return () => { active = false }
  }, [lastEvent, session, location.pathname, showIslandAlert, setIncidentBadgeCount, setUnreadIncidentDot])

  useEffect(() => {
    if (connection === 'connected') {
      setIslandAlert((current) => (current?.id === 'ws-reconnecting' ? null : current))
    }
  }, [connection, setIslandAlert])

  useEffect(() => {
    setAsideAvatarBroken(false)
  }, [profile.avatarUrl])

  useEffect(() => {
    if (!frameRef.current) return
    return attachLiquidSliders(frameRef.current)
  }, [])

  const handleForceRefreshNow = () => {
    setReloadingNow(true)
    window.dispatchEvent(new CustomEvent('healops:force-refresh'))
    fetchStatus()
    triggerSync()
    showIslandAlert({
      id: `reload-${Date.now()}`,
      tone: 'accent',
      icon: 'refresh',
      title: 'Recargado',
      detail: '',
    }, 1500)
    window.setTimeout(() => setReloadingNow(false), 600)
  }

  const handleOpenFeedback = () => {
    if (capturingFeedback) return
    setCapturingFeedback(true)
    setControlCenterOpen(false)
    setA11yPanelOpen(false)
    window.setTimeout(() => {
      const target = frameRef.current ?? document.body
      const capturePromise = domToJpeg(target, {
        quality: 0.78,
        scale: Math.min(window.devicePixelRatio || 1, 1.25),
        filter: (node) => !(node instanceof HTMLElement && node.classList.contains('dynamic-island')),
        fetch: {
          bypassingCache: false,
        },
      }).catch(() => null)
      const timeoutPromise = new Promise<null>((resolve) => {
        window.setTimeout(() => resolve(null), 2500)
      })
      void Promise.race([capturePromise, timeoutPromise])
        .then((dataUrl) => {
          setFeedbackScreenshot(typeof dataUrl === 'string' && dataUrl.startsWith('data:image/') ? dataUrl : null)
        })
        .catch(() => {
          setFeedbackScreenshot(null)
        })
        .finally(() => {
          setCapturingFeedback(false)
          setFeedbackModalOpen(true)
        })
    }, 250)
  }

  return (
    <div className="app-frame" ref={frameRef}>
      <div className="app-bg-image" aria-hidden="true" />
      <a className="skip-link" href="#main-content">Saltar al contenido principal</a>

      <DynamicIsland
        islandRef={islandRef}
        hasSession={Boolean(session)}
        isAdmin={isAdmin}
        apps={apps}
        activeApp={activeApp}
        appStatus={appStatus}
        warmupEstimate={warmupEstimate}
        backendLinkState={backendLinkState}
        connection={connection}
        freshnessLabel={freshnessLabel}
        pollingPaused={pollingPaused}
        refreshSeconds={refreshSeconds}
        savingColor={savingColor}
        savingRefresh={savingRefresh}
        reloadingNow={reloadingNow}
        islandTelemetry={islandTelemetry}
        appThresholds={appThresholds}
        pendingApprovalsCount={pendingApprovalsCount}
        controlCenterOpen={controlCenterOpen}
        a11yPanelOpen={a11yPanelOpen}
        capturingFeedback={capturingFeedback}
        visionTheme={a11yIndicators.visionTheme}
        differentiateWithoutColor={a11yIndicators.differentiateWithoutColor}
        audioActive={a11yIndicators.audioActive}
        visionA11yActive={visionA11yActive}
        visionA11yTooltip={visionA11yTooltip}
        islandAlert={islandAlert}
        renderedIslandAlert={renderedIslandAlert}
        liveActivity={liveActivity}
        renderedLiveActivity={renderedLiveActivity}
        isIslandBumping={isIslandBumping}
        onToggleControlCenter={() => setControlCenterOpen((open) => !open)}
        onCloseControlCenter={() => setControlCenterOpen(false)}
        onSetA11yPanelOpen={setA11yPanelOpen}
        onClearIslandAlert={clearIslandAlert}
        onShowIslandAlert={showIslandAlert}
        onNavigate={(to) => navigate(to)}
        onSelectApp={selectApp}
        onTogglePollingPaused={togglePollingPaused}
        onForceRefreshNow={handleForceRefreshNow}
        onSetRefreshSeconds={setActiveAppRefreshSeconds}
        onSetAccentColor={setActiveAppAccentColor}
        onOpenFeedback={handleOpenFeedback}
      />

      <div className={`workspace${sidebarCollapsed ? ' is-sidebar-collapsed' : ''}`}>
        <SidebarNav
          sidebarCollapsed={sidebarCollapsed}
          onToggleSidebar={toggleSidebar}
          visibleDestinations={visibleDestinations}
          pathname={location.pathname}
          incidentBadgeCount={incidentBadgeCount}
          unreadIncidentDot={unreadIncidentDot}
          appStatus={appStatus}
          hasSession={Boolean(session)}
          profileMenuRef={profileMenuRef}
          profileMenuOpen={profileMenuOpen}
          displayName={displayName}
          fullName={fullName}
          roleDisplayName={roleDisplayName}
          avatarUrl={profile.avatarUrl}
          asideAvatarBroken={asideAvatarBroken}
          canSwitchPreviewRole={canSwitchPreviewRole}
          previewRole={previewRole}
          previewRoleLabel={previewRoleLabel}
          onToggleProfileMenu={() => setProfileMenuOpen((open) => !open)}
          onCloseProfileMenu={() => setProfileMenuOpen(false)}
          onAvatarError={() => setAsideAvatarBroken(true)}
          onNavigateProfile={() => navigate('/profile')}
          onSelectPreviewRole={setPreviewRole}
          onShowIslandAlert={showIslandAlert}
          onSignOut={() => { void signOut() }}
        />

        <main id="main-content" className="main-content" tabIndex={-1}>
          <Outlet />
        </main>
      </div>

      <FeedbackModal
        open={feedbackModalOpen}
        screenshotDataUrl={feedbackScreenshot}
        accentColor={resolveAccentEntry(activeApp?.accentColor || DEFAULT_ACCENT_COLOR).hex}
        onRemoveScreenshot={() => setFeedbackScreenshot(null)}
        onClose={() => {
          setFeedbackModalOpen(false)
          setFeedbackScreenshot(null)
        }}
        onSubmitted={() => {
          setFeedbackModalOpen(false)
          setFeedbackScreenshot(null)
          showIslandAlert({
            id: `feedback-${Date.now()}`,
            tone: 'green',
            icon: 'checkmarkCircle',
            title: 'Enviado',
            detail: '',
          }, 1500)
        }}
      />
    </div>
  )
}
