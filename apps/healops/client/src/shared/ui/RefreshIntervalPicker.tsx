import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react'
import { useActiveApplication } from '../../features/applications/ActiveApplicationContext'
import { useAuth } from '../../features/auth/AuthContext'
import { SfIcon } from './SfIcon'

const REFRESH_PRESETS = [
  { label: '3 s', seconds: 3 },
  { label: '1 min', seconds: 60 },
  { label: '5 min', seconds: 300 },
  { label: '15 min', seconds: 900 },
] as const

function formatIntervalLabel(seconds: number): string {
  if (seconds < 60) return `${seconds} s`
  if (seconds % 60 === 0) return `${seconds / 60} min`
  return `${seconds} s`
}

function formatSyncLabel(lastSyncedAt: number | null, justUpdated: boolean): string {
  if (lastSyncedAt === null) return 'Sin datos'
  if (justUpdated) return 'Actualizado ahora'
  return new Date(lastSyncedAt).toLocaleTimeString([], {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  })
}

export function useSyncPulse() {
  const [lastSyncedAt, setLastSyncedAt] = useState<number | null>(null)
  const [justUpdated, setJustUpdated] = useState(false)
  const timerRef = useRef<number | null>(null)

  useEffect(() => () => {
    if (timerRef.current !== null) window.clearTimeout(timerRef.current)
  }, [])

  const markSynced = useCallback(() => {
    setLastSyncedAt(Date.now())
    setJustUpdated(true)
    if (timerRef.current !== null) window.clearTimeout(timerRef.current)
    timerRef.current = window.setTimeout(() => {
      setJustUpdated(false)
      timerRef.current = null
    }, 2_500)
  }, [])

  return { lastSyncedAt, justUpdated, markSynced }
}

export function RefreshIntervalPicker({
  lastSyncedAt,
  justUpdated,
}: {
  lastSyncedAt: number | null
  justUpdated: boolean
}) {
  const { session } = useAuth()
  const { refreshSeconds, savingRefresh, setActiveAppRefreshSeconds } = useActiveApplication()
  const [open, setOpen] = useState(false)
  const [customSeconds, setCustomSeconds] = useState('')
  const menuRef = useRef<HTMLDivElement>(null)
  const isAdmin = session?.role === 'ADMIN'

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

  const applyCustomInterval = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const parsed = Number(customSeconds)
    if (!Number.isFinite(parsed) || parsed < 1) return
    void setActiveAppRefreshSeconds(parsed)
    setCustomSeconds('')
    setOpen(false)
  }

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
        <span className={`sync-pulse-dot${justUpdated ? ' is-pulsing' : ''}`} aria-hidden="true" />
        <span>{formatSyncLabel(lastSyncedAt, justUpdated)}</span>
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
              type="number"
              min={1}
              max={3600}
              aria-label="Intervalo personalizado en segundos"
              placeholder="Segundos (ej. 30)"
              value={customSeconds}
              onChange={(event) => setCustomSeconds(event.target.value)}
            />
            <button type="submit" className="ios-notif-read-btn" disabled={savingRefresh}>Aplicar</button>
          </form>
        </div>
      )}
    </div>
  )
}
