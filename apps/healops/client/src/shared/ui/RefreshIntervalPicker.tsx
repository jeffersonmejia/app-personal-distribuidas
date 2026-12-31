import { useCallback, useEffect, useRef, useState, useSyncExternalStore, type FormEvent } from 'react'
import { useActiveApplication } from '../../features/applications/ActiveApplicationContext'
import { isAdminOrDev, useAuth } from '../../features/auth/AuthContext'
import { SfIcon } from './SfIcon'

const REFRESH_PRESETS = [
  { label: '3 s', seconds: 3 },
  { label: '1 min', seconds: 60 },
  { label: '5 min', seconds: 300 },
  { label: '15 min', seconds: 900 },
] as const

interface GlobalSyncState {
  lastSyncedAt: number | null
  justUpdated: boolean
  minuteTick: number
}

let syncState: GlobalSyncState = {
  lastSyncedAt: null,
  justUpdated: false,
  minuteTick: 0,
}

let activeIntervalMs = 60_000
let pulseTimeoutId: number | null = null
let internalClockId: number | null = null
let relativeLabelTimerId: number | null = null
const listeners = new Set<() => void>()

function emitSyncChange() {
  for (const listener of listeners) listener()
}

function pulseGlobalSync() {
  syncState = {
    ...syncState,
    lastSyncedAt: Date.now(),
    justUpdated: true,
  }
  emitSyncChange()
  if (pulseTimeoutId !== null) window.clearTimeout(pulseTimeoutId)
  pulseTimeoutId = window.setTimeout(() => {
    syncState = { ...syncState, justUpdated: false }
    pulseTimeoutId = null
    emitSyncChange()
  }, 2_200)
}

function ensureInternalClock(intervalMs: number) {
  if (intervalMs <= 0) {
    if (internalClockId !== null) {
      window.clearInterval(internalClockId)
      internalClockId = null
    }
    activeIntervalMs = 0
    return
  }
  const safeMs = Math.max(1_000, intervalMs)
  if (internalClockId !== null && activeIntervalMs === safeMs) return
  activeIntervalMs = safeMs
  if (internalClockId !== null) window.clearInterval(internalClockId)
  internalClockId = window.setInterval(() => {
    if (syncState.lastSyncedAt !== null) {
      pulseGlobalSync()
    }
  }, safeMs)
}

function subscribeSync(listener: () => void) {
  listeners.add(listener)
  if (relativeLabelTimerId === null) {
    // Single lightweight 30s ticker across the entire app to advance "Ahora" -> "Hace 1 min" -> "Hace 2 min".
    relativeLabelTimerId = window.setInterval(() => {
      if (syncState.lastSyncedAt !== null) {
        syncState = { ...syncState, minuteTick: syncState.minuteTick + 1 }
        emitSyncChange()
      }
    }, 30_000)
  }
  return () => {
    listeners.delete(listener)
    if (listeners.size === 0 && relativeLabelTimerId !== null) {
      window.clearInterval(relativeLabelTimerId)
      relativeLabelTimerId = null
    }
  }
}

function getSyncSnapshot(): GlobalSyncState {
  return syncState
}

function formatIntervalLabel(seconds: number): string {
  if (seconds < 60) return `${seconds} s`
  if (seconds % 60 === 0) return `${seconds / 60} min`
  return `${seconds} s`
}

function formatRelativeSyncLabel(lastSyncedAt: number | null, justUpdated: boolean): string {
  if (lastSyncedAt === null) return 'Sin datos'
  if (justUpdated) return 'Ahora'
  const elapsedSeconds = Math.max(0, Math.floor((Date.now() - lastSyncedAt) / 1000))
  if (elapsedSeconds < 60) return 'Ahora'
  const elapsedMinutes = Math.floor(elapsedSeconds / 60)
  if (elapsedMinutes < 60) return `Hace ${elapsedMinutes} min`
  const elapsedHours = Math.floor(elapsedMinutes / 60)
  return `Hace ${elapsedHours} h`
}

export function useSyncPulse() {
  const state = useSyncExternalStore(subscribeSync, getSyncSnapshot, getSyncSnapshot)

  const markSynced = useCallback(() => {
    // First load acts as the initial trigger; subsequent section switches keep the shared internal clock.
    if (syncState.lastSyncedAt === null) {
      pulseGlobalSync()
    }
  }, [])

  const triggerSync = useCallback(() => {
    pulseGlobalSync()
  }, [])

  return {
    lastSyncedAt: state.lastSyncedAt,
    justUpdated: state.justUpdated,
    markSynced,
    triggerSync,
  }
}

