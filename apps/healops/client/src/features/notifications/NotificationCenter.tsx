import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link } from 'react-router'
import { getNotifications, loadCsrfToken, markNotificationRead } from '../../shared/api/client'
import type { NotificationItem } from '../../shared/api/contracts'
import { useResource } from '../../shared/api/useResource'
import { useAuth } from '../auth/AuthContext'
import { useLiveEvents } from '../events/LiveEventsContext'
import { SfIcon, type SfIconName } from '../../shared/ui/SfIcon'
import { SkeletonBlock } from '../../shared/ui/Skeleton'

function severityIcon(severity: NotificationItem['severity']): SfIconName {
  if (severity === 'CRITICAL') return 'bolt'
  if (severity === 'WARNING') return 'waveform'
  return 'bell'
}

function severityGroupLabel(severity: NotificationItem['severity']): string {
  if (severity === 'CRITICAL') return 'Críticas'
  if (severity === 'WARNING') return 'Advertencias'
  return 'Informativas'
}

function formatRelativeTime(iso: string): string {
  const date = new Date(iso)
  const diffMinutes = Math.round((Date.now() - date.getTime()) / 60_000)
  if (Number.isFinite(diffMinutes) && diffMinutes >= 0 && diffMinutes < 1) return 'Ahora'
  if (Number.isFinite(diffMinutes) && diffMinutes > 0 && diffMinutes < 60) return `Hace ${diffMinutes} min`
  return date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
}

