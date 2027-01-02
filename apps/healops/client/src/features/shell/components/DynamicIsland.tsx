import type { RefObject } from 'react'
import type {
  ObservationState,
  SupervisedApplicationSummary,
  WarmupEstimate,
} from '../../../shared/api/contracts'
import {
  APP_ACCENT_COLORS,
  DEFAULT_ACCENT_COLOR,
  resolveAccentEntry,
  type VisionTheme,
} from '../../../shared/theme/initializeTheme'
import { SfIcon } from '../../../shared/ui/SfIcon'
import type { IslandActivityPayload } from '../islandActivity'
import { ColorSchemeToggle } from './ColorSchemeToggle'
import { ControlCenterA11yView } from './ControlCenterA11yView'
import {
  IS_MAC_PLATFORM,
  ISLAND_REFRESH_PRESETS,
  ISLAND_SHORTCUT_LABEL,
  computeIncidentGauge,
  computeTelemetryGauge,
  formatIslandStatus,
  formatWsStatus,
  getIslandIconAnimClass,
  type BackendLinkState,
  type IslandAlert,
  type IslandTelemetrySnapshot,
} from './shellTypes'

interface DynamicIslandProps {
  islandRef: RefObject<HTMLElement | null>
  hasSession: boolean
  isAdmin: boolean
  apps: SupervisedApplicationSummary[]
  activeApp: SupervisedApplicationSummary | null
  appStatus: ObservationState
  warmupEstimate: WarmupEstimate | null
  backendLinkState: BackendLinkState
  connection: 'offline' | 'connecting' | 'connected' | 'reconnecting'
  freshnessLabel: string
  pollingPaused: boolean
  refreshSeconds: number
  savingColor: boolean
  savingRefresh: boolean
  reloadingNow: boolean
  islandTelemetry: IslandTelemetrySnapshot
  appThresholds: { p95Ms: number; http5xxRate: number }
  pendingApprovalsCount: number
  controlCenterOpen: boolean
  a11yPanelOpen: boolean
  capturingFeedback: boolean
  visionTheme: VisionTheme
  differentiateWithoutColor: boolean
  audioActive: boolean
  visionA11yActive: boolean
  visionA11yTooltip: string
  islandAlert: IslandAlert | null
  renderedIslandAlert: IslandAlert | null
  liveActivity: IslandActivityPayload | null
  renderedLiveActivity: IslandActivityPayload | null
  isIslandBumping: boolean
  onToggleControlCenter: () => void
  onCloseControlCenter: () => void
  onSetA11yPanelOpen: (next: boolean | ((prev: boolean) => boolean)) => void
  onClearIslandAlert: () => void
  onShowIslandAlert: (alert: IslandAlert, durationMs?: number) => void
  onNavigate: (to: string) => void
  onSelectApp: (appId: string, origin?: HTMLElement | null) => void
  onTogglePollingPaused: () => void
  onForceRefreshNow: () => void
  onSetRefreshSeconds: (seconds: number) => Promise<void>
  onSetAccentColor: (hex: string, origin?: HTMLElement | null) => Promise<void>
  onOpenFeedback: () => void
}

