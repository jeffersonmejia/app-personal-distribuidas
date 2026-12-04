import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link } from 'react-router'
import { getNotifications, markNotificationRead } from '../../shared/api/client'
import { useResource } from '../../shared/api/useResource'
import { useAuth } from '../auth/AuthContext'
import { useLiveEvents } from '../events/LiveEventsContext'

export function NotificationCenter() {
  const { session, csrfToken } = useAuth()
  const { lastEvent, connection } = useLiveEvents()
  const [open, setOpen] = useState(false)
  const [page, setPage] = useState(0)
  const [actionError, setActionError] = useState(false)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const load = useCallback(() => getNotifications(session!.accessToken, page), [session, page])
  // Refresh on every validated event, including status changes for the same incident.
  const refreshKey = useMemo(() => ({ lastEvent, connection }), [lastEvent, connection])
  const resource = useResource(load, refreshKey, 15_000)

  useEffect(() => {
    if (!open) return
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      setOpen(false)
      triggerRef.current?.focus()
    }
    document.addEventListener('keydown', closeOnEscape)
    return () => document.removeEventListener('keydown', closeOnEscape)
  }, [open])

  const markRead = async (id: string) => {
    if (!session || !csrfToken) return
    try {
      await markNotificationRead(session.accessToken, csrfToken, id)
      setActionError(false)
      resource.reload()
    } catch {
      setActionError(true)
    }
  }

  return <div className="notification-center">
    <button ref={triggerRef} className="icon-button notification-trigger" type="button" aria-expanded={open} aria-controls="notification-panel" aria-label={`Notificaciones${resource.status === 'ready' ? `, ${resource.data.unreadCount} sin leer` : ''}`} onClick={() => setOpen((value) => !value)}>
      <svg className="bell-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9M10 21h4" /></svg><span className="notification-label">Avisos</span>
      {resource.status === 'ready' && resource.data.unreadCount > 0 && <span className="notification-count">{resource.data.unreadCount > 99 ? '99+' : resource.data.unreadCount}</span>}
    </button>
    <section className="notification-panel" id="notification-panel" aria-label="Historial de notificaciones" hidden={!open}>
      <div className="notification-heading"><h2>Notificaciones</h2><span>{resource.status === 'ready' ? `${resource.data.unreadCount} sin leer` : 'Conteo desconocido'}</span></div>
      {resource.status === 'loading' && <p role="status">Cargando notificaciones…</p>}
      {resource.status === 'error' && <div className="notice notice-error" role="alert">No se pudo leer el historial.<button className="button button-secondary" onClick={resource.reload}>Reintentar</button></div>}
      {resource.status === 'ready' && resource.data.items.length === 0 && <p className="empty-state">No hay notificaciones.</p>}
      {resource.status === 'ready' && resource.data.items.length > 0 && <>
        <ul className="notification-list">{resource.data.items.map((item) => <li key={item.id} className={item.read ? 'notification-read' : 'notification-unread'}>
        <Link to={`/incidents/${item.incidentId}`} onClick={() => setOpen(false)}><span className={`severity severity-${item.severity.toLowerCase()}`}>{item.severity}</span><strong>{item.title}</strong><small>{new Date(item.occurredAt).toLocaleString()} / {item.status.replaceAll('_', ' ')}</small></Link>
        {!item.read && <button type="button" className="text-button" onClick={() => void markRead(item.id)}>Marcar como leída</button>}
        </li>)}</ul>
        <div className="notification-pagination"><span>Página {resource.data.page + 1} de {Math.max(resource.data.totalPages, 1)}</span><div>
          <button className="text-button" type="button" disabled={resource.data.page === 0} onClick={() => setPage((value) => Math.max(value - 1, 0))}>Anterior</button>
          <button className="text-button" type="button" disabled={resource.data.page + 1 >= resource.data.totalPages} onClick={() => setPage((value) => value + 1)}>Siguiente</button>
        </div></div>
      </>}
      {actionError && <p className="field-error" role="alert">No se pudo actualizar la marca de lectura.</p>}
    </section>
  </div>
}