export function RefreshIntervalPicker({
  lastSyncedAt,
  justUpdated,
}: {
  lastSyncedAt: number | null
  justUpdated: boolean
}) {
  const { session } = useAuth()
  const { refreshSeconds, refreshMs, savingRefresh, setActiveAppRefreshSeconds } = useActiveApplication()
  const state = useSyncExternalStore(subscribeSync, getSyncSnapshot, getSyncSnapshot)
  const [open, setOpen] = useState(false)
  const [customSeconds, setCustomSeconds] = useState('')
  const [customError, setCustomError] = useState<string | null>(null)
  const menuRef = useRef<HTMLDivElement>(null)
  const isAdmin = isAdminOrDev(session?.role)

  useEffect(() => {
    ensureInternalClock(refreshMs)
  }, [refreshMs])

  useEffect(() => {
    if (!open) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false)
    }
    const onPointerDown = (event: PointerEvent) => {
      if (menuRef.current && !menuRef.current.contains(event.target as Node)) {
        setOpen(false)
      }
    }
    document.addEventListener('keydown', onKeyDown)
    document.addEventListener('pointerdown', onPointerDown)
    return () => {
      document.removeEventListener('keydown', onKeyDown)
      document.removeEventListener('pointerdown', onPointerDown)
    }
  }, [open])

  const handleCustomChange = (raw: string) => {
    const digitsOnly = raw.replace(/\D/g, '').slice(0, 4)
    setCustomSeconds(digitsOnly)
    if (!digitsOnly) {
      setCustomError(null)
      return
    }
    const parsed = Number(digitsOnly)
    if (parsed < 1 || parsed > 3600) {
      setCustomError('Permitido entre 1 s y 3600 s (máx. 1 h).')
    } else {
      setCustomError(null)
    }
  }

  const applyCustomInterval = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const parsed = Number(customSeconds)
    if (!Number.isInteger(parsed) || parsed < 1 || parsed > 3600) {
      setCustomError('Permitido entre 1 s y 3600 s (máx. 1 h).')
      return
    }
    void setActiveAppRefreshSeconds(parsed)
    pulseGlobalSync()
    setCustomSeconds('')
    setCustomError(null)
    setOpen(false)
  }

  const effectiveSyncedAt = state.lastSyncedAt ?? lastSyncedAt
  const effectivePulse = state.justUpdated || justUpdated

  return (
    <div className="refresh-picker" ref={menuRef}>
      <button
        type="button"
        className="ios-refresh-trigger"
        aria-haspopup={isAdmin ? 'menu' : undefined}
        aria-expanded={isAdmin ? open : undefined}
        title={isAdmin ? 'Cambiar intervalo global de actualización de esta app' : 'Intervalo de actualización'}
        onClick={() => { if (isAdmin) setOpen((value) => !value) }}
      >
        <span className={`sync-pulse-dot${effectivePulse ? ' is-pulsing' : ''}`} aria-hidden="true" />
        <span>{formatRelativeSyncLabel(effectiveSyncedAt, effectivePulse)}</span>
        <span className="ios-refresh-badge">{formatIntervalLabel(refreshSeconds)}</span>
        {isAdmin && <SfIcon name="chevronUpDown" size={12} className="ios-app-chevron" />}
      </button>

      {isAdmin && open && (
        <div className="ios-app-menu ios-refresh-menu" role="menu" aria-label="Intervalo global de actualización">
          <div className="ios-app-menu-list">
            {REFRESH_PRESETS.map((preset) => {
              const active = refreshSeconds === preset.seconds
              return (
                <button
                  key={preset.seconds}
                  type="button"
                  role="menuitemradio"
                  aria-checked={active}
                  disabled={savingRefresh}
                  className={`ios-app-menu-item${active ? ' is-selected' : ''}`}
                  onClick={() => {
                    void setActiveAppRefreshSeconds(preset.seconds)
                    pulseGlobalSync()
                    setOpen(false)
                  }}
                >
                  <span className="ios-app-menu-check" aria-hidden="true">
                    {active && <SfIcon name="checkmark" size={14} />}
                  </span>
                  <strong>Cada {preset.label}</strong>
                </button>
              )
            })}
          </div>
          <div className="ios-app-menu-divider" role="separator" />
          <form className="ios-refresh-custom" onSubmit={applyCustomInterval}>
            <input
              type="text"
              inputMode="numeric"
              maxLength={4}
              aria-label="Intervalo personalizado en segundos"
              placeholder="1 a 3600 s"
              value={customSeconds}
              onChange={(event) => handleCustomChange(event.target.value)}
            />
            <button
              type="submit"
              className="ios-notif-read-btn"
              disabled={savingRefresh || !customSeconds || customError !== null}
            >
              Aplicar
            </button>
          </form>
          <p
            className={customError ? 'field-error' : 'field-hint'}
            style={{ margin: '0.25rem 0.45rem 0.1rem', fontSize: '0.7rem' }}
            role={customError ? 'alert' : undefined}
          >
            {customError ?? 'Permitido: 1 s a 3600 s (máx. 1 h)'}
          </p>
        </div>
      )}
    </div>
  )
}