export function DynamicIsland({
  islandRef,
  hasSession,
  isAdmin,
  apps,
  activeApp,
  appStatus,
  warmupEstimate,
  backendLinkState,
  connection,
  freshnessLabel,
  pollingPaused,
  refreshSeconds,
  savingColor,
  savingRefresh,
  reloadingNow,
  islandTelemetry,
  appThresholds,
  pendingApprovalsCount,
  controlCenterOpen,
  a11yPanelOpen,
  capturingFeedback,
  visionTheme,
  differentiateWithoutColor,
  audioActive,
  visionA11yActive,
  visionA11yTooltip,
  islandAlert,
  renderedIslandAlert,
  liveActivity,
  renderedLiveActivity,
  isIslandBumping,
  onToggleControlCenter,
  onCloseControlCenter,
  onSetA11yPanelOpen,
  onClearIslandAlert,
  onShowIslandAlert,
  onNavigate,
  onSelectApp,
  onTogglePollingPaused,
  onForceRefreshNow,
  onSetRefreshSeconds,
  onSetAccentColor,
  onOpenFeedback,
}: DynamicIslandProps) {
  const islandStatus = formatIslandStatus(appStatus)
  const wsStatus = formatWsStatus(connection)
  const p95Gauge = computeTelemetryGauge(islandTelemetry.p95Ms, appThresholds.p95Ms, 0.7)
  const errGauge = computeTelemetryGauge(islandTelemetry.http5xxRate, appThresholds.http5xxRate, 0.5)
  const incGauge = computeIncidentGauge(islandTelemetry.activeIncidentCount)
  const showingAlert = Boolean(islandAlert)
  const showingLiveActivity = Boolean(liveActivity) && !showingAlert

  return (
    <header
      ref={islandRef}
      className={`app-header dynamic-island${
        showingAlert ? ` is-expanded island-tone-${islandAlert!.tone}` : ''
      }${showingLiveActivity ? ' is-live-activity' : ''}${
        controlCenterOpen ? ' is-control-open' : ''
      }${isIslandBumping ? ' is-bumping' : ''}`}
    >
      {hasSession && (
        <div
          className={`island-base-shell${showingAlert || showingLiveActivity ? ' is-hidden' : ''}`}
          aria-hidden={showingAlert || showingLiveActivity}
        >
          <div className="island-base-inner">
            <button
              type="button"
              className={`island-status-pill tone-${islandStatus.tone}${controlCenterOpen ? ' is-open' : ''}`}
              aria-expanded={controlCenterOpen}
              aria-controls="island-control-center"
              aria-label={`Centro de Control (${islandStatus.label})`}
              aria-keyshortcuts={IS_MAC_PLATFORM ? 'Meta+K' : 'Control+K'}
              tabIndex={showingAlert || showingLiveActivity ? -1 : 0}
              onClick={() => {
                onToggleControlCenter()
                if (islandAlert && !islandAlert.sticky) onClearIslandAlert()
              }}
            >
              <span
                key={`${backendLinkState}-${appStatus}-${showingAlert ? 'alert' : 'base'}`}
                className="island-status-content"
              >
                {backendLinkState === 'offline' ? (
                  <>
                    <SfIcon name="cloudSlash" size={14} className="island-net-icon tone-red" />
                    <span>Sin conexión</span>
                  </>
                ) : backendLinkState === 'reconnecting' ? (
                  <>
                    <SfIcon name="cloudSlash" size={14} className="island-net-icon tone-amber" />
                    <span>Reconectando…</span>
                  </>
                ) : appStatus === 'UNKNOWN' ? (
                  <>
                    <span className="island-warmup-spinner" aria-hidden="true" />
                    <span>{islandStatus.label}</span>
                  </>
                ) : (
                  <>
                    <i className="traffic-dot" aria-hidden="true" />
                    <span>{islandStatus.label}</span>
                  </>
                )}
              </span>
            </button>

            {(visionA11yActive || audioActive) && (
              <span className="island-a11y-cluster" aria-label="Accesibilidad activa">
                {visionA11yActive && (
                  <span
                    className="island-a11y-icon"
                    title={visionA11yTooltip}
                    aria-label={visionA11yTooltip}
                  >
                    <SfIcon name="eye" size={13} />
                  </span>
                )}
              </span>
            )}
          </div>
        </div>
      )}

      <div
        className={`island-live-shell${showingLiveActivity ? ' is-open' : ''}`}
        aria-hidden={!showingLiveActivity}
      >
        {renderedLiveActivity && (
          <button
            type="button"
            key={`${renderedLiveActivity.id}-${renderedLiveActivity.state}`}
            className="island-live-trigger"
            aria-expanded={controlCenterOpen}
            aria-controls="island-control-center"
            tabIndex={showingLiveActivity ? 0 : -1}
            onClick={onToggleControlCenter}
          >
            <span
              className={`island-live-icon-wrap tone-${
                renderedLiveActivity.tone ??
                (renderedLiveActivity.state === 'success'
                  ? 'green'
                  : renderedLiveActivity.state === 'error'
                    ? 'red'
                    : 'accent')
              }${renderedLiveActivity.state === 'running' ? ' is-running' : ''}`}
              aria-hidden="true"
            >
              <SfIcon name={renderedLiveActivity.icon} size={13} />
            </span>
            <span className="island-live-copy">
              <strong className="island-live-title">{renderedLiveActivity.title}</strong>
              {renderedLiveActivity.detail && (
                <small className="island-live-detail">{renderedLiveActivity.detail}</small>
              )}
            </span>
            {renderedLiveActivity.state === 'running' && (
              <span className="island-live-trailing" aria-hidden="true">
                {typeof renderedLiveActivity.progress === 'number' ? (
                  <span className="island-live-pct">
                    {Math.round(renderedLiveActivity.progress)}%
                  </span>
                ) : (
                  <span className={`island-wave island-wave-${renderedLiveActivity.tone ?? 'accent'}`}>
                    <i /><i /><i />
                  </span>
                )}
              </span>
            )}
          </button>
        )}
      </div>

      {showingLiveActivity && renderedLiveActivity?.state === 'running' && (
        <div
          className="island-live-progress-track"
          role="progressbar"
          aria-label={renderedLiveActivity.title}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={
            typeof renderedLiveActivity.progress === 'number'
              ? Math.round(renderedLiveActivity.progress)
              : undefined
          }
        >
          <span
            className={`island-live-progress-fill tone-${renderedLiveActivity.tone ?? 'accent'}${
              typeof renderedLiveActivity.progress !== 'number' ? ' is-indeterminate' : ''
            }`}
            style={
              typeof renderedLiveActivity.progress === 'number'
                ? { width: `${Math.max(2, renderedLiveActivity.progress)}%` }
                : undefined
            }
          />
        </div>
      )}

      <div
        className={`island-activity-shell${showingAlert ? ' is-open' : ''}`}
        aria-hidden={!showingAlert}
      >
        {renderedIslandAlert && (
          <div key={renderedIslandAlert.id} className="island-activity" role="status" aria-live="polite">
            <button
              type="button"
              className="island-activity-trigger"
              tabIndex={showingAlert ? 0 : -1}
              onClick={() => {
                if (renderedIslandAlert.route) onNavigate(renderedIslandAlert.route)
                if (!renderedIslandAlert.sticky) onClearIslandAlert()
              }}
            >
              <span
                className={`island-pulse-badge island-badge-${renderedIslandAlert.tone} ${getIslandIconAnimClass(renderedIslandAlert.icon)}`}
                aria-hidden="true"
              >
                <SfIcon name={renderedIslandAlert.icon} size={13} />
              </span>
              <strong className="island-activity-label">{renderedIslandAlert.title}</strong>
            </button>
          </div>
        )}
      </div>

      {hasSession && !controlCenterOpen && !showingAlert && !showingLiveActivity && (
        <span className="island-shortcut-tooltip" aria-hidden="true">
          <kbd>{ISLAND_SHORTCUT_LABEL}</kbd>
        </span>
      )}

      {hasSession && (
        <section
          id="island-control-center"
          className={`island-control-center${controlCenterOpen ? ' is-open' : ''}`}
          aria-label="Centro de Control"
          aria-hidden={!controlCenterOpen}
        >
          {a11yPanelOpen ? (
            <ControlCenterA11yView
              controlCenterOpen={controlCenterOpen}
              visionTheme={visionTheme}
              differentiateWithoutColor={differentiateWithoutColor}
              onBack={() => onSetA11yPanelOpen(false)}
              onShowAlert={onShowIslandAlert}
            />
          ) : (
            <div className="icc-main-view" key="main-view">
              <div className="icc-header">
                <div className="icc-app-picker">
                  <span
                    className="icc-app-dot"
                    style={{ background: resolveAccentEntry(activeApp?.accentColor || DEFAULT_ACCENT_COLOR).darkHex }}
                    aria-hidden="true"
                  />
                  {apps.length > 1 ? (
                    <select
                      className="icc-app-select"
                      aria-label="Aplicación activa"
                      tabIndex={controlCenterOpen ? 0 : -1}
                      value={activeApp?.id ?? ''}
                      onChange={(event) => onSelectApp(event.target.value, event.currentTarget)}
                    >
                      {apps.map((app) => (
                        <option key={app.id} value={app.id}>
                          {app.name} · {app.environment}
                        </option>
                      ))}
                    </select>
                  ) : (
                    <span className="icc-app-static">
                      <strong>{activeApp?.name ?? 'HealOps'}</strong>
                      {activeApp?.environment && <small>{activeApp.environment}</small>}
                    </span>
                  )}
                </div>

                <div className="icc-header-meta">
                  <div className="icc-live-meta" title={pollingPaused ? 'Polling en pausa' : `WebSocket: ${wsStatus.label}`}>
                    <span className={`icc-ws-dot tone-${pollingPaused ? 'amber' : wsStatus.tone}`} aria-hidden="true" />
                    <span>{freshnessLabel}</span>
                  </div>
                  <kbd className="icc-shortcut-hint" title={`Atajo de teclado: ${ISLAND_SHORTCUT_LABEL}`}>
                    {ISLAND_SHORTCUT_LABEL}
                  </kbd>
                </div>
              </div>

              {backendLinkState !== 'online' ? (
                <div
                  className={`icc-offline-strip tone-${backendLinkState === 'offline' ? 'red' : 'amber'}`}
                  role="status"
                  aria-live="polite"
                >
                  <div className="icc-offline-copy">
                    <SfIcon
                      name="cloudSlash"
                      size={14}
                      className={`island-net-icon tone-${backendLinkState === 'offline' ? 'red' : 'amber'}`}
                    />
                    <span>
                      {backendLinkState === 'offline'
                        ? 'Sin conexión con el servidor'
                        : 'Reconectando…'}
                    </span>
                  </div>
                  <button
                    type="button"
                    className="icc-retry-btn"
                    tabIndex={controlCenterOpen ? 0 : -1}
                    disabled={reloadingNow}
                    onClick={onForceRefreshNow}
                  >
                    {reloadingNow ? 'Intentando…' : 'Reintentar'}
                  </button>
                </div>
              ) : appStatus === 'UNKNOWN' ? (() => {
                const totalSec = Math.max(5, Math.round(warmupEstimate?.estimatedTotalSeconds ?? 45))
                const elapsedSec = Math.max(0, Math.round(warmupEstimate?.elapsedSeconds ?? 0))
                const remainingSec = Math.max(
                  0,
                  Math.round(warmupEstimate?.remainingSeconds ?? Math.max(0, totalSec - elapsedSec)),
                )
                const pct = Math.min(
                  96,
                  Math.max(4, warmupEstimate?.progressPercent ?? Math.round((elapsedSec / totalSec) * 100)),
                )
                const samples = warmupEstimate?.historicalSamples ?? 0
                const etaText = remainingSec > 0
                  ? `Primera muestra en ~${remainingSec} s`
                  : 'Recibiendo primera muestra…'
                const detailTitle = samples > 0
                  ? `Basado en ${samples} ${samples === 1 ? 'arranque previo' : 'arranques previos'} (promedio ${totalSec} s)`
                  : `Estimación inicial (~${totalSec} s)`

                return (
                  <div className="icc-warmup-strip" role="status" aria-live="polite" title={detailTitle}>
                    <div className="icc-warmup-row">
                      <span className="island-warmup-spinner" aria-hidden="true" />
                      <span className="icc-warmup-label">{etaText}</span>
                    </div>
                    <div
                      className="icc-warmup-progress-bar"
                      role="progressbar"
                      aria-label="Progreso estimado de primera muestra"
                      aria-valuemin={0}
                      aria-valuemax={100}
                      aria-valuenow={Math.round(pct)}
                    >
                      <span className="icc-warmup-progress-fill" style={{ width: `${pct}%` }} />
                    </div>
                  </div>
                )
              })() : (
                <div className="icc-telemetry-row" aria-label="Telemetría actual">
                  <div className="icc-metric-cell" title={`Umbral p95: ${appThresholds.p95Ms} ms`}>
                    <span className="icc-metric-label">p95</span>
                    <strong className={`icc-metric-value${p95Gauge.tone !== 'ok' ? ` tone-${p95Gauge.tone}` : ''}`}>
                      {islandTelemetry.p95Ms !== null ? `${Math.round(islandTelemetry.p95Ms)} ms` : '--'}
                    </strong>
                    <div className="icc-gauge-track" aria-hidden="true">
                      <span className={`icc-gauge-fill tone-${p95Gauge.tone}`} style={{ width: `${p95Gauge.pct}%` }} />
                    </div>
                  </div>

                  <div className="icc-metric-cell" title={`Umbral 5xx: ${(appThresholds.http5xxRate * 100).toFixed(1)}%`}>
                    <span className="icc-metric-label">5xx</span>
                    <strong
                      className={`icc-metric-value${errGauge.tone !== 'ok' ? ` tone-${errGauge.tone}` : ''}`}
                    >
                      {islandTelemetry.http5xxRate !== null
                        ? islandTelemetry.http5xxRate === 0
                          ? '0%'
                          : `${(islandTelemetry.http5xxRate * 100).toFixed(2)}%`
                        : '--'}
                    </strong>
                    <div className="icc-gauge-track" aria-hidden="true">
                      <span className={`icc-gauge-fill tone-${errGauge.tone}`} style={{ width: `${errGauge.pct}%` }} />
                    </div>
                  </div>

                  <button
                    type="button"
                    className={`icc-metric-cell icc-metric-btn${
                      (islandTelemetry.activeIncidentCount ?? 0) > 0 ? ' has-alert' : ''
                    }`}
                    title="Ver incidentes"
                    tabIndex={controlCenterOpen ? 0 : -1}
                    onClick={() => {
                      onCloseControlCenter()
                      onNavigate('/incidents')
                    }}
                  >
                    <span className="icc-metric-label">Incidentes</span>
                    <strong className="icc-metric-value">
                      {islandTelemetry.activeIncidentCount !== null ? islandTelemetry.activeIncidentCount : '--'}
                    </strong>
                    <div className="icc-gauge-track" aria-hidden="true">
                      <span className={`icc-gauge-fill tone-${incGauge.tone}`} style={{ width: `${incGauge.pct}%` }} />
                    </div>
                  </button>
                </div>
              )}

              {pendingApprovalsCount > 0 && (
                <button
                  type="button"
                  className="icc-pending-alert"
                  tabIndex={controlCenterOpen ? 0 : -1}
                  onClick={() => {
                    onCloseControlCenter()
                    onNavigate('/incidents')
                  }}
                >
                  <span className="icc-pending-icon" aria-hidden="true">
                    <SfIcon name="bolt" size={13} />
                  </span>
                  <span className="icc-pending-copy">
                    {pendingApprovalsCount}{' '}
                    {pendingApprovalsCount === 1
                      ? 'aprobación pendiente del modelo'
                      : 'aprobaciones pendientes del modelo'}
                  </span>
                  <SfIcon name="chevronLeft" size={12} className="icc-pending-chevron" />
                </button>
              )}

              <div className="icc-monitoring-group" role="group" aria-label="Controles de monitoreo">
                <div className="icc-tiles" role="group" aria-label="Controles rápidos">
                  <button
                    type="button"
                    className={`icc-tile${pollingPaused ? ' is-paused' : ''}`}
                    aria-pressed={pollingPaused}
                    tabIndex={controlCenterOpen ? 0 : -1}
                    onClick={() => {
                      const willPause = !pollingPaused
                      onTogglePollingPaused()
                      onShowIslandAlert({
                        id: `poll-${Date.now()}`,
                        tone: willPause ? 'amber' : 'green',
                        icon: willPause ? 'pause' : 'play',
                        title: willPause ? 'Pausado' : 'Reanudado',
                        detail: '',
                      }, 1500)
                    }}
                  >
                    <span className="icc-tile-icon" aria-hidden="true">
                      <SfIcon name={pollingPaused ? 'play' : 'pause'} size={16} />
                    </span>
                    <span className="icc-tile-label">{pollingPaused ? 'Reanudar' : 'Pausar'}</span>
                  </button>

                  <button
                    type="button"
                    className={`icc-tile${reloadingNow ? ' is-syncing' : ''}`}
                    tabIndex={controlCenterOpen ? 0 : -1}
                    onClick={onForceRefreshNow}
                  >
                    <span className="icc-tile-icon" aria-hidden="true">
                      <SfIcon name="refresh" size={16} />
                    </span>
                    <span className="icc-tile-label">Recargar</span>
                  </button>

                  <button
                    type="button"
                    className="icc-tile"
                    disabled={!isAdmin}
                    tabIndex={controlCenterOpen ? 0 : -1}
                    onClick={() => {
                      onCloseControlCenter()
                      onShowIslandAlert({
                        id: `new-app-${Date.now()}`,
                        tone: 'accent',
                        icon: 'plus',
                        title: 'Nueva app',
                        detail: '',
                      }, 1500)
                      onNavigate('/settings?newApp=1')
                    }}
                  >
                    <span className="icc-tile-icon" aria-hidden="true">
                      <SfIcon name="plus" size={16} />
                    </span>
                    <span className="icc-tile-label">Nueva app</span>
                  </button>
                </div>

                <div className="icc-interval-row" role="group" aria-label="Intervalo de actualización">
                  {ISLAND_REFRESH_PRESETS.map((preset) => {
                    const selected = refreshSeconds === preset.seconds
                    return (
                      <button
                        key={preset.seconds}
                        type="button"
                        className={`icc-interval-pill${selected ? ' is-active' : ''}`}
                        tabIndex={controlCenterOpen ? 0 : -1}
                        disabled={!isAdmin || savingRefresh}
                        onClick={() => {
                          void onSetRefreshSeconds(preset.seconds)
                          onShowIslandAlert({
                            id: `interval-${preset.seconds}-${Date.now()}`,
                            tone: 'accent',
                            icon: 'clock',
                            title: preset.label,
                            detail: '',
                          }, 1500)
                        }}
                      >
                        {preset.label}
                      </button>
                    )
                  })}
                </div>
              </div>
            </div>
          )}

          <div className="icc-appearance-footer" role="group" aria-label="Interfaz">
            <span className="icc-section-label">Interfaz</span>
            <div className="icc-appearance-controls">
              <div className="icc-appearance-left">
                <ColorSchemeToggle tabIndex={controlCenterOpen ? 0 : -1} />
                <button
                  type="button"
                  className={`icc-a11y-btn${a11yPanelOpen || visionA11yActive ? ' is-active' : ''}`}
                  aria-label="Accesibilidad"
                  title="Accesibilidad"
                  aria-expanded={a11yPanelOpen}
                  tabIndex={controlCenterOpen ? 0 : -1}
                  onClick={() => onSetA11yPanelOpen((open) => !open)}
                >
                  <SfIcon name="accessibility" size={14} />
                </button>
                <button
                  type="button"
                  className={`icc-a11y-btn${capturingFeedback ? ' is-active' : ''}`}
                  aria-label="Feedback de HealOps"
                  title="Feedback de HealOps"
                  disabled={capturingFeedback}
                  tabIndex={controlCenterOpen ? 0 : -1}
                  onClick={onOpenFeedback}
                >
                  <SfIcon name="bubble" size={14} />
                </button>
              </div>
              {isAdmin && activeApp && (
                <div className="icc-accent-swatches" role="group" aria-label="Color de acento">
                  {APP_ACCENT_COLORS.map((swatch) => {
                    const selected = resolveAccentEntry(activeApp.accentColor || DEFAULT_ACCENT_COLOR).hex === swatch.hex
                    return (
                      <button
                        key={swatch.hex}
                        type="button"
                        className={`icc-accent-dot${selected ? ' is-selected' : ''}`}
                        style={{ background: swatch.darkHex }}
                        disabled={savingColor}
                        tabIndex={controlCenterOpen ? 0 : -1}
                        aria-label={`Color ${swatch.label}`}
                        title={swatch.label}
                        onClick={(event) => {
                          void onSetAccentColor(swatch.hex, event.currentTarget)
                          onShowIslandAlert({
                            id: `accent-${swatch.hex}-${Date.now()}`,
                            tone: 'accent',
                            icon: 'sliders',
                            title: swatch.label,
                            detail: '',
                          }, 1500)
                        }}
                      />
                    )
                  })}
                </div>
              )}
            </div>
          </div>
        </section>
      )}
    </header>
  )
}