export function NotificationCenter() {
  const { session, csrfToken } = useAuth()
  const { lastEvent, connection } = useLiveEvents()
  const [open, setOpen] = useState(false)
  const [page, setPage] = useState(0)
  const [expandedGroups, setExpandedGroups] = useState<Record<string, boolean>>({})
  const [localReadIds, setLocalReadIds] = useState<Set<string>>(() => new Set())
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
    if (!session) return
    setLocalReadIds((prev) => {
      if (prev.has(id)) return prev
      const next = new Set(prev)
      next.add(id)
      return next
    })
    try {
      const csrf = csrfToken ?? await loadCsrfToken()
      await markNotificationRead(session.accessToken, csrf, id)
      setActionError(false)
      resource.reload()
    } catch {
      setLocalReadIds((prev) => {
        const next = new Set(prev)
        next.delete(id)
        return next
      })
      setActionError(true)
    }
  }

  const effectiveItems = useMemo(() => {
    if (resource.status !== 'ready') return []
    return resource.data.items.map((item) => (
      localReadIds.has(item.id) ? { ...item, read: true } : item
    ))
  }, [resource, localReadIds])

  const effectiveUnreadCount = useMemo(() => {
    if (resource.status !== 'ready') return 0
    const optimisticallyReadOnPage = resource.data.items.filter(
      (item) => !item.read && localReadIds.has(item.id),
    ).length
    return Math.max(0, resource.data.unreadCount - optimisticallyReadOnPage)
  }, [resource, localReadIds])

  const markAllVisibleRead = async () => {
    if (!session || resource.status !== 'ready') return
    const unreadIds = effectiveItems.filter((item) => !item.read).map((item) => item.id)
    if (unreadIds.length === 0) return
    setLocalReadIds((prev) => {
      const next = new Set(prev)
      for (const id of unreadIds) next.add(id)
      return next
    })
    try {
      const csrf = csrfToken ?? await loadCsrfToken()
      await Promise.all(unreadIds.map((id) => markNotificationRead(session.accessToken, csrf, id)))
      setActionError(false)
      resource.reload()
    } catch {
      setActionError(true)
      resource.reload()
    }
  }

  const toggleGroup = (groupKey: string) => {
    setExpandedGroups((current) => ({ ...current, [groupKey]: !current[groupKey] }))
  }

  const groupedStacks = useMemo(() => {
    if (resource.status !== 'ready') return []
    const order: NotificationItem['severity'][] = ['CRITICAL', 'WARNING', 'INFO']
    const map = new Map<NotificationItem['severity'], NotificationItem[]>()
    for (const item of effectiveItems) {
      const bucket = map.get(item.severity) ?? []
      bucket.push(item)
      map.set(item.severity, bucket)
    }
    return order
      .map((severity) => ({
        key: severity,
        label: severityGroupLabel(severity),
        items: map.get(severity) ?? [],
      }))
      .filter((group) => group.items.length > 0)
  }, [resource.status, effectiveItems])

  const renderCard = (item: NotificationItem) => (
    <li key={item.id} className={`ios-notif-card ${item.read ? 'is-read' : 'is-unread'}`}>
      <Link
        to={`/incidents/${item.incidentId}`}
        className="ios-notif-link"
        onClick={() => {
          if (!item.read) void markRead(item.id)
          setOpen(false)
        }}
      >
        <span className={`ios-notif-avatar severity-${item.severity.toLowerCase()}`} aria-hidden="true">
          <SfIcon name={severityIcon(item.severity)} size={15} />
        </span>
        <div className="ios-notif-body">
          <div className="ios-notif-topline">
            <span className="ios-notif-app">
              {!item.read && <i className="ios-unread-dot" aria-hidden="true" />}
              {item.status.replaceAll('_', ' ')}
            </span>
            <time className="ios-notif-time">{formatRelativeTime(item.occurredAt)}</time>
          </div>
          <strong className="ios-notif-title">{item.title}</strong>
        </div>
      </Link>
      {!item.read && (
        <div className="ios-notif-actions">
          <button type="button" className="ios-notif-read-btn" onClick={() => void markRead(item.id)}>
            Marcar como leída
          </button>
        </div>
      )}
    </li>
  )

  return (
    <div className="notification-center">
      <button
        ref={triggerRef}
        className="icon-button header-icon-btn notification-trigger"
        type="button"
        aria-expanded={open}
        aria-controls="notification-panel"
        aria-label={`Notificaciones${resource.status === 'ready' ? `, ${effectiveUnreadCount} sin leer` : ''}`}
        title="Notificaciones"
        onClick={() => setOpen((value) => !value)}
      >
        <SfIcon name="bell" size={17} />
        {resource.status === 'ready' && effectiveUnreadCount > 0 && (
          <span className="notification-count">{effectiveUnreadCount > 99 ? '99+' : effectiveUnreadCount}</span>
        )}
      </button>

      <section className="notification-panel" id="notification-panel" aria-label="Historial de notificaciones" hidden={!open}>
        <div className="notification-heading">
          <h2>Notificaciones</h2>
          <div className="inline-pills">
            {resource.status === 'ready' && effectiveUnreadCount > 0 && (
              <button type="button" className="ios-notif-collapse-btn" onClick={() => void markAllVisibleRead()}>
                Leer todas
              </button>
            )}
            <span className="ios-notif-summary-pill">
              {resource.status === 'ready' ? `${effectiveUnreadCount} sin leer` : 'Conteo desconocido'}
            </span>
          </div>
        </div>

        {resource.status === 'loading' && (
          <div className="ios-notif-skeletons" role="status" aria-busy="true">
            <span className="sr-only">Cargando notificaciones…</span>
            {Array.from({ length: 3 }).map((_, index) => (
              <div key={index} className="ios-notif-card" aria-hidden="true">
                <div className="ios-notif-link">
                  <SkeletonBlock width="2.1rem" height="2.1rem" radius="9999px" />
                  <div className="ios-notif-body">
                    <SkeletonBlock width="55%" height="0.7rem" radius="9999px" />
                    <SkeletonBlock width="90%" height="0.9rem" radius="9999px" />
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}

        {resource.status === 'error' && (
          <div className="notice notice-error" role="alert">
            No se pudo leer el historial.
            <button className="button button-secondary" onClick={resource.reload}>Reintentar</button>
          </div>
        )}

        {resource.status === 'ready' && resource.data.items.length === 0 && (
          <p className="empty-state">No hay notificaciones.</p>
        )}

        {resource.status === 'ready' && resource.data.items.length > 0 && (
          <div className="ios-notif-groups">
            {groupedStacks.map((group) => {
              const isStackable = group.items.length > 1
              const isExpanded = Boolean(expandedGroups[group.key]) || !isStackable
              const topItem = group.items[0]
              const extraCount = group.items.length - 1
              const unreadInGroup = group.items.filter((item) => !item.read).length

              return (
                <div key={group.key} className="ios-notif-section">
                  <div className="ios-notif-section-header">
                    <span>{group.label}</span>
                    {isStackable && isExpanded ? (
                      <button
                        type="button"
                        className="ios-notif-collapse-btn"
                        onClick={() => toggleGroup(group.key)}
                      >
                        Mostrar menos
                      </button>
                    ) : (
                      <span className="ios-notif-section-count">{group.items.length}</span>
                    )}
                  </div>

                  {!isExpanded && topItem ? (
                    <button
                      type="button"
                      className="ios-notif-stack-trigger"
                      aria-expanded="false"
                      onClick={() => toggleGroup(group.key)}
                    >
                      {extraCount >= 2 && <span className="ios-stack-ghost ios-stack-ghost-2" aria-hidden="true" />}
                      <span className="ios-stack-ghost ios-stack-ghost-1" aria-hidden="true" />
                      <div className={`ios-notif-card ios-stack-front ${unreadInGroup > 0 ? 'is-unread' : 'is-read'}`}>
                        <div className="ios-notif-link">
                          <span className={`ios-notif-avatar severity-${topItem.severity.toLowerCase()}`} aria-hidden="true">
                            <SfIcon name={severityIcon(topItem.severity)} size={15} />
                          </span>
                          <div className="ios-notif-body">
                            <div className="ios-notif-topline">
                              <span className="ios-notif-app">
                                {unreadInGroup > 0 && <i className="ios-unread-dot" aria-hidden="true" />}
                                {topItem.status.replaceAll('_', ' ')}
                              </span>
                              <time className="ios-notif-time">{formatRelativeTime(topItem.occurredAt)}</time>
                            </div>
                            <strong className="ios-notif-title">{topItem.title}</strong>
                            <span className="ios-stack-more">
                              +{extraCount} {extraCount === 1 ? 'notificación más' : 'notificaciones más'}
                            </span>
                          </div>
                        </div>
                      </div>
                    </button>
                  ) : (
                    <ul className="notification-list">{group.items.map(renderCard)}</ul>
                  )}
                </div>
              )
            })}

            <div className="notification-pagination">
              <span>Página {resource.data.page + 1} de {Math.max(resource.data.totalPages, 1)}</span>
              <div>
                <button className="text-button" type="button" disabled={resource.data.page === 0} onClick={() => setPage((value) => Math.max(value - 1, 0))}>Anterior</button>
                <button className="text-button" type="button" disabled={resource.data.page + 1 >= resource.data.totalPages} onClick={() => setPage((value) => value + 1)}>Siguiente</button>
              </div>
            </div>
          </div>
        )}

        {actionError && <p className="field-error" role="alert">No se pudo actualizar la marca de lectura.</p>}
      </section>
    </div>
  )
}
